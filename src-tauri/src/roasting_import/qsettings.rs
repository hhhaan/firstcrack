//! Values Qt's QSettings writes to the Windows registry, decoded to JSON.
//!
//! Qt stores ints as REG_DWORD/REG_QWORD and lists as REG_MULTI_SZ of item text. Everything else
//! goes through its string form: `true`/`false`, plain numbers, or `@Variant(...)` holding a
//! QDataStream (Qt 4.0 format) of the value; a string that contains NUL becomes REG_BINARY
//! UTF-16LE. Only the variant types settings import reads are decoded; others become null.
//! Pure Rust so it is tested on every platform.

use serde_json::{Map, Number, Value};

/// Same nesting limit as the macOS plist reader.
const MAX_VARIANT_DEPTH: usize = 64;

#[derive(Clone, Copy)]
pub(super) enum RegKind {
    String,
    MultiString,
    Binary,
    Dword,
    Qword,
    Other,
}

pub(super) fn registry_value(kind: RegKind, bytes: &[u8]) -> Value {
    match kind {
        RegKind::Dword => bytes
            .get(..4)
            .map(|b| i32::from_le_bytes([b[0], b[1], b[2], b[3]]).into())
            .unwrap_or(Value::Null),
        RegKind::Qword => bytes
            .get(..8)
            .map(|b| i64::from_le_bytes(b.try_into().unwrap()).into())
            .unwrap_or(Value::Null),
        RegKind::String | RegKind::Binary => string_value(&utf16le(bytes)),
        // Qt writes every QVariantList item in its string form, so items decode like scalars.
        RegKind::MultiString => Value::Array(
            utf16le(bytes)
                .split('\0')
                .filter(|item| !item.is_empty())
                .map(string_value)
                .collect(),
        ),
        RegKind::Other => Value::Null,
    }
}

fn utf16le(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&pair| u16::from_le_bytes(pair))
        .collect();
    let text = String::from_utf16_lossy(&units);
    // Registry strings end with one NUL; multi-strings with two.
    text.trim_end_matches('\0').to_owned()
}

pub(super) fn string_value(text: &str) -> Value {
    match text {
        "true" => return Value::Bool(true),
        "false" => return Value::Bool(false),
        _ => {}
    }
    if let Some(rest) = text.strip_prefix("@String:") {
        return Value::String(rest.to_owned());
    }
    if let Some(inner) = text
        .strip_prefix("@Variant(")
        .and_then(|rest| rest.strip_suffix(')'))
    {
        // Qt wrote the stream bytes as Latin-1 characters.
        let bytes: Option<Vec<u8>> = inner.chars().map(|c| u8::try_from(c as u32).ok()).collect();
        return bytes
            .and_then(|bytes| {
                Stream {
                    bytes: &bytes,
                    at: 0,
                }
                .variant(0)
            })
            .unwrap_or(Value::Null);
    }
    if text.starts_with('@') {
        return Value::Null;
    }
    if is_number(text) {
        if let Ok(value) = text.parse::<i64>() {
            return value.into();
        }
        if let Some(value) = text.parse::<f64>().ok().and_then(Number::from_f64) {
            return Value::Number(value);
        }
    }
    Value::String(text.to_owned())
}

fn is_number(text: &str) -> bool {
    let digits = text.strip_prefix('-').unwrap_or(text);
    let (mantissa, exponent) = digits
        .split_once(['e', 'E'])
        .map_or((digits, None), |(m, e)| (m, Some(e)));
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let all_digits = |part: &str| part.bytes().all(|b| b.is_ascii_digit());
    !whole.is_empty()
        && all_digits(whole)
        && all_digits(fraction)
        && exponent.is_none_or(|e| {
            let e = e.strip_prefix(['+', '-']).unwrap_or(e);
            !e.is_empty() && all_digits(e)
        })
}

struct Stream<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Stream<'_> {
    fn take<const N: usize>(&mut self) -> Option<[u8; N]> {
        let end = self.at.checked_add(N)?;
        let out = self.bytes.get(self.at..end)?.try_into().ok()?;
        self.at = end;
        Some(out)
    }

    fn u32(&mut self) -> Option<u32> {
        self.take::<4>().map(u32::from_be_bytes)
    }

    fn string(&mut self) -> Option<Value> {
        let length = self.u32()?;
        if length == u32::MAX {
            return Some(Value::Null);
        }
        let end = self.at.checked_add(length as usize)?;
        let raw = self.bytes.get(self.at..end)?;
        self.at = end;
        let units: Vec<u16> = raw
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&pair| u16::from_be_bytes(pair))
            .collect();
        Some(Value::String(String::from_utf16_lossy(&units)))
    }

    fn count(&mut self) -> Option<usize> {
        // A corrupt length must not drive a huge allocation.
        let count = self.u32()? as usize;
        (count <= self.bytes.len()).then_some(count)
    }

    fn variant(&mut self, depth: usize) -> Option<Value> {
        // Nested lists and maps recurse; a crafted value must not overflow the stack.
        if depth > MAX_VARIANT_DEPTH {
            return None;
        }
        // Qt 4.0 streams have no is-null byte (added in 4.2); QSettings writes Qt 4.0.
        let kind = self.u32()?;
        Some(match kind {
            1 => Value::Bool(self.take::<1>()?[0] != 0),
            2 => i32::from_be_bytes(self.take()?).into(),
            3 => u32::from_be_bytes(self.take()?).into(),
            4 => i64::from_be_bytes(self.take()?).into(),
            5 => u64::from_be_bytes(self.take()?).into(),
            6 => Number::from_f64(f64::from_be_bytes(self.take()?))
                .map_or(Value::Null, Value::Number),
            8 => {
                let mut map = Map::new();
                for _ in 0..self.count()? {
                    let Value::String(key) = self.string()? else {
                        return None;
                    };
                    map.insert(key, self.variant(depth + 1)?);
                }
                Value::Object(map)
            }
            9 => {
                let count = self.count()?;
                Value::Array(
                    (0..count)
                        .map(|_| self.variant(depth + 1))
                        .collect::<Option<_>>()?,
                )
            }
            10 => self.string()?,
            11 => {
                let count = self.count()?;
                Value::Array((0..count).map(|_| self.string()).collect::<Option<_>>()?)
            }
            _ => return None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn utf16(text: &str) -> Vec<u8> {
        text.encode_utf16()
            .chain([0])
            .flat_map(u16::to_le_bytes)
            .collect()
    }

    #[test]
    fn decodes_artisan_trinitas_variants() {
        // TRINITAS/T2_air.aset ExtraDev values, as Qt writes them.
        assert_eq!(
            string_value("@Variant(\0\0\0\t\0\0\0\u{1}\0\0\0\u{2}\0\0\0!)"),
            json!([33])
        );
        assert_eq!(
            string_value("@Variant(\0\0\0\t\0\0\0\u{1}\0\0\0\n\0\0\0\u{e}\0A\0i\0r\0f\0l\0o\0w)"),
            json!(["Airflow"])
        );
        assert_eq!(
            string_value("@Variant(\0\0\0\t\0\0\0\u{1}\0\0\0\n\0\0\0\0)"),
            json!([""])
        );
    }

    #[test]
    fn decodes_registry_types() {
        assert_eq!(registry_value(RegKind::Dword, &1000u32.to_le_bytes()), 1000);
        assert_eq!(registry_value(RegKind::Dword, &(-5i32).to_le_bytes()), -5);
        assert_eq!(registry_value(RegKind::String, &utf16("COM4")), "COM4");
        assert_eq!(registry_value(RegKind::String, &utf16("true")), true);
        assert_eq!(registry_value(RegKind::String, &utf16("0.4")), 0.4);
        assert_eq!(
            registry_value(RegKind::String, &utf16("127.0.0.1")),
            "127.0.0.1"
        );
        assert_eq!(
            registry_value(RegKind::MultiString, &utf16("{0}\0{3}\0")),
            json!(["{0}", "{3}"])
        );
        let binary = utf16("@Variant(\0\0\0\t\0\0\0\u{1}\0\0\0\u{2}\0\0\0!)");
        assert_eq!(registry_value(RegKind::Binary, &binary), json!([33]));
    }

    #[test]
    fn decodes_multi_string_items_like_scalars() {
        // Qt writes QVariantList items as text in REG_MULTI_SZ: ints, doubles and bools lose type.
        assert_eq!(
            registry_value(RegKind::MultiString, &utf16(concat!("33\0", "0\0"))),
            json!([33, 0])
        );
        assert_eq!(
            registry_value(
                RegKind::MultiString,
                &utf16(concat!("0\0", "1.5\0", "true\0"))
            ),
            json!([0, 1.5, true])
        );
        assert_eq!(
            registry_value(RegKind::MultiString, &utf16("Airflow\0x/2\0")),
            json!(["Airflow", "x/2"])
        );
        // A Qt 4.0 stream always holds NUL, so `@Variant` lists go to REG_BINARY instead.
        assert_eq!(
            registry_value(RegKind::MultiString, &utf16("@Invalid()\0{0}\0")),
            json!([null, "{0}"])
        );
        assert_eq!(
            registry_value(RegKind::MultiString, &utf16("\0")),
            json!([])
        );
    }

    #[test]
    fn rejects_variants_nested_past_the_depth_limit() {
        let nested = |depth: usize| {
            let mut stream = "\0\0\0\t\0\0\0\u{1}".repeat(depth);
            stream.push_str("\0\0\0\u{2}\0\0\0!");
            format!("@Variant({stream})")
        };
        assert_eq!(string_value(&nested(3)), json!([[[33]]]));
        let deep = nested(10_000);
        let result = std::thread::Builder::new()
            .stack_size(2 * 1024 * 1024)
            .spawn(move || string_value(&deep))
            .unwrap()
            .join();
        assert_eq!(result.unwrap(), Value::Null);
    }

    #[test]
    fn decodes_maps_and_rejects_unknown_or_truncated_streams() {
        let mut map = b"\0\0\0\x08\0\0\0\x01".to_vec();
        map.extend(b"\0\0\0\x04\0b\0t\0\0\0\x0a\0\0\0\x04\0#\x001");
        let text: String = map.iter().map(|b| *b as char).collect();
        assert_eq!(
            string_value(&format!("@Variant({text})")),
            json!({"bt": "#1"})
        );
        assert_eq!(string_value("@Variant(\0\0\0\u{40}\0)"), Value::Null);
        assert_eq!(
            string_value("@Variant(\0\0\0\t\0\u{ff}\u{ff}\u{ff}\u{ff})"),
            Value::Null
        );
        assert_eq!(string_value("@ByteArray(x)"), Value::Null);
        assert_eq!(string_value("@String:@raw"), "@raw");
    }
}
