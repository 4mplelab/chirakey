use crate::{main_only, AppState};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{Emitter, Manager, State, WebviewWindow};
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Preference {
    System,
    Light,
    Dark,
}
impl Preference {
    pub fn native(self) -> Option<tauri::Theme> {
        match self {
            Self::System => None,
            Self::Light => Some(tauri::Theme::Light),
            Self::Dark => Some(tauri::Theme::Dark),
        }
    }
}
fn path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|p| p.join("app-theme.json"))
        .map_err(|e| e.to_string())
}
fn save(app: &tauri::AppHandle, value: Preference) -> Result<(), String> {
    let p = path(app)?;
    std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
    let temp = p.with_extension("json.tmp");
    std::fs::write(
        &temp,
        serde_json::to_vec(&value).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    std::fs::rename(temp, p).map_err(|e| e.to_string())
}
fn legacy_theme(value: &serde_json::Value) -> Preference {
    let background = value["profiles"]
        .as_array()
        .and_then(|p| p.iter().find(|p| p["id"] == value["selected"]))
        .and_then(|p| p["style"]["background"].as_str());
    match background {
        Some("#202124") => Preference::Dark,
        Some("#f5f5f2") => Preference::Light,
        _ => Preference::System,
    }
}
pub fn load(app: &tauri::AppHandle, profiles: &serde_json::Value) -> Preference {
    if let Some(value) = path(app)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
    {
        return value;
    }
    let value = legacy_theme(profiles);
    if let Err(e) = save(app, value) {
        eprintln!("Theme preference could not be saved: {e}");
    }
    value
}
#[tauri::command]
pub fn theme_read(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
) -> Result<Preference, String> {
    if !["main", "overlay", "gear", "update"].contains(&window.label()) {
        return Err("Invalid window".into());
    }
    Ok(*state.theme.lock().unwrap())
}
#[tauri::command]
pub fn theme_write(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    value: Preference,
) -> Result<(), String> {
    main_only(&window)?;
    save(&app, value)?;
    *state.theme.lock().unwrap() = value;
    app.set_theme(value.native());
    app.emit("viewer:theme", value).map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn theme_is_separate_and_only_named_values_are_valid() {
        assert!(serde_json::from_str::<Preference>("\"invalid\"").is_err());
        assert!(matches!(
            legacy_theme(
                &serde_json::json!({"selected":"a","profiles":[{"id":"a","style":{"background":"#202124"}}]})
            ),
            Preference::Dark
        ));
        assert!(matches!(
            legacy_theme(&serde_json::json!({})),
            Preference::System
        ));
        assert!(matches!(
            legacy_theme(
                &serde_json::json!({"selected":"standard","profiles":[{"id":"standard","style":{"background":"auto"}}]})
            ),
            Preference::System
        ));
        assert!(matches!(
            legacy_theme(
                &serde_json::json!({"selected":"legacy","profiles":[{"id":"legacy","style":{"background":"#f5f5f2"}}]})
            ),
            Preference::Light
        ));
        assert_eq!(
            serde_json::to_string(&Preference::System).unwrap(),
            "\"system\""
        );
    }
}
