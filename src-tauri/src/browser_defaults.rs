use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{Manager, Url};
use tauri_plugin_opener::OpenerExt;

fn same_origin(url: &Url, app_origin: &Url) -> bool {
    url.scheme() == app_origin.scheme()
        && url.host_str() == app_origin.host_str()
        && url.port_or_known_default() == app_origin.port_or_known_default()
}

fn allows_startup_navigation(url: &Url, app_origin: &Url, loaded: bool) -> bool {
    !loaded
        && same_origin(url, app_origin)
        && (url.path() == app_origin.path()
            || (matches!(url.path(), "" | "/") && matches!(app_origin.path(), "" | "/"))
            || url.path() == "/index.html")
}

fn apply_main_window_zoom(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "windows")]
    if window.label() == "main" {
        crate::window_chrome::apply_mac_layout(window);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = window;
}

/// macOS 11–15 center the title of a plain titlebar; a compact unified toolbar moves it
/// beside the window controls at the cost of 10pt height. macOS 26 already draws it
/// there without a toolbar, where adding one would only cost height.
#[cfg(target_os = "macos")]
fn left_align_main_title(window: &tauri::WebviewWindow) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSToolbar, NSWindow, NSWindowToolbarStyle};
    use objc2_foundation::{NSOperatingSystemVersion, NSProcessInfo};

    let tahoe = NSOperatingSystemVersion {
        majorVersion: 26,
        minorVersion: 0,
        patchVersion: 0,
    };
    if NSProcessInfo::processInfo().isOperatingSystemAtLeastVersion(tahoe) {
        return;
    }
    let Some(mtm) = MainThreadMarker::new() else {
        eprintln!("[browser-defaults] Titlebar setup skipped: not on the main thread");
        return;
    };
    let ns_window = match window.ns_window() {
        Ok(pointer) => pointer.cast::<NSWindow>(),
        Err(error) => {
            eprintln!("[browser-defaults] Titlebar setup skipped: {error}");
            return;
        }
    };
    // SAFETY: Tauri owns this live NSWindow, and we are on its main thread.
    let ns_window = unsafe { &*ns_window };
    ns_window.setToolbar(Some(&NSToolbar::new(mtm)));
    ns_window.setToolbarStyle(NSWindowToolbarStyle::UnifiedCompact);
}

fn open_external<R: tauri::Runtime>(app: &tauri::AppHandle<R>, url: &Url, app_origin: &Url) {
    if matches!(url.scheme(), "http" | "https") && !same_origin(url, app_origin) {
        if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
            eprintln!("[browser-defaults] Could not open external link: {error}");
        }
    }
}

pub fn create_main_window(app: &tauri::App) -> tauri::Result<()> {
    create_window(app.handle(), &app.config().app.windows[0])
}

pub(crate) fn create_window(
    app: &tauri::AppHandle,
    config: &tauri::utils::config::WindowConfig,
) -> tauri::Result<()> {
    let bundled_origin = if cfg!(target_os = "windows") {
        "http://tauri.localhost/"
    } else {
        "tauri://localhost/"
    };
    let mut app_origin = if cfg!(dev) {
        app.config().build.dev_url.clone()
    } else {
        None
    }
    .unwrap_or_else(|| Url::parse(bundled_origin).expect("valid bundled app origin"));
    if config.label == "roast-monitor" {
        app_origin.set_path("/roast-monitor.html");
    }
    let navigation_origin = app_origin.clone();
    let page_origin = app_origin.clone();
    let navigation_app = app.clone();
    let new_window_app = app.clone();
    let loaded = Arc::new(AtomicBool::new(false));
    let navigation_loaded = loaded.clone();

    let builder = tauri::WebviewWindowBuilder::from_config(app, config)?
        .devtools(cfg!(debug_assertions))
        .on_download(|_, _| true);

    #[cfg(target_os = "windows")]
    let builder = if config.label == "roast-monitor" {
        builder.additional_browser_args(crate::webview_environment::roast_monitor_additional_browser_args())
    } else {
        builder
    };

    let window = builder
        .on_navigation(move |url| {
            // Only the configured startup document may load; SPA view changes do not navigate.
            if allows_startup_navigation(
                url,
                &navigation_origin,
                navigation_loaded.load(Ordering::SeqCst),
            ) {
                return true;
            }
            open_external(&navigation_app, url, &navigation_origin);
            false
        })
        .on_page_load(move |webview_window, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished
                && allows_startup_navigation(payload.url(), &page_origin, false)
            {
                loaded.store(true, Ordering::SeqCst);
                // WebView2 restores a saved zoom after navigation. Re-apply after load.
                apply_main_window_zoom(&webview_window);
            }
        })
        .on_new_window(move |url, _| {
            open_external(&new_window_app, &url, &app_origin);
            tauri::webview::NewWindowResponse::Deny
        })
        .build()?;
    if config.label == "main" {
        #[cfg(target_os = "macos")]
        left_align_main_title(&window);
        let app = app.clone();
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(monitor) = app.get_webview_window("roast-monitor") {
                    let _ = monitor.destroy();
                }
            }
        });
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn configure_quit_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};

    let menu = Menu::default(app.handle())?;
    let menus = menu.items()?;
    let application_menu = menus
        .first()
        .and_then(|item| item.as_submenu())
        .ok_or_else(|| std::io::Error::other("Default application menu is missing"))?;
    let items = application_menu.items()?;
    // Native Quit calls Cocoa terminate: directly, bypassing ExitRequested and the close guard.
    let native_quit = items
        .last()
        .and_then(|item| item.as_predefined_menuitem())
        .ok_or_else(|| std::io::Error::other("Default application Quit item is missing"))?;
    let quit = MenuItem::with_id(
        app,
        "guarded-quit",
        native_quit.text()?,
        true,
        Some("CmdOrCtrl+Q"),
    )?;
    application_menu.remove(native_quit)?;
    application_menu.append(&quit)?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        if event.id() != "guarded-quit" {
            return;
        }
        crate::roast_monitor::request_main_close(app);
    });
    Ok(())
}

pub fn init<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    let builder = tauri::plugin::Builder::new("browser-defaults")
        .js_init_script(include_str!("browser_defaults.js"));

    #[cfg(target_os = "windows")]
    let builder = builder.on_webview_ready(|webview| {
        let app = webview.app_handle().clone();
        let label = webview.label().to_owned();
        if let Err(error) = webview.with_webview(move |platform| {
            // SAFETY: with_webview runs on the UI thread that owns these COM interfaces.
            if let Err(error) = unsafe { watch_process(platform.controller(), app, label) } {
                eprintln!("[browser-defaults] Could not watch the webview process: {error}");
            }
            // SAFETY: as above.
            if let Err(error) = unsafe { configure_windows(platform.controller()) } {
                eprintln!("[browser-defaults] Could not block native browser actions: {error}");
            }
        }) {
            eprintln!("[browser-defaults] Could not access the native webview: {error}");
        }
    });

    builder.build()
}

#[cfg(target_os = "windows")]
unsafe fn watch_process<R: tauri::Runtime>(
    controller: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    app: tauri::AppHandle<R>,
    label: String,
) -> windows::core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::ProcessFailedEventHandler;
    use windows::core::Interface;

    let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
        args.ProcessFailedKind(&mut kind)?;
        let mut reason = COREWEBVIEW2_PROCESS_FAILED_REASON::default();
        let mut exit_code = None;
        // Older runtimes have only the kind.
        if let Ok(details) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
            // A failed detail must not hide the exit itself.
            let _ = details.Reason(&mut reason);
            let mut code = 0;
            exit_code = details.ExitCode(&mut code).is_ok().then_some(code);
        }
        let reason = match reason {
            COREWEBVIEW2_PROCESS_FAILED_REASON_UNRESPONSIVE => "unresponsive",
            COREWEBVIEW2_PROCESS_FAILED_REASON_TERMINATED => "terminated",
            COREWEBVIEW2_PROCESS_FAILED_REASON_CRASHED => "crashed",
            COREWEBVIEW2_PROCESS_FAILED_REASON_LAUNCH_FAILED => "launch_failed",
            COREWEBVIEW2_PROCESS_FAILED_REASON_OUT_OF_MEMORY => "out_of_memory",
            _ => "unexpected",
        };
        match kind {
            COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => {
                crate::webview_exit::exited(&app, &label, "browser", reason, exit_code)
            }
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => {
                crate::webview_exit::exited(&app, &label, "render", reason, exit_code)
            }
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE => {
                crate::webview_exit::note(&label, "render_unresponsive", reason)
            }
            COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED => {
                crate::webview_exit::note(&label, "gpu", reason)
            }
            _ => crate::webview_exit::note(&label, "helper", reason),
        }
        Ok(())
    }));
    let mut token = 0;
    controller
        .CoreWebView2()?
        .add_ProcessFailed(&handler, &mut token)
}

#[cfg(target_os = "windows")]
unsafe fn configure_windows(
    controller: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
) -> windows::core::Result<()> {
    use webview2_com::AcceleratorKeyPressedEventHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2AcceleratorKeyPressedEventArgs2;
    use windows::core::Interface;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetKeyState, VK_BROWSER_BACK, VK_BROWSER_FORWARD, VK_BROWSER_REFRESH, VK_CONTROL, VK_F12,
        VK_F5, VK_LEFT, VK_MENU, VK_RIGHT, VK_SHIFT,
    };

    let settings = controller.CoreWebView2()?.Settings()?;
    // Ctrl+wheel zoom is saved in the WebView2 profile and comes back at 200%.
    settings.SetIsZoomControlEnabled(false)?;
    settings.SetAreDefaultContextMenusEnabled(false)?;
    controller
        .CoreWebView2()?
        .Settings()?
        .SetAreDevToolsEnabled(cfg!(debug_assertions))?;

    // WebView2 can handle print/reload before DOM keydown, so block native accelerators too.
    let handler = AcceleratorKeyPressedEventHandler::create(Box::new(|_, args| {
        if let Some(args) = args {
            let mut key = 0;
            args.VirtualKey(&mut key)?;
            if key == u32::from(VK_F5.0)
                || key == u32::from(VK_BROWSER_REFRESH.0)
                || key == u32::from(VK_BROWSER_BACK.0)
                || key == u32::from(VK_BROWSER_FORWARD.0)
                || key == u32::from(VK_F12.0)
                || ((key == u32::from(VK_LEFT.0) || key == u32::from(VK_RIGHT.0))
                    && GetKeyState(i32::from(VK_MENU.0)) < 0)
                || ((key == u32::from(b'I') || key == u32::from(b'J') || key == u32::from(b'C'))
                    && GetKeyState(i32::from(VK_CONTROL.0)) < 0
                    && GetKeyState(i32::from(VK_SHIFT.0)) < 0)
                || ((key == u32::from(b'P') || key == u32::from(b'R'))
                    && GetKeyState(i32::from(VK_CONTROL.0)) < 0
                    && GetKeyState(i32::from(VK_MENU.0)) >= 0)
            {
                if let Ok(browser_key) = args.cast::<ICoreWebView2AcceleratorKeyPressedEventArgs2>()
                {
                    // Keep app bindings while suppressing the browser action.
                    browser_key.SetIsBrowserAcceleratorKeyEnabled(false)?;
                } else {
                    args.SetHandled(true)?;
                }
            }
        }
        Ok(())
    }));
    let mut token = 0;
    controller.add_AcceleratorKeyPressed(&handler, &mut token)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn treats_empty_and_root_bundled_paths_as_the_same_startup_document() {
        let empty = Url::parse("tauri://localhost").unwrap();
        let root = Url::parse("tauri://localhost/").unwrap();
        assert!(allows_startup_navigation(&empty, &root, false));
        assert!(allows_startup_navigation(&root, &empty, false));
        assert!(!allows_startup_navigation(&empty, &root, true));
        assert!(!allows_startup_navigation(&root, &empty, true));
    }

    #[test]
    fn permits_only_the_initial_app_document() {
        for origin in [
            "tauri://localhost/",
            "http://tauri.localhost/",
            "https://tauri.localhost/",
            "http://localhost:1420/",
        ] {
            let origin = Url::parse(origin).unwrap();
            assert!(allows_startup_navigation(&origin, &origin, false));
            assert!(allows_startup_navigation(
                &origin.join("index.html").unwrap(),
                &origin,
                false
            ));
            assert!(!allows_startup_navigation(&origin, &origin, true));
            for other in [
                "about:blank",
                "https://example.com/",
                "file:///tmp/profile.html",
                "http://localhost:9999/",
                "http://localhost:1437/",
            ] {
                assert!(!allows_startup_navigation(
                    &Url::parse(other).unwrap(),
                    &origin,
                    false
                ));
            }
            assert!(!allows_startup_navigation(
                &origin.join("other.html").unwrap(),
                &origin,
                false
            ));
        }
    }

    #[test]
    fn monitor_document_keeps_the_same_navigation_boundary() {
        let origin = Url::parse("tauri://localhost/roast-monitor.html").unwrap();
        assert!(allows_startup_navigation(&origin, &origin, false));
        assert!(!allows_startup_navigation(&origin, &origin, true));
        for url in [
            "https://example.com/roast-monitor.html",
            "tauri://localhost/other.html",
        ] {
            assert!(!allows_startup_navigation(
                &Url::parse(url).unwrap(),
                &origin,
                false
            ));
        }
    }
}
