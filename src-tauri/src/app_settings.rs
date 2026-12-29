use crate::{diagnostics, main_only};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedTarget {
    pub id: String,
    pub name: String,
    pub profile_key: String,
    pub kind: String,
    /// The keyboard's own serial (hex, from Studio): the same over USB and BLE.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub serial: Option<String>,
    /// A name the user gave it (the keyboard's name is kept in `name`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
}
impl SavedTarget {
    fn validate(&self) -> Result<(), String> {
        if !["ble", "usb"].contains(&self.kind.as_str())
            || !self.id.starts_with(&format!("{}:", self.kind))
            || self.id.len() > 512
            || self.profile_key.is_empty()
            || self.profile_key.len() > 512
            || self.name.len() > 384
            || self.serial.as_ref().is_some_and(|s| {
                s.is_empty() || s.len() > 64 || !s.bytes().all(|b| b.is_ascii_hexdigit())
            })
            || self.alias.as_ref().is_some_and(|a| a.trim().is_empty() || a.chars().count() > 64)
        {
            return Err("保存する接続先が不正です".into());
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    pub tray_visible: bool,
    pub automatic_updates: bool,
    pub logging: diagnostics::LogOptions,
    pub last_target: Option<SavedTarget>,
    /// Keyboards connected before, newest first (switching and the list in settings).
    pub known_targets: Vec<SavedTarget>,
    pub resume_after_update: bool,
    pub auto_connect: bool,
    /// Shows and hides the keymap from any app ("" = none).
    pub display_shortcut: String,
    /// The app's language. Files saved before it existed follow the system.
    pub language: crate::i18n::Preference,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            tray_visible: true,
            automatic_updates: true,
            logging: diagnostics::LogOptions::default(),
            last_target: None,
            known_targets: Vec::new(),
            resume_after_update: false,
            auto_connect: true,
            display_shortcut: crate::shortcut::DEFAULT.into(),
            language: Default::default(),
        }
    }
}
pub struct Settings {
    path: PathBuf,
    pub values: Mutex<Preferences>,
    change: tokio::sync::Mutex<()>,
    /// Why the saved shortcut couldn't be registered at launch.
    pub shortcut_error: Mutex<Option<String>>,
}
fn save(path: &Path, value: &Preferences) -> Result<(), String> {
    std::fs::create_dir_all(path.parent().ok_or("設定の保存先がありません")?)
        .map_err(|e| e.to_string())?;
    let temp = path.with_extension("json.tmp");
    std::fs::write(
        &temp,
        serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    std::fs::rename(temp, path).map_err(|e| e.to_string())
}
impl Settings {
    pub fn load(app: &tauri::AppHandle) -> Result<Self, String> {
        let path = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("app-settings.json");
        let values = match std::fs::read(&path) {
            Ok(bytes) => {
                serde_json::from_slice::<Preferences>(&bytes).map_err(|e| e.to_string())?
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Preferences::default(),
            Err(e) => return Err(e.to_string()),
        };
        Ok(Self {
            path,
            values: Mutex::new(values),
            change: tokio::sync::Mutex::new(()),
            shortcut_error: Mutex::new(None),
        })
    }
    pub async fn set_update_resume(&self, resume: bool) -> Result<(), String> {
        let _change = self.change.lock().await;
        let mut next = self.values.lock().unwrap().clone();
        next.resume_after_update = resume;
        save(&self.path, &next)?;
        *self.values.lock().unwrap() = next;
        Ok(())
    }
    pub async fn set_shortcut(&self, value: String) -> Result<(), String> {
        let _change = self.change.lock().await;
        let mut next = self.values.lock().unwrap().clone();
        next.display_shortcut = value;
        save(&self.path, &next)?;
        *self.values.lock().unwrap() = next;
        Ok(())
    }
    pub async fn set_language(&self, value: crate::i18n::Preference) -> Result<(), String> {
        let _change = self.change.lock().await;
        let mut next = self.values.lock().unwrap().clone();
        next.language = value;
        save(&self.path, &next)?;
        *self.values.lock().unwrap() = next;
        Ok(())
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    tray_visible: bool,
    automatic_updates: bool,
    launch_at_login: bool,
    logging: diagnostics::LogOptions,
    platform: &'static str,
    display_shortcut: String,
    default_shortcut: &'static str,
    shortcut_error: Option<String>,
}
pub fn view(app: &tauri::AppHandle, settings: &Settings) -> Result<View, String> {
    let value = settings.values.lock().unwrap().clone();
    Ok(View {
        tray_visible: value.tray_visible,
        automatic_updates: value.automatic_updates,
        launch_at_login: app.autolaunch().is_enabled().map_err(|e| e.to_string())?,
        logging: value.logging,
        platform: std::env::consts::OS,
        display_shortcut: value.display_shortcut,
        default_shortcut: crate::shortcut::DEFAULT,
        shortcut_error: settings.shortcut_error.lock().unwrap().clone(),
    })
}
pub fn tray_visible(app: &tauri::AppHandle) -> bool {
    app.state::<Settings>().values.lock().unwrap().tray_visible
}
pub fn apply_tray(app: &tauri::AppHandle, visible: bool) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("keymap-viewer") {
        tray.set_visible(visible).map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    app.set_activation_policy(
        if visible
            && !app
                .state::<std::sync::Arc<crate::AppState>>()
                .options
                .lock()
                .unwrap()
                .normal_window()
        {
            tauri::ActivationPolicy::Accessory
        } else {
            tauri::ActivationPolicy::Regular
        },
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub fn app_settings_read(
    window: WebviewWindow,
    app: tauri::AppHandle,
    settings: State<'_, Settings>,
) -> Result<View, String> {
    main_only(&window)?;
    view(&app, &settings)
}
#[tauri::command]
pub async fn app_settings_write(
    window: WebviewWindow,
    app: tauri::AppHandle,
    settings: State<'_, Settings>,
    field: String,
    enabled: bool,
) -> Result<View, String> {
    main_only(&window)?;
    let _change = settings.change.lock().await;
    let old = settings.values.lock().unwrap().clone();
    let mut next = old.clone();
    match field.as_str() {
        "trayVisible" => {
            next.tray_visible = enabled;
            apply_tray(&app, enabled)?;
        }
        "automaticUpdates" => next.automatic_updates = enabled,
        "launchAtLogin" => {
            if enabled {
                app.autolaunch().enable()
            } else {
                app.autolaunch().disable()
            }
            .map_err(|e| e.to_string())?;
        }
        _ => return Err("未対応のアプリ設定です".into()),
    }
    if let Err(error) = save(&settings.path, &next) {
        if field == "trayVisible" {
            let _ = apply_tray(&app, old.tray_visible);
        }
        return Err(error);
    }
    *settings.values.lock().unwrap() = next;
    diagnostics::record(
        &app,
        json!({"phase":"settings","action":field,"state":if enabled{"enabled"}else{"disabled"}}),
    );
    view(&app, &settings)
}
#[tauri::command]
pub async fn diagnostic_settings_write(
    window: WebviewWindow,
    app: tauri::AppHandle,
    settings: State<'_, Settings>,
    logger: State<'_, diagnostics::Diagnostics>,
    value: diagnostics::LogOptions,
) -> Result<View, String> {
    main_only(&window)?;
    let _change = settings.change.lock().await;
    let mut next = settings.values.lock().unwrap().clone();
    next.logging = value;
    save(&settings.path, &next)?;
    logger.configure(value)?;
    *settings.values.lock().unwrap() = next;
    diagnostics::record(
        &app,
        json!({"phase":"settings","action":"logging","message":"ログ設定を変更","state":if value.enabled{"enabled"}else{"disabled"}}),
    );
    view(&app, &settings)
}

#[tauri::command]
pub async fn remember_target(
    window: WebviewWindow,
    settings: State<'_, Settings>,
    target: Option<SavedTarget>,
) -> Result<(), String> {
    main_only(&window)?;
    if let Some(target) = &target {
        target.validate()?;
    }
    let _change = settings.change.lock().await;
    let mut next = settings.values.lock().unwrap().clone();
    next.auto_connect = target.is_some();
    if let Some(target) = target {
        // Start from the list as shown, which still has a last keyboard saved before the list existed.
        next.known_targets = known(&next);
        remember_known(&mut next, &target);
        next.last_target = Some(target);
    }
    save(&settings.path, &next)?;
    *settings.values.lock().unwrap() = next;
    Ok(())
}
const KNOWN_LIMIT: usize = 16;
fn remember_known(preferences: &mut Preferences, target: &SavedTarget) {
    let mut target = target.clone();
    // The app doesn't send what it may not know yet: keep the saved serial and the user's name.
    if let Some(old) = preferences.known_targets.iter().find(|t| {
        t.id == target.id || t.kind == "usb" && target.kind == "usb" && target.profile_key.starts_with("usb-serial:") && t.profile_key == target.profile_key
    }) {
        target.serial = target.serial.or_else(|| old.serial.clone());
        target.alias = target.alias.or_else(|| old.alias.clone());
    }
    if target.alias.is_none() {
        if let Some(serial) = &target.serial {
            target.alias = preferences
                .known_targets
                .iter()
                .find(|t| t.serial.as_ref() == Some(serial) && t.alias.is_some())
                .and_then(|t| t.alias.clone());
        }
    }
    // A USB keyboard is one entry whichever of its ports answered (same serial).
    let same = |t: &SavedTarget| {
        t.id == target.id
            || t.kind == "usb"
                && target.kind == "usb"
                && target.profile_key.starts_with("usb-serial:")
                && t.profile_key == target.profile_key
    };
    preferences.known_targets.retain(|t| !same(t));
    preferences.known_targets.insert(0, target);
    preferences.known_targets.truncate(KNOWN_LIMIT);
}
fn known(preferences: &Preferences) -> Vec<SavedTarget> {
    let mut list = preferences.known_targets.clone();
    // Settings saved before the list existed still know the last keyboard.
    if let Some(last) = &preferences.last_target {
        if !list.iter().any(|t| t.id == last.id) {
            list.insert(0, last.clone());
        }
    }
    list.retain(|t| t.validate().is_ok());
    list.truncate(KNOWN_LIMIT);
    list
}
#[tauri::command]
pub fn known_targets(
    window: WebviewWindow,
    settings: State<'_, Settings>,
) -> Result<Vec<SavedTarget>, String> {
    main_only(&window)?;
    Ok(known(&settings.values.lock().unwrap()))
}
/// Names a keyboard (and the other connection of the same keyboard: same serial). Empty clears it.
#[tauri::command]
pub async fn rename_target(
    window: WebviewWindow,
    settings: State<'_, Settings>,
    id: String,
    alias: String,
) -> Result<Vec<SavedTarget>, String> {
    main_only(&window)?;
    let alias = alias.trim();
    if alias.chars().count() > 64 {
        return Err("名前は64文字までです".into());
    }
    let alias = (!alias.is_empty()).then(|| alias.to_string());
    let _change = settings.change.lock().await;
    let mut next = settings.values.lock().unwrap().clone();
    next.known_targets = known(&next);
    let serial = next
        .known_targets
        .iter()
        .find(|t| t.id == id)
        .ok_or("一覧にないキーボードです")?
        .serial
        .clone();
    for t in &mut next.known_targets {
        if t.id == id || serial.is_some() && t.serial == serial {
            t.alias = alias.clone();
        }
    }
    if let Some(last) = &mut next.last_target {
        if let Some(t) = next.known_targets.iter().find(|t| t.id == last.id) {
            last.alias = t.alias.clone();
        }
    }
    save(&settings.path, &next)?;
    let list = known(&next);
    *settings.values.lock().unwrap() = next;
    Ok(list)
}
/// Takes a keyboard off the list. Its display definitions and the OS pairing are kept.
#[tauri::command]
pub async fn forget_target(
    window: WebviewWindow,
    settings: State<'_, Settings>,
    id: String,
) -> Result<Vec<SavedTarget>, String> {
    main_only(&window)?;
    let _change = settings.change.lock().await;
    let mut next = settings.values.lock().unwrap().clone();
    next.known_targets = known(&next);
    next.known_targets.retain(|t| t.id != id);
    if next.last_target.as_ref().is_some_and(|t| t.id == id) {
        next.last_target = None;
    }
    save(&settings.path, &next)?;
    let list = known(&next);
    *settings.values.lock().unwrap() = next;
    Ok(list)
}
#[tauri::command]
pub fn previous_target(
    window: WebviewWindow,
    settings: State<'_, Settings>,
) -> Result<Option<SavedTarget>, String> {
    main_only(&window)?;
    let target = settings.values.lock().unwrap().last_target.clone();
    if let Some(target) = &target {
        target.validate()?;
    }
    Ok(target)
}
#[tauri::command]
pub async fn startup_target(
    window: WebviewWindow,
    settings: State<'_, Settings>,
) -> Result<Option<SavedTarget>, String> {
    main_only(&window)?;
    let _change = settings.change.lock().await;
    let mut next = settings.values.lock().unwrap().clone();
    if next.resume_after_update {
        next.resume_after_update = false;
        save(&settings.path, &next)?;
        *settings.values.lock().unwrap() = next.clone();
    }
    if let Some(target) = &next.last_target {
        target.validate()?;
    }
    Ok(if next.auto_connect {
        next.last_target
    } else {
        None
    })
}
#[tauri::command]
pub fn quit_app(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, std::sync::Arc<crate::AppState>>,
) -> Result<(), String> {
    main_only(&window)?;
    crate::shutdown(app, state.inner().clone());
    Ok(())
}
const RESET_MARKER: &str = "reset-pending";
/// Reset the app's own files. The display presets were already reset by the settings window
/// (it knows the defaults and keeps or drops each keyboard's display definitions). Applied at the
/// next start, so nothing saved while closing comes back. The keyboard's registration (the
/// credential in the OS store) is kept: it would need Studio unlock again.
#[tauri::command]
pub fn reset_settings(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, std::sync::Arc<crate::AppState>>,
    scope: String,
) -> Result<(), String> {
    main_only(&window)?;
    if !matches!(scope.as_str(), "display" | "all") {
        return Err("Unknown reset".into());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(RESET_MARKER), &scope).map_err(|e| e.to_string())?;
    if scope == "all" {
        let _ = app.autolaunch().disable();
    }
    diagnostics::record(
        &app,
        json!({"phase":"settings","action":"reset","state":scope,"message":"設定を初期化して再起動"}),
    );
    crate::finish(app, state.inner().clone(), true);
    Ok(())
}
pub fn apply_pending_reset(app: &tauri::AppHandle) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let Ok(scope) = std::fs::read_to_string(dir.join(RESET_MARKER)) else {
        return;
    };
    let mut files = vec!["placement-tauri.json", "app-theme.json"];
    if scope == "all" {
        files.push("app-settings.json");
    }
    for file in files {
        let _ = std::fs::remove_file(dir.join(file));
    }
    let _ = std::fs::remove_file(dir.join(RESET_MARKER));
}
#[tauri::command]
pub async fn open_conversion_docs(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    // Fixed documentation URL: no arbitrary paths or protocols from the webview.
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(target_os = "windows")]
    let program = "explorer";
    #[cfg(target_os = "linux")]
    let program = "xdg-open";
    tauri::async_runtime::spawn_blocking(move || {
        let status = std::process::Command::new(program)
            .arg("https://github.com/caksoylar/keymap-drawer/blob/main/CONFIGURATION.md#parse-configuration")
            .status().map_err(|e| e.to_string())?;
        if status.success() { Ok(()) } else { Err("説明ページを開けませんでした".into()) }
    }).await.map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn known_keyboards_are_newest_first_unique_and_include_the_old_last_target() {
        let t = |id: &str| SavedTarget {
            id: id.into(),
            name: "K".into(),
            profile_key: id.into(),
            kind: id.split(':').next().unwrap().into(),
            serial: None,
            alias: None,
        };
        let mut p = Preferences {
            last_target: Some(t("ble:old")),
            ..Preferences::default()
        };
        assert_eq!(known(&p).len(), 1);
        remember_known(&mut p, &t("usb:a"));
        remember_known(&mut p, &t("ble:b"));
        remember_known(&mut p, &t("usb:a"));
        let ids: Vec<_> = known(&p).into_iter().map(|t| t.id).collect();
        assert_eq!(ids, ["ble:old", "usb:a", "ble:b"]);
        for i in 0..20 {
            remember_known(&mut p, &t(&format!("usb:{i}")));
        }
        assert_eq!(known(&p).len(), KNOWN_LIMIT);
    }
    #[test]
    fn a_remembered_keyboard_keeps_its_serial_and_name_and_shares_the_name_by_serial() {
        let t = |id: &str, serial: Option<&str>| SavedTarget {
            id: id.into(),
            name: "LisM".into(),
            profile_key: id.into(),
            kind: id.split(':').next().unwrap().into(),
            serial: serial.map(String::from),
            alias: None,
        };
        let mut p = Preferences::default();
        remember_known(&mut p, &t("ble:a", Some("7FAA")));
        p.known_targets[0].alias = Some("自宅".into());
        remember_known(&mut p, &t("ble:a", None));
        assert_eq!(p.known_targets[0].serial.as_deref(), Some("7FAA"));
        assert_eq!(p.known_targets[0].alias.as_deref(), Some("自宅"));
        remember_known(&mut p, &t("usb:b", Some("7FAA")));
        assert_eq!(p.known_targets[0].alias.as_deref(), Some("自宅"));
        remember_known(&mut p, &t("usb:c", Some("12C4")));
        assert_eq!(p.known_targets[0].alias, None);
        let port = |id: &str| SavedTarget {
            profile_key: "usb-serial:ABC".into(),
            ..t(id, None)
        };
        remember_known(&mut p, &port("usb:COM3"));
        remember_known(&mut p, &port("usb:COM4"));
        let usb: Vec<_> = p.known_targets.iter().filter(|t| t.profile_key == "usb-serial:ABC").map(|t| t.id.as_str()).collect();
        assert_eq!(usb, ["usb:COM4"]);
        let mut bad = t("usb:d", Some("xyz"));
        assert!(bad.validate().is_err());
        bad.serial = None;
        bad.alias = Some("  ".into());
        assert!(bad.validate().is_err());
    }
    #[test]
    fn preferences_keep_devices_and_independent_settings_on_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut p = Preferences::default();
        assert!(p.tray_visible);
        assert!(p.automatic_updates);
        p.tray_visible = false;
        p.last_target = Some(SavedTarget {
            id: "ble:a".into(),
            profile_key: "ble:a".into(),
            kind: "ble".into(),
            name: "LisM".into(),
            serial: None,
            alias: None,
        });
        save(&path, &p).unwrap();
        let back: Preferences = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert!(!back.tray_visible);
        assert!(back.automatic_updates);
        assert_eq!(back.last_target.unwrap().id, "ble:a");
    }
    #[test]
    fn startup_targets_require_a_stable_matching_transport() {
        let mut target = SavedTarget {
            id: "ble:uuid".into(),
            profile_key: "ble:uuid".into(),
            kind: "ble".into(),
            name: "LisM".into(),
            serial: None,
            alias: None,
        };
        assert!(target.validate().is_ok());
        target.kind = "usb".into();
        assert!(target.validate().is_err());
        target.kind = "ble".into();
        target.profile_key.clear();
        assert!(target.validate().is_err());
    }
    #[test]
    fn the_language_migrates_survives_a_restart_and_never_costs_the_other_settings() {
        use crate::i18n::Preference;
        let old = json!({"trayVisible":false,"automaticUpdates":false,"displayShortcut":"F9"});
        let mut p: Preferences = serde_json::from_value(old.clone()).unwrap();
        assert_eq!(p.language, Preference::System);
        p.language = Preference::En;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        save(&path, &p).unwrap();
        let back: Preferences = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(back.language, Preference::En);
        for language in [json!("fr"), json!(1), json!(null)] {
            let mut damaged = old.clone();
            damaged["language"] = language;
            let p: Preferences = serde_json::from_value(damaged).unwrap();
            assert_eq!(p.language, Preference::System);
            assert!(!p.tray_visible && !p.automatic_updates);
            assert_eq!(p.display_shortcut, "F9");
        }
    }
    #[test]
    fn logging_defaults_migrate_and_options_roundtrip_with_existing_preferences() {
        let old: Preferences =
            serde_json::from_value(json!({"trayVisible":false,"automaticUpdates":true})).unwrap();
        assert_eq!(old.logging, diagnostics::LogOptions::default());
        let mut next = old;
        next.logging = diagnostics::LogOptions {
            enabled: false,
            level: diagnostics::Level::Debug,
        };
        let round: Preferences =
            serde_json::from_value(serde_json::to_value(&next).unwrap()).unwrap();
        assert_eq!(round.logging, next.logging);
        assert!(!round.tray_visible);
        assert!(serde_json::from_value::<diagnostics::LogOptions>(
            json!({"enabled":true,"level":"everything"})
        )
        .is_err());
    }
}
