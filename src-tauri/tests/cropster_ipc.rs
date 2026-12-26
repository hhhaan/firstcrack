#[path = "../src/cropster_workbook.rs"]
mod cropster_workbook;

use cropster_workbook::decode_cropster_workbook;
use serde_json::{json, Value};

#[test]
fn native_ipc_allows_workbook_decode_only_from_main() {
    let mut files = vec![(
        "synthetic.xls".to_string(),
        include_bytes!("fixtures/cropster/synthetic.xls").to_vec(),
    )];
    if let Ok(root) = std::env::var("CROPSTER_VALIDATION_DIR") {
        for entry in std::fs::read_dir(std::path::Path::new(&root).join("samples")).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_some_and(|extension| extension == "xls") {
                files.push((
                    path.file_name().unwrap().to_string_lossy().into_owned(),
                    std::fs::read(path).unwrap(),
                ));
            }
        }
        assert_eq!(files.len(), 31, "expected synthetic plus 30 public samples");
    }
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![decode_cropster_workbook])
        .build(tauri::generate_context!())
        .unwrap();
    for label in ["main", "other"] {
        let window = tauri::WebviewWindowBuilder::new(&app, label, Default::default())
            .build()
            .unwrap();
        for (name, bytes) in &files {
            let response = tauri::test::get_ipc_response(
                &window,
                tauri::webview::InvokeRequest {
                    cmd: "decode_cropster_workbook".into(),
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
                        "bytes": bytes
                    })),
                    headers: Default::default(),
                    invoke_key: tauri::test::INVOKE_KEY.to_string(),
                },
            );
            if label == "main" {
                let book = response
                    .unwrap_or_else(|error| panic!("{name}: {error}"))
                    .deserialize::<Value>()
                    .unwrap();
                assert!(!book["sheets"].as_array().unwrap().is_empty(), "{name}");
                if name == "synthetic.xls" {
                    assert_eq!(book["sheets"][0]["rows"][1][0], "PR-SYNTHETIC");
                }
            } else {
                assert!(
                    response.is_err(),
                    "other windows must not decode arbitrary files"
                );
            }
        }
    }
}
