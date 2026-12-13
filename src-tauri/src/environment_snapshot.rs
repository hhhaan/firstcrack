//! Native half of the daily environment report (`reportEnvironmentDaily` in the webview).
//! The webview cannot see the real WebView engine version, the monitors, or macOS text
//! rendering defaults, so this command hands them over. No user-identifying values.

use std::sync::OnceLock;

use serde_json::{json, Value};

/// WebKit build on macOS (e.g. `20621.3.11.11.3`), WebView2 version on Windows.
/// Read once: the engine cannot change while the app runs.
pub(crate) fn webview_version() -> &'static str {
    static VERSION: OnceLock<String> = OnceLock::new();
    VERSION.get_or_init(|| tauri::webview_version().unwrap_or_else(|_| "unknown".to_owned()))
}

/// macOS `AppleFontSmoothing` from the global domain. `None` = not set (system default).
#[cfg(target_os = "macos")]
fn font_smoothing() -> Option<isize> {
    use objc2_foundation::{ns_string, NSUserDefaults};

    let defaults = NSUserDefaults::standardUserDefaults();
    let key = ns_string!("AppleFontSmoothing");
    defaults
        .objectForKey(key)
        .map(|_| defaults.integerForKey(key))
}

#[cfg(not(target_os = "macos"))]
fn font_smoothing() -> Option<isize> {
    None
}

#[tauri::command]
pub(crate) fn environment_snapshot(app: tauri::AppHandle) -> Value {
    let monitors = app
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|monitor| {
            let size = monitor.size();
            json!({
                "name": monitor.name(),
                "width": size.width,
                "height": size.height,
                "scale": monitor.scale_factor(),
            })
        })
        .collect::<Vec<_>>();
    json!({
        "webview_version": webview_version(),
        "font_smoothing": font_smoothing(),
        "monitors": monitors,
    })
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn reads_the_installed_webkit_build() {
        let version = super::webview_version();
        assert!(
            version
                .split('.')
                .next()
                .is_some_and(|major| major.parse::<u32>().is_ok()),
            "{version}"
        );
        println!(
            "webkit={version} font_smoothing={:?}",
            super::font_smoothing()
        );
    }
}
