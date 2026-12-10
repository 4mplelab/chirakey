use crate::{main_only, AppState};
use serde_json::Value;
use std::sync::Arc;
use tauri::{Emitter, Manager, State, WebviewWindow};
fn path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|p| p.join("appearance-profiles.json"))
        .map_err(|e| e.to_string())
}
fn validate(value: &Value) -> Result<(), String> {
    if value.to_string().len() > 1_000_000 || ![1, 2, 3].iter().any(|v| value["version"] == *v) {
        return Err("表示プリセットの形式が不正です".into());
    }
    let profiles = value["profiles"]
        .as_array()
        .filter(|p| !p.is_empty() && p.len() <= 64)
        .ok_or("プリセット数が不正です")?;
    let mut ids = std::collections::HashSet::new();
    for p in profiles {
        let id = p["id"]
            .as_str()
            .filter(|s| {
                !s.is_empty()
                    && s.len() <= 64
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
            })
            .ok_or("プリセットIDが不正です")?;
        if !ids.insert(id)
            || p["name"]
                .as_str()
                .is_none_or(|s| s.trim().is_empty() || s.chars().count() > 80)
            || !p["style"].is_object()
        {
            return Err("プリセットの内容が不正です".into());
        }
    }
    if !value["selected"].as_str().is_some_and(|s| ids.contains(s)) {
        return Err("選択中のプリセットがありません".into());
    }
    if let Some(raw) = value.get("bindings") {
        let bindings = raw
            .as_array()
            .filter(|b| b.len() <= 256)
            .ok_or("キーボード別の保存情報が不正です")?;
        let mut keys = std::collections::HashSet::new();
        for b in bindings {
            let key = b["key"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 512)
                .ok_or("キーボードの識別子が不正です")?;
            if !keys.insert(key) || !b["profileId"].as_str().is_some_and(|id| ids.contains(id)) {
                return Err("キーボード別のプリセット指定が不正です".into());
            }
            if let Some(definitions) = b.get("definitions") {
                if !definitions.is_object() {
                    return Err("キーボードの表示用定義が不正です".into());
                }
            }
        }
    }
    if let Some(key) = value.get("activeKey").filter(|v| !v.is_null()) {
        if !key.is_string()
            || !value["bindings"].as_array().is_some_and(|bindings| {
                bindings
                    .iter()
                    .any(|b| b["key"] == *key && b["profileId"] == value["selected"])
            })
        {
            return Err("表示中のキーボード指定が不正です".into());
        }
    }
    Ok(())
}
pub fn load(app: &tauri::AppHandle) -> Value {
    let result = (|| {
        let p = path(app)?;
        if !p.exists() {
            return Ok(Value::Null);
        }
        let bytes = std::fs::read(p).map_err(|e| e.to_string())?;
        let value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        validate(&value)?;
        Ok::<_, String>(value)
    })();
    match result {
        Ok(value) => value,
        Err(error) => serde_json::json!({"loadError":error}),
    }
}
pub fn selected(value: &Value) -> Value {
    let mut style = value["profiles"]
        .as_array()
        .and_then(|p| p.iter().find(|p| p["id"] == value["selected"]))
        .map(|p| p["style"].clone())
        .unwrap_or(Value::Null);
    if let Some(definitions) = value["bindings"]
        .as_array()
        .and_then(|bindings| {
            bindings
                .iter()
                .find(|b| value["activeKey"].is_string() && b["key"] == value["activeKey"])
        })
        .and_then(|b| b.get("definitions"))
    {
        if style.is_object() {
            style["definitions"] = definitions.clone();
        }
    } else if value["activeKey"].is_string() && style.is_object() {
        // A preset imported for another keyboard must not invent combos for this one.
        style["definitions"] = serde_json::json!({"combos":[],"behaviors":{},"keys":[]});
    }
    style
}
#[tauri::command]
pub fn profiles_read(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
) -> Result<Value, String> {
    main_only(&window)?;
    Ok(state.appearance.lock().unwrap().clone())
}
#[tauri::command]
pub fn profiles_write(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    value: Value,
) -> Result<(), String> {
    main_only(&window)?;
    validate(&value)?;
    let p = path(&app)?;
    std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
    let temp = p.with_extension("json.tmp");
    std::fs::write(
        &temp,
        serde_json::to_vec(&value).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    std::fs::rename(&temp, &p).map_err(|e| e.to_string())?;
    *state.appearance.lock().unwrap() = value.clone();
    app.emit_to(
        "gear",
        "keymap:data",
        serde_json::json!({"appearance":selected(&value)}),
    )
    .map_err(|e| e.to_string())?;
    app.emit_to(
        "overlay",
        "keymap:data",
        serde_json::json!({"appearance":selected(&value)}),
    )
    .map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keyboard_definitions_override_the_preset_and_unknown_targets_get_none() {
        let mut v = serde_json::json!({"version":3,"selected":"standard","activeKey":"ble:a","profiles":[{"id":"standard","name":"Standard","style":{"keyFill":"#112233","definitions":{"combos":[{"legacy":true}]}}}],"bindings":[{"key":"ble:a","profileId":"standard","definitions":{"combos":[{"keyboard":true}],"behaviors":{},"keys":[]}}]});
        assert!(validate(&v).is_ok());
        assert_eq!(selected(&v)["definitions"]["combos"][0]["keyboard"], true);
        assert_eq!(selected(&v)["keyFill"], "#112233");
        v["bindings"][0]
            .as_object_mut()
            .unwrap()
            .remove("definitions");
        assert_eq!(selected(&v)["definitions"]["combos"], serde_json::json!([]));
        v["activeKey"] = Value::Null;
        assert_eq!(selected(&v)["definitions"]["combos"][0]["legacy"], true);
        v["activeKey"] = serde_json::json!("unknown");
        assert!(validate(&v).is_err());
        v["activeKey"] = Value::Null;
        v["bindings"][0]["definitions"] = serde_json::json!([]);
        assert!(validate(&v).is_err());
    }
    #[test]
    fn accepts_legacy_profiles_but_rejects_invalid_keyboard_bindings() {
        let mut v = serde_json::json!({"version":1,"selected":"dark","profiles":[{"id":"dark","name":"Dark","style":{}}]});
        assert!(validate(&v).is_ok());
        v["bindings"] = serde_json::json!([{"key":"ble:1234","profileId":"dark"}]);
        assert!(validate(&v).is_ok());
        v["bindings"][0]["profileId"] = serde_json::json!("missing");
        assert!(validate(&v).is_err());
        v["bindings"][0]["profileId"] = serde_json::json!("dark");
        let b = v["bindings"][0].clone();
        v["bindings"].as_array_mut().unwrap().push(b);
        assert!(validate(&v).is_err());
    }
    #[test]
    fn rejects_duplicate_ids_and_missing_selection() {
        let mut v = serde_json::json!({"version":1,"selected":"a","profiles":[{"id":"a","name":"LisM","style":{}}]});
        assert!(validate(&v).is_ok());
        v["selected"] = serde_json::json!("b");
        assert!(validate(&v).is_err());
        v["selected"] = serde_json::json!("a");
        let p = v["profiles"][0].clone();
        v["profiles"].as_array_mut().unwrap().push(p);
        assert!(validate(&v).is_err());
    }
}

#[tauri::command]
pub fn viewport_change(
    window: WebviewWindow,
    app: tauri::AppHandle,
    value: Value,
) -> Result<(), String> {
    if window.label() != "overlay" {
        return Err("Permission denied for this window".into());
    }
    validate_viewport(&value)?;
    app.emit_to("main", "viewer:viewport", value)
        .map_err(|e| e.to_string())
}
fn validate_viewport(value: &Value) -> Result<(), String> {
    if !value.as_object().is_some_and(|o| o.len() == 3) {
        return Err("表示範囲が不正です".into());
    }
    for (key, min, max) in [("zoom", 1.0, 5.0), ("x", 0.0, 1.0), ("y", 0.0, 1.0)] {
        if !value[key]
            .as_f64()
            .is_some_and(|v| v.is_finite() && v >= min && v <= max)
        {
            return Err("表示範囲が不正です".into());
        }
    }
    Ok(())
}
#[cfg(test)]
mod viewport_tests {
    use super::*;
    #[test]
    fn rejects_invalid_zoom_and_pan() {
        assert!(validate_viewport(&serde_json::json!({"zoom":2,"x":0.2,"y":0.8})).is_ok());
        for bad in [
            serde_json::json!({"zoom":0,"x":0.5,"y":0.5}),
            serde_json::json!({"zoom":2,"x":-1,"y":0.5}),
            Value::Null,
        ] {
            assert!(validate_viewport(&bad).is_err());
        }
    }
}
