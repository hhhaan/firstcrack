use std::{cell::Cell, fmt, io::Cursor, path::Path, rc::Rc};

use plist::Value as PlistValue;
use serde::de::{self, Deserialize, DeserializeSeed, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Value};

use super::{empty, failure, process_running, read_stable, reject_symlinks, ImportError, Product};

const MAX_FILE_SIZE: u64 = 4 * 1024 * 1024;
const MAX_PLIST_DEPTH: usize = 64;
const MAX_PLIST_NODES: usize = 100_000;

struct PlistPreflight;

struct PlistSeed {
    depth: usize,
    nodes: Rc<Cell<usize>>,
}

impl<'de> Deserialize<'de> for PlistPreflight {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        PlistSeed {
            depth: 0,
            nodes: Rc::new(Cell::new(0)),
        }
        .deserialize(deserializer)
    }
}

impl<'de> DeserializeSeed<'de> for PlistSeed {
    type Value = PlistPreflight;

    fn deserialize<D: serde::Deserializer<'de>>(
        self,
        deserializer: D,
    ) -> Result<Self::Value, D::Error> {
        if self.depth > MAX_PLIST_DEPTH {
            return Err(de::Error::custom("plist nesting limit"));
        }
        let nodes = self.nodes.get() + 1;
        if nodes > MAX_PLIST_NODES {
            return Err(de::Error::custom("plist node limit"));
        }
        self.nodes.set(nodes);
        deserializer.deserialize_any(PlistVisitor(self))
    }
}

struct PlistVisitor(PlistSeed);

impl<'de> Visitor<'de> for PlistVisitor {
    type Value = PlistPreflight;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("bounded plist value")
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }
    fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }
    fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }
    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }
    fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }
    fn visit_string<E>(self, _: String) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }
    fn visit_bytes<E>(self, _: &[u8]) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }
    fn visit_byte_buf<E>(self, _: Vec<u8>) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }
    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }
    fn visit_none<E>(self) -> Result<Self::Value, E> {
        Ok(PlistPreflight)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut sequence: A) -> Result<Self::Value, A::Error> {
        while sequence
            .next_element_seed(PlistSeed {
                depth: self.0.depth + 1,
                nodes: Rc::clone(&self.0.nodes),
            })?
            .is_some()
        {}
        Ok(PlistPreflight)
    }

    fn visit_map<A: MapAccess<'de>>(self, mut object: A) -> Result<Self::Value, A::Error> {
        while object.next_key::<String>()?.is_some() {
            object.next_value_seed(PlistSeed {
                depth: self.0.depth + 1,
                nodes: Rc::clone(&self.0.nodes),
            })?;
        }
        Ok(PlistPreflight)
    }
}

fn sanitize(value: &PlistValue) -> Value {
    match value {
        PlistValue::Boolean(value) => Value::Bool(*value),
        PlistValue::String(value) => Value::String(value.clone()),
        PlistValue::Integer(value) => value
            .as_signed()
            .map(Into::into)
            .or_else(|| value.as_unsigned().map(Into::into))
            .unwrap_or(Value::Null),
        PlistValue::Real(value) if value.is_finite() => serde_json::Number::from_f64(*value)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        PlistValue::Array(values) => Value::Array(values.iter().map(sanitize).collect()),
        _ => Value::Null,
    }
}

pub(super) fn extract(data: &[u8]) -> Result<Value, ImportError> {
    plist::from_reader::<_, PlistPreflight>(Cursor::new(data))
        .map_err(|_| ImportError::Corrupt("settings-unreadable"))?;
    let raw = PlistValue::from_reader(Cursor::new(data))
        .map_err(|_| ImportError::Corrupt("settings-unreadable"))?;
    let raw = raw
        .as_dictionary()
        .ok_or(ImportError::Corrupt("settings-unreadable"))?;
    // Qt's macOS backend writes the QSettings group separator `/` as `.`.
    Ok(collect(|key| {
        let value = raw.get(&key.replace('/', "."))?;
        Some(match value.as_dictionary() {
            Some(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), sanitize(v))).collect()),
            None => sanitize(value),
        })
    }))
}

/// Allowlisted settings in QSettings key notation (`Group/key`), the same on every platform.
fn collect(get: impl Fn(&str) -> Option<Value>) -> Value {
    let mut settings = Map::new();
    let mut copy = |key: String| {
        if let Some(value) = get(&key) {
            // Maps are only read for Colors below.
            settings.insert(
                key,
                if value.is_object() {
                    Value::Null
                } else {
                    value
                },
            );
        }
    };

    // roastertype_setup / machinesetup name the Artisan machine setup; preset matching needs them.
    // Up to 2.1 the name was RoastProperties/roastertype.
    for key in [
        "Mode",
        "BTfunction",
        "ETfunction",
        "ChannelTares",
        "roastertype_setup",
        "machinesetup",
    ] {
        copy(key.into());
    }
    for (group, keys) in [
        ("Device", &["id"][..]),
        ("RoastProperties", &["roastertype"][..]),
        (
            "ExtraDev",
            &[
                "extradevices",
                "extraname1",
                "extraname2",
                "extramathexpression1",
                "extramathexpression2",
            ][..],
        ),
        (
            "S7",
            &[
                "host", "port", "rack", "slot", "area", "db_nr", "start", "type", "mode", "div",
            ][..],
        ),
        (
            "Axis",
            &["xmin", "xmax", "ymin", "ymax", "zmin", "zmax"][..],
        ),
        (
            "Modbus",
            &[
                "type",
                "comport",
                "baudrate",
                "bytesize",
                "parity",
                "stopbits",
                "host",
                "port",
                "wordorderLittle",
                "littleEndianFloats",
            ][..],
        ),
    ] {
        for key in keys {
            copy(format!("{group}/{key}"));
        }
    }
    let modbus_fields = [
        "deviceId",
        "slave",
        "register",
        "float",
        "bcd",
        "code",
        "div",
        "mode",
        "FloatsAsInt",
        "BCDsAsInt",
        "Signed",
    ];
    // Inputs 3–12 back the "+MODBUS 34/56/78/910/1112" extra devices.
    for channel in 1..=12 {
        for field in modbus_fields {
            copy(format!("Modbus/input{channel}{field}"));
        }
    }

    if let Some(colors) = get("Colors") {
        let value = colors.as_object().map_or(Value::Null, |colors| {
            let allowed = ["bt", "et", "deltabt", "deltaet"];
            Value::Object(
                colors
                    .iter()
                    .filter(|(key, _)| allowed.contains(&key.as_str()))
                    .map(|(key, value)| (key.clone(), value.clone()))
                    .collect(),
            )
        });
        settings.insert("Colors".into(), value);
    }

    let version = get("System/artisan_version").and_then(|value| value.as_str().map(str::to_owned));
    serde_json::json!({
        "status": "found",
        "source": {"product": "Artisan", "version": version, "sourceId": "native"},
        "settings": settings,
    })
}

#[cfg(target_os = "windows")]
pub(super) fn scan(_home: &Path) -> Value {
    scan_windows().unwrap_or_else(|error| failure(Product::Artisan, error))
}

#[cfg(not(target_os = "windows"))]
pub(super) fn scan(home: &Path) -> Value {
    if !cfg!(target_os = "macos") {
        return empty(Product::Artisan, "unsupported", Some("platform"));
    }
    scan_macos(home).unwrap_or_else(|error| failure(Product::Artisan, error))
}

/// One registry value as the macOS plist would give it. Qt writes a list as REG_MULTI_SZ text, so
/// number lists come back as strings. Names and formulas must stay strings: a formula read as a
/// number would skip the calibration check.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn registry_setting(key: &str, kind: super::qsettings::RegKind, bytes: &[u8]) -> Value {
    use super::qsettings::{registry_value, string_value};
    let number_list =
        key == "ExtraDev/extradevices" || key == "ChannelTares" || key.starts_with("S7/");
    match registry_value(kind, bytes) {
        Value::Array(items) if number_list => Value::Array(
            items
                .into_iter()
                .map(|item| match item {
                    Value::String(text) => string_value(&text),
                    other => other,
                })
                .collect(),
        ),
        value => value,
    }
}

/// Artisan saves `Mode` on every exit and takes the older location only when it is missing here.
fn has_settings(result: &Value) -> bool {
    result["settings"].get("Mode").is_some()
}

/// QSettings native format on Windows: `HKCU\Software\artisan-scope\Artisan`, groups as subkeys.
/// Up to 1.6.2 the organization was `YourQuest`.
#[cfg(target_os = "windows")]
fn scan_windows() -> Result<Value, ImportError> {
    use super::qsettings::RegKind;
    use winreg::{enums::*, RegKey};

    let mut roots = Vec::new();
    for path in [
        r"Software\artisan-scope\Artisan",
        r"Software\YourQuest\Artisan",
    ] {
        match RegKey::predef(HKEY_CURRENT_USER).open_subkey(path) {
            Ok(root) => roots.push(root),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    if roots.is_empty() {
        return Ok(empty(
            Product::Artisan,
            "not-found",
            Some("settings-not-found"),
        ));
    }
    if super::windows_process_running(&["Artisan.exe"])? {
        return Ok(empty(
            Product::Artisan,
            "needs-app-closed",
            Some("app-running"),
        ));
    }
    let read = |root: &RegKey| {
        collect(|key| {
            let (group, name) = key
                .rsplit_once('/')
                .map_or((None, key), |(g, n)| (Some(g), n));
            let group = group.map(|g| root.open_subkey(g.replace('/', "\\")));
            let raw = match &group {
                Some(Ok(sub)) => sub.get_raw_value(name).ok()?,
                Some(Err(_)) => return None,
                None => root.get_raw_value(name).ok()?,
            };
            let kind = match raw.vtype {
                REG_SZ | REG_EXPAND_SZ => RegKind::String,
                REG_MULTI_SZ => RegKind::MultiString,
                REG_BINARY => RegKind::Binary,
                REG_DWORD => RegKind::Dword,
                REG_QWORD => RegKind::Qword,
                _ => RegKind::Other,
            };
            Some(registry_setting(key, kind, &raw.bytes))
        })
    };
    let mut results: Vec<Value> = roots.iter().map(read).collect();
    let chosen = results.iter().position(has_settings).unwrap_or(0);
    let result = results.swap_remove(chosen);
    if super::windows_process_running(&["Artisan.exe"])? {
        return Err(ImportError::Changed);
    }
    Ok(result)
}

fn scan_macos(home: &Path) -> Result<Value, ImportError> {
    let current = scan_plist(home, "org.artisan-scope.Artisan.plist")?;
    let usable = has_settings(&current);
    if usable || !matches!(current["status"].as_str(), Some("found" | "not-found")) {
        return Ok(current);
    }
    // Artisan up to 1.6.2.
    let legacy = scan_plist(home, "com.google.code.p.Artisan.plist")?;
    let replace = current["status"] == "not-found" || has_settings(&legacy);
    Ok(if replace { legacy } else { current })
}

fn scan_plist(home: &Path, name: &str) -> Result<Value, ImportError> {
    let path = home.join("Library/Preferences").join(name);
    let before = match std::fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(empty(
                Product::Artisan,
                "not-found",
                Some("settings-not-found"),
            ));
        }
        Err(error) => return Err(error.into()),
    };
    reject_symlinks(home, &path).map_err(|error| match error {
        ImportError::Unsupported(_) => ImportError::Unsupported("settings-file"),
        error => error,
    })?;
    if !before.file_type().is_file() || before.len() > MAX_FILE_SIZE {
        return Err(ImportError::Unsupported("settings-file"));
    }
    if process_running(&["-x", "Artisan"])? {
        return Ok(empty(
            Product::Artisan,
            "needs-app-closed",
            Some("app-running"),
        ));
    }
    let fingerprint = super::identity(&before);
    let data = read_stable(&path, &fingerprint, MAX_FILE_SIZE).map_err(|error| match error {
        ImportError::Unsupported(_) => ImportError::Unsupported("settings-file"),
        error => error,
    })?;
    if process_running(&["-x", "Artisan"])? {
        return Err(ImportError::Changed);
    }
    extract(&data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use plist::{Dictionary, Value as P};

    fn encoded(values: Dictionary, binary: bool) -> Vec<u8> {
        let mut bytes = Vec::new();
        if binary {
            P::Dictionary(values).to_writer_binary(&mut bytes).unwrap();
        } else {
            P::Dictionary(values).to_writer_xml(&mut bytes).unwrap();
        }
        bytes
    }

    fn full_settings() -> Dictionary {
        let mut colors = Dictionary::new();
        colors.insert("bt".into(), P::String("#112233".into()));
        colors.insert("et".into(), P::String("#445566".into()));
        colors.insert("canvas".into(), P::String("private".into()));
        let mut raw = Dictionary::new();
        for (key, value) in [
            ("Mode", P::String("C".into())),
            ("Device.id", P::Integer(29.into())),
            (
                "ExtraDev.extradevices",
                P::Array(vec![P::Integer(33.into())]),
            ),
            ("Modbus.type", P::Integer(0.into())),
            ("Modbus.input1register", P::Integer(1000.into())),
            ("Modbus.input1Signed", P::Boolean(false)),
            ("Modbus.input2div", P::Integer(0.into())),
            ("Modbus.input8deviceId", P::Integer(8.into())),
            ("roastertype_setup", P::String("TRINITAS T7".into())),
            (
                "ExtraDev.extraname1",
                P::Array(vec![P::String("{0}".into())]),
            ),
            (
                "S7.area",
                P::Array(vec![P::Integer(0.into()), P::Integer(1.into())]),
            ),
            ("Axis.xmin", P::Integer(0.into())),
            ("Colors", P::Dictionary(colors)),
            ("BTfunction", P::String(String::new())),
            (
                "ChannelTares",
                P::Array(vec![P::Integer(0.into()), P::Real(1.5)]),
            ),
            ("System.artisan_version", P::String("4.8.0".into())),
            (
                "recentFileList",
                P::Array(vec![P::String("/private/roast.alog".into())]),
            ),
            ("RoastHubs.token", P::String("secret".into())),
        ] {
            raw.insert(key.into(), value);
        }
        raw
    }

    #[test]
    fn extracts_allowlisted_native_settings() {
        let mut raw = Dictionary::new();
        raw.insert("Mode".into(), P::String("C".into()));
        raw.insert("Device.id".into(), P::Integer(29.into()));
        raw.insert("Modbus.input1register".into(), P::Integer(1000.into()));
        raw.insert("Modbus.input1float".into(), P::Data(b"QVariant".to_vec()));
        raw.insert("Modbus.input8deviceId".into(), P::Integer(8.into()));
        raw.insert("System.artisan_version".into(), P::String("4.8.0".into()));
        raw.insert("RoastHubs.token".into(), P::String("secret".into()));
        let mut bytes = Vec::new();
        P::Dictionary(raw).to_writer_binary(&mut bytes).unwrap();

        let result = extract(&bytes).unwrap();
        assert_eq!(result["settings"]["Device/id"], 29);
        assert_eq!(result["settings"]["Modbus/input1float"], Value::Null);
        assert_eq!(result["settings"]["Modbus/input8deviceId"], 8);
        assert!(result["settings"].get("RoastHubs.token").is_none());
        assert_eq!(result["source"]["version"], "4.8.0");
    }

    #[test]
    fn registry_values_reach_the_same_allowlist() {
        use super::super::qsettings::string_value;
        // What the Windows scan reads from HKCU after QSettings decoding.
        let registry: std::collections::HashMap<&str, Value> = [
            ("Device/id", Value::from(29)),
            ("Modbus/input3register", Value::from(106)),
            (
                "ExtraDev/extradevices",
                string_value("@Variant(\0\0\0\t\0\0\0\u{1}\0\0\0\u{2}\0\0\0!)"),
            ),
            ("roastertype_setup", Value::from("TRINITAS T2 air")),
            (
                "Colors",
                serde_json::json!({"bt": "#112233", "canvas": "private"}),
            ),
            ("System/artisan_version", Value::from("4.2.0")),
            ("RoastHubs/token", Value::from("secret")),
        ]
        .into_iter()
        .collect();
        let result = collect(|key| registry.get(key).cloned());
        assert_eq!(
            result["settings"]["ExtraDev/extradevices"],
            serde_json::json!([33])
        );
        assert_eq!(result["settings"]["Modbus/input3register"], 106);
        assert_eq!(
            result["settings"]["Colors"],
            serde_json::json!({"bt": "#112233"})
        );
        assert_eq!(result["source"]["version"], "4.2.0");
        assert!(result["settings"].get("RoastHubs/token").is_none());
    }

    #[test]
    fn registry_number_lists_match_macos_and_text_lists_stay_text() {
        use super::super::qsettings::RegKind;
        // Qt's REG_MULTI_SZ: each item NUL-terminated, then one more NUL.
        let read = |key, items: &[&str]| {
            let bytes: Vec<u8> = items
                .iter()
                .flat_map(|item| item.encode_utf16().chain([0]))
                .chain([0])
                .flat_map(u16::to_le_bytes)
                .collect();
            registry_setting(key, RegKind::MultiString, &bytes)
        };
        assert_eq!(
            read("ExtraDev/extradevices", &["33", "55"]),
            serde_json::json!([33, 55])
        );
        assert_eq!(
            read("ChannelTares", &["0", "1.5"]),
            serde_json::json!([0, 1.5])
        );
        assert_eq!(read("S7/area", &["0", "1"]), serde_json::json!([0, 1]));
        assert_eq!(
            read("ExtraDev/extraname1", &["1", "{0}"]),
            serde_json::json!(["1", "{0}"])
        );
        assert_eq!(
            read("ExtraDev/extramathexpression1", &["2"]),
            serde_json::json!(["2"])
        );
    }

    #[test]
    fn does_not_infer_version() {
        let mut raw = Dictionary::new();
        raw.insert("artisan_version".into(), P::String("9.0".into()));
        let mut bytes = Vec::new();
        P::Dictionary(raw).to_writer_xml(&mut bytes).unwrap();
        assert_eq!(extract(&bytes).unwrap()["source"]["version"], Value::Null);
    }

    #[test]
    fn rejects_malformed_and_non_dictionary_plists() {
        assert!(extract(b"not a plist").is_err());
        let mut bytes = Vec::new();
        P::Array(Vec::new()).to_writer_xml(&mut bytes).unwrap();
        assert!(extract(&bytes).is_err());
    }

    #[test]
    fn binary_and_xml_preserve_qsettings_values_and_bounds() {
        for binary in [false, true] {
            let result = extract(&encoded(full_settings(), binary)).unwrap();
            assert_eq!(
                result["source"],
                serde_json::json!({"product":"Artisan","version":"4.8.0","sourceId":"native"})
            );
            assert_eq!(result["settings"]["Modbus/input1Signed"], false);
            assert_eq!(result["settings"]["Modbus/input2div"], 0);
            assert_eq!(
                result["settings"]["ExtraDev/extradevices"],
                serde_json::json!([33])
            );
            assert_eq!(result["settings"]["S7/area"], serde_json::json!([0, 1]));
            assert_eq!(
                result["settings"]["ChannelTares"],
                serde_json::json!([0, 1.5])
            );
            assert_eq!(
                result["settings"]["Colors"],
                serde_json::json!({"bt":"#112233","et":"#445566"})
            );
            assert_eq!(result["settings"]["Modbus/input8deviceId"], 8);
            assert_eq!(result["settings"]["roastertype_setup"], "TRINITAS T7");
            assert_eq!(
                result["settings"]["ExtraDev/extraname1"],
                serde_json::json!(["{0}"])
            );
            assert!(result["settings"].get("recentFileList").is_none());
            assert!(result["settings"].get("RoastHubs/token").is_none());
        }
    }

    #[test]
    fn unsupported_types_are_null_and_nested_arrays_are_sanitized() {
        let mut private = Dictionary::new();
        private.insert("token".into(), P::String("secret".into()));
        let mut raw = full_settings();
        raw.insert("Mode".into(), P::Dictionary(private));
        raw.insert("BTfunction".into(), P::Data(vec![1, 2]));
        raw.insert(
            "ChannelTares".into(),
            P::Array(vec![P::Boolean(false), P::Data(vec![1])]),
        );
        raw.insert("System.artisan_version".into(), P::Integer(4.into()));
        let result = extract(&encoded(raw, true)).unwrap();
        assert_eq!(result["settings"]["Mode"], Value::Null);
        assert_eq!(result["settings"]["BTfunction"], Value::Null);
        assert_eq!(
            result["settings"]["ChannelTares"],
            serde_json::json!([false, null])
        );
        assert_eq!(result["source"]["version"], Value::Null);
    }

    #[test]
    fn modbus_channels_one_to_twelve_are_imported() {
        let mut raw = Dictionary::new();
        raw.insert("Modbus.input1deviceId".into(), P::Integer(1.into()));
        raw.insert("Modbus.input12deviceId".into(), P::Integer(12.into()));
        raw.insert("Modbus.input13deviceId".into(), P::Integer(13.into()));
        let settings = extract(&encoded(raw, false)).unwrap()["settings"].clone();
        assert_eq!(settings["Modbus/input1deviceId"], 1);
        assert_eq!(settings["Modbus/input12deviceId"], 12);
        assert!(settings.get("Modbus/input13deviceId").is_none());
    }

    #[test]
    fn keys_of_older_versions_are_imported() {
        let mut raw = Dictionary::new();
        raw.insert("Modbus.input1slave".into(), P::Integer(1.into()));
        raw.insert("Modbus.littleEndianFloats".into(), P::Boolean(true));
        raw.insert(
            "RoastProperties.roastertype".into(),
            P::String("IMF".into()),
        );
        raw.insert(
            "RoastProperties.operator".into(),
            P::String("private".into()),
        );
        let settings = extract(&encoded(raw, false)).unwrap()["settings"].clone();
        assert_eq!(settings["Modbus/input1slave"], 1);
        assert_eq!(settings["Modbus/littleEndianFloats"], true);
        assert_eq!(settings["RoastProperties/roastertype"], "IMF");
        assert!(settings.get("RoastProperties/operator").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn scanner_reads_the_old_location_only_when_the_new_one_has_no_settings() {
        let home = tempfile::tempdir().unwrap();
        let preferences = home.path().join("Library/Preferences");
        std::fs::create_dir_all(&preferences).unwrap();
        let write = |name: &str, setup: &str, mode: bool| {
            let mut raw = Dictionary::new();
            if mode {
                raw.insert("Mode".into(), P::String("C".into()));
            }
            raw.insert("roastertype_setup".into(), P::String(setup.into()));
            std::fs::write(preferences.join(name), encoded(raw, true)).unwrap();
        };
        let setup = || scan_macos(home.path()).unwrap()["settings"]["roastertype_setup"].clone();

        write("com.google.code.p.Artisan.plist", "old", true);
        assert_eq!(setup(), "old");
        write("org.artisan-scope.Artisan.plist", "new", false);
        assert_eq!(setup(), "old");
        write("org.artisan-scope.Artisan.plist", "new", true);
        assert_eq!(setup(), "new");
        write("com.google.code.p.Artisan.plist", "old", false);
        write("org.artisan-scope.Artisan.plist", "new", false);
        assert_eq!(setup(), "new");
    }

    #[cfg(unix)]
    #[test]
    fn scanner_preserves_source_and_rejects_size_and_symlink() {
        use std::os::unix::fs::symlink;

        let home = tempfile::tempdir().unwrap();
        let preferences = home.path().join("Library/Preferences");
        std::fs::create_dir_all(&preferences).unwrap();
        let source = preferences.join("org.artisan-scope.Artisan.plist");
        let original = encoded(full_settings(), true);
        std::fs::write(&source, &original).unwrap();
        assert_eq!(scan_macos(home.path()).unwrap()["status"], "found");
        assert_eq!(std::fs::read(&source).unwrap(), original);

        std::fs::write(&source, vec![b'x'; MAX_FILE_SIZE as usize + 1]).unwrap();
        assert_eq!(
            scan_macos(home.path()),
            Err(ImportError::Unsupported("settings-file"))
        );
        std::fs::remove_file(&source).unwrap();
        let target = preferences.join("target.plist");
        std::fs::write(&target, encoded(full_settings(), true)).unwrap();
        symlink(&target, &source).unwrap();
        assert_eq!(
            scan_macos(home.path()),
            Err(ImportError::Unsupported("settings-file"))
        );
    }

    #[cfg(unix)]
    #[test]
    fn scanner_reports_missing_and_malformed_settings() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(
            scan_macos(home.path()).unwrap(),
            empty(Product::Artisan, "not-found", Some("settings-not-found"))
        );
        let preferences = home.path().join("Library/Preferences");
        std::fs::create_dir_all(&preferences).unwrap();
        std::fs::write(
            preferences.join("org.artisan-scope.Artisan.plist"),
            b"not a plist",
        )
        .unwrap();
        assert_eq!(
            scan_macos(home.path()),
            Err(ImportError::Corrupt("settings-unreadable"))
        );
    }

    #[test]
    fn rejects_deep_xml_and_binary_before_value_materialization() {
        let mut xml =
            String::from(r#"<?xml version="1.0"?><plist version="1.0"><dict><key>Mode</key>"#);
        for _ in 0..=MAX_PLIST_DEPTH {
            xml.push_str("<array>");
        }
        xml.push_str("<string>C</string>");
        for _ in 0..=MAX_PLIST_DEPTH {
            xml.push_str("</array>");
        }
        xml.push_str("</dict></plist>");
        assert_eq!(
            extract(xml.as_bytes()),
            Err(ImportError::Corrupt("settings-unreadable"))
        );

        let mut nested = P::String("C".into());
        for _ in 0..=MAX_PLIST_DEPTH {
            nested = P::Array(vec![nested]);
        }
        let mut raw = Dictionary::new();
        raw.insert("Mode".into(), nested);
        assert_eq!(
            extract(&encoded(raw, true)),
            Err(ImportError::Corrupt("settings-unreadable"))
        );
    }

    // Windows reads the registry since 1625aeb7, so only other platforms are unsupported.
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    #[test]
    fn scanner_rejects_unsupported_platforms() {
        assert_eq!(
            scan(Path::new("unused")),
            empty(Product::Artisan, "unsupported", Some("platform"))
        );
    }
}
