use crate::{access, main_only, AppState};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{Emitter, State, WebviewWindow};

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ConnectionState {
    visible: bool,
    connected: bool,
    busy: bool,
    name: String,
    #[serde(default)]
    phase: Option<ConnectionPhase>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum ConnectionPhase {
    Connecting,
    Recovering,
    Handoff,
    Ready,
    Error,
    Disconnected,
}
pub fn sync(app: &tauri::AppHandle, state: &Arc<AppState>) {
    let value = state.cache.lock().unwrap()["connectionControls"].clone();
    if !value.is_object() {
        return;
    }
    for label in ["overlay", "gear"] {
        let _ = app.emit_to(label, "viewer:connection", value.clone());
    }
}
#[tauri::command]
pub fn connection_state(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    value: ConnectionState,
) -> Result<(), String> {
    main_only(&window)?;
    if value.name.len() > 384 || value.name.chars().any(char::is_control) {
        return Err("Invalid keyboard name".into());
    }
    state.cache.lock().unwrap()["connectionControls"] =
        serde_json::to_value(value).map_err(|e| e.to_string())?;
    sync(&app, state.inner());
    Ok(())
}
#[tauri::command]
pub async fn connection_toggle(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    access::require(window.label(), access::Scope::Reload)?;
    let value: ConnectionState =
        serde_json::from_value(state.cache.lock().unwrap()["connectionControls"].clone())
            .map_err(|_| "接続先がありません")?;
    if !value.visible || value.busy {
        return Err("接続処理中、または前回の接続先がありません".into());
    }
    state.command(&app, "toggle-connection").await
}
