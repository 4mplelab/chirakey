use crate::{i18n::t, window, AppState};
use std::sync::Arc;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager,
};
fn icon() -> tauri::image::Image<'static> {
    let mut pixels = vec![0u8; 32 * 32 * 4];
    for y in 0..32 {
        for x in 0..32 {
            let edge = (3..29).contains(&x)
                && (7..25).contains(&y)
                && (x < 5 || x >= 27 || y < 9 || y >= 23);
            let keys = (7..25).contains(&x)
                && (11..21).contains(&y)
                && ((x - 7) % 5 < 3)
                && ((y - 11) % 5 < 3);
            let i = (y * 32 + x) * 4;
            if edge || keys {
                pixels[i..i + 4].copy_from_slice(&[0, 0, 0, 255]);
            } else if !cfg!(target_os = "macos") {
                pixels[i..i + 4].copy_from_slice(&[235, 235, 235, 255]);
            }
        }
    }
    tauri::image::Image::new_owned(pixels, 32, 32)
}

/// Keep the standard macOS settings shortcut available even while resident.
#[cfg(target_os = "macos")]
fn settings_menu(app: &tauri::App, texts: &mut Texts) -> tauri::Result<()> {
    let menu = match app.menu() {
        Some(menu) => menu,
        None => Menu::default(app.handle())?,
    };
    if let Some(first) = menu.items()?.into_iter().next() {
        if let Some(application) = first.as_submenu() {
            let item = MenuItem::with_id(
                app,
                "settings-window",
                t("native.settings"),
                true,
                Some("CmdOrCtrl+,"),
            )?;
            application.insert(&item, 1)?;
            texts.push((item, "native.settings"));
            // Use our acknowledged shutdown path before NSApplication termination
            // so the webview can stop the firmware stream while IPC is still live.
            let count = application.items()?.len();
            application.remove_at(count - 1)?;
            let quit = MenuItem::with_id(
                app,
                "quit-window",
                t("native.quitApp"),
                true,
                Some("CmdOrCtrl+Q"),
            )?;
            application.append(&quit)?;
            texts.push((quit, "native.quitApp"));
        }
    }
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        if event.id.as_ref() == "quit-window" {
            let state = app.state::<Arc<AppState>>();
            crate::shutdown(app.clone(), state.inner().clone());
        }
        if event.id.as_ref() == "settings-window" {
            let _ = window::show_settings(app, window::SettingsOrigin::Menu);
        }
    });
    Ok(())
}

pub fn setup(app: &tauri::App, state: &Arc<AppState>) -> tauri::Result<()> {
    let mut texts = Texts::new();
    #[cfg(target_os = "macos")]
    settings_menu(app, &mut texts)?;
    let app_label = format!("Chirakey v{}", app.package_info().version);
    let version = MenuItem::with_id(app, "version", &app_label, false, None::<&str>)?;
    let version_separator = PredefinedMenuItem::separator(app)?;
    let visible = CheckMenuItem::with_id(
        app,
        "visible",
        &crate::shortcut::menu_label(app.handle()),
        true,
        state.options.lock().unwrap().enabled,
        None::<&str>,
    )?;
    let settings = MenuItem::with_id(app, "settings", t("native.settings"), true, None::<&str>)?;
    let reload = MenuItem::with_id(app, "reload", t("native.reloadKeymap"), false, None::<&str>)?;
    let devices = crate::devices::create(app)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", t("native.quit"), true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &version,
            &version_separator,
            &visible,
            &reload,
            &devices,
            &settings,
            &separator,
            &quit,
        ],
    )?;
    *state.tray_visible.lock().unwrap() = Some(visible);
    *state.tray_reload.lock().unwrap() = Some(reload);
    *state.device_menu.lock().unwrap() = Some(devices);
    texts.extend([(settings, "native.settings"), (quit, "native.quit")]);
    *state.menu_texts.lock().unwrap() = texts;
    TrayIconBuilder::with_id("keymap-viewer")
        // Windows' notification area shows the app's own icon; the macOS menu bar keeps the template.
        .icon(if cfg!(target_os = "macos") {
            icon()
        } else {
            app.default_window_icon()
                .map(|i| i.clone().to_owned())
                .unwrap_or_else(icon)
        })
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip(&app_label)
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| {
            let state = app.state::<Arc<AppState>>();
            match event.id.as_ref() {
                "visible" => {
                    let next = !state.options.lock().unwrap().enabled;
                    let _ = window::set_visible(app, state.inner(), next);
                }
                "settings" | "add-keyboard" => {
                    let _ = window::show_settings(app, window::SettingsOrigin::Menu);
                }
                "reload" => {
                    let app = app.clone();
                    let state = state.inner().clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = crate::reload::request(&app, &state).await;
                    });
                }
                "quit" => crate::shutdown(app.clone(), state.inner().clone()),
                id if id.starts_with("switch:") => {
                    let app = app.clone();
                    let state = state.inner().clone();
                    let action = id.to_string();
                    tauri::async_runtime::spawn(async move {
                        let _ = state.command(&app, &action).await;
                    });
                }
                _ => {}
            }
        })
        .build(app)?;
    Ok(())
}
/// Menu items whose text only depends on the language, with their message.
pub type Texts = Vec<(MenuItem<tauri::Wry>, &'static str)>;
/// After a language change. The keyboards in the menu follow when the settings window sends its list again.
pub fn relabel(app: &tauri::AppHandle) {
    let state = app.state::<Arc<AppState>>();
    for (item, key) in state.menu_texts.lock().unwrap().iter() {
        let _ = item.set_text(t(key));
    }
    // Setting a text waits for the main thread, so the lock it may want is not held meanwhile.
    let devices = state.device_menu.lock().unwrap().clone();
    if let Some(devices) = devices {
        let _ = devices.set_text(t("native.switchKeyboard"));
    }
    crate::shortcut::refresh_menu(app);
    crate::reload::sync_controls(app, state.inner());
}
pub fn sync_visibility(app: &tauri::AppHandle, state: &Arc<AppState>, options: &window::Options) {
    let item = state.tray_visible.lock().unwrap().clone();
    if let Some(item) = item {
        let _ = item.set_checked(options.enabled);
    }
    let _ = app.emit_to("main", "viewer:visibility", options.enabled);
}
