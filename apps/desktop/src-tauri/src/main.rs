#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod device;
mod store;
mod studio;
use device::{Demo, Mock, Reading, Transport};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use store::{CaseColor, Chemistry, Keymap, Preferences, Store, Theme};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, Runtime,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

// The tray and the HUD are separate web views. Everything they show lives
// here; every change is saved and then sent to both as this event.
const STATUS: &str = "status";

struct Session {
    store: Store,
    prefs: Preferences,
    // Imported from the Web Studio; None shows the default keymap
    keymap: Option<Keymap>,
    // Why a saved keymap could not be used
    notice: Option<String>,
    // Why the saved preferences could not be read (the defaults are in use)
    prefs_notice: Option<String>,
    // Why the saved HUD shortcut could not be registered at launch
    shortcut_error: Option<String>,
    demo: Demo,
    source: Box<dyn Transport>,
    autostart: bool,
    low: bool,
    pressed: Option<Instant>,
    registered: Option<Shortcut>,
    // Counts snapshots, so a window can drop a reply older than an event
    rev: u64,
}
impl Session {
    // What the previous run left in `store`
    fn load(store: Store) -> Self {
        store.remove_leftovers();
        let (prefs, prefs_notice) = store.load_preferences();
        let (keymap, notice) = match store.load_keymap() {
            Ok(k) => (k, None),
            Err(why) => (None, Some(why)),
        };
        Self {
            store,
            prefs,
            keymap,
            notice,
            prefs_notice,
            shortcut_error: None,
            demo: Demo::Normal,
            source: Box::new(Mock(Demo::Normal)),
            autostart: false,
            low: false,
            pressed: None,
            registered: None,
            rev: 0,
        }
    }
}
type Shared = Mutex<Session>;

#[derive(Default)]
struct TrayBlur(Mutex<Option<Instant>>);
impl TrayBlur {
    fn recent(&self, now: Instant) -> bool {
        self.0
            .lock()
            .unwrap()
            .is_some_and(|at| now.duration_since(at) < Duration::from_millis(200))
    }
}
// Set while the file dialog is open, so the tray stays open behind it
#[derive(Default)]
struct Picking(AtomicBool);

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Patch {
    #[serde(rename = "type")]
    chemistry: Option<Chemistry>,
    shortcut: Option<String>,
    autostart: Option<bool>,
    theme: Option<Theme>,
    #[serde(rename = "case")]
    case_color: Option<CaseColor>,
    demo: Option<Demo>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KeymapIn {
    name: String,
    settings: Value,
}
#[derive(Serialize)]
struct Picked {
    name: String,
    text: String,
}
#[derive(Serialize, Clone)]
struct Status {
    rev: u64,
    #[serde(flatten)]
    reading: Reading,
    #[serde(flatten)]
    prefs: Preferences,
    autostart: bool,
    demo: Demo,
    keymap: Option<Keymap>,
    notice: Option<String>,
    #[serde(rename = "prefsNotice")]
    prefs_notice: Option<String>,
    // The shortcut in `prefs` is not registered; the tray says so
    #[serde(rename = "shortcutError")]
    shortcut_error: Option<String>,
    // Where "Web Studio を開く" goes, and why OMNIS_STUDIO_URL was refused
    studio: String,
    #[serde(rename = "studioNote")]
    studio_note: Option<String>,
}
fn snapshot(s: &mut Session, target: &studio::Target) -> Status {
    s.rev += 1;
    Status {
        rev: s.rev,
        reading: s.source.read(),
        prefs: s.prefs.clone(),
        autostart: s.autostart,
        demo: s.demo,
        keymap: s.keymap.clone(),
        notice: s.notice.clone(),
        prefs_notice: s.prefs_notice.clone(),
        shortcut_error: s.shortcut_error.clone(),
        studio: target.url.to_string(),
        studio_note: target.note.clone(),
    }
}
// Both windows, and the battery levels in the menu bar
fn publish<R: Runtime>(app: &AppHandle<R>, status: &Status) {
    if let Err(e) = app.emit(STATUS, status) {
        eprintln!("{e}")
    }
    let title = status.reading.title(status.prefs.chemistry);
    if let Some(tray) = app.tray_by_id("omnis") {
        #[cfg(target_os = "macos")]
        let _ = tray.set_title(Some(&title));
        let _ = tray.set_tooltip(Some(&title));
    }
}
fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
// What went wrong in `status`, so the tray can tell a shortcut that could
// not be registered from one that is registered but not saved
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", content = "message", rename_all = "lowercase")]
enum Failure {
    Shortcut(String),
    Save(String),
    Other(String),
}
impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            Self::Shortcut(m) | Self::Save(m) | Self::Other(m) => f.write_str(m),
        }
    }
}
impl std::error::Error for Failure {}

// Theme, case colour, battery type and the demo state: saved before they
// are shown, so what the windows show is what the next launch restores
fn apply_preferences(s: &mut Session, patch: &Patch) -> Result<(), String> {
    let mut next = s.prefs.clone();
    if let Some(c) = patch.chemistry {
        next.chemistry = c
    }
    if let Some(t) = patch.theme {
        next.theme = t
    }
    if let Some(c) = patch.case_color {
        next.case_color = c
    }
    if let Some(d) = patch.demo {
        s.demo = d;
        s.source = Box::new(Mock(d));
    }
    if let Some(key) = &patch.shortcut {
        next.shortcut = key.clone()
    }
    if next != s.prefs {
        let saved = s.store.save_preferences(&next);
        // In effect either way: a new shortcut is already registered
        s.prefs = next;
        saved.map_err(|e| format!("設定を保存できません（{e}）。次に起動したときは前の設定に戻ります。"))?;
        // The file on disk is whole again
        s.prefs_notice = None;
    }
    Ok(())
}

// A new shortcut is registered first; only then are the preferences saved
fn update(s: &mut Session, patch: &Patch, register: impl FnOnce(&mut Option<Shortcut>, &str) -> Result<(), String>) -> Result<(), Failure> {
    if let Some(key) = &patch.shortcut {
        register(&mut s.registered, key).map_err(Failure::Shortcut)?;
        s.shortcut_error = None;
    }
    apply_preferences(s, patch).map_err(Failure::Save)
}

// The saved shortcut at launch. If another app holds it, the tray says so
// instead of showing it as working.
fn register_saved(s: &mut Session, register: impl FnOnce(&mut Option<Shortcut>, &str) -> Result<(), String>) {
    let key = s.prefs.shortcut.clone();
    if let Err(e) = register(&mut s.registered, &key) {
        eprintln!("Shortcut unavailable: {e}");
        s.shortcut_error = Some(e);
    }
}

// Import (Some) or go back to the default keymap (None). The file is
// written first; if that fails, the keymap in use stays as it was.
fn apply_keymap<R: Runtime>(app: &AppHandle<R>, input: Option<KeymapIn>, at: u64) -> Result<Status, String> {
    let keymap = match input {
        Some(k) => {
            store::check_outline(&k.settings)?;
            Some(Keymap {
                format: 1,
                name: store::clean_name(&k.name),
                imported_at: at,
                settings: k.settings,
            })
        }
        None => None,
    };
    let state = app.state::<Shared>();
    let mut s = state.lock().unwrap();
    s.store
        .save_keymap(keymap.as_ref())
        .map_err(|e| format!("配列を保存できません（{e}）。いまの配列はそのままです。"))?;
    s.keymap = keymap;
    s.notice = None;
    let status = snapshot(&mut s, &app.state::<studio::Target>());
    drop(s);
    publish(app, &status);
    Ok(status)
}

fn hide(app: &AppHandle) {
    let _ = app.get_webview_window("hud").unwrap().hide();
    let _ = app.global_shortcut().unregister("Escape");
}
// Esc and the close button: hiding a hidden HUD does nothing, so a late
// click never brings it back
#[tauri::command]
fn hide_hud(app: AppHandle) {
    hide(&app)
}
#[tauri::command]
fn toggle(app: AppHandle) -> Result<(), String> {
    let hud = app.get_webview_window("hud").unwrap();
    if hud.is_visible().map_err(err)? {
        hide(&app)
    } else {
        hud.show().map_err(err)?;
        let _ = app.global_shortcut().on_shortcut("Escape", |a, _, e| {
            if e.state == ShortcutState::Pressed {
                hide(a)
            }
        });
    }
    Ok(())
}
// Only unregister shortcuts that this session successfully registered.
fn replace_shortcut(
    registered: &mut Option<Shortcut>,
    key: &str,
    bind: impl FnOnce(Shortcut) -> Result<(), String>,
    unbind: impl Fn(Shortcut) -> Result<(), String>,
) -> Result<(), String> {
    let key = key.parse::<Shortcut>().map_err(err)?;
    if key.mods.is_empty() {
        return Err("修飾キーを指定してください。".into());
    }
    if *registered == Some(key) {
        return Ok(());
    }
    bind(key)?;
    if let Some(old) = *registered {
        if let Err(e) = unbind(old) {
            let _ = unbind(key);
            return Err(e);
        }
    }
    *registered = Some(key);
    Ok(())
}
fn configure_shortcut(
    app: &AppHandle,
    registered: &mut Option<Shortcut>,
    key: &str,
) -> Result<(), String> {
    replace_shortcut(
        registered,
        key,
        |key| bind(app, key),
        |key| app.global_shortcut().unregister(key).map_err(err),
    )
}
fn bind(app: &AppHandle, key: Shortcut) -> Result<(), String> {
    app.global_shortcut()
        .on_shortcut(key, |app, _, event| {
            let state = app.state::<Shared>();
            let mut lock = state.lock().unwrap();
            match event.state {
                ShortcutState::Pressed if lock.pressed.is_none() => {
                    lock.pressed = Some(Instant::now());
                    drop(lock);
                    let _ = toggle(app.clone());
                }
                ShortcutState::Released => {
                    let long = lock
                        .pressed
                        .take()
                        .is_some_and(|t| t.elapsed().as_millis() >= 300);
                    drop(lock);
                    if long {
                        hide(app)
                    }
                }
                _ => (),
            }
        })
        .map_err(err)
}
// Takes no URL from the web view: it opens the one checked at start-up
#[tauri::command]
fn studio(app: AppHandle) -> Result<(), String> {
    let target = app.state::<studio::Target>();
    app.opener()
        .open_url(target.url.as_str(), None::<&str>)
        .map_err(err)
}
#[tauri::command]
fn status(app: AppHandle, patch: Patch) -> Result<Status, Failure> {
    let state = app.state::<Shared>();
    let mut data = state.lock().unwrap();
    let auto = app.autolaunch();
    let other = |e: tauri_plugin_autostart::Error| Failure::Other(err(e));
    if let Some(enabled) = patch.autostart {
        if enabled {
            auto.enable()
        } else {
            auto.disable()
        }
        .map_err(other)?;
    }
    data.autostart = auto.is_enabled().map_err(other)?;
    let saved = update(&mut data, &patch, |registered, key| configure_shortcut(&app, registered, key));
    let status = snapshot(&mut data, &app.state::<studio::Target>());
    let low = status.reading.low();
    let notify = low && !data.low;
    data.low = low;
    drop(data);
    if notify {
        if let Err(e) = app.notification().builder().title("Omnis").body("電池残量が少なくなりました。").show() {
            eprintln!("Notification failed: {e}")
        }
    }
    publish(&app, &status);
    saved.map(|()| status)
}
#[tauri::command]
fn set_keymap(app: AppHandle, keymap: Option<KeymapIn>) -> Result<Status, String> {
    apply_keymap(&app, keymap, now_ms())
}
// The native file dialog, so the tray can stay open behind it. Returns the
// text for the web view to check against @omnis/core's schema.
#[tauri::command]
async fn pick_settings(app: AppHandle) -> Result<Option<Picked>, String> {
    app.state::<Picking>().0.store(true, Ordering::SeqCst);
    let handle = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let dialog = handle
            .dialog()
            .file()
            .set_title("Web Studio で保存した設定ファイルを選ぶ")
            .add_filter("Omnis の設定ファイル（JSON）", &["json"]);
        // On Windows a dialog without an owner opens under the tray, which
        // stays on top. macOS puts the panel above it on its own. Compiled
        // everywhere, applied on Windows only.
        let dialog = match handle.get_webview_window("tray") {
            Some(tray) if cfg!(target_os = "windows") => dialog.set_parent(&tray),
            _ => dialog,
        };
        dialog.blocking_pick_file()
    })
    .await
    .map_err(err);
    app.state::<Picking>().0.store(false, Ordering::SeqCst);
    if let Some(tray) = app.get_webview_window("tray") {
        let _ = tray.set_focus();
    }
    let Some(path) = picked? else {
        return Ok(None);
    };
    let path = path
        .into_path()
        .map_err(|e| format!("ファイルの場所を読み取れません（{e}）。"))?;
    let (name, text) = store::read_settings_file(&path)?;
    Ok(Some(Picked { name, text }))
}
fn popover(app: &AppHandle, pos: PhysicalPosition<f64>) -> tauri::Result<()> {
    let win = app.get_webview_window("tray").unwrap();
    if win.is_visible()? {
        return win.hide();
    }
    if app.state::<TrayBlur>().recent(Instant::now()) {
        return Ok(());
    }
    if let Some(m) = app.monitor_from_point(pos.x, pos.y)? {
        let area = m.work_area();
        let size = win.outer_size()?;
        let left = area.position.x;
        let top = area.position.y;
        let right = left + area.size.width as i32 - size.width as i32;
        let bottom = top + area.size.height as i32 - size.height as i32;
        let x = (pos.x as i32 - size.width as i32 / 2).clamp(left, right.max(left));
        let y = if pos.y as i32 > bottom {
            bottom.max(top)
        } else {
            (pos.y as i32 + 12).max(top)
        };
        win.set_position(PhysicalPosition::new(x, y))?;
    }
    win.show()?;
    win.set_focus()
}
fn demo(app: &AppHandle, d: Demo) {
    let patch = Patch {
        demo: Some(d),
        ..Patch::default()
    };
    if let Err(e) = status(app.clone(), patch) {
        eprintln!("{e}")
    }
}
fn main() {
    tauri::Builder::default()
        .manage(TrayBlur::default())
        .manage(Picking::default())
        .manage(studio::from_env())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            toggle,
            hide_hud,
            studio,
            status,
            set_keymap,
            pick_settings
        ])
        .on_window_event(|win, event| {
            if win.label() == "tray"
                && matches!(event, tauri::WindowEvent::Focused(false))
                && !win.state::<Picking>().0.load(Ordering::SeqCst)
            {
                *win.state::<TrayBlur>().0.lock().unwrap() = Some(Instant::now());
                let _ = win.hide();
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let handle = app.handle();
            if let Some(note) = &app.state::<studio::Target>().note {
                eprintln!("{note}")
            }
            let dir = app.path().app_config_dir()?;
            let session = Session::load(Store::new(dir));
            if let Some(note) = &session.notice {
                eprintln!("{note}")
            }
            if let Some(note) = &session.prefs_notice {
                eprintln!("{note}")
            }
            app.manage(Mutex::new(session));
            {
                let state = app.state::<Shared>();
                let mut session = state.lock().unwrap();
                register_saved(&mut session, |registered, key| configure_shortcut(handle, registered, key));
            }
            let menu = Menu::new(app)?;
            for (id, title) in [
                ("hud", "HUD の表示を切り替える"),
                ("web", "Web Studio を開く"),
                ("normal", "デモ · 電池を通常に戻す"),
                ("low", "デモ · 電池を低残量にする"),
                ("absent", "デモ · 左手の電池を外す"),
                ("quit", "終了"),
            ] {
                menu.append(&MenuItem::with_id(app, id, title, true, None::<&str>)?)?;
            }
            TrayIconBuilder::with_id("omnis")
                .icon_templated(tauri::image::Image::from_bytes(include_bytes!(
                    "../icons/tray.png"
                ))?)
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        position,
                        ..
                    } = event
                    {
                        let _ = popover(tray.app_handle(), position);
                    }
                })
                .on_menu_event(|a, event| match event.id.as_ref() {
                    "quit" => a.exit(0),
                    "hud" => {
                        let _ = toggle(a.clone());
                    }
                    "web" => {
                        if let Err(e) = studio(a.clone()) {
                            eprintln!("{e}")
                        }
                    }
                    "normal" => demo(a, Demo::Normal),
                    "low" => demo(a, Demo::Low),
                    "absent" => demo(a, Demo::Absent),
                    _ => (),
                })
                .build(app)?;
            status(handle.clone(), Patch::default())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Omnis Studio");
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Arc;
    use store::tests::{settings, Scratch};
    use tauri::{Listener, WebviewUrl, WebviewWindowBuilder};

    #[test]
    fn invalid_saved_shortcut_can_be_replaced_without_unregistering_it() {
        let mut registered = None;
        let invalid = replace_shortcut(&mut registered, "not-a-key", |_| panic!(), |_| panic!());
        assert!(invalid.is_err());
        let valid = "CommandOrControl+Shift+K";
        replace_shortcut(&mut registered, valid, |_| Ok(()), |_| panic!()).unwrap();
        assert_eq!(registered, Some(valid.parse().unwrap()));
    }

    #[test]
    fn unregister_failure_restores_the_previous_shortcut() {
        let old = "Ctrl+Shift+K".parse().unwrap();
        let mut registered = Some(old);
        let new = "Ctrl+Shift+J";
        let removed = std::cell::Cell::new(None);
        let result = replace_shortcut(
            &mut registered,
            new,
            |_| Ok(()),
            |key| {
                if key == old {
                    return Err("in use".into());
                }
                removed.set(Some(key));
                Ok(())
            },
        );
        assert!(result.is_err());
        assert_eq!(registered, Some(old));
        assert_eq!(removed.get(), Some(new.parse().unwrap()));
    }

    #[test]
    fn a_shortcut_taken_at_launch_is_reported_until_one_is_registered() {
        let dir = Scratch::new();
        let mut s = Session::load(Store::new(dir.0.clone()));
        register_saved(&mut s, |_, key| Err(format!("{key} is already registered")));
        assert_eq!(s.registered, None);
        let v = serde_json::to_value(snapshot(&mut s, &studio::resolve(None))).unwrap();
        assert_eq!(v["shortcutError"], "CommandOrControl+Shift+K is already registered");
        assert_eq!(v["shortcut"], "CommandOrControl+Shift+K");
        // A refused change keeps the report
        let patch = Patch { shortcut: Some("Ctrl+Shift+J".into()), ..Patch::default() };
        assert_eq!(update(&mut s, &patch, |_, _| Err("in use".into())), Err(Failure::Shortcut("in use".into())));
        assert!(s.shortcut_error.is_some());
        // Registering one (even the same key, once it is free) clears it
        update(&mut s, &patch, |r, key| replace_shortcut(r, key, |_| Ok(()), |_| Ok(()))).unwrap();
        assert_eq!(s.shortcut_error, None);
        assert_eq!(s.prefs.shortcut, "Ctrl+Shift+J");
        let v = serde_json::to_value(snapshot(&mut s, &studio::resolve(None))).unwrap();
        assert_eq!(v["shortcutError"], Value::Null);
        // Launching on a free shortcut reports nothing
        let mut s = Session::load(Store::new(dir.0.clone()));
        register_saved(&mut s, |r, key| replace_shortcut(r, key, |_| Ok(()), |_| Ok(())));
        assert_eq!((s.shortcut_error, s.registered), (None, Some("Ctrl+Shift+J".parse().unwrap())));
    }

    #[test]
    fn a_registered_shortcut_that_cannot_be_saved_is_a_save_failure() {
        let dir = Scratch::new();
        // A file where the config directory should be: every write fails
        std::fs::write(&dir.0, b"").unwrap();
        let mut s = Session::load(Store::new(dir.0.clone()));
        let patch = Patch { shortcut: Some("Ctrl+Shift+J".into()), ..Patch::default() };
        let got = update(&mut s, &patch, |r, key| replace_shortcut(r, key, |_| Ok(()), |_| Ok(())));
        let Err(Failure::Save(why)) = got else { panic!("{got:?}") };
        assert!(why.starts_with("設定を保存できません"), "{why}");
        // In effect for this run: registered and shown
        assert_eq!(s.prefs.shortcut, "Ctrl+Shift+J");
        assert_eq!(s.registered, Some("Ctrl+Shift+J".parse().unwrap()));
        // The web view tells the two apart by kind
        assert_eq!(serde_json::to_value(Failure::Save("x".into())).unwrap(), json!({ "kind": "save", "message": "x" }));
        assert_eq!(serde_json::to_value(Failure::Shortcut("y".into())).unwrap(), json!({ "kind": "shortcut", "message": "y" }));
        let _ = std::fs::remove_file(&dir.0);
    }

    #[test]
    fn damaged_preferences_are_reported_until_saved_again() {
        let dir = Scratch::new();
        std::fs::create_dir_all(&dir.0).unwrap();
        std::fs::write(Store::new(dir.0.clone()).preferences_path(), "{").unwrap();
        let mut s = Session::load(Store::new(dir.0.clone()));
        let v = serde_json::to_value(snapshot(&mut s, &studio::resolve(None))).unwrap();
        assert_eq!(v["prefsNotice"], "保存してある設定が壊れているため、既定の設定で起動しました。");
        assert_eq!(v["notice"], Value::Null);
        let patch: Patch = serde_json::from_value(json!({ "theme": "dark" })).unwrap();
        update(&mut s, &patch, |_, _| panic!()).unwrap();
        assert_eq!(s.prefs_notice, None);
        assert_eq!(Session::load(Store::new(dir.0.clone())).prefs.theme, Theme::Dark);
    }

    #[test]
    fn blur_suppresses_only_immediate_reopening() {
        let blur = TrayBlur::default();
        let now = Instant::now();
        assert!(!blur.recent(now));
        *blur.0.lock().unwrap() = Some(now);
        assert!(blur.recent(now + Duration::from_millis(199)));
        assert!(!blur.recent(now + Duration::from_millis(200)));
    }

    // A mock app with the tray and HUD web views, a session on `dir`, and
    // the payloads each window received
    type Inbox = Arc<Mutex<Vec<Value>>>;
    fn app_on(dir: &Scratch) -> (tauri::App<tauri::test::MockRuntime>, Inbox, Inbox) {
        let app = tauri::test::mock_app();
        app.manage(Mutex::new(Session::load(Store::new(dir.0.clone()))));
        app.manage(studio::resolve(None));
        let inbox = |label: &str| {
            let win = WebviewWindowBuilder::new(&app, label, WebviewUrl::default()).build().unwrap();
            let got: Inbox = Arc::default();
            let sink = got.clone();
            win.listen(STATUS, move |e| sink.lock().unwrap().push(serde_json::from_str(e.payload()).unwrap()));
            got
        };
        let tray = inbox("tray");
        let hud = inbox("hud");
        (app, tray, hud)
    }
    fn last(inbox: &Inbox) -> Value {
        inbox.lock().unwrap().last().cloned().unwrap()
    }

    #[test]
    fn importing_tells_both_windows_and_survives_a_restart() {
        let dir = Scratch::new();
        let (app, tray, hud) = app_on(&dir);
        let mut custom = settings();
        custom["layers"][0][0] = json!({ "tap": "Esc", "hold": "Nav" });
        custom["dial"]["normal"] = json!("音量");
        let st = apply_keymap(app.handle(), Some(KeymapIn { name: "/tmp/omnis.json".into(), settings: custom.clone() }), 1_766_140_000_000).unwrap();
        assert_eq!(st.keymap.as_ref().unwrap().name, "omnis.json");
        for inbox in [&tray, &hud] {
            let got = last(inbox);
            assert_eq!(got["keymap"]["settings"], custom);
            assert_eq!(got["keymap"]["importedAt"], 1_766_140_000_000u64);
            assert_eq!(got["studio"], studio::PRODUCTION);
        }
        // The next launch reads the same keymap
        let again = Session::load(Store::new(dir.0.clone()));
        assert_eq!(again.keymap.unwrap().settings, custom);
        assert_eq!(again.notice, None);

        // Going back to the default removes the file and tells both windows
        apply_keymap(app.handle(), None, 2).unwrap();
        for inbox in [&tray, &hud] {
            assert_eq!(last(inbox)["keymap"], Value::Null);
            assert_eq!(inbox.lock().unwrap().len(), 2);
            // Newer than the import, so a window never goes back to it
            assert!(last(inbox)["rev"].as_u64().unwrap() > st.rev);
        }
        assert_eq!(Session::load(Store::new(dir.0.clone())).keymap, None);
    }

    #[test]
    fn a_refused_import_keeps_the_keymap_in_use_and_sends_nothing() {
        let dir = Scratch::new();
        let (app, tray, hud) = app_on(&dir);
        apply_keymap(app.handle(), Some(KeymapIn { name: "good.json".into(), settings: settings() }), 1).unwrap();
        let before = std::fs::read(Store::new(dir.0.clone()).keymap_path()).unwrap();
        for bad in [json!({ "version": 2 }), json!([]), json!({ "version": 1, "layers": [[]] })] {
            assert!(apply_keymap(app.handle(), Some(KeymapIn { name: "bad.json".into(), settings: bad }), 3).is_err());
        }
        let s = app.state::<Shared>();
        assert_eq!(s.lock().unwrap().keymap.as_ref().unwrap().name, "good.json");
        assert_eq!(std::fs::read(Store::new(dir.0.clone()).keymap_path()).unwrap(), before);
        assert_eq!(tray.lock().unwrap().len(), 1);
        assert_eq!(hud.lock().unwrap().len(), 1);
    }

    #[test]
    fn theme_case_and_battery_type_are_saved_for_the_next_launch() {
        let dir = Scratch::new();
        let (app, _, _) = app_on(&dir);
        let patch: Patch = serde_json::from_value(json!({ "type": "アルカリ", "theme": "dark", "case": "charcoal", "demo": "low" })).unwrap();
        {
            let state = app.state::<Shared>();
            let mut s = state.lock().unwrap();
            apply_preferences(&mut s, &patch).unwrap();
            let st = snapshot(&mut s, &studio::resolve(None));
            let v = serde_json::to_value(&st).unwrap();
            assert_eq!((v["type"].as_str(), v["theme"].as_str(), v["case"].as_str(), v["demo"].as_str()), (Some("アルカリ"), Some("dark"), Some("charcoal"), Some("low")));
            assert_eq!((v["left"].as_u64(), v["right"].as_u64()), (Some(1140), Some(1130)));
        }
        let again = Session::load(Store::new(dir.0.clone()));
        assert_eq!((again.prefs.chemistry, again.prefs.theme, again.prefs.case_color), (Chemistry::Alkaline, Theme::Dark, CaseColor::Charcoal));
        // The demo state is for trying the screens and starts normal
        assert_eq!(again.demo, Demo::Normal);
        // Unknown fields and values are refused before anything changes
        assert!(serde_json::from_value::<Patch>(json!({ "theme": "sepia" })).is_err());
        assert!(serde_json::from_value::<Patch>(json!({ "url": "javascript:alert(1)" })).is_err());
        assert!(serde_json::from_value::<KeymapIn>(json!({ "name": "a", "settings": {}, "path": "/etc" })).is_err());
    }

    #[test]
    fn a_damaged_keymap_at_launch_is_reported_and_reset_clears_it() {
        let dir = Scratch::new();
        let store = Store::new(dir.0.clone());
        std::fs::create_dir_all(&dir.0).unwrap();
        std::fs::write(store.keymap_path(), "{\"format\":1,\"name\":").unwrap();
        let (app, tray, _) = app_on(&dir);
        {
            let s = app.state::<Shared>();
            let s = s.lock().unwrap();
            assert_eq!(s.keymap, None);
            assert_eq!(s.notice.as_deref(), Some("保存してある配列が壊れているため、既定の配列を表示しています。"));
        }
        apply_keymap(app.handle(), None, 1).unwrap();
        assert_eq!(last(&tray)["notice"], Value::Null);
        assert!(!store.keymap_path().exists());
    }
}
