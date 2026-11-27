use std::io::Cursor;

use calamine::{Data, Reader, Xls};
use serde_json::{json, Value};

const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_CELLS: usize = 2_000_000;
const XLS_MAGIC: &[u8] = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1";

fn decode(bytes: Vec<u8>) -> Result<Value, &'static str> {
    if bytes.len() > MAX_BYTES {
        return Err("file-too-large");
    }
    if !bytes.starts_with(XLS_MAGIC) {
        return Err("invalid-xls");
    }
    let mut workbook = Xls::new(Cursor::new(bytes)).map_err(|_| "invalid-xls")?;
    let names = workbook.sheet_names();
    if names.is_empty() || names.len() > 64 {
        return Err("unsupported-layout");
    }
    let date1904 = workbook.has_1904_epoch();
    let mut count = 0;
    let mut sheets = Vec::new();
    for name in names {
        let range = workbook.worksheet_range(&name).map_err(|_| "invalid-xls")?;
        count += range.width().saturating_mul(range.height());
        if count > MAX_CELLS || range.width() > 128 {
            return Err("file-too-large");
        }
        if range.start().is_some_and(|start| start != (0, 0)) {
            return Err("unsupported-layout");
        }
        let mut rows = Vec::new();
        for row in range.rows() {
            let mut cells = Vec::new();
            for cell in row {
                cells.push(match cell {
                    Data::Empty => Value::Null,
                    Data::String(value) => json!(value),
                    Data::Int(value) => json!(value),
                    Data::Float(value) if value.is_finite() => json!(value),
                    Data::Bool(value) => json!(value),
                    Data::DateTime(value) => json!(value.as_f64()),
                    Data::DateTimeIso(value) | Data::DurationIso(value) => json!(value),
                    _ => return Err("invalid-data"),
                });
            }
            rows.push(cells);
        }
        sheets.push(json!({ "name": name, "rows": rows }));
    }
    Ok(json!({ "sheets": sheets, "date1904": date1904 }))
}

#[tauri::command]
pub async fn decode_cropster_workbook(bytes: Vec<u8>) -> Result<Value, &'static str> {
    tauri::async_runtime::spawn_blocking(move || decode(bytes))
        .await
        .map_err(|_| "invalid-xls")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_xls_and_oversized_input() {
        assert_eq!(decode(b"not an xls".to_vec()), Err("invalid-xls"));
        assert_eq!(decode(vec![0; MAX_BYTES + 1]), Err("file-too-large"));
    }

    #[test]
    fn decodes_project_authored_binary_xls() {
        let bytes = include_bytes!("../tests/fixtures/cropster/synthetic.xls").to_vec();
        let book = decode(bytes).unwrap();
        assert_eq!(book["sheets"].as_array().unwrap().len(), 5);
        assert_eq!(book["sheets"][0]["rows"][1][0], "PR-SYNTHETIC");
        assert_eq!(book["sheets"][0]["rows"][1][8], 579.0 / 86400.0);
        assert_eq!(book["sheets"][2]["rows"][1][0], -268.0);
        assert_eq!(book["sheets"][3]["rows"][0][1], "Value (FAHRENHEIT)");
    }

    #[test]
    #[ignore = "requires CROPSTER_VALIDATION_DIR containing the 30 public samples"]
    fn decode_public_samples() {
        let root = std::path::PathBuf::from(std::env::var("CROPSTER_VALIDATION_DIR").unwrap());
        let output = root.join("production-decoded");
        std::fs::create_dir_all(&output).unwrap();
        let mut count = 0;
        for entry in std::fs::read_dir(root.join("samples")).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_none_or(|extension| extension != "xls") {
                continue;
            }
            let book = decode(std::fs::read(&path).unwrap()).unwrap();
            let target = output
                .join(path.file_stem().unwrap())
                .with_extension("json");
            std::fs::write(target, serde_json::to_vec(&book).unwrap()).unwrap();
            count += 1;
        }
        assert_eq!(count, 30);
    }
}
