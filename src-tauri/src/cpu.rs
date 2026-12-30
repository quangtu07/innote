//! Automatic weak-PC CPU budgeting: zero user switches, always-on protection
//! so Innote stays smooth alongside Chrome, YouTube, Zoom or Meet.
use std::process::Command;

/// Logical CPU count detected on this machine (fallback 4 if unavailable).
pub fn logical_cores() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
}

/// Thread cap for live streaming ASR/captions: leaves at least half the CPU
/// free for video decoding, browser playback, and meeting apps.
pub fn live_threads_for(cores: usize) -> usize {
    match cores {
        0..=4 => 1,
        5..=8 => 2,
        n => (n / 2).min(4),
    }
}

/// Thread cap for background post-processing (diarization, correction): never
/// saturates weak CPUs.
pub fn background_threads_for(cores: usize) -> usize {
    if cores <= 4 {
        1
    } else {
        2
    }
}

pub fn live_threads() -> usize {
    live_threads_for(logical_cores())
}

pub fn background_threads() -> usize {
    background_threads_for(logical_cores())
}

/// Apply conservative BLAS/OpenMP/ONNX thread caps and Windows process creation
/// flags to a child worker. Background workers also run at BELOW_NORMAL priority.
pub fn configure_worker(command: &mut Command, background: bool) {
    let threads = if background {
        background_threads()
    } else {
        live_threads()
    };
    let value = threads.to_string();
    command
        .env("OMP_NUM_THREADS", &value)
        .env("OPENBLAS_NUM_THREADS", &value)
        .env("MKL_NUM_THREADS", &value)
        .env("ORT_INTRA_OP_NUM_THREADS", &value)
        .env("ORT_INTER_OP_NUM_THREADS", "1");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW (0x08000000) | optional BELOW_NORMAL_PRIORITY_CLASS (0x00004000)
        let flags = if background {
            0x0800_0000 | 0x0000_4000
        } else {
            0x0800_0000
        };
        command.creation_flags(flags);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thread_budgets_protect_weak_pcs_and_scale_conservatively() {
        assert_eq!(live_threads_for(1), 1);
        assert_eq!(live_threads_for(2), 1);
        assert_eq!(live_threads_for(4), 1);
        assert_eq!(live_threads_for(6), 2);
        assert_eq!(live_threads_for(8), 2);
        assert_eq!(live_threads_for(12), 4);
        assert_eq!(live_threads_for(16), 4);

        assert_eq!(background_threads_for(2), 1);
        assert_eq!(background_threads_for(4), 1);
        assert_eq!(background_threads_for(8), 2);
        assert_eq!(background_threads_for(16), 2);
    }
}
