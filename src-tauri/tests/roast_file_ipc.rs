#[path = "../src/roast_file.rs"]
mod roast_file;

use roast_file::replace_roast_file;
use serde_json::json;

// An invalid name keeps the main-window call off the real app data directory.
#[test]
fn native_ipc_allows_roast_file_replace_only_from_main() {
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![replace_roast_file])
        .build(tauri::generate_context!())
        .unwrap();
    for label in ["main", "roast-monitor"] {
        let window = tauri::WebviewWindowBuilder::new(&app, label, Default::default())
            .build()
            .unwrap();
        let error = tauri::test::get_ipc_response(
            &window,
            tauri::webview::InvokeRequest {
                cmd: "replace_roast_file".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: if cfg!(windows) {
                    "http://tauri.localhost"
                } else {
                    "tauri://localhost"
                }
                .parse()
                .unwrap(),
                body: tauri::ipc::InvokeBody::Json(json!({
                    "name": "../settings.json",
                    "contents": "x"
                })),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        )
        .unwrap_err()
        .to_string();
        let validated = error.contains("invalid roast file name");
        if label == "main" {
            assert!(validated, "main must reach the command: {error}");
        } else {
            assert!(
                !validated,
                "monitor must be denied before the command runs: {error}"
            );
        }
    }
}
