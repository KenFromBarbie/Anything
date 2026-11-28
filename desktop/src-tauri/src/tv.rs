//! The TV in the CEO's office: the owner's own browser, in a TV on screen
//! (YouTube, anything), with tabs. Each tab is a child webview of the main
//! window, placed over the TV's screen; only the open tab is shown. Separate
//! from the agents' Browser.

use serde_json::json;
use tauri::webview::{PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl};

const EVENT: &str = "tv";

fn label(id: &str) -> Result<String, String> {
    if id.is_empty() || id.len() > 40 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("bad tab id".into());
    }
    Ok(format!("tv-{id}"))
}

fn web_url(url: &str) -> Result<tauri::Url, String> {
    let parsed: tauri::Url = url.trim().parse().map_err(|_| format!("not an address: {url}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        other => Err(format!("the TV only opens http(s) pages, not {other}:")),
    }
}

/// Open a tab (hidden until placed) at `url`.
#[tauri::command]
pub async fn tv_tab_open(app: AppHandle, id: String, url: String) -> Result<(), String> {
    let label = label(&id)?;
    let url = web_url(&url)?;
    if let Some(webview) = app.get_webview(&label) {
        return webview.navigate(url).map_err(|e| e.to_string());
    }
    let window = app.get_window("main").ok_or("main window not found")?;
    let events = app.clone();
    let tab = id.clone();
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(url)).on_page_load(move |webview, payload| {
        if matches!(payload.event(), PageLoadEvent::Finished) {
            let url = payload.url().to_string();
            let events = events.clone();
            let tab = tab.clone();
            // The page's title, for the tab.
            let _ = webview.eval_with_callback("document.title", move |title| {
                let title = serde_json::from_str::<String>(&title).unwrap_or_default();
                let _ = events.emit(EVENT, json!({ "id": tab, "url": url, "title": title }));
            });
        }
    });
    let webview = window
        .add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(800.0, 450.0))
        .map_err(|e| format!("could not open the TV: {e}"))?;
    webview.hide().map_err(|e| e.to_string())?;
    Ok(())
}

/// Show a tab over the TV's screen (logical pixels in the main window), or
/// hide it.
#[tauri::command]
pub async fn tv_tab_place(app: AppHandle, id: String, x: f64, y: f64, width: f64, height: f64, visible: bool) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label(&id)?) else { return Ok(()) };
    if visible {
        webview.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        webview.set_size(LogicalSize::new(width.max(1.0), height.max(1.0))).map_err(|e| e.to_string())?;
        webview.show().map_err(|e| e.to_string())?;
    } else {
        webview.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Go to an address in a tab.
#[tauri::command]
pub async fn tv_tab_navigate(app: AppHandle, id: String, url: String) -> Result<(), String> {
    let webview = app.get_webview(&label(&id)?).ok_or("no such tab")?;
    webview.navigate(web_url(&url)?).map_err(|e| e.to_string())
}

/// Back, forward or reload.
#[tauri::command]
pub async fn tv_tab_go(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let webview = app.get_webview(&label(&id)?).ok_or("no such tab")?;
    match action.as_str() {
        "back" => webview.eval("history.back()"),
        "forward" => webview.eval("history.forward()"),
        "reload" => webview.reload(),
        other => return Err(format!("unknown action: {other}")),
    }
    .map_err(|e| e.to_string())
}

/// Close a tab.
#[tauri::command]
pub async fn tv_tab_close(app: AppHandle, id: String) -> Result<(), String> {
    if let Some(webview) = app.get_webview(&label(&id)?) {
        webview.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}
