use crate::{
    i18n::{t, tf},
    main_only, AppState,
};
use serde::Deserialize;
use std::sync::Arc;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu},
    Manager,
    State, WebviewWindow,
};

#[derive(Clone, Deserialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub kind: String,
}

fn validate(devices: &[Device], selected: &Option<String>) -> Result<(), String> {
    let mut ids = std::collections::HashSet::new();
    if devices.len() > 32 {
        return Err("Too many keyboards".into());
    }
    for device in devices {
        if device.id.is_empty()
            || device.id.len() > 512
            || device.name.len() > 384
            || !matches!(device.kind.as_str(), "usb" | "ble")
            || !ids.insert(&device.id)
        {
            return Err("Invalid keyboard list".into());
        }
    }
    if selected.as_ref().is_some_and(|id| !ids.contains(id)) {
        return Err("Unknown keyboard".into());
    }
    Ok(())
}

pub fn create(app: &tauri::App) -> tauri::Result<Submenu<tauri::Wry>> {
    let menu = Submenu::with_id(app, "keyboards", t("native.switchKeyboard"), true)?;
    menu.append(&MenuItem::with_id(
        app,
        "add-keyboard",
        t("native.addKeyboard"),
        true,
        None::<&str>,
    )?)?;
    Ok(menu)
}

#[tauri::command]
pub fn device_menu(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    devices: Vec<Device>,
    selected: Option<String>,
    busy: bool,
) -> Result<(), String> {
    main_only(&window)?;
    validate(&devices, &selected)?;
    let Some(menu) = state.device_menu.lock().unwrap().clone() else {
        return Ok(());
    };
    while menu.remove_at(0).map_err(|e| e.to_string())?.is_some() {}
    for device in &devices {
        let duplicate = devices
            .iter()
            .filter(|d| d.name == device.name && d.kind == device.kind)
            .count()
            > 1;
        let suffix = if duplicate {
            format!(
                " · {}",
                device
                    .id
                    .chars()
                    .rev()
                    .take(8)
                    .collect::<String>()
                    .chars()
                    .rev()
                    .collect::<String>()
            )
        } else {
            String::new()
        };
        let transport = if device.kind == "usb" { "USB" } else { "BLE" };
        let entry = [("name", device.name.as_str()), ("transport", transport)];
        let name = tf("native.keyboardEntry", &entry) + &suffix;
        menu.append(
            &CheckMenuItem::with_id(
                &app,
                format!("switch:{}", device.id),
                name,
                !busy,
                selected.as_ref() == Some(&device.id),
                None::<&str>,
            )
            .map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
    }
    if !devices.is_empty() {
        menu.append(&PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    }
    menu.append(
        &MenuItem::with_id(&app, "add-keyboard", t("native.addKeyboard"), !busy, None::<&str>)
            .map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// The keymap window's keyboard button: the same list as the menu bar's 「接続先を切り替え」.
#[tauri::command]
pub fn keyboard_menu(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    crate::access::require(window.label(), crate::access::Scope::OpenSettings)?;
    let source = state
        .device_menu
        .lock()
        .unwrap()
        .clone()
        .ok_or("Keyboard menu unavailable")?;
    // A copy: the tray menu's submenu is already attached there (one parent per native menu).
    let app = window.app_handle();
    let menu = Menu::new(app).map_err(|e| e.to_string())?;
    for item in source.items().map_err(|e| e.to_string())? {
        match item {
            MenuItemKind::Check(item) => menu.append(
                &CheckMenuItem::with_id(
                    app,
                    item.id().clone(),
                    item.text().map_err(|e| e.to_string())?,
                    item.is_enabled().map_err(|e| e.to_string())?,
                    item.is_checked().map_err(|e| e.to_string())?,
                    None::<&str>,
                )
                .map_err(|e| e.to_string())?,
            ),
            MenuItemKind::MenuItem(item) => menu.append(
                &MenuItem::with_id(
                    app,
                    item.id().clone(),
                    item.text().map_err(|e| e.to_string())?,
                    item.is_enabled().map_err(|e| e.to_string())?,
                    None::<&str>,
                )
                .map_err(|e| e.to_string())?,
            ),
            MenuItemKind::Predefined(_) => {
                menu.append(&PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?)
            }
            _ => Ok(()),
        }
        .map_err(|e| e.to_string())?;
    }
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selection_must_be_in_the_unique_keyboard_list() {
        let device = Device {
            id: "usb:a".into(),
            name: "Keys".into(),
            kind: "usb".into(),
        };
        assert!(validate(&[device.clone()], &Some(device.id.clone())).is_ok());
        assert!(validate(&[device.clone()], &Some("usb:other".into())).is_err());
        assert!(validate(&[device.clone(), device], &None).is_err());
    }
}
