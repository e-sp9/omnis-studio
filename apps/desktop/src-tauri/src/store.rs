//! What the desktop app keeps between runs, in the app config directory:
//!
//! - `preferences.json`: HUD shortcut, battery type, theme, case colour
//! - `keymap.json`: the settings file last imported from the Web Studio
//!   (absent means the default keymap)
//!
//! Each file is written to a temporary file in the same directory, flushed,
//! and renamed over the old one, so a crash or a full disk leaves either the
//! old file or the new one, never half of one.
//!
//! The keymap itself is checked by `@omnis/core`'s schema in the web view,
//! both before it is sent here and every time it is read back. This side
//! only checks its outline (size, version, 4 equal layers of 39 or 40 keys) so a damaged
//! file is reported instead of being shown.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

// Same limit as the import screen. A file the Web Studio saves is about 15 KB.
pub const SETTINGS_LIMIT: u64 = 256 * 1024;
const NAME_LIMIT: usize = 120;
const LEFTOVER_AGE: std::time::Duration = std::time::Duration::from_secs(60);

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Chemistry {
    #[default]
    NiMH,
    #[serde(rename = "アルカリ")]
    Alkaline,
    #[serde(rename = "直線")]
    Linear,
}
impl Chemistry {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NiMH => "NiMH",
            Self::Alkaline => "アルカリ",
            Self::Linear => "直線",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    Light,
    Dark,
    #[default]
    System,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum CaseColor {
    #[default]
    Offwhite,
    Charcoal,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Preferences {
    pub shortcut: String,
    #[serde(rename = "type")]
    pub chemistry: Chemistry,
    pub theme: Theme,
    #[serde(rename = "case")]
    pub case_color: CaseColor,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            shortcut: "CommandOrControl+Shift+K".into(),
            chemistry: Chemistry::default(),
            theme: Theme::default(),
            case_color: CaseColor::default(),
        }
    }
}
impl Preferences {
    // Field by field, so a file from an older version (shortcut and type
    // only) or one bad value keeps everything else
    pub fn from_json(v: &Value) -> Self {
        fn field<T: serde::de::DeserializeOwned>(v: &Value, key: &str, or: T) -> T {
            v.get(key).and_then(|x| T::deserialize(x).ok()).unwrap_or(or)
        }
        let d = Self::default();
        Self {
            shortcut: field(v, "shortcut", d.shortcut),
            chemistry: field(v, "type", d.chemistry),
            theme: field(v, "theme", d.theme),
            case_color: field(v, "case", d.case_color),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Keymap {
    pub format: u8,
    // The file name as picked, for the tray ("omnis.json")
    pub name: String,
    // Milliseconds since the Unix epoch
    #[serde(rename = "importedAt")]
    pub imported_at: u64,
    pub settings: Value,
}

pub fn clean_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let s: String = base.chars().filter(|c| !c.is_control()).take(NAME_LIMIT).collect();
    let s = s.trim();
    if s.is_empty() { "settings.json".into() } else { s.into() }
}

// The outline of a settings file: version 1 or 2 and 4 equal layers of 39 or 40 keys
pub fn check_outline(settings: &Value) -> Result<(), String> {
    let o = settings.as_object().ok_or("設定がオブジェクトではありません。")?;
    if !matches!(o.get("version").and_then(Value::as_u64), Some(1 | 2)) {
        return Err("設定の形式のバージョンが 1 か 2 ではありません。".into());
    }
    let layers = o.get("layers").and_then(Value::as_array).ok_or("設定にレイヤーがありません。")?;
    // Older files stay readable on restart. @omnis/core adds the unassigned macro.
    let count = layers.first().and_then(Value::as_array).map(Vec::len);
    if layers.len() != 4 || !matches!(count, Some(39 | 40))
        || layers.iter().any(|l| l.as_array().map(Vec::len) != count)
    {
        return Err("設定には各 40 キー（旧版は各 39 キー）のレイヤーが 4 つ必要です。".into());
    }
    if serde_json::to_vec(settings).map_or(true, |b| b.len() as u64 > SETTINGS_LIMIT) {
        return Err("設定が大きすぎます。".into());
    }
    Ok(())
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let dir = path.parent().ok_or_else(|| io::Error::other("no parent directory"))?;
    fs::create_dir_all(dir)?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    let written = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        fs::rename(&tmp, path)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written?;
    // The rename itself survives a power cut only once the directory is flushed
    #[cfg(unix)]
    if let Ok(d) = fs::File::open(dir) {
        let _ = d.sync_all();
    }
    Ok(())
}

// A settings file the person picked: at most SETTINGS_LIMIT bytes of UTF-8.
// The contents are checked by the web view.
pub fn read_settings_file(path: &Path) -> Result<(String, String), String> {
    let name = clean_name(&path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    let f = fs::File::open(path).map_err(|e| format!("ファイルを開けません（{e}）。"))?;
    let len = f.metadata().map_err(|e| format!("ファイルを読み取れません（{e}）。"))?.len();
    let too_big = |n: u64| format!("ファイルが大きすぎます（{} KB）。Omnis の設定ファイルは {} KB までです。", n.div_ceil(1024), SETTINGS_LIMIT / 1024);
    if len > SETTINGS_LIMIT {
        return Err(too_big(len));
    }
    // Read one byte past the limit in case the file grew after the check
    let mut bytes = Vec::new();
    f.take(SETTINGS_LIMIT + 1).read_to_end(&mut bytes).map_err(|e| format!("ファイルを読み取れません（{e}）。"))?;
    if bytes.len() as u64 > SETTINGS_LIMIT {
        return Err(too_big(bytes.len() as u64));
    }
    let text = String::from_utf8(bytes).map_err(|_| "UTF-8 のテキストとして読み取れません。Web Studio で保存した設定ファイルを選んでください。".to_string())?;
    Ok((name, text))
}

// One of the app's own files, refused before reading when it is over
// `limit` bytes. Ok(None): the file is not there.
fn read_limited(path: &Path, limit: u64) -> io::Result<Option<Vec<u8>>> {
    let f = match fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    let too_big = || io::Error::new(io::ErrorKind::FileTooLarge, "too large");
    if f.metadata()?.len() > limit {
        return Err(too_big());
    }
    let mut bytes = Vec::new();
    f.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(too_big());
    }
    Ok(Some(bytes))
}

#[derive(Clone, Debug)]
pub struct Store {
    dir: PathBuf,
}
impl Store {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }
    pub fn preferences_path(&self) -> PathBuf {
        self.dir.join("preferences.json")
    }
    pub fn keymap_path(&self) -> PathBuf {
        self.dir.join("keymap.json")
    }

    // Temporary files a crashed run left behind (".keymap.json.<pid>.tmp").
    // Only the names write_atomic gives, from another process, and only
    // once they are a minute old, so a write in progress is never touched.
    pub fn remove_leftovers(&self) {
        let Ok(entries) = fs::read_dir(&self.dir) else { return };
        let ours = format!(".{}.tmp", std::process::id());
        for e in entries.flatten() {
            let name = e.file_name();
            let Some(name) = name.to_str() else { continue };
            let Some(pid) = [".preferences.json.", ".keymap.json."].iter().find_map(|p| name.strip_prefix(p)).and_then(|r| r.strip_suffix(".tmp")) else {
                continue;
            };
            if pid.is_empty() || !pid.bytes().all(|b| b.is_ascii_digit()) || name.ends_with(&ours) {
                continue;
            }
            let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age >= LEFTOVER_AGE);
            if old && e.file_type().is_ok_and(|t| t.is_file()) {
                let _ = fs::remove_file(e.path());
            }
        }
    }

    // A missing file gives the defaults quietly. One that cannot be read or
    // is not a JSON object gives the defaults and the reason for the tray;
    // the next change overwrites it.
    pub fn load_preferences(&self) -> (Preferences, Option<String>) {
        let bytes = match read_limited(&self.preferences_path(), SETTINGS_LIMIT) {
            Ok(Some(b)) => b,
            Ok(None) => return (Preferences::default(), None),
            Err(e) => return (Preferences::default(), Some(format!("保存してある設定を読み取れないため（{e}）、既定の設定で起動しました。"))),
        };
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(v) if v.is_object() => (Preferences::from_json(&v), None),
            _ => (Preferences::default(), Some("保存してある設定が壊れているため、既定の設定で起動しました。".into())),
        }
    }
    pub fn save_preferences(&self, p: &Preferences) -> io::Result<()> {
        write_atomic(&self.preferences_path(), &serde_json::to_vec_pretty(p)?)
    }

    // Ok(None): nothing imported. Err: a file is there but cannot be used;
    // the default keymap is shown and the reason goes to the tray.
    pub fn load_keymap(&self) -> Result<Option<Keymap>, String> {
        let broken = "保存してある配列が壊れているため、既定の配列を表示しています。";
        let bytes = match read_limited(&self.keymap_path(), SETTINGS_LIMIT * 2) {
            Ok(Some(b)) => b,
            Ok(None) => return Ok(None),
            Err(e) if e.kind() == io::ErrorKind::FileTooLarge => return Err(broken.into()),
            Err(e) => return Err(format!("保存してある配列を読み取れません（{e}）。")),
        };
        let k: Keymap = serde_json::from_slice(&bytes).map_err(|_| broken.to_string())?;
        if k.format != 1 || check_outline(&k.settings).is_err() {
            return Err(broken.into());
        }
        Ok(Some(k))
    }
    // None removes the file: the default keymap
    pub fn save_keymap(&self, k: Option<&Keymap>) -> io::Result<()> {
        match k {
            Some(k) => write_atomic(&self.keymap_path(), &serde_json::to_vec_pretty(k)?),
            None => match fs::remove_file(self.keymap_path()) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            },
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    // A fresh directory under the system temp folder, removed on drop
    pub struct Scratch(pub PathBuf);
    impl Scratch {
        pub fn new() -> Self {
            static N: AtomicUsize = AtomicUsize::new(0);
            let p = std::env::temp_dir().join(format!("omnis-store-test-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
            let _ = fs::remove_dir_all(&p);
            Self(p)
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    // The outline of what `defaults()` in @omnis/core produces
    pub fn settings() -> Value {
        let key = json!({ "tap": "Q", "hold": "None" });
        json!({
            "version": 1,
            "mode": "Mac",
            "layers": vec![vec![key; 40]; 4],
            "dial": { "normal": "縦スクロール", "shift": "横スクロール", "nav": "音量" },
            "pointer": { "cos": 8192, "sin": 5736, "gain": 1000, "swap": false, "invert_x": false, "invert_y": false, "autoClickMs": 500 }
        })
    }

    #[test]
    fn accepts_both_key_counts_but_rejects_a_truncated_layer() {
        let mut data = settings();
        assert!(check_outline(&data).is_ok());
        for i in 0..4 {
            data["layers"][i].as_array_mut().unwrap().pop();
            assert_eq!(check_outline(&data).is_ok(), i == 3);
        }
        for i in 0..4 {
            data["layers"][i].as_array_mut().unwrap().pop();
        }
        assert!(check_outline(&data).is_err());
    }

    fn leftovers(dir: &Path) -> Vec<String> {
        fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).filter(|n| n.ends_with(".tmp")).collect()
    }

    #[test]
    fn preferences_round_trip_and_survive_a_restart() {
        let dir = Scratch::new();
        let store = Store::new(dir.0.clone());
        assert_eq!(store.load_preferences(), (Preferences::default(), None));
        let p = Preferences { shortcut: "Ctrl+Shift+J".into(), chemistry: Chemistry::Alkaline, theme: Theme::Dark, case_color: CaseColor::Charcoal };
        store.save_preferences(&p).unwrap();
        // A new Store on the same directory is what the next launch sees
        assert_eq!(Store::new(dir.0.clone()).load_preferences(), (p, None));
        let text = fs::read_to_string(store.preferences_path()).unwrap();
        assert!(text.contains("\"type\": \"アルカリ\"") && text.contains("\"case\": \"charcoal\"") && text.contains("\"theme\": \"dark\""), "{text}");
        assert!(leftovers(&dir.0).is_empty());
    }

    #[test]
    fn older_or_damaged_preferences_keep_what_they_can() {
        let dir = Scratch::new();
        let store = Store::new(dir.0.clone());
        fs::create_dir_all(&dir.0).unwrap();
        // The Phase 1 file: shortcut and battery type only
        fs::write(store.preferences_path(), r#"{"shortcut":"Alt+Shift+K","type":"直線"}"#).unwrap();
        let (p, notice) = store.load_preferences();
        assert_eq!(notice, None);
        assert_eq!((p.shortcut.as_str(), p.chemistry, p.theme, p.case_color), ("Alt+Shift+K", Chemistry::Linear, Theme::System, CaseColor::Offwhite));
        fs::write(store.preferences_path(), r#"{"shortcut":"Alt+Shift+K","type":"lithium","theme":"sepia","case":"charcoal"}"#).unwrap();
        let (p, _) = store.load_preferences();
        assert_eq!((p.shortcut.as_str(), p.chemistry, p.theme, p.case_color), ("Alt+Shift+K", Chemistry::NiMH, Theme::System, CaseColor::Charcoal));
        // A file that is not a JSON object is not reset quietly
        for broken in ["", "{", "null", "[1,2]", "\u{0}\u{1}"] {
            fs::write(store.preferences_path(), broken).unwrap();
            let (p, notice) = store.load_preferences();
            assert_eq!(p, Preferences::default(), "{broken:?}");
            assert_eq!(notice.as_deref(), Some("保存してある設定が壊れているため、既定の設定で起動しました。"), "{broken:?}");
        }
        // Nor one too large to be ours: refused by its size before reading
        fs::write(store.preferences_path(), vec![b' '; SETTINGS_LIMIT as usize + 1]).unwrap();
        let (p, notice) = store.load_preferences();
        assert_eq!(p, Preferences::default());
        assert!(notice.unwrap().starts_with("保存してある設定を読み取れないため"));
        // Saving again makes the file whole
        store.save_preferences(&Preferences::default()).unwrap();
        assert_eq!(store.load_preferences(), (Preferences::default(), None));
    }

    #[test]
    fn own_files_are_refused_by_size_before_reading() {
        let dir = Scratch::new();
        fs::create_dir_all(&dir.0).unwrap();
        let f = dir.0.join("a.json");
        assert!(read_limited(&f, 4).unwrap().is_none());
        fs::write(&f, b"1234").unwrap();
        assert_eq!(read_limited(&f, 4).unwrap().unwrap(), b"1234");
        fs::write(&f, b"12345").unwrap();
        assert_eq!(read_limited(&f, 4).unwrap_err().kind(), io::ErrorKind::FileTooLarge);
    }

    #[test]
    fn temporary_files_left_by_a_crash_are_removed() {
        let dir = Scratch::new();
        fs::create_dir_all(&dir.0).unwrap();
        let store = Store::new(dir.0.clone());
        let old = std::time::SystemTime::now() - LEFTOVER_AGE - std::time::Duration::from_secs(1);
        let make = |name: &str, aged: bool| {
            let p = dir.0.join(name);
            let f = fs::File::create(&p).unwrap();
            if aged {
                f.set_modified(old).unwrap();
            }
            p
        };
        let crashed = [make(".keymap.json.4242.tmp", true), make(".preferences.json.17.tmp", true)];
        // Kept: a write in progress (recent), this process's own, other names
        let kept = [
            make(".keymap.json.4343.tmp", false),
            make(&format!(".keymap.json.{}.tmp", std::process::id()), true),
            make(".keymap.json.x1.tmp", true),
            make("notes.tmp", true),
            make("keymap.json", true),
        ];
        store.remove_leftovers();
        for p in &crashed {
            assert!(!p.exists(), "{p:?}");
        }
        for p in &kept {
            assert!(p.exists(), "{p:?}");
        }
        // No directory yet: nothing to do
        Store::new(dir.0.join("missing")).remove_leftovers();
    }

    #[test]
    fn keymap_saves_loads_and_resets() {
        let dir = Scratch::new();
        let store = Store::new(dir.0.clone());
        assert_eq!(store.load_keymap(), Ok(None));
        let k = Keymap { format: 1, name: "omnis.json".into(), imported_at: 1_766_140_000_000, settings: settings() };
        store.save_keymap(Some(&k)).unwrap();
        assert_eq!(Store::new(dir.0.clone()).load_keymap(), Ok(Some(k.clone())));
        // Importing again replaces the file as a whole
        let mut k2 = k.clone();
        k2.settings["mode"] = json!("Windows");
        k2.name = "work.json".into();
        store.save_keymap(Some(&k2)).unwrap();
        assert_eq!(store.load_keymap(), Ok(Some(k2)));
        assert!(leftovers(&dir.0).is_empty());
        store.save_keymap(None).unwrap();
        assert_eq!(store.load_keymap(), Ok(None));
        assert!(!store.keymap_path().exists());
        // Resetting twice is fine
        store.save_keymap(None).unwrap();
    }

    #[test]
    fn a_damaged_keymap_file_falls_back_to_the_default_with_a_reason() {
        let dir = Scratch::new();
        let store = Store::new(dir.0.clone());
        fs::create_dir_all(&dir.0).unwrap();
        let mut short = settings();
        short["layers"][3].as_array_mut().unwrap().pop();
        let cases = [
            "".to_string(),
            "{\"format\":1,".to_string(),
            "[]".to_string(),
            json!({ "format": 2, "name": "a.json", "importedAt": 0, "settings": settings() }).to_string(),
            json!({ "format": 1, "name": "a.json", "importedAt": 0, "settings": short }).to_string(),
            json!({ "format": 1, "name": "a.json", "importedAt": 0, "settings": { "version": 3 } }).to_string(),
            json!({ "format": 1, "name": "a.json", "importedAt": 0, "settings": settings(), "extra": true }).to_string(),
            "x".repeat(SETTINGS_LIMIT as usize * 2 + 1),
        ];
        for text in cases {
            fs::write(store.keymap_path(), &text).unwrap();
            assert_eq!(store.load_keymap(), Err("保存してある配列が壊れているため、既定の配列を表示しています。".into()), "{}", &text[..text.len().min(60)]);
        }
        // Resetting removes the damaged file, and the notice goes with it
        store.save_keymap(None).unwrap();
        assert_eq!(store.load_keymap(), Ok(None));
    }

    #[test]
    fn a_failed_write_leaves_the_old_file_and_no_temporary_file() {
        let dir = Scratch::new();
        let store = Store::new(dir.0.clone());
        let k = Keymap { format: 1, name: "omnis.json".into(), imported_at: 1, settings: settings() };
        store.save_keymap(Some(&k)).unwrap();
        let before = fs::read(store.keymap_path()).unwrap();
        // The rename cannot replace a directory: the write fails half way
        let blocked = dir.0.join("blocked");
        fs::create_dir_all(blocked.join("inside")).unwrap();
        assert!(write_atomic(&blocked, b"{}").is_err());
        assert!(blocked.join("inside").is_dir());
        assert!(leftovers(&dir.0).is_empty(), "{:?}", leftovers(&dir.0));
        assert_eq!(fs::read(store.keymap_path()).unwrap(), before);
    }

    #[test]
    fn outline_check() {
        assert!(check_outline(&settings()).is_ok());
        // Version 2 adds combos, macros and the like beside the same layers
        let mut s = settings();
        s["version"] = json!(2);
        s["combos"] = json!([{ "layer": 0, "keys": [13, 16], "out": "Lang" }]);
        assert!(check_outline(&s).is_ok());
        for version in [json!(3), json!(0), json!(1.5), json!(-1), json!(null)] {
            s["version"] = version;
            assert!(check_outline(&s).is_err());
        }
        assert!(check_outline(&json!([])).is_err());
        assert!(check_outline(&json!({ "version": "1", "layers": [] })).is_err());
        let mut s = settings();
        s["layers"].as_array_mut().unwrap().push(json!([]));
        assert!(check_outline(&s).is_err());
        let mut s = settings();
        s["pad"] = json!("x".repeat(SETTINGS_LIMIT as usize));
        assert_eq!(check_outline(&s), Err("設定が大きすぎます。".into()));
    }

    #[test]
    fn reading_a_picked_file() {
        let dir = Scratch::new();
        fs::create_dir_all(&dir.0).unwrap();
        let ok = dir.0.join("omnis.json");
        fs::write(&ok, serde_json::to_string_pretty(&settings()).unwrap()).unwrap();
        let (name, text) = read_settings_file(&ok).unwrap();
        assert_eq!(name, "omnis.json");
        assert_eq!(serde_json::from_str::<Value>(&text).unwrap(), settings());

        let big = dir.0.join("big.json");
        fs::write(&big, vec![b' '; SETTINGS_LIMIT as usize + 1]).unwrap();
        assert_eq!(read_settings_file(&big).unwrap_err(), "ファイルが大きすぎます（257 KB）。Omnis の設定ファイルは 256 KB までです。");
        let exact = dir.0.join("exact.json");
        fs::write(&exact, vec![b' '; SETTINGS_LIMIT as usize]).unwrap();
        assert!(read_settings_file(&exact).is_ok());

        let binary = dir.0.join("image.json");
        fs::write(&binary, [0xff, 0xfe, 0x00, 0x7b]).unwrap();
        assert!(read_settings_file(&binary).unwrap_err().starts_with("UTF-8 のテキストとして読み取れません。"));
        assert!(read_settings_file(&dir.0.join("missing.json")).unwrap_err().starts_with("ファイルを開けません"));
    }

    #[test]
    fn file_names_are_kept_short_and_printable() {
        assert_eq!(clean_name("omnis.json"), "omnis.json");
        assert_eq!(clean_name("/home/x/Downloads/omnis (1).json"), "omnis (1).json");
        assert_eq!(clean_name("C:\\Users\\x\\omnis.json"), "omnis.json");
        assert_eq!(clean_name("a\u{0}b\u{1b}[31mc.json"), "ab[31mc.json");
        assert_eq!(clean_name(""), "settings.json");
        assert_eq!(clean_name(&"あ".repeat(500)).chars().count(), NAME_LIMIT);
    }
}
