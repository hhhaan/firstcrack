use tauri::{AppHandle, Manager, WindowEvent};

/// Restores the main window from minimized or hidden and gives it focus.
pub fn focus_main(app: &AppHandle) {
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    if let Err(error) = main
        .show()
        .and_then(|()| main.unminimize())
        .and_then(|()| main.set_focus())
    {
        eprintln!("[main-window] Could not restore the main window: {error}");
    }
}

/// Shows the main window, then closes it through its close confirmation.
#[cfg(target_os = "macos")]
pub fn request_main_close(app: &AppHandle) {
    let Some(main) = app.get_webview_window("main") else {
        app.exit(0);
        return;
    };
    focus_main(app);
    if let Err(error) = main.close() {
        eprintln!("[close] Could not request main window close: {error}");
    }
}

/// The page's close guard answers a close request. A dead page never will, so close without it.
pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if window.label() == "main"
        && matches!(event, WindowEvent::CloseRequested { .. })
        && crate::stall_watch::webview_gone()
    {
        if let Err(error) = window.destroy() {
            eprintln!("[main-window] Could not close the window of a dead page: {error}");
        }
    }
}
