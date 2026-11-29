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
            // The page's title, for the tab: now, and again in a moment (pages
            // like YouTube set it after they load).
            let ask = move |webview: &tauri::Webview, events: AppHandle, tab: String, url: String| {
                let _ = webview.eval_with_callback("document.title", move |title| {
                    let title = serde_json::from_str::<String>(&title).unwrap_or_default();
                    let _ = events.emit(EVENT, json!({ "id": tab, "url": url, "title": title }));
                });
            };
            ask(&webview, events.clone(), tab.clone(), url.clone());
            let later = webview.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(1500));
                ask(&later, events, tab, url);
            });
        }
    });
    // Links that open a new window (target=_blank, window.open) become a new
    // Browser tab on the TV; ad pop-ups are dropped.
    let opener = app.clone();
    let from = id.clone();
    let builder = builder
        .initialization_script(AD_SCRIPT)
        .on_new_window(move |url, _features| {
            if !is_ad(url.as_str()) {
                let _ = opener.emit("tv-new-tab", json!({ "from": from, "url": url.as_str() }));
            }
            tauri::webview::NewWindowResponse::Deny
        });
    let webview = window
        .add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(800.0, 450.0))
        .map_err(|e| format!("could not open the TV: {e}"))?;
    #[cfg(target_os = "windows")]
    let _ = webview.with_webview(|p| block_ads(&p));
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
        // Turned off: nothing keeps playing out of sight.
        "pause" => webview.eval("document.querySelectorAll('video,audio').forEach(function(m){m.pause()})"),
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

/// Close every TV page: when the TV starts (pages a previous copy of the page
/// left behind, e.g. across a reload) and when it goes away.
#[tauri::command]
pub async fn tv_close_all(app: AppHandle) -> Result<(), String> {
    for (label, webview) in app.webviews() {
        if label.starts_with("tv-") {
            let _ = webview.close();
        }
    }
    Ok(())
}

// ─── The ad blocker ─────────────────────────────────────────────────────────

/// Ad and tracking servers: requests to them (or their subdomains) are
/// answered with a refusal before they leave the machine.
const AD_HOSTS: &[&str] = &[
    "doubleclick.net", "googlesyndication.com", "googleadservices.com", "adservice.google.com",
    "google-analytics.com", "googletagmanager.com", "googletagservices.com", "imasdk.googleapis.com",
    "pagead2.googlesyndication.com", "ads.youtube.com", "adnxs.com", "adsrvr.org", "amazon-adsystem.com",
    "criteo.com", "criteo.net", "taboola.com", "outbrain.com", "scorecardresearch.com", "quantserve.com",
    "moatads.com", "rubiconproject.com", "pubmatic.com", "openx.net", "casalemedia.com", "advertising.com",
    "adform.net", "smartadserver.com", "teads.tv", "yieldmo.com", "zedo.com", "hotjar.com", "facebook.net",
];

fn is_ad(url: &str) -> bool {
    let Ok(parsed) = url.parse::<tauri::Url>() else { return false };
    let Some(host) = parsed.host_str() else { return false };
    let path = parsed.path();
    // YouTube's ad beacons and ad requests share its own hosts.
    if host.ends_with("youtube.com") && (path.starts_with("/pagead/") || path.starts_with("/api/stats/ads") || path.starts_with("/ptracking")) {
        return true;
    }
    AD_HOSTS.iter().any(|ad| host == *ad || host.ends_with(&format!(".{ad}")))
}

/// YouTube serves its video ads from the same servers as the videos, so in
/// the page: hide ad slots, and skip (or fast-forward, muted) any ad that
/// starts playing.
const AD_SCRIPT: &str = r#"(function () {
  if (window.__tvAdblock) return; window.__tvAdblock = true;
  // A link that would open a new window opens here instead (the TV's Back
  // returns): link lists like TBCPL also fire an ad pop-up on the same click,
  // which is blocked, and the real link was lost with it. Capture phase, so
  // the page's own click handlers (the pop-under ones) never see the click.
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var target = (a.getAttribute('target') || '').toLowerCase();
    if (target !== '_blank' && target !== '_new') return;
    if (!/^https?:/i.test(a.href)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    location.href = a.href;
  }, true);
  var css = 'ytd-ad-slot-renderer,ytd-in-feed-ad-layout-renderer,ytd-promoted-sparkles-web-renderer,ytd-display-ad-renderer,ytd-banner-promo-renderer,ytd-statement-banner-renderer,ytd-companion-slot-renderer,ytd-action-companion-ad-renderer,ytd-player-legacy-desktop-watch-ads-renderer,#player-ads,#masthead-ad,.ytp-ad-overlay-container,.ytp-ad-message-container,ytd-search-pyv-renderer,ytd-reel-video-renderer:has(.ytd-ad-slot-renderer),ins.adsbygoogle,[id^="google_ads_"],[class*="ad-banner"]{display:none!important}';
  function addCss(){ if (!document.head) return setTimeout(addCss, 50); var s=document.createElement('style'); s.textContent=css; document.head.appendChild(s); }
  addCss();
  setInterval(function () {
    var player = document.querySelector('.html5-video-player.ad-showing, .html5-video-player.ad-interrupting');
    var video = document.querySelector('video');
    if (player && video) {
      video.muted = true;
      if (isFinite(video.duration) && video.duration > 0) video.currentTime = video.duration;
      video.playbackRate = 16;
    } else if (video && video.playbackRate === 16) { video.playbackRate = 1; video.muted = false; }
    var skip = document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, button[id^="skip-button"]');
    if (skip) skip.click();
  }, 300);
})();"#;

#[cfg(target_os = "windows")]
fn block_ads(platform: &tauri::webview::PlatformWebview) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2WebResourceRequestedEventArgs, ICoreWebView2_2, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
    };
    use webview2_com::WebResourceRequestedEventHandler;
    use windows_core::{Interface, PWSTR};
    unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let _ = core.AddWebResourceRequestedFilter(windows_core::w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
        let handler = WebResourceRequestedEventHandler::create(Box::new(
            |sender: Option<ICoreWebView2>, args: Option<ICoreWebView2WebResourceRequestedEventArgs>| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let request = args.Request()?;
                let mut uri = PWSTR::null();
                request.Uri(&mut uri)?;
                let uri = webview2_com::take_pwstr(uri);
                if is_ad(&uri) {
                    let env = sender.cast::<ICoreWebView2_2>()?.Environment()?;
                    let response = env.CreateWebResourceResponse(
                        None::<&windows::Win32::System::Com::IStream>,
                        403,
                        windows_core::w!("Blocked"),
                        windows_core::w!(""),
                    )?;
                    args.SetResponse(&response)?;
                }
                Ok(())
            },
        ));
        let mut token = 0i64;
        let _ = core.add_WebResourceRequested(&handler, &mut token);
    }
}
