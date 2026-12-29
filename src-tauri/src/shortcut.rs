//! The shortcut that shows and hides the keymap, from any app.
use crate::{
    app_settings, diagnostics,
    i18n::{t, tf},
    main_only, window, AppState,
};
use serde_json::json;
use std::{str::FromStr, sync::Arc};
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// ⌃⌥K on macOS, Ctrl+Alt+K on Windows: the same keys on both (K for keymap).
pub const DEFAULT: &str = "Control+Alt+KeyK";

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                let Some(state) = handle.try_state::<Arc<AppState>>() else {
                    return;
                };
                let visible = state.options.lock().unwrap().enabled;
                if let Err(error) = window::set_visible(&handle, state.inner(), !visible) {
                    diagnostics::record(
                        &handle,
                        json!({"phase":"shortcut","level":"error","message":error}),
                    );
                }
            });
        })
        .build()
}
/// "Control+Alt+KeyK" as people read it: ⌃⌥K on macOS, Ctrl+Alt+K elsewhere.
pub fn display(value: &str, mac: bool) -> String {
    let mut parts: Vec<&str> = value.split('+').collect();
    let Some(code) = parts.pop() else {
        return String::new();
    };
    let key = match code {
        "ArrowUp" => "↑".to_string(),
        "ArrowDown" => "↓".to_string(),
        "ArrowLeft" => "←".to_string(),
        "ArrowRight" => "→".to_string(),
        _ => code
            .strip_prefix("Key")
            .or_else(|| code.strip_prefix("Digit"))
            .unwrap_or(code)
            .to_string(),
    };
    let names = parts.iter().map(|part| match (*part, mac) {
        ("Control", true) => "⌃",
        ("Alt", true) => "⌥",
        ("Shift", true) => "⇧",
        ("Super", true) => "⌘",
        ("Control", false) => "Ctrl",
        ("Super", false) => "Win",
        (other, _) => other,
    });
    if mac {
        names.chain([key.as_str()]).collect()
    } else {
        names.chain([key.as_str()]).collect::<Vec<_>>().join("+")
    }
}
/// The tray's 「キーマップを表示」 shows the shortcut that works right now.
pub fn menu_label(app: &tauri::AppHandle) -> String {
    let settings = app.state::<app_settings::Settings>();
    let value = settings.values.lock().unwrap().display_shortcut.clone();
    if value.is_empty() || settings.shortcut_error.lock().unwrap().is_some() {
        t("native.showKeymap").into()
    } else {
        let shortcut = display(&value, cfg!(target_os = "macos"));
        tf("native.showKeymapShortcut", &[("shortcut", &shortcut)])
    }
}
pub fn refresh_menu(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<Arc<AppState>>() {
        if let Some(item) = state.tray_visible.lock().unwrap().as_ref() {
            let _ = item.set_text(menu_label(app));
        }
    }
}
fn parse(value: &str) -> Result<Shortcut, String> {
    if value.len() > 64 {
        return Err("このキーの組み合わせは使えません".into());
    }
    Shortcut::from_str(value).map_err(|_| "このキーの組み合わせは使えません".to_string())
}
fn register(app: &tauri::AppHandle, value: &str) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    shortcuts.unregister_all().map_err(|e| e.to_string())?;
    if value.is_empty() {
        return Ok(());
    }
    shortcuts.register(parse(value)?).map_err(|e| {
        diagnostics::record(
            app,
            json!({"phase":"shortcut","level":"warn","message":format!("{value} を登録できません：{e}")}),
        );
        "ほかのアプリが使っているため、登録できませんでした。別のキーを選んでください。".to_string()
    })
}
/// At launch: a key taken by another app is shown in settings, and the app starts anyway.
pub fn apply_saved(app: &tauri::AppHandle) {
    let settings = app.state::<app_settings::Settings>();
    let value = settings.values.lock().unwrap().display_shortcut.clone();
    *settings.shortcut_error.lock().unwrap() = register(app, &value).err();
    refresh_menu(app);
}
#[tauri::command]
pub async fn shortcut_write(
    window: WebviewWindow,
    app: tauri::AppHandle,
    settings: State<'_, app_settings::Settings>,
    value: String,
) -> Result<app_settings::View, String> {
    main_only(&window)?;
    if !value.is_empty() {
        parse(&value)?;
    }
    let old = settings.values.lock().unwrap().display_shortcut.clone();
    if let Err(error) = register(&app, &value) {
        let _ = register(&app, &old);
        return Err(error);
    }
    if let Err(error) = settings.set_shortcut(value.clone()).await {
        let _ = register(&app, &old);
        return Err(error);
    }
    *settings.shortcut_error.lock().unwrap() = None;
    refresh_menu(&app);
    diagnostics::record(
        &app,
        json!({"phase":"settings","action":"displayShortcut","message":if value.is_empty(){"なし".to_string()}else{value}}),
    );
    app_settings::view(&app, &settings)
}
/// While the settings field listens for new keys, the current shortcut is let go,
/// so pressing it there doesn't hide the keymap.
#[tauri::command]
pub fn shortcut_recording(
    window: WebviewWindow,
    app: tauri::AppHandle,
    active: bool,
) -> Result<(), String> {
    main_only(&window)?;
    if active {
        app.global_shortcut()
            .unregister_all()
            .map_err(|e| e.to_string())
    } else {
        apply_saved(&app);
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_default_and_recorded_keys_parse() {
        for value in [DEFAULT, "Control+Shift+Digit1", "Alt+Super+F5", "F9"] {
            assert!(parse(value).is_ok(), "{value}");
        }
        assert!(parse("Control+Alt+Nope").is_err());
    }
    #[test]
    fn the_menu_shows_the_keys_like_each_os() {
        assert_eq!(display(DEFAULT, true), "⌃⌥K");
        assert_eq!(display(DEFAULT, false), "Ctrl+Alt+K");
        assert_eq!(display("Control+Shift+Super+ArrowUp", true), "⌃⇧⌘↑");
        assert_eq!(display("Alt+Digit1", false), "Alt+1");
    }
}
