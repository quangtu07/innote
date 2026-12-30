//! A single caption window for the lifetime of the app. Native close is async:
//! destroying and immediately reusing its label can leave an orphan HWND.
//! Serialize callers in Rust (including callers outside the main renderer),
//! and hide/reuse the window until the application itself exits.
use anyhow::Result;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

static GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub async fn show(app: tauri::AppHandle) -> Result<()> {
    let _guard = GATE.lock().await;
    let window = if let Some(window) = app.get_webview_window("caption") {
        window
    } else {
        // build.dev_url remains present in production configuration. Only debug
        // builds may load Vite; installed captions must use bundled assets.
        let url = if let Some(dev_url) = app.config().build.dev_url.as_ref().filter(|_| cfg!(debug_assertions)) {
            WebviewUrl::External(tauri::Url::parse(&format!(
                "{}/caption.html",
                dev_url.as_str().trim_end_matches('/')
            ))?)
        } else {
            WebviewUrl::App("caption.html".into())
        };
        let w = WebviewWindowBuilder::new(&app, "caption", url)
            .title("Innote — Phụ đề")
            .inner_size(640.0, 130.0)
            .min_inner_size(180.0, 90.0)
            .always_on_top(true)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .skip_taskbar(true)
            .resizable(true)
            .visible(false)
            .build()?;
        // Place fresh caption overlay neatly at bottom-center of the primary
        // monitor (like movie/YouTube subtitles) so it never clips off-screen.
        if let Ok(Some(monitor)) = w.primary_monitor() {
            let size = monitor.size();
            let pos = monitor.position();
            let scale = monitor.scale_factor();
            let win_w = (640.0 * scale).round() as i32;
            let win_h = (130.0 * scale).round() as i32;
            let x = pos.x + ((size.width as i32 - win_w) / 2).max(16);
            let y = pos.y + (size.height as i32 - win_h - (72.0 * scale).round() as i32).max(16);
            let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        }
        w
    };
    // Clamp saved position inside primary monitor bounds so the overlay never sits off-screen.
    if let (Ok(Some(monitor)), Ok(pos), Ok(size)) = (
        window.primary_monitor(),
        window.outer_position(),
        window.outer_size(),
    ) {
        let mpos = monitor.position();
        let msize = monitor.size();
        let max_x = mpos.x + (msize.width as i32 - size.width as i32).max(0);
        let max_y = mpos.y + (msize.height as i32 - size.height as i32).max(0);
        let clamped_x = pos.x.clamp(mpos.x, max_x);
        let clamped_y = pos.y.clamp(mpos.y, max_y);
        if clamped_x != pos.x || clamped_y != pos.y {
            let _ = window.set_position(tauri::PhysicalPosition::new(clamped_x, clamped_y));
        }
    }
    window.show()?;
    window.set_focus()?;
    app.emit("caption-window-visibility", true)?;
    Ok(())
}

pub async fn hide(app: tauri::AppHandle) -> Result<()> {
    let _guard = GATE.lock().await;
    if let Some(window) = app.get_webview_window("caption") {
        window.hide()?;
    }
    app.emit("caption-window-visibility", false)?;
    Ok(())
}

pub fn hide_later(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if hide(app.clone()).await.is_err() {
            let _ = app.emit("caption-layout-error", ());
        }
    });
}
