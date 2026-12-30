//! Tier B — Local 0 ms Video/YouTube Subtitle Sync Bridge.
//!
//! Runs a loopback-only WebSocket server (127.0.0.1:47831) inside Innote —
//! zero external servers, zero cloud telemetry, ~0% local ASR CPU.
//! A lightweight browser extension forwards caption tracks and playback state
//! (`currentTime`, `paused`, `playbackRate`). Innote interpolates the playhead
//! locally every 30 ms, pre-translates upcoming cues in batches with context
//! and local caching, and emits synced `CaptionText` at 0 ms perceived latency.
//! When a video has no native captions, emits a fallback signal to Tier A.

use crate::caption::CaptionText;
use anyhow::{bail, ensure, Context, Result};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    net::SocketAddr,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::net::TcpListener;
use tokio_tungstenite::{
    accept_hdr_async,
    tungstenite::{
        handshake::server::{ErrorResponse, Request, Response},
        http::StatusCode,
        Message,
    },
};

pub const DEFAULT_PORT: u16 = 47831;
const LOOKAHEAD_CUES: usize = 12;
const MAX_CUES_PER_VIDEO: usize = 25_000;
const MAX_CACHE_ENTRIES: usize = 10_000;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct SyncCue {
    pub start: f64,
    pub end: f64,
    pub text: String,
    /// Optional pre-translated text (e.g. from YouTube's free native `tlang` track).
    #[serde(default)]
    pub translated: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSyncConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub translate: bool,
    /// "off" | "free" | "ai"
    #[serde(default = "default_translation_mode")]
    pub translation_mode: String,
    #[serde(default = "default_target")]
    pub target_language: String,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub model: String,
    #[serde(default = "default_true")]
    pub auto_fallback: bool,
    #[serde(skip)]
    pub provider: String,
    #[serde(skip)]
    pub base_url: String,
    #[serde(skip)]
    pub api_key: String,
    #[serde(skip)]
    pub ai_available: bool,
}

fn default_true() -> bool {
    true
}
fn default_target() -> String {
    "vi".into()
}
fn default_translation_mode() -> String {
    "free".into()
}

impl Default for VideoSyncConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            translate: false,
            translation_mode: "free".into(),
            target_language: "vi".into(),
            profile_id: None,
            model: String::new(),
            auto_fallback: true,
            provider: String::new(),
            base_url: String::new(),
            api_key: String::new(),
            ai_available: false,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSyncStatus {
    pub running: bool,
    pub port: u16,
    pub connected: bool,
    pub mode: String, // "idle" | "sync" | "fallback"
    pub video_id: String,
    pub video_title: String,
    pub source_lang: String,
    pub cue_count: usize,
    pub translated_count: usize,
    pub translate: bool,
    pub translation_mode: String,
    pub ai_available: bool,
    pub target_language: String,
    pub profile_id: Option<String>,
    pub model: String,
    pub auto_fallback: bool,
    pub enabled: bool,
    pub last_error: Option<String>,
}

#[derive(Clone, Debug)]
pub enum SyncEvent {
    Caption {
        text: CaptionText,
        translating: bool,
    },
    Status(VideoSyncStatus),
    FallbackRequested {
        video_id: String,
        title: String,
    },
    ShowOriginal(bool),
    Clear,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    Hello {
        #[serde(default, alias = "videoId")]
        video_id: String,
        #[serde(default)]
        title: String,
        #[serde(default, alias = "hasCaptions")]
        has_captions: bool,
    },
    Tracks {
        #[serde(default, alias = "videoId")]
        video_id: String,
        #[serde(default)]
        lang: String,
        #[serde(default)]
        cues: Vec<SyncCue>,
    },
    State {
        #[serde(default, alias = "videoId")]
        video_id: String,
        #[serde(default, alias = "currentTime")]
        current_time: f64,
        #[serde(default)]
        paused: bool,
        #[serde(default = "default_rate", alias = "playbackRate")]
        playback_rate: f64,
        #[serde(default, alias = "hasCaptions")]
        has_captions: bool,
    },
    NoCaptions {
        #[serde(default, alias = "videoId")]
        video_id: String,
        #[serde(default)]
        title: String,
    },
    Config {
        #[serde(default, alias = "translationMode")]
        translation_mode: Option<String>,
        #[serde(default, alias = "targetLanguage")]
        target_language: Option<String>,
        #[serde(default, alias = "showOriginal")]
        show_original: Option<bool>,
    },
    Bye,
}

fn default_rate() -> f64 {
    1.0
}

struct PlaybackState {
    connected: bool,
    mode: String,
    video_id: String,
    video_title: String,
    source_lang: String,
    cues: Vec<SyncCue>,
    current_time: f64,
    paused: bool,
    playback_rate: f64,
    state_at: Instant,
    last_emitted_key: Option<(usize, String, String)>,
    last_error: Option<String>,
    retry_after: Option<Instant>,
    // (video_id, target_lang, cue_index) -> translated text
    cache: HashMap<(String, String, usize), String>,
    in_flight: HashSet<(String, String, usize)>,
}

impl PlaybackState {
    fn new() -> Self {
        Self {
            connected: false,
            mode: "idle".into(),
            video_id: String::new(),
            video_title: String::new(),
            source_lang: String::new(),
            cues: Vec::new(),
            current_time: 0.0,
            paused: true,
            playback_rate: 1.0,
            state_at: Instant::now(),
            last_emitted_key: None,
            last_error: None,
            retry_after: None,
            cache: HashMap::new(),
            in_flight: HashSet::new(),
        }
    }

    fn effective_time(&self, now: Instant) -> f64 {
        if self.paused {
            self.current_time
        } else {
            let dt = now.saturating_duration_since(self.state_at).as_secs_f64();
            self.current_time + dt * self.playback_rate.clamp(0.25, 4.0)
        }
    }

    fn translated_count_for_current(&self, cfg: &VideoSyncConfig) -> usize {
        if self.video_id.is_empty() {
            return 0;
        }
        if cfg.translation_mode == "off" {
            return 0;
        }
        let cached = (0..self.cues.len())
            .filter(|i| {
                self.cache
                    .contains_key(&(self.video_id.clone(), cfg.target_language.clone(), *i))
            })
            .count();
        if cfg.translation_mode == "ai" && cached > 0 {
            return cached;
        }
        let pre = self
            .cues
            .iter()
            .filter(|c| c.translated.as_deref().is_some_and(|s| !s.trim().is_empty()))
            .count();
        cached.max(pre)
    }

    fn status(&self, port: u16, running: bool, cfg: &VideoSyncConfig) -> VideoSyncStatus {
        VideoSyncStatus {
            running,
            port,
            connected: self.connected,
            mode: self.mode.clone(),
            video_id: self.video_id.clone(),
            video_title: self.video_title.clone(),
            source_lang: self.source_lang.clone(),
            cue_count: self.cues.len(),
            translated_count: self.translated_count_for_current(cfg),
            translate: cfg.translate || cfg.translation_mode == "ai",
            translation_mode: cfg.translation_mode.clone(),
            ai_available: cfg.ai_available
                || (!cfg.provider.is_empty() && !cfg.model.is_empty()),
            target_language: cfg.target_language.clone(),
            profile_id: cfg.profile_id.clone(),
            model: cfg.model.clone(),
            auto_fallback: cfg.auto_fallback,
            enabled: cfg.enabled,
            last_error: self.last_error.clone(),
        }
    }
}

/// Normalize, filter, and sort cues by start time so binary search is exact.
pub fn normalize_cues(raw: Vec<SyncCue>) -> Vec<SyncCue> {
    let mut cues: Vec<SyncCue> = raw
        .into_iter()
        .filter_map(|mut c| {
            let text = c.text.split_whitespace().collect::<Vec<_>>().join(" ");
            if text.is_empty() || !c.start.is_finite() || !c.end.is_finite() || c.start < 0.0 {
                return None;
            }
            if c.end <= c.start {
                c.end = c.start + 2.0;
            }
            c.text = text;
            c.translated = c
                .translated
                .map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
                .filter(|t| !t.is_empty());
            Some(c)
        })
        .take(MAX_CUES_PER_VIDEO)
        .collect();
    cues.sort_by(|a, b| a.start.total_cmp(&b.start).then(a.end.total_cmp(&b.end)));
    cues
}

/// Find the active cue index at `time` (seconds) in O(log N) with zero lag.
/// If multiple overlapping cues exist, prefers the latest started active cue.
pub fn find_active_cue(cues: &[SyncCue], time: f64) -> Option<usize> {
    if cues.is_empty() || !time.is_finite() || time < 0.0 {
        return None;
    }
    let idx = cues.partition_point(|c| c.start <= time + 0.005);
    if idx == 0 {
        return None;
    }
    // Check backwards slightly for overlapping cues (common in auto-captions).
    let low = idx.saturating_sub(4);
    for i in (low..idx).rev() {
        if time + 0.005 >= cues[i].start && time <= cues[i].end + 0.05 {
            return Some(i);
        }
    }
    None
}

/// Allow only browser extensions and local loopback test origins; reject
/// untrusted web pages so random websites cannot hijack Innote's caption box.
pub fn is_allowed_origin(origin: Option<&str>) -> bool {
    let Some(origin) = origin.map(str::trim).filter(|s| !s.is_empty()) else {
        return true;
    };
    origin.starts_with("chrome-extension://")
        || origin.starts_with("moz-extension://")
        || origin.starts_with("extension://")
        || origin.starts_with("http://127.0.0.1")
        || origin.starts_with("http://localhost")
}

#[derive(Clone)]
pub struct VideoSyncHub {
    port: Arc<Mutex<u16>>,
    running: Arc<AtomicBool>,
    config: Arc<Mutex<VideoSyncConfig>>,
    state: Arc<Mutex<PlaybackState>>,
    notify_client: Arc<Mutex<Option<tokio::sync::mpsc::UnboundedSender<String>>>>,
}

impl VideoSyncHub {
    pub fn new() -> Self {
        Self {
            port: Arc::new(Mutex::new(DEFAULT_PORT)),
            running: Arc::new(AtomicBool::new(false)),
            config: Arc::new(Mutex::new(VideoSyncConfig::default())),
            state: Arc::new(Mutex::new(PlaybackState::new())),
            notify_client: Arc::new(Mutex::new(None)),
        }
    }

    pub fn port(&self) -> u16 {
        *self.port.lock().unwrap()
    }

    pub fn status(&self) -> VideoSyncStatus {
        let cfg = self.config.lock().unwrap().clone();
        let st = self.state.lock().unwrap();
        st.status(self.port(), self.running.load(Ordering::Acquire), &cfg)
    }

    pub fn set_config(&self, mut next: VideoSyncConfig) -> VideoSyncStatus {
        if !["off", "free", "ai"].contains(&next.translation_mode.as_str()) {
            next.translation_mode = if next.translate { "ai" } else { "free" }.into();
        }
        if next.translate && next.translation_mode != "ai" {
            next.translation_mode = "ai".into();
        } else if next.translation_mode == "ai" {
            next.translate = true;
        } else {
            next.translate = false;
        }
        {
            let mut cfg = self.config.lock().unwrap();
            *cfg = next;
        }
        {
            let mut st = self.state.lock().unwrap();
            st.last_emitted_key = None;
            st.last_error = None;
            st.retry_after = None;
        }
        let status = self.status();
        self.push_status_to_extension(&status);
        status
    }

    pub fn update_ai_credentials(
        &self,
        profile_id: Option<String>,
        provider: String,
        base_url: String,
        api_key: String,
        model: String,
        ai_available: bool,
    ) {
        {
            let mut cfg = self.config.lock().unwrap();
            cfg.ai_available = ai_available;
            if cfg.profile_id.is_none() || cfg.provider.is_empty() {
                cfg.profile_id = profile_id;
                cfg.provider = provider;
                cfg.base_url = base_url;
                cfg.api_key = api_key;
                cfg.model = model;
            }
        }
        let status = self.status();
        self.push_status_to_extension(&status);
    }

    pub fn reset_emitted(&self) {
        self.state.lock().unwrap().last_emitted_key = None;
    }

    fn push_status_to_extension(&self, status: &VideoSyncStatus) {
        if let Some(tx) = self.notify_client.lock().unwrap().as_ref() {
            let msg = json!({
                "type": "status",
                "mode": status.mode,
                "videoTitle": status.video_title,
                "cueCount": status.cue_count,
                "translatedCount": status.translated_count,
                "translationMode": status.translation_mode,
                "targetLanguage": status.target_language,
                "aiAvailable": status.ai_available,
            })
            .to_string();
            let _ = tx.send(msg);
        }
    }

    /// Start the loopback WebSocket bridge on `bind_port` (pass `0` for tests).
    pub async fn start_on<F>(
        &self,
        bind_port: u16,
        stop: Arc<AtomicBool>,
        emit: F,
    ) -> Result<SocketAddr>
    where
        F: Fn(SyncEvent) + Send + Sync + 'static,
    {
        let listener = bind_loopback(bind_port).await?;
        let addr = listener.local_addr()?;
        *self.port.lock().unwrap() = addr.port();
        self.running.store(true, Ordering::Release);
        let emit: Arc<dyn Fn(SyncEvent) + Send + Sync> = Arc::new(emit);

        // Background 30 ms playhead interpolator + look-ahead translation scheduler.
        let hub_tick = self.clone();
        let stop_tick = stop.clone();
        let emit_tick = emit.clone();
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(30));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let client = reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(20))
                .build()
                .unwrap_or_default();
            while !stop_tick.load(Ordering::Acquire) {
                interval.tick().await;
                hub_tick.tick_playback(&client, &emit_tick);
            }
            hub_tick.running.store(false, Ordering::Release);
        });

        // WebSocket accept loop.
        let hub_srv = self.clone();
        let stop_srv = stop.clone();
        let emit_srv = emit.clone();
        tokio::spawn(async move {
            while !stop_srv.load(Ordering::Acquire) {
                let accepted = tokio::select! {
                    res = listener.accept() => res,
                    _ = tokio::time::sleep(Duration::from_millis(120)) => continue,
                };
                let Ok((stream, _peer)) = accepted else {
                    continue;
                };
                let hub_conn = hub_srv.clone();
                let emit_conn = emit_srv.clone();
                tokio::spawn(async move {
                    let callback = |req: &Request, response: Response| -> std::result::Result<Response, ErrorResponse> {
                        let origin = req
                            .headers()
                            .get("origin")
                            .and_then(|v| v.to_str().ok());
                        if !is_allowed_origin(origin) {
                            let mut err = ErrorResponse::new(Some("Origin not allowed".into()));
                            *err.status_mut() = StatusCode::FORBIDDEN;
                            return Err(err);
                        }
                        Ok(response)
                    };
                    let Ok(ws) = accept_hdr_async(stream, callback).await else {
                        return;
                    };
                    hub_conn.handle_connection(ws, emit_conn).await;
                });
            }
            hub_srv.running.store(false, Ordering::Release);
        });

        Ok(addr)
    }

    async fn handle_connection(
        &self,
        ws: tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>,
        emit: Arc<dyn Fn(SyncEvent) + Send + Sync>,
    ) {
        let (mut write, mut read) = ws.split();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        *self.notify_client.lock().unwrap() = Some(tx);
        {
            let mut st = self.state.lock().unwrap();
            st.connected = true;
            st.last_error = None;
        }
        let status = self.status();
        self.push_status_to_extension(&status);
        emit(SyncEvent::Status(status));

        let writer = tokio::spawn(async move {
            while let Some(text) = rx.recv().await {
                if write.send(Message::Text(text)).await.is_err() {
                    break;
                }
            }
        });

        while let Some(Ok(msg)) = read.next().await {
            let text = match msg {
                Message::Text(t) => t,
                Message::Close(_) => break,
                _ => continue,
            };
            if text.len() > 4 * 1024 * 1024 {
                continue;
            }
            if let Ok(parsed) = serde_json::from_str::<ClientMessage>(&text) {
                self.handle_message(parsed, &emit);
            }
        }

        writer.abort();
        *self.notify_client.lock().unwrap() = None;
        {
            let mut st = self.state.lock().unwrap();
            st.connected = false;
            st.paused = true;
            st.mode = "idle".into();
            st.last_emitted_key = None;
        }
        emit(SyncEvent::Status(self.status()));
    }

    fn handle_message(
        &self,
        msg: ClientMessage,
        emit: &Arc<dyn Fn(SyncEvent) + Send + Sync>,
    ) {
        let cfg = self.config.lock().unwrap().clone();
        match msg {
            ClientMessage::Hello {
                video_id,
                title,
                has_captions,
            } => {
                let mut st = self.state.lock().unwrap();
                if st.video_id != video_id {
                    st.video_id = video_id;
                    st.cues.clear();
                    st.source_lang.clear();
                    st.last_emitted_key = None;
                    st.mode = if has_captions { "sync" } else { "idle" }.into();
                }
                if !title.is_empty() {
                    st.video_title = title;
                }
                st.last_error = None;
                st.retry_after = None;
            }
            ClientMessage::Tracks {
                video_id,
                lang,
                cues,
            } => {
                let normalized = normalize_cues(cues);
                let mut st = self.state.lock().unwrap();
                if !video_id.is_empty() && st.video_id != video_id {
                    st.video_id = video_id;
                }
                st.source_lang = lang;
                st.cues = normalized;
                st.mode = if st.cues.is_empty() { "idle" } else { "sync" }.into();
                st.last_emitted_key = None;
                st.last_error = None;
                st.retry_after = None;
            }
            ClientMessage::State {
                video_id,
                current_time,
                paused,
                playback_rate,
                has_captions,
            } => {
                let mut st = self.state.lock().unwrap();
                if !video_id.is_empty() && st.video_id != video_id {
                    st.video_id = video_id;
                    st.cues.clear();
                    st.last_emitted_key = None;
                }
                if current_time.is_finite() && current_time >= 0.0 {
                    st.current_time = current_time;
                }
                st.paused = paused;
                st.playback_rate = if playback_rate.is_finite() && playback_rate > 0.0 {
                    playback_rate
                } else {
                    1.0
                };
                st.state_at = Instant::now();
                if has_captions && !st.cues.is_empty() {
                    st.mode = "sync".into();
                }
            }
            ClientMessage::NoCaptions { video_id, title } => {
                {
                    let mut st = self.state.lock().unwrap();
                    st.video_id = video_id.clone();
                    if !title.is_empty() {
                        st.video_title = title.clone();
                    }
                    st.cues.clear();
                    st.mode = "fallback".into();
                    st.last_emitted_key = None;
                }
                if cfg.enabled && cfg.auto_fallback {
                    emit(SyncEvent::FallbackRequested { video_id, title });
                }
            }
            ClientMessage::Config {
                translation_mode,
                target_language,
                show_original,
            } => {
                {
                    let mut cfg = self.config.lock().unwrap();
                    if let Some(mode) = translation_mode.as_deref() {
                        if ["off", "free", "ai"].contains(&mode) {
                            cfg.translation_mode = mode.into();
                            cfg.translate = mode == "ai";
                        }
                    }
                    if let Some(lang) = target_language.as_deref() {
                        if ["vi", "en", "ko", "zh", "ja"].contains(&lang) {
                            cfg.target_language = lang.into();
                        }
                    }
                }
                if let Some(show) = show_original {
                    emit(SyncEvent::ShowOriginal(show));
                }
                let mut st = self.state.lock().unwrap();
                st.last_emitted_key = None;
                st.last_error = None;
                st.retry_after = None;
            }
            ClientMessage::Bye => {
                {
                    let mut st = self.state.lock().unwrap();
                    st.paused = true;
                    st.mode = "idle".into();
                    st.cues.clear();
                    st.video_id.clear();
                    st.video_title.clear();
                    st.last_emitted_key = None;
                }
                emit(SyncEvent::Clear);
            }
        }
        let status = self.status();
        self.push_status_to_extension(&status);
        emit(SyncEvent::Status(status));
    }

    fn tick_playback(
        &self,
        client: &reqwest::Client,
        emit: &Arc<dyn Fn(SyncEvent) + Send + Sync>,
    ) {
        let cfg = self.config.lock().unwrap().clone();
        if !cfg.enabled {
            return;
        }
        let now = Instant::now();
        let mut to_emit: Option<(CaptionText, bool)> = None;
        let mut batch_job: Option<(String, String, Vec<(usize, String)>, Vec<String>)> = None;

        {
            let mut st = self.state.lock().unwrap();
            if !st.connected || st.cues.is_empty() || st.mode != "sync" {
                return;
            }
            let t = st.effective_time(now);
            let active = find_active_cue(&st.cues, t);

            // Schedule look-ahead AI translation batch only when mode == "ai"
            // and not currently in error backoff.
            let can_translate_ai = cfg.translation_mode == "ai"
                && !cfg.provider.is_empty()
                && !cfg.model.is_empty()
                && (!cfg.api_key.is_empty() || cfg.provider == "openai-compatible");
            let backoff_active = st.retry_after.is_some_and(|until| now < until);

            if can_translate_ai && !backoff_active {
                let start_idx = active.unwrap_or_else(|| {
                    st.cues
                        .partition_point(|c| c.start < t)
                        .min(st.cues.len())
                });
                let end_idx = (start_idx + LOOKAHEAD_CUES).min(st.cues.len());
                let mut missing = Vec::new();
                for i in start_idx..end_idx {
                    let key = (st.video_id.clone(), cfg.target_language.clone(), i);
                    if !st.cache.contains_key(&key) && !st.in_flight.contains(&key) {
                        missing.push((i, st.cues[i].text.clone()));
                    }
                }
                if !missing.is_empty() {
                    let ctx_start = start_idx.saturating_sub(2);
                    let context: Vec<String> = (ctx_start..start_idx)
                        .map(|i| st.cues[i].text.clone())
                        .collect();
                    let vid = st.video_id.clone();
                    for (i, _) in &missing {
                        st.in_flight
                            .insert((vid.clone(), cfg.target_language.clone(), *i));
                    }
                    batch_job = Some((
                        st.video_id.clone(),
                        cfg.target_language.clone(),
                        missing,
                        context,
                    ));
                }
            }

            if let Some(idx) = active {
                let original = st.cues[idx].text.clone();
                let pre_translated = if cfg.translation_mode == "free" {
                    st.cues[idx].translated.clone()
                } else {
                    None
                };
                let key = (st.video_id.clone(), cfg.target_language.clone(), idx);
                let ai_translated = if can_translate_ai {
                    st.cache.get(&key).cloned()
                } else {
                    None
                };
                let (text, orig_out, translating_flag) = if let Some(tr) = ai_translated.or(pre_translated) {
                    (tr, original, true)
                } else {
                    // Show original immediately at 0 ms (either mode=="off" or warming up first AI batch).
                    (original, String::new(), false)
                };
                let emit_key = (idx, text.clone(), orig_out.clone());
                if st.last_emitted_key.as_ref() != Some(&emit_key) {
                    st.last_emitted_key = Some(emit_key);
                    to_emit = Some((
                        CaptionText {
                            text,
                            original: orig_out,
                            final_: true,
                        },
                        translating_flag,
                    ));
                }
            } else if let Some((prev_idx, _, _)) = st.last_emitted_key.as_ref() {
                // Clear stale subtitle during silent movie/video gaps (>350 ms past cue end
                // or before cue start after seeking) so old dialogue doesn't freeze on screen.
                let past_gap = st
                    .cues
                    .get(*prev_idx)
                    .is_none_or(|c| t > c.end + 0.35 || t + 0.05 < c.start);
                if past_gap {
                    st.last_emitted_key = None;
                    to_emit = Some((
                        CaptionText {
                            text: String::new(),
                            original: String::new(),
                            final_: true,
                        },
                        cfg.translation_mode != "off",
                    ));
                }
            }
        }

        if let Some((text, translating)) = to_emit {
            emit(SyncEvent::Caption { text, translating });
        }

        if let Some((video_id, target_lang, batch, context)) = batch_job {
            let hub = self.clone();
            let http = client.clone();
            let emit_done = emit.clone();
            tokio::spawn(async move {
                let result = translate_cue_batch(&http, &cfg, &target_lang, &context, &batch).await;
                {
                    let mut st = hub.state.lock().unwrap();
                    for (idx, _) in &batch {
                        st.in_flight
                            .remove(&(video_id.clone(), target_lang.clone(), *idx));
                    }
                    match result {
                        Ok(translated) => {
                            if st.cache.len() + translated.len() > MAX_CACHE_ENTRIES {
                                st.cache.clear();
                            }
                            for ((idx, _), text) in batch.iter().zip(translated.into_iter()) {
                                if !text.trim().is_empty() {
                                    st.cache.insert(
                                        (video_id.clone(), target_lang.clone(), *idx),
                                        text.trim().to_string(),
                                    );
                                }
                            }
                            st.last_error = None;
                            st.retry_after = None;
                        }
                        Err(e) => {
                            st.last_error = Some(e.to_string());
                            // Back off 10s so 401/429/network errors never spam the API.
                            st.retry_after = Some(Instant::now() + Duration::from_secs(10));
                        }
                    }
                }
                let status = hub.status();
                hub.push_status_to_extension(&status);
                emit_done(SyncEvent::Status(status));
            });
        }
    }
}

async fn bind_loopback(port: u16) -> Result<TcpListener> {
    if port == 0 {
        return Ok(TcpListener::bind("127.0.0.1:0").await?);
    }
    for candidate in port..port.saturating_add(5) {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", candidate)).await {
            return Ok(listener);
        }
    }
    bail!("Không mở được cổng nội bộ cho tiện ích đồng bộ video (127.0.0.1:{port})")
}

fn lang_name(code: &str) -> &'static str {
    match code {
        "vi" => "Vietnamese",
        "en" => "English",
        "ko" => "Korean",
        "zh" => "Simplified Chinese",
        "ja" => "Japanese",
        _ => "Vietnamese",
    }
}

fn parse_translation_array(raw: &str, expected: usize) -> Result<Vec<String>> {
    let cleaned = raw
        .trim()
        .trim_start_matches('\u{feff}')
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    if let Ok(arr) = serde_json::from_str::<Vec<String>>(cleaned) {
        ensure!(arr.len() == expected, "Số dòng dịch không khớp");
        return Ok(arr);
    }
    if let Ok(obj) = serde_json::from_str::<Value>(cleaned) {
        for key in ["translations", "lines", "items", "cues"] {
            if let Some(arr) = obj.get(key).and_then(Value::as_array) {
                let strings: Vec<String> = arr
                    .iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect();
                if strings.len() == expected {
                    return Ok(strings);
                }
            }
        }
    }
    // Extract first JSON array if the model added brief prose around it.
    if let (Some(a), Some(b)) = (cleaned.find('['), cleaned.rfind(']')) {
        if b > a {
            if let Ok(arr) = serde_json::from_str::<Vec<String>>(&cleaned[a..=b]) {
                ensure!(arr.len() == expected, "Số dòng dịch không khớp");
                return Ok(arr);
            }
        }
    }
    bail!("AI trả định dạng dịch phụ đề không hợp lệ")
}

async fn translate_cue_batch(
    client: &reqwest::Client,
    cfg: &VideoSyncConfig,
    target_lang: &str,
    context: &[String],
    batch: &[(usize, String)],
) -> Result<Vec<String>> {
    let lines: Vec<&str> = batch.iter().map(|(_, s)| s.as_str()).collect();
    let target = lang_name(target_lang);
    let system = format!(
        "You translate video/movie subtitles naturally into {target}. \
         Keep subtitles concise and natural for spoken dialogue. \
         Return ONLY a valid JSON array of exactly {} strings, matching the input array order 1-to-1. \
         No markdown fences, no commentary.",
        lines.len()
    );
    let user = if context.is_empty() {
        json!({ "translate": lines }).to_string()
    } else {
        json!({ "previous_context": context, "translate": lines }).to_string()
    };

    let content = if cfg.provider == "gemini" {
        let base = if cfg.base_url.trim().is_empty() {
            "https://generativelanguage.googleapis.com/v1beta"
        } else {
            cfg.base_url.trim().trim_end_matches('/')
        };
        let model = cfg.model.trim().trim_start_matches("models/");
        let url = format!("{base}/models/{model}:generateContent");
        let body = json!({
            "systemInstruction": { "parts": [{ "text": system }] },
            "contents": [{ "role": "user", "parts": [{ "text": user }] }],
            "generationConfig": { "temperature": 0.2 }
        });
        let resp = client
            .post(url)
            .header("x-goog-api-key", &cfg.api_key)
            .json(&body)
            .send()
            .await?;
        let status = resp.status();
        let text = resp.text().await?;
        ensure!(status.is_success(), "Dịch phụ đề Gemini lỗi ({})", status.as_u16());
        let val: Value = serde_json::from_str(&text)?;
        val["candidates"][0]["content"]["parts"][0]["text"]
            .as_str()
            .context("Gemini trả kết quả rỗng")?
            .to_string()
    } else {
        let base = if cfg.base_url.trim().is_empty() {
            match cfg.provider.as_str() {
                "openai" => "https://api.openai.com/v1",
                "deepseek" => "https://api.deepseek.com",
                "groq" => "https://api.groq.com/openai/v1",
                _ => bail!("Thiếu Base URL cho cấu hình dịch phụ đề"),
            }
        } else {
            cfg.base_url.trim().trim_end_matches('/')
        };
        let url = if base.ends_with("/chat/completions") {
            base.to_string()
        } else {
            format!("{base}/chat/completions")
        };
        let mut req = client.post(url).json(&json!({
            "model": cfg.model,
            "temperature": 0.2,
            "stream": false,
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": user }
            ]
        }));
        if !cfg.api_key.trim().is_empty() {
            req = req.bearer_auth(&cfg.api_key);
        }
        let resp = req.send().await?;
        let status = resp.status();
        let text = resp.text().await?;
        ensure!(status.is_success(), "Dịch phụ đề AI lỗi ({})", status.as_u16());
        let val: Value = serde_json::from_str(&text)?;
        val["choices"][0]["message"]["content"]
            .as_str()
            .context("AI trả kết quả dịch rỗng")?
            .to_string()
    };

    parse_translation_array(&content, lines.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_tungstenite::{connect_async, tungstenite::client::IntoClientRequest};

    #[test]
    fn origin_policy_allows_extensions_and_localhost_and_blocks_websites() {
        assert!(is_allowed_origin(None));
        assert!(is_allowed_origin(Some("chrome-extension://abcdefghijklmnop")));
        assert!(is_allowed_origin(Some("moz-extension://1234-5678")));
        assert!(is_allowed_origin(Some("http://127.0.0.1:1420")));
        assert!(is_allowed_origin(Some("http://localhost:5173")));
        assert!(!is_allowed_origin(Some("https://evil.example.com")));
        assert!(!is_allowed_origin(Some("https://www.youtube.com")));
    }

    #[test]
    fn cue_lookup_matches_exact_timestamps_and_overlapping_auto_captions() {
        let cues = normalize_cues(vec![
            SyncCue { start: 5.0, end: 8.0, text: "Second line".into(), translated: None },
            SyncCue { start: 1.0, end: 4.5, text: "  First   line ".into(), translated: Some("  Dòng đầu  ".into()) },
            SyncCue { start: 4.0, end: 6.0, text: "Overlap cue".into(), translated: None },
            SyncCue { start: -1.0, end: 1.0, text: "Invalid".into(), translated: None },
        ]);
        assert_eq!(cues.len(), 3);
        assert_eq!(cues[0].text, "First line");
        assert_eq!(cues[0].translated.as_deref(), Some("Dòng đầu"));
        assert_eq!(find_active_cue(&cues, 0.5), None);
        assert_eq!(find_active_cue(&cues, 1.0), Some(0));
        assert_eq!(find_active_cue(&cues, 4.2), Some(1)); // latest overlapping cue wins
        assert_eq!(find_active_cue(&cues, 7.9), Some(2));
        assert_eq!(find_active_cue(&cues, 9.0), None);
    }

    #[test]
    fn translation_array_parser_handles_plain_fenced_and_wrapped_json() {
        assert_eq!(
            parse_translation_array(r#"["Xin chào","Tạm biệt"]"#, 2).unwrap(),
            vec!["Xin chào", "Tạm biệt"]
        );
        assert_eq!(
            parse_translation_array("```json\n[\"Một\",\"Hai\"]\n```", 2).unwrap(),
            vec!["Một", "Hai"]
        );
        assert_eq!(
            parse_translation_array(r#"{"translations":["A","B"]}"#, 2).unwrap(),
            vec!["A", "B"]
        );
        assert!(parse_translation_array(r#"["Only one"]"#, 2).is_err());
    }

    #[tokio::test]
    async fn real_websocket_sync_interpolates_0ms_translates_ahead_caches_and_fallbacks() {
        // 1. Spin up a real local mock OpenAI-compatible HTTP server to verify
        //    look-ahead batch translation AND caching on seek-back!
        let http_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let http_addr = http_listener.local_addr().unwrap();
        let api_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let api_calls_srv = api_calls.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = http_listener.accept().await else {
                    break;
                };
                let calls = api_calls_srv.clone();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 16384];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let body = req.split("\r\n\r\n").nth(1).unwrap_or("{}");
                    let parsed: Value = serde_json::from_str(body).unwrap_or(Value::Null);
                    let user_text = parsed["messages"][1]["content"].as_str().unwrap_or("{}");
                    let user_json: Value = serde_json::from_str(user_text).unwrap_or(Value::Null);
                    let lines: Vec<String> = user_json["translate"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|v| format!("VI: {}", v.as_str().unwrap_or("")))
                        .collect();
                    calls.fetch_add(1, Ordering::SeqCst);
                    let resp_body = json!({
                        "choices": [{ "message": { "content": serde_json::to_string(&lines).unwrap() } }]
                    })
                    .to_string();
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        resp_body.len(),
                        resp_body
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                });
            }
        });

        // 2. Start real VideoSyncHub on ephemeral loopback port.
        let hub = VideoSyncHub::new();
        hub.set_config(VideoSyncConfig {
            enabled: true,
            translate: true,
            translation_mode: "ai".into(),
            target_language: "vi".into(),
            profile_id: Some("mock".into()),
            model: "mock-fast".into(),
            auto_fallback: true,
            provider: "openai-compatible".into(),
            base_url: format!("http://127.0.0.1:{}", http_addr.port()),
            api_key: String::new(),
            ai_available: true,
        });
        let stop = Arc::new(AtomicBool::new(false));
        let events: Arc<Mutex<Vec<SyncEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let events_cb = events.clone();
        let addr = hub
            .start_on(0, stop.clone(), move |ev| {
                events_cb.lock().unwrap().push(ev);
            })
            .await
            .unwrap();

        // 3. Untrusted website origin MUST be rejected with 403.
        let mut evil_req = format!("ws://127.0.0.1:{}", addr.port())
            .into_client_request()
            .unwrap();
        evil_req
            .headers_mut()
            .insert("Origin", "https://evil.example.com".parse().unwrap());
        assert!(connect_async(evil_req).await.is_err());

        // 4. Connect as browser extension.
        let mut ext_req = format!("ws://127.0.0.1:{}", addr.port())
            .into_client_request()
            .unwrap();
        ext_req
            .headers_mut()
            .insert("Origin", "chrome-extension://innote-test-id".parse().unwrap());
        let (mut ws, _) = connect_async(ext_req).await.unwrap();

        ws.send(Message::Text(
            json!({"type":"hello","videoId":"yt123","title":"Demo Video","hasCaptions":true}).to_string(),
        ))
        .await
        .unwrap();
        ws.send(Message::Text(
            json!({
                "type": "tracks",
                "videoId": "yt123",
                "lang": "en",
                "cues": [
                    {"start": 0.0, "end": 1.0, "text": "Hello world"},
                    {"start": 1.0, "end": 2.5, "text": "Zero latency subtitles"}
                ]
            })
            .to_string(),
        ))
        .await
        .unwrap();
        // Play from t=0.1s at 2.0x speed so it naturally crosses t=1.0s in ~450ms via local interpolation!
        ws.send(Message::Text(
            json!({"type":"state","videoId":"yt123","currentTime":0.1,"paused":false,"playbackRate":2.0,"hasCaptions":true}).to_string(),
        ))
        .await
        .unwrap();

        tokio::time::sleep(Duration::from_millis(650)).await;

        let captions: Vec<(String, String, bool)> = events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| match e {
                SyncEvent::Caption { text, translating } => {
                    Some((text.text.clone(), text.original.clone(), *translating))
                }
                _ => None,
            })
            .collect();

        assert!(
            captions.iter().any(|(t, o, tr)| t == "VI: Hello world" && o == "Hello world" && *tr),
            "Expected translated first cue, got: {captions:?}"
        );
        assert!(
            captions.iter().any(|(t, o, tr)| t == "VI: Zero latency subtitles" && o == "Zero latency subtitles" && *tr),
            "Expected 0ms interpolated second cue at 2x speed, got: {captions:?}"
        );

        // 5. Seek back to 0.2s: MUST reuse translation cache (no extra API call!).
        let calls_before = api_calls.load(Ordering::SeqCst);
        assert_eq!(calls_before, 1, "Both cues should translate in a single batch");
        ws.send(Message::Text(
            json!({"type":"state","videoId":"yt123","currentTime":0.2,"paused":true,"playbackRate":1.0,"hasCaptions":true}).to_string(),
        ))
        .await
        .unwrap();
        tokio::time::sleep(Duration::from_millis(120)).await;
        assert_eq!(
            api_calls.load(Ordering::SeqCst),
            calls_before,
            "Seek-back must hit translation cache with 0 API calls"
        );

        // 6. Video with no captions triggers automatic Tier A fallback event!
        ws.send(Message::Text(
            json!({"type":"no_captions","videoId":"yt_nosub","title":"Raw Livestream"}).to_string(),
        ))
        .await
        .unwrap();
        tokio::time::sleep(Duration::from_millis(120)).await;
        assert!(
            events.lock().unwrap().iter().any(|e| matches!(
                e,
                SyncEvent::FallbackRequested { video_id, .. } if video_id == "yt_nosub"
            )),
            "Expected FallbackRequested event for no-caption video"
        );

        stop.store(true, Ordering::Release);
    }

    #[tokio::test]
    async fn silent_gap_clears_stale_caption_and_llm_error_backs_off_cleanly() {
        // Mock LLM that always returns 429 Too Many Requests.
        let http_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let http_addr = http_listener.local_addr().unwrap();
        let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let calls_srv = calls.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = http_listener.accept().await else {
                    break;
                };
                let c = calls_srv.clone();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    let _ = sock.read(&mut buf).await;
                    c.fetch_add(1, Ordering::SeqCst);
                    let resp = "HTTP/1.1 429 Too Many Requests\r\nContent-Length: 4\r\nConnection: close\r\n\r\nrate";
                    let _ = sock.write_all(resp.as_bytes()).await;
                });
            }
        });

        let hub = VideoSyncHub::new();
        hub.set_config(VideoSyncConfig {
            enabled: true,
            translate: true,
            translation_mode: "ai".into(),
            target_language: "vi".into(),
            profile_id: Some("mock".into()),
            model: "mock-fast".into(),
            auto_fallback: true,
            provider: "openai-compatible".into(),
            base_url: format!("http://127.0.0.1:{}", http_addr.port()),
            api_key: String::new(),
            ai_available: true,
        });
        let stop = Arc::new(AtomicBool::new(false));
        let events: Arc<Mutex<Vec<SyncEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let events_cb = events.clone();
        let addr = hub
            .start_on(0, stop.clone(), move |ev| {
                events_cb.lock().unwrap().push(ev);
            })
            .await
            .unwrap();

        let (mut ws, _) = connect_async(format!("ws://127.0.0.1:{}", addr.port()))
            .await
            .unwrap();
        ws.send(Message::Text(
            json!({"type":"hello","videoId":"gap1","title":"Movie","hasCaptions":true}).to_string(),
        ))
        .await
        .unwrap();
        ws.send(Message::Text(
            json!({"type":"tracks","videoId":"gap1","lang":"en","cues":[{"start":0.0,"end":0.5,"text":"Watch out!"}]}).to_string(),
        ))
        .await
        .unwrap();
        ws.send(Message::Text(
            json!({"type":"state","videoId":"gap1","currentTime":0.2,"paused":true,"playbackRate":1.0,"hasCaptions":true}).to_string(),
        ))
        .await
        .unwrap();
        tokio::time::sleep(Duration::from_millis(250)).await;

        // Even with 429 error, original subtitle MUST still appear immediately AND API must only be hit ONCE (backoff active!).
        assert_eq!(calls.load(Ordering::SeqCst), 1, "Backoff must prevent spamming failing LLM");
        let caps_before: Vec<String> = events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| match e {
                SyncEvent::Caption { text, .. } => Some(text.text.clone()),
                _ => None,
            })
            .collect();
        assert!(caps_before.contains(&"Watch out!".to_string()));

        // Move playhead into silent gap at t=2.0s -> stale subtitle MUST clear!
        ws.send(Message::Text(
            json!({"type":"state","videoId":"gap1","currentTime":2.0,"paused":true,"playbackRate":1.0,"hasCaptions":true}).to_string(),
        ))
        .await
        .unwrap();
        tokio::time::sleep(Duration::from_millis(120)).await;
        let caps_after: Vec<String> = events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| match e {
                SyncEvent::Caption { text, .. } => Some(text.text.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(
            caps_after.last().map(String::as_str),
            Some(""),
            "Stale subtitle must clear during silent scene gaps"
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1, "Backoff must still hold on subsequent ticks");
        stop.store(true, Ordering::Release);
    }

    #[tokio::test]
    async fn free_youtube_pretranslated_cues_and_extension_config_switching_work_0ms() {
        let hub = VideoSyncHub::new();
        let stop = Arc::new(AtomicBool::new(false));
        let events: Arc<Mutex<Vec<SyncEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let events_cb = events.clone();
        let addr = hub
            .start_on(0, stop.clone(), move |ev| {
                events_cb.lock().unwrap().push(ev);
            })
            .await
            .unwrap();

        let (mut ws, _) = connect_async(format!("ws://127.0.0.1:{}", addr.port()))
            .await
            .unwrap();
        // Default mode is "free": pre-translated cues emit bilingual immediately (0 API calls!).
        ws.send(Message::Text(
            json!({"type":"hello","videoId":"ytfree","title":"Free Sub Demo","hasCaptions":true}).to_string(),
        ))
        .await
        .unwrap();
        ws.send(Message::Text(
            json!({
                "type":"tracks","videoId":"ytfree","lang":"en",
                "cues":[{"start":0.0,"end":2.0,"text":"Hello friend","translated":"Xin chào bạn"}]
            })
            .to_string(),
        ))
        .await
        .unwrap();
        ws.send(Message::Text(
            json!({"type":"state","videoId":"ytfree","currentTime":0.5,"paused":true,"playbackRate":1.0,"hasCaptions":true}).to_string(),
        ))
        .await
        .unwrap();
        tokio::time::sleep(Duration::from_millis(120)).await;
        let first_caps: Vec<(String, String, bool)> = events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| match e {
                SyncEvent::Caption { text, translating } => {
                    Some((text.text.clone(), text.original.clone(), *translating))
                }
                _ => None,
            })
            .collect();
        assert!(
            first_caps.iter().any(|(t, o, tr)| t == "Xin chào bạn" && o == "Hello friend" && *tr),
            "Free pre-translated cue should emit bilingual immediately: {first_caps:?}"
        );

        // User switches mode to "off" (original only) right from extension popup!
        ws.send(Message::Text(
            json!({"type":"config","translationMode":"off","targetLanguage":"vi"}).to_string(),
        ))
        .await
        .unwrap();
        tokio::time::sleep(Duration::from_millis(120)).await;
        let after_off = events
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find_map(|e| match e {
                SyncEvent::Caption { text, translating } => {
                    Some((text.text.clone(), text.original.clone(), *translating))
                }
                _ => None,
            });
        assert_eq!(
            after_off,
            Some(("Hello friend".into(), String::new(), false)),
            "Switching extension to mode=off must show original only"
        );
        stop.store(true, Ordering::Release);
    }
}
