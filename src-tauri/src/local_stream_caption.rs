//! Clock-paced PCM to the existing Model local streaming decoder in an isolated child.
use crate::{
    caption::{CaptionOptions, CaptionText},
    live::Update,
};
use anyhow::{ensure, Context, Result};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};
enum Notice {
    Ready,
    Text(Update),
    Progress(usize),
    Closed,
    Error(String),
}
struct StreamWorker {
    child: Child,
    input: Option<std::sync::mpsc::Sender<Vec<f32>>>,
    output: tokio::sync::mpsc::UnboundedReceiver<Notice>,
    queued: Arc<AtomicUsize>,
}
impl StreamWorker {
    fn new(
        model: &Path,
        language: &str,
        quality: crate::speech_quality::SpeechQuality,
    ) -> Result<Self> {
        Self::new_mode(model, language, quality, false)
    }
    fn new_mode(
        model: &Path,
        language: &str,
        quality: crate::speech_quality::SpeechQuality,
        file: bool,
    ) -> Result<Self> {
        let mut command = Command::new(std::env::current_exe()?);
        command
            .arg("--caption-stream-worker")
            .arg(model)
            .arg(language)
            .arg(quality.as_str())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        if file {
            command.arg("file-correction");
        }
        crate::cpu::configure_worker(&mut command, file);
        let mut child = command
            .spawn()
            .context("Không khởi động được Model local streaming")?;
        let mut input = child.stdin.take().context("Model local input")?;
        let stdout = child.stdout.take().context("Model local output")?;
        let (tx, output) = tokio::sync::mpsc::unbounded_channel();
        let errors = tx.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let notice = (|| -> Result<Notice> {
                    let line = line?;
                    ensure!(line.len() < 1_000_000, "Model local trả dữ liệu quá lớn");
                    let value: serde_json::Value = serde_json::from_str(&line)?;
                    Ok(if value["ready"] == true {
                        Notice::Ready
                    } else if let Some(processed) = value["processed"].as_u64() {
                        Notice::Progress(processed as usize)
                    } else if let Some(error) = value["error"].as_str() {
                        Notice::Error(error.into())
                    } else {
                        Notice::Text(serde_json::from_value(value["update"].clone())?)
                    })
                })();
                if tx
                    .send(
                        notice
                            .unwrap_or_else(|e| Notice::Error(format!("Model local worker: {e}"))),
                    )
                    .is_err()
                {
                    break;
                }
            }
            let _ = tx.send(Notice::Closed);
        });
        let (sender, receiver) = std::sync::mpsc::channel::<Vec<f32>>();
        let queued = Arc::new(AtomicUsize::new(0));
        let counter = queued.clone();
        std::thread::spawn(move || {
            while let Ok(samples) = receiver.recv() {
                let count = samples.len();
                let pcm: Vec<_> = samples
                    .iter()
                    .flat_map(|s| ((s.clamp(-1., 1.) * 32767.).round() as i16).to_le_bytes())
                    .collect();
                let result = input.write_all(&pcm).and_then(|_| input.flush());
                counter.fetch_sub(count, Ordering::AcqRel);
                if result.is_err() {
                    let _ = errors.send(Notice::Error("Model local đã dừng nhận audio".into()));
                    break;
                }
            }
        });
        Ok(Self {
            child,
            input: Some(sender),
            output,
            queued,
        })
    }
    fn send(&self, samples: Vec<f32>) -> Result<()> {
        let count = samples.len();
        let pending = self.queued.fetch_add(count, Ordering::AcqRel);
        if pending + count > 16000 * 5 {
            self.queued.fetch_sub(count, Ordering::AcqRel);
            anyhow::bail!("Model local local không theo kịp: audio tồn đọng hơn 5 giây. Hãy giảm tải CPU hoặc chọn cấu hình khác.");
        }
        if self
            .input
            .as_ref()
            .context("Model local đã đóng")?
            .send(samples)
            .is_err()
        {
            self.queued.fetch_sub(count, Ordering::AcqRel);
            anyhow::bail!("Model local đã dừng nhận audio");
        }
        Ok(())
    }
}
/// File correction feeds one frame only after native acknowledgement. It uses
/// no capture/audio clock and never queues the whole recording in memory.
pub(crate) async fn transcribe_file(
    model: &Path,
    language: &str,
    path: &Path,
    control: &crate::correction::Control,
    model_id: &str,
) -> Result<Vec<crate::types::Segment>> {
    let model = model.to_owned();
    let language = language.to_owned();
    let mut worker = tokio::task::spawn_blocking(move || {
        StreamWorker::new_mode(
            &model,
            &language,
            crate::speech_quality::SpeechQuality::Accurate,
            true,
        )
    })
    .await??;
    let mut wav = hound::WavReader::open(path)?;
    let total = wav.duration() as usize;
    let mut submitted = 0usize;
    let mut words = Vec::new();
    let mut last_progress = std::time::Instant::now();
    let mut input_closed = false;
    control.update("Đang nạp model local trên máy", 0., model_id);
    loop {
        ensure!(
            !control.cancel.load(Ordering::Acquire),
            "Đã hủy hiệu chỉnh local; bản cũ vẫn được giữ"
        );
        tokio::select! {
            notice=worker.output.recv()=>{
                match notice {
                    Some(Notice::Ready)|Some(Notice::Progress(_))=>{
                        if let Some(Notice::Progress(processed))=notice {control.update("Đang nghe lại bản thu trên máy",processed as f64/16000.,model_id);}
                        last_progress=std::time::Instant::now();
                        if !input_closed {
                            let frame=wav.samples::<i16>().take(2560).collect::<std::result::Result<Vec<_>,_>>()?;
                            ensure!(!frame.is_empty() || submitted == total,"File ghi âm kết thúc sớm; bản cũ vẫn được giữ");
                            submitted += frame.len();
                            if !frame.is_empty(){worker.send(frame.into_iter().map(|s|s as f32/32768.).collect())?;}
                            // Close immediately after the last frame: the native reader
                            // needs EOF to consume a frame shorter than 160 ms.
                            if submitted >= total {worker.input.take();input_closed=true;}
                        }
                    },
                    Some(Notice::Text(update)) if update.final_text=>{words.extend(update.words);},
                    Some(Notice::Error(error))=>anyhow::bail!(error),
                    Some(Notice::Closed)|None=>{ensure!(input_closed,"Model local dừng trước khi đọc hết file ghi âm");break;},
                    _=>{}
                }
            },
            _=tokio::time::sleep(Duration::from_millis(80))=>{
                ensure!(!control.cancel.load(Ordering::Acquire),"Đã hủy hiệu chỉnh local; bản cũ vẫn được giữ");
                ensure!(last_progress.elapsed()<Duration::from_secs(120),"Model local không phản hồi trong 120 giây; bản cũ vẫn được giữ");
            }
        }
    }
    ensure!(
        !control.cancel.load(Ordering::Acquire),
        "Đã hủy hiệu chỉnh local"
    );
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(status) = worker.child.try_wait()? {
            ensure!(
                status.success(),
                "Model local kết thúc bất thường; chưa thay bản hiệu chỉnh trước"
            );
            break;
        }
        ensure!(
            std::time::Instant::now() < deadline,
            "Model local chưa kết thúc sau khi đọc file"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    Ok(words)
}
impl Drop for StreamWorker {
    fn drop(&mut self) {
        self.input.take();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
pub async fn run<F: FnMut(CaptionText)>(
    app: &tauri::AppHandle,
    opts: &CaptionOptions,
    stop: Arc<AtomicBool>,
    mut publish: F,
) -> Result<()> {
    let model = opts
        .local_model
        .clone()
        .context("Thiếu model Model local")?;
    let language =
        crate::local_caption::language(&opts.model, opts.source_language.as_deref())?.to_string();
    crate::caption::emit_status(
        app,
        "local",
        "connecting",
        false,
        "Đang nạp Model local streaming trên máy; không dùng API…",
    );
    let is_gguf = model.extension().is_some_and(|s| s == "gguf");
    let quality = opts.speech_quality;
    let mut worker =
        tokio::task::spawn_blocking(move || StreamWorker::new(&model, &language, quality))
            .await??;
    let ready = async {
        loop {
            tokio::select! {
                notice = worker.output.recv() => match notice {
                    Some(Notice::Ready) => return Ok(()),
                    Some(Notice::Error(error)) => anyhow::bail!(error),
                    None | Some(Notice::Closed) => anyhow::bail!("Model local worker dừng khi nạp model"),
                    _ => {}
                },
                _ = tokio::time::sleep(Duration::from_millis(50)) => {
                    if stop.load(Ordering::Acquire) { return Ok(()); }
                }
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(30), ready)
        .await
        .context("Nạp Model local quá lâu (30 giây)")??;
    if stop.load(Ordering::Acquire) {
        crate::caption::emit_status(app, "local", "idle", false, "Đã dừng phụ đề local.");
        return Ok(());
    }
    let source = crate::caption::audio_input(opts, stop.clone())?;
    let mut audio = source.lock().await;
    let mut pending = std::collections::VecDeque::new();
    // Low-latency video/movie caption pacing: push audio as soon as frames arrive
    // without an artificial 80 ms holdback. Only send silence keepalive if audio
    // stops arriving while active so VAD endpoints promptly.
    let mut ticker = tokio::time::interval(Duration::from_millis(20));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut sound = std::time::Instant::now();
    let mut warned = false;
    let mut submitted = 0usize;
    let mut processed = 0usize;
    let mut last_audio_at = std::time::Instant::now();
    let chunk_size: usize = if is_gguf {
        1280 // 80 ms for Nemotron
    } else {
        640 // 40 ms for Moonshine
    };
    crate::caption::emit_status(
        app,
        "local",
        "active",
        false,
        "Model local đang nhận audio liên tục trên máy (độ trễ thấp); không dùng API.",
    );
    loop {
        tokio::select! {
            biased;
            notice = worker.output.recv() => match notice {
                Some(Notice::Text(update)) => {
                    if !update.text.trim().is_empty() {
                        publish(CaptionText { text: update.text, original: String::new(), final_: update.final_text });
                    }
                },
                Some(Notice::Progress(count)) => processed = count,
                Some(Notice::Error(error)) => anyhow::bail!(error),
                None | Some(Notice::Closed) => anyhow::bail!("Model local worker dừng bất thường"),
                _ => {}
            },
            input = audio.recv() => {
                if stop.load(Ordering::Acquire) { break; }
                let samples = input.context("Nguồn âm thanh đã dừng; hãy chọn lại loa/tai nghe")??;
                last_audio_at = std::time::Instant::now();
                if samples.iter().any(|s| s.abs() > 0.002) {
                    sound = std::time::Instant::now();
                    if warned {
                        warned = false;
                        crate::caption::emit_status(app, "local", "active", false,
                            "Đã nhận lại audio loa; đang chép local liên tục.");
                    }
                }
                pending.extend(samples);
                // Drop-to-Live for weak PCs watching YouTube/movies: if CPU hiccups
                // build a backlog > 500 ms, discard stale audio and jump straight back
                // to live speech instead of lagging 3-5 seconds behind forever.
                trim_stale_backlog(&mut pending, submitted.saturating_sub(processed));
                while pending.len() >= chunk_size && submitted.saturating_sub(processed) < 16000 {
                    let frame: Vec<f32> = pending.drain(..chunk_size).collect();
                    let count = frame.len();
                    worker.send(frame)?;
                    submitted += count;
                }
                ensure!(
                    submitted.saturating_sub(processed) <= 16000 * 5,
                    "Model local không theo kịp âm thanh: tồn đọng hơn 5 giây. Hãy giảm tải CPU hoặc chọn model khác."
                );
            },
            _ = ticker.tick() => {
                if stop.load(Ordering::Acquire) { break; }
                // Flush remaining tail or brief silence so VAD endpoints promptly
                // when speech stops between scenes or YouTube pauses.
                if !pending.is_empty() && submitted.saturating_sub(processed) < 16000 {
                    let take = pending.len().min(chunk_size);
                    let frame: Vec<f32> = pending.drain(..take).collect();
                    let count = frame.len();
                    worker.send(frame)?;
                    submitted += count;
                } else if last_audio_at.elapsed() >= Duration::from_millis(80)
                    && submitted.saturating_sub(processed) < chunk_size
                {
                    worker.send(vec![0.0f32; 320])?;
                    submitted += 320;
                }
                if !warned && sound.elapsed() > Duration::from_secs(10) {
                    warned = true;
                    crate::caption::emit_status(app, "local", "active", false,
                        "Chưa nhận được tiếng từ loa/tai nghe trong 10 giây; kiểm tra thiết bị phát và âm lượng.");
                }
            }
        }
    }
    // EOF flushes the native decoder before teardown, retaining the last words.
    // Bound shutdown so slow hardware cannot leave the session stuck stopping.
    if !pending.is_empty() {
        worker.send(pending.drain(..).collect())?;
    }
    worker.input.take();
    let drain = async {
        loop {
            match worker.output.recv().await {
                Some(Notice::Text(update)) if !update.text.trim().is_empty() => {
                    publish(CaptionText {
                        text: update.text,
                        original: String::new(),
                        final_: update.final_text,
                    })
                }
                Some(Notice::Error(error)) => anyhow::bail!(error),
                None | Some(Notice::Closed) => return Ok(()),
                _ => {}
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(8), drain)
        .await
        .context("Model local chưa hoàn tất đoạn cuối sau 8 giây; CPU không theo kịp")??;
    drop(worker);
    crate::caption::emit_status(
        app,
        "local",
        "idle",
        false,
        "Đã dừng phụ đề Model local local.",
    );
    Ok(())
}
/// Drop-to-Live backpressure for real-time video/movie captions on weak PCs:
/// if queued audio or worker lag exceeds 500 ms (8000 samples), discard the
/// oldest stale samples down to 120 ms (1920 samples) so captions immediately
/// snap back to what is currently being spoken. Returns dropped sample count.
fn trim_stale_backlog(pending: &mut std::collections::VecDeque<f32>, in_flight: usize) -> usize {
    const MAX_BACKLOG_SAMPLES: usize = 8000; // 500 ms
    const KEEP_LIVE_SAMPLES: usize = 1920; // 120 ms
    if pending.len() + in_flight > MAX_BACKLOG_SAMPLES && pending.len() > KEEP_LIVE_SAMPLES {
        let drop_count = pending.len() - KEEP_LIVE_SAMPLES;
        pending.drain(..drop_count);
        return drop_count;
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn drop_to_live_sheds_stale_audio_and_preserves_latest_live_window() {
        let mut q: std::collections::VecDeque<f32> = (0..12000).map(|i| i as f32).collect();
        let dropped = trim_stale_backlog(&mut q, 0);
        assert_eq!(dropped, 12000 - 1920);
        assert_eq!(q.len(), 1920);
        // Kept the newest samples, not the oldest stale ones.
        assert_eq!(*q.front().unwrap(), (12000 - 1920) as f32);
        assert_eq!(*q.back().unwrap(), 11999.0);

        // Under 500 ms total backlog: keep everything intact.
        let mut small: std::collections::VecDeque<f32> = vec![0.1; 4000].into();
        assert_eq!(trim_stale_backlog(&mut small, 1000), 0);
        assert_eq!(small.len(), 4000);

        // High worker in-flight lag triggers trim on pending buffer too.
        let mut lagged: std::collections::VecDeque<f32> = vec![0.2; 3200].into();
        let d2 = trim_stale_backlog(&mut lagged, 6400);
        assert_eq!(d2, 3200 - 1920);
        assert_eq!(lagged.len(), 1920);
    }
    #[test]
    fn live_worker_chunk_bytes_minimize_latency_without_hurting_file_mode() {
        assert_eq!(worker_chunk_bytes(Path::new("live-models/vi"), false), 1280); // 40 ms
        assert_eq!(worker_chunk_bytes(Path::new("nemotron-3.5-q8.gguf"), false), 2560); // 80 ms
        assert_eq!(worker_chunk_bytes(Path::new("live-models/vi"), true), 5120); // 160 ms file mode
    }
}

fn worker_chunk_bytes(model: &Path, file_mode: bool) -> usize {
    if file_mode {
        5120 // 160 ms throughput-oriented chunk for offline file correction
    } else if model.extension().is_some_and(|s| s == "gguf") {
        2560 // 80 ms low-latency chunk for Nemotron live captions
    } else {
        1280 // 40 ms ultra-low-latency chunk for Moonshine live captions
    }
}

/// Private binary-pipe worker entry. Reuses the model with a caption-only CPU profile.
pub fn worker_with_mode(
    model: &Path,
    language: &str,
    quality: crate::speech_quality::SpeechQuality,
    file_mode: bool,
) -> Result<()> {
    let mut decoder = crate::live::CaptionDecoder::captions_with_quality(model, language, quality)?;
    let mut input = std::io::stdin().lock();
    let mut output = std::io::stdout().lock();
    writeln!(output, "{{\"ready\":true}}")?;
    output.flush()?;
    let mut previous = String::new();
    let mut processed = 0usize;
    let chunk_bytes = worker_chunk_bytes(model, file_mode);
    let mut bytes = vec![0u8; chunk_bytes];
    loop {
        let mut used = 0;
        while used < bytes.len() {
            let count = input.read(&mut bytes[used..])?;
            if count == 0 {
                break;
            }
            used += count;
        }
        if used == 0 {
            break;
        }
        ensure!(used % 2 == 0, "Audio PCM16 không hợp lệ");
        let samples: Vec<_> = bytes[..used]
            .chunks_exact(2)
            .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.)
            .collect();
        for update in decoder.decode(&samples, false)? {
            if update.final_text || update.text != previous {
                previous = if update.final_text {
                    String::new()
                } else {
                    update.text.clone()
                };
                writeln!(output, "{}", serde_json::json!({"update":update}))?;
                output.flush()?;
            }
        }
        processed += samples.len();
        writeln!(output, "{}", serde_json::json!({"processed":processed}))?;
        output.flush()?;
    }
    for update in decoder.decode(&[], true)? {
        writeln!(output, "{}", serde_json::json!({"update":update}))?;
    }
    output.flush()?;
    Ok(())
}
