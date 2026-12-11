use crate::{window, AppState};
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
fn settings_menu(app: &tauri::App) -> tauri::Result<()> {
    let menu = match app.menu() {
        Some(menu) => menu,
        None => Menu::default(app.handle())?,
    };
    if let Some(first) = menu.items()?.into_iter().next() {
        if let Some(application) = first.as_submenu() {
            let item =
                MenuItem::with_id(app, "settings-window", "設定…", true, Some("CmdOrCtrl+,"))?;
            application.insert(&item, 1)?;
            // Use our acknowledged shutdown path before NSApplication termination
            // so the webview can stop the firmware stream while IPC is still live.
            let count = application.items()?.len();
            application.remove_at(count - 1)?;
            application.append(&MenuItem::with_id(
                app,
                "quit-window",
                "Chirakeyを終了",
                true,
                Some("CmdOrCtrl+Q"),
            )?)?;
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
    #[cfg(target_os = "macos")]
    settings_menu(app)?;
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
    let settings = MenuItem::with_id(app, "settings", "設定…", true, None::<&str>)?;
    let reload = MenuItem::with_id(app, "reload", "キーマップを再読み込み", false, None::<&str>)?;
    let devices = crate::devices::create(app)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "終了", true, None::<&str>)?;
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
pub fn sync_visibility(app: &tauri::AppHandle, state: &Arc<AppState>, options: &window::Options) {
    let item = state.tray_visible.lock().unwrap().clone();
    if let Some(item) = item {
        let _ = item.set_checked(options.enabled);
    }
    let _ = app.emit_to("main", "viewer:visibility", options.enabled);
}
