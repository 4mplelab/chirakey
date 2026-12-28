use crate::{access, i18n::t, AppState};
use serde_json::{json, Value};
use std::sync::{atomic::Ordering, Arc};
use tauri::{Emitter, State, WebviewWindow};

fn available(cache: &Value, owns: bool, yielding: bool, exiting: bool) -> bool {
    (cache["status"] == "ready" || cache["status"] == "locked" && cache["canReload"] == true)
        && cache["snapshot"].is_object()
        && cache["snapshot"]["demo"] == false
        && owns
        && !yielding
        && !exiting
}

pub fn sync_controls(app: &tauri::AppHandle, state: &Arc<AppState>) {
    crate::connection_controls::sync(app, state);
    let cache = state.cache.lock().unwrap().clone();
    let busy = state.reloading.load(Ordering::Acquire);
    let enabled = !busy
        && available(
            &cache,
            state.gate.owns(),
            state.yielding.load(Ordering::Acquire),
            state.exiting.load(Ordering::Acquire),
        );
    let item = state.tray_reload.lock().unwrap().clone();
    if let Some(item) = item {
        let _ = item.set_enabled(enabled);
        let _ = item.set_text(t(if busy {
            "native.reloadingKeymap"
        } else {
            "native.reloadKeymap"
        }));
    }
    let status = json!({"enabled":enabled,"busy":busy,"message":cache["reloadMessage"]});
    for label in ["main", "gear", "overlay"] {
        let _ = app.emit_to(label, "viewer:reload", status.clone());
    }
}

pub async fn request(app: &tauri::AppHandle, state: &Arc<AppState>) -> Result<(), String> {
    let cache = state.cache.lock().unwrap().clone();
    if !available(
        &cache,
        state.gate.owns(),
        state.yielding.load(Ordering::Acquire),
        state.exiting.load(Ordering::Acquire),
    ) || state.transport.is_closed().await
    {
        return Err("キーボードに接続し、Studioのロックを解除してください".into());
    }
    if state
        .reloading
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("キーマップを再読み込み中です".into());
    }
    state.cache.lock().unwrap()["reloadMessage"] = Value::Null;
    sync_controls(app, state);
    let result = state.command(app, "reload").await;
    state.reloading.store(false, Ordering::Release);
    state.cache.lock().unwrap()["reloadMessage"] = json!(match &result {
        Ok(()) => "キーマップを再読み込みしました".to_string(),
        Err(error) => error.clone(),
    });
    sync_controls(app, state);
    result
}

#[tauri::command]
pub async fn reload_keymap(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    access::require(window.label(), access::Scope::Reload)?;
    request(&app, state.inner()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_ready_real_source_with_ownership_can_reload() {
        let cache = json!({"status":"ready","snapshot":{"demo":false}});
        assert!(available(&cache, true, false, false));
        assert!(!available(&cache, false, false, false));
        assert!(!available(&cache, true, true, false));
        assert!(!available(&cache, true, false, true));
        for status in ["locked", "disconnected", "connecting", "error"] {
            let mut value = cache.clone();
            value["status"] = json!(status);
            assert!(!available(&value, true, false, false));
        }
        assert!(!available(
            &json!({"status":"ready","snapshot":{"demo":true}}),
            true,
            false,
            false
        ));
        assert!(!available(&json!({"status":"ready"}), true, false, false));
        assert!(available(
            &json!({"status":"locked","canReload":true,"snapshot":{"demo":false}}),
            true,
            false,
            false
        ));
        assert!(!available(
            &json!({"status":"disconnected","canReload":true,"snapshot":{"demo":false}}),
            true,
            false,
            false
        ));
    }
}
