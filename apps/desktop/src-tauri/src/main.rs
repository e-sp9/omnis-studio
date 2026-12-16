#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod device;
use device::{percent, Mock, Preferences, Reading, Transport};
use serde::{Deserialize, Serialize};
use std::{fs, sync::Mutex, time::Instant};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, PhysicalPosition,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

struct Session {
    prefs: Preferences,
    source: Box<dyn Transport>,
    low: bool,
    pressed: Option<Instant>,
}
type Shared = Mutex<Session>;
#[derive(Default, Deserialize)]
struct Patch {
    #[serde(rename = "type")]
    chemistry: Option<String>,
    shortcut: Option<String>,
    autostart: Option<bool>,
}
#[derive(Serialize)]
struct Status {
    #[serde(flatten)]
    reading: Reading,
    #[serde(flatten)]
    prefs: Preferences,
    autostart: bool,
}
fn hide(app: &AppHandle) {
    let _ = app.get_webview_window("hud").unwrap().hide();
    let _ = app.global_shortcut().unregister("Escape");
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
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn bind(app: &AppHandle, key: &str) -> Result<(), String> {
    let key = key.parse::<Shortcut>().map_err(err)?;
    if key.mods.is_empty() {
        return Err("修飾キーを指定してください。".into());
    }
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
#[tauri::command]
fn studio(app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url("http://localhost:5173", None::<&str>)
        .map_err(err)
}
fn preference_file(app: &AppHandle) -> std::path::PathBuf {
    app.path()
        .app_config_dir()
        .unwrap()
        .join("preferences.json")
}
#[tauri::command]
fn status(app: AppHandle, patch: Patch) -> Result<Status, String> {
    let state = app.state::<Shared>();
    let mut data = state.lock().unwrap();
    let auto = app.autolaunch();
    if let Some(enabled) = patch.autostart {
        if enabled {
            auto.enable()
        } else {
            auto.disable()
        }
        .map_err(err)?;
    }
    let save = patch.chemistry.is_some() || patch.shortcut.is_some();
    if let Some(kind) = patch.chemistry {
        if !matches!(kind.as_str(), "NiMH" | "アルカリ" | "直線") {
            return Err("電池種別を確認してください。".into());
        }
        data.prefs.chemistry = kind
    }
    if let Some(key) = patch.shortcut.filter(|k| k != &data.prefs.shortcut) {
        bind(&app, &key)?;
        if let Err(e) = app
            .global_shortcut()
            .unregister(data.prefs.shortcut.as_str())
        {
            let _ = app.global_shortcut().unregister(key.as_str());
            return Err(err(e));
        }
        data.prefs.shortcut = key;
    }
    let prefs = data.prefs.clone();
    if save {
        let path = preference_file(&app);
        fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
        fs::write(path, serde_json::to_vec(&prefs).map_err(err)?).map_err(err)?;
    }
    let reading = data.source.read();
    let low = reading.right < 1150 || (300..1150).contains(&reading.left);
    let notify = low && !data.low;
    data.low = low;
    drop(data);
    if notify {
        let _ = app
            .notification()
            .builder()
            .title("Omnis")
            .body("電池残量が少なくなりました。")
            .show();
    }
    let title = format!(
        "L {}%  R {}%",
        percent(reading.left, &prefs.chemistry),
        percent(reading.right, &prefs.chemistry)
    );
    if let Some(tray) = app.tray_by_id("omnis") {
        #[cfg(target_os = "macos")]
        tray.set_title(Some(&title)).map_err(err)?;
        tray.set_tooltip(Some(&title)).map_err(err)?;
    }
    Ok(Status {
        prefs,
        reading,
        autostart: auto.is_enabled().map_err(err)?,
    })
}
fn popover(app: &AppHandle, pos: PhysicalPosition<f64>) -> tauri::Result<()> {
    let win = app.get_webview_window("tray").unwrap();
    if win.is_visible()? {
        return win.hide();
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
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![toggle, studio, status])
        .on_window_event(|win, event| {
            if win.label() == "tray" && matches!(event, tauri::WindowEvent::Focused(false)) {
                let _ = win.hide();
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let handle = app.handle();
            let prefs: Preferences = fs::read(preference_file(handle))
                .ok()
                .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                .unwrap_or_default();
            let key = prefs.shortcut.clone();
            app.manage(Mutex::new(Session {
                prefs,
                source: Box::new(Mock(false)),
                low: false,
                pressed: None,
            }));
            if let Err(e) = bind(handle, &key) {
                eprintln!("Shortcut unavailable: {e}")
            }
            let menu = Menu::new(app)?;
            for (id, title) in [
                ("hud", "HUD 表示切替"),
                ("NiMH", "電池 · NiMH"),
                ("アルカリ", "電池 · アルカリ"),
                ("web", "Web Studio を開く"),
                ("auto", "自動起動の切替"),
                ("low", "モック · 低残量の切替"),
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
                .on_menu_event(|a, event| {
                    let mut patch = Patch::default();
                    match event.id.as_ref() {
                        "quit" => return a.exit(0),
                        "hud" => {
                            let _ = toggle(a.clone());
                            return;
                        }
                        "web" => {
                            let _ = studio(a.clone());
                            return;
                        }
                        "auto" => {
                            if let Ok(v) = a.autolaunch().is_enabled() {
                                patch.autostart = Some(!v)
                            }
                        }
                        "low" => {
                            let state = a.state::<Shared>();
                            let mut s = state.lock().unwrap();
                            s.source = Box::new(Mock(!s.low))
                        }
                        v => patch.chemistry = Some(v.to_owned()),
                    }
                    if let Err(e) = status(a.clone(), patch) {
                        eprintln!("{e}")
                    }
                })
                .build(app)?;
            status(handle.clone(), Patch::default())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Omnis Studio");
}
