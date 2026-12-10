use crate::{main_only, AppState};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{sync::Arc, time::Duration};
use tauri::{Emitter, Manager, State, WebviewWindow};
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WindowMode {
    #[default]
    Auto,
    Normal,
    Overlay,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Options {
    pub enabled: bool,
    pub opacity: f64,
    pub keymap_opacity: Option<f64>,
    pub window_mode: WindowMode,
    pub follow: bool,
    pub highlight: bool,
    pub layer: usize,
    pub width: f64,
    pub height: f64,
    pub x: Option<f64>,
    pub y: Option<f64>,
    #[serde(skip)]
    pub editing: bool,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            enabled: true,
            opacity: 0.8,
            keymap_opacity: None,
            window_mode: WindowMode::Auto,
            follow: true,
            highlight: true,
            layer: 0,
            width: 780.,
            height: 270.,
            x: None,
            y: None,
            editing: false,
        }
    }
}
impl Options {
    pub fn normal_window(&self) -> bool {
        self.window_mode == WindowMode::Normal
            || (self.window_mode == WindowMode::Auto && self.opacity >= 1.)
    }

    fn bounded(mut self) -> Self {
        self.opacity = if self.opacity.is_finite() {
            self.opacity.clamp(0., 1.)
        } else {
            0.8
        };
        self.keymap_opacity = self
            .keymap_opacity
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0., 1.));
        self.width = if self.width.is_finite() {
            self.width.clamp(320., 1600.)
        } else {
            780.
        };
        self.height = if self.height.is_finite() {
            self.height.clamp(140., 800.)
        } else {
            270.
        };
        self.layer = self.layer.min(31);
        self.editing &= self.enabled && !self.normal_window();
        self
    }
}
fn path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|p| p.join("placement-tauri.json"))
        .map_err(|e| e.to_string())
}
pub fn load(app: &tauri::AppHandle) -> Options {
    path(app)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|bytes| serde_json::from_slice::<Options>(&bytes).ok())
        .unwrap_or_default()
        .bounded()
}
fn save(app: &tauri::AppHandle, options: &Options) -> Result<(), String> {
    let path = path(app)?;
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(
        path,
        serde_json::to_vec(options).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}
fn send_options(app: &tauri::AppHandle, options: &Options) -> Result<(), String> {
    app.emit_to(
        "overlay",
        "keymap:data",
        serde_json::json!({"options":options,"editing":options.editing}),
    )
    .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn preferences(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
) -> Result<Options, String> {
    main_only(&window)?;
    Ok(state.options.lock().unwrap().clone())
}
#[tauri::command]
pub fn configure(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    value: Value,
) -> Result<(), String> {
    main_only(&window)?;
    let mut options: Options = serde_json::from_value(value.clone()).map_err(|e| e.to_string())?;
    options.editing = value["editing"].as_bool().unwrap_or(false);
    options = options.bounded();
    apply_options(&app, state.inner(), options)
}
pub fn apply_options(
    app: &tauri::AppHandle,
    state: &Arc<AppState>,
    options: Options,
) -> Result<(), String> {
    let options = options.bounded();
    state
        .position_ready
        .store(false, std::sync::atomic::Ordering::Release);
    let overlay = app
        .get_webview_window("overlay")
        .ok_or("Display window unavailable")?;
    let normal = options.normal_window();
    // Changing decorations can shift the native frame; restore the requested
    // client size and position afterward, rather than saving the shifted frame.
    overlay.set_decorations(normal).map_err(|e| e.to_string())?;
    overlay
        .set_size(tauri::LogicalSize::new(options.width, options.height))
        .map_err(|e| e.to_string())?;
    if let (Some(x), Some(y)) = (options.x, options.y) {
        overlay
            .set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
    } else if let Some(monitor) = overlay.primary_monitor().map_err(|e| e.to_string())? {
        let p = monitor.position();
        let size = monitor.size();
        let scale = monitor.scale_factor();
        let x = p.x as f64 / scale + (size.width as f64 / scale - options.width) / 2.;
        let y = p.y as f64 / scale + size.height as f64 / scale - options.height - 40.;
        overlay
            .set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
    }
    overlay
        .set_always_on_top(!normal)
        .map_err(|e| e.to_string())?;
    // Native shadows can add a rectangular outline behind the rounded web surface.
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    overlay.set_shadow(normal).map_err(|e| e.to_string())?;
    overlay
        .set_resizable(normal || options.editing)
        .map_err(|e| e.to_string())?;
    overlay
        .set_ignore_cursor_events(!normal && !options.editing)
        .map_err(|e| e.to_string())?;
    overlay
        .set_focusable(normal || options.editing)
        .map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    overlay
        .set_skip_taskbar(!normal)
        .map_err(|e| e.to_string())?;
    overlay.set_closable(normal).map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "linux"))]
    {
        overlay.set_minimizable(normal).map_err(|e| e.to_string())?;
        overlay.set_maximizable(normal).map_err(|e| e.to_string())?;
    }
    crate::overlay_platform::prepare(&overlay, !normal)?;
    #[cfg(target_os = "macos")]
    app.set_activation_policy(if normal || !crate::app_settings::tray_visible(app) {
        tauri::ActivationPolicy::Regular
    } else {
        tauri::ActivationPolicy::Accessory
    })
    .map_err(|e| e.to_string())?;
    if options.enabled {
        // Updating preferences must not raise the display over the settings window.
        if !overlay.is_visible().map_err(|e| e.to_string())? {
            overlay.show().map_err(|e| e.to_string())?;
        }
    } else {
        overlay.hide().map_err(|e| e.to_string())?;
    }
    if options.editing {
        overlay.set_focus().map_err(|e| e.to_string())?;
    }
    *state.options.lock().unwrap() = options.clone();
    state
        .position_ready
        .store(true, std::sync::atomic::Ordering::Release);
    save(&app, &options)?;
    send_options(&app, &options)?;
    crate::native_input::refresh(app, state);
    sync_gear(app, state, &options)?;
    if let Some(settings) = app.get_webview_window("main") {
        settings_focus_changed(app, settings.is_focused().unwrap_or(false));
    }
    crate::resident::sync_visibility(app, state, &options);
    Ok(())
}

pub struct Resize {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
#[tauri::command]
pub fn adjust(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    action: String,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), String> {
    if window.label() != "overlay" || !state.options.lock().unwrap().editing {
        return Err("調整モードではありません".into());
    }
    match action.as_str() {
        "resize-start" => {
            let (x, y) = (
                x.filter(|x| x.is_finite()).ok_or("Invalid pointer")?,
                y.filter(|y| y.is_finite()).ok_or("Invalid pointer")?,
            );
            let size = window.inner_size().map_err(|e| e.to_string())?;
            let scale = window.scale_factor().map_err(|e| e.to_string())?;
            *state.resize.lock().unwrap() = Some(Resize {
                x,
                y,
                width: size.width as f64 / scale,
                height: size.height as f64 / scale,
            });
            Ok(())
        }
        "resize" => {
            let (x, y) = (
                x.filter(|x| x.is_finite()).ok_or("Invalid pointer")?,
                y.filter(|y| y.is_finite()).ok_or("Invalid pointer")?,
            );
            let current = state.resize.lock().unwrap();
            let start = current.as_ref().ok_or("No resize in progress")?;
            let width = (start.width + x - start.x).clamp(320., 1600.);
            let height = (start.height + y - start.y).clamp(140., 800.);
            window
                .set_size(tauri::LogicalSize::new(width, height))
                .map_err(|e| e.to_string())
        }
        "resize-end" => {
            *state.resize.lock().unwrap() = None;
            remember(&app, state.inner().clone());
            Ok(())
        }
        "finish" => {
            *state.resize.lock().unwrap() = None;
            let options = {
                let mut options = state.options.lock().unwrap();
                options.editing = false;
                options.clone()
            };
            apply_options(&app, state.inner(), options)?;
            remember(&app, state.inner().clone());
            Ok(())
        }
        _ => Err("Unknown adjustment".into()),
    }
}
pub fn remember(app: &tauri::AppHandle, state: Arc<AppState>) {
    if !state
        .position_ready
        .load(std::sync::atomic::Ordering::Acquire)
    {
        return;
    }
    let Some(window) = app.get_webview_window("overlay") else {
        return;
    };
    let (Ok(position), Ok(size), Ok(scale)) = (
        window.outer_position(),
        window.inner_size(),
        window.scale_factor(),
    ) else {
        return;
    };
    let options = {
        let mut options = state.options.lock().unwrap();
        options.x = Some(position.x as f64 / scale);
        options.y = Some(position.y as f64 / scale);
        options.width = size.width as f64 / scale;
        options.height = size.height as f64 / scale;
        options.clone()
    };
    let _ = app.emit_to("main", "viewer:placement", options.clone());
    if let Some(previous) = state.save_task.lock().unwrap().take() {
        previous.abort();
    }
    let app = app.clone();
    let task = tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(150)).await;
        let _ = save(&app, &options);
    });
    *state.save_task.lock().unwrap() = Some(task);
}
#[tauri::command]
pub fn overlay_ready(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    if window.label() != "overlay" {
        return Err("Invalid display window".into());
    }
    let mut cache = state.cache.lock().unwrap().clone();
    let options = state.options.lock().unwrap().clone();
    cache["options"] = serde_json::to_value(&options).map_err(|e| e.to_string())?;
    cache["editing"] = Value::Bool(options.editing);
    cache["appearance"] = crate::appearance::selected(&state.appearance.lock().unwrap());
    app.emit_to("overlay", "keymap:data", cache)
        .map_err(|e| e.to_string())?;
    crate::reload::sync_controls(&app, state.inner());
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn opacity_link_is_backward_compatible_and_independent_when_set() {
        let legacy: Options = serde_json::from_str(r#"{"opacity":0.3}"#).unwrap();
        assert_eq!(legacy.keymap_opacity, None);
        let independent = Options {
            opacity: 0.,
            keymap_opacity: Some(1.),
            ..Default::default()
        }
        .bounded();
        assert_eq!(independent.opacity, 0.);
        assert_eq!(independent.keymap_opacity, Some(1.));
        assert!(!independent.normal_window());
        let restored: Options =
            serde_json::from_value(serde_json::to_value(independent).unwrap()).unwrap();
        assert_eq!(restored.keymap_opacity, Some(1.));
        let limited = Options {
            opacity: -1.,
            keymap_opacity: Some(2.),
            ..Default::default()
        }
        .bounded();
        assert_eq!(limited.opacity, 0.);
        assert_eq!(limited.keymap_opacity, Some(1.));
        let invalid = Options {
            keymap_opacity: Some(f64::NAN),
            ..Default::default()
        }
        .bounded();
        assert_eq!(invalid.keymap_opacity, None);
    }
    #[test]
    fn automatic_mode_becomes_interactive_only_at_full_opacity() {
        let mut options = Options::default();
        assert!(!options.normal_window());
        options.opacity = 0.99;
        assert!(!options.normal_window());
        options.opacity = 1.;
        assert!(options.normal_window());
        options.window_mode = WindowMode::Overlay;
        assert!(!options.normal_window());
        options.window_mode = WindowMode::Normal;
        options.opacity = 0.3;
        assert!(options.normal_window());
        options.editing = true;
        options = options.bounded();
        assert!(!options.editing);
        let restored: Options =
            serde_json::from_value(serde_json::to_value(options).unwrap()).unwrap();
        assert!(restored.normal_window());
    }
    #[test]
    fn options_are_bounded_and_editing_is_not_persisted() {
        let legacy: Options = serde_json::from_str(r#"{"width":640}"#).unwrap();
        assert!(legacy.highlight);
        let off: Options = serde_json::from_str(r#"{"highlight":false}"#).unwrap();
        assert!(!off.highlight);
        assert_eq!(serde_json::to_value(off).unwrap()["highlight"], false);
        let value = Options {
            opacity: 100.,
            width: 1.,
            height: f64::INFINITY,
            layer: 100,
            enabled: false,
            editing: true,
            ..Default::default()
        }
        .bounded();
        assert_eq!(value.opacity, 1.);
        assert_eq!(value.width, 320.);
        assert_eq!(value.height, 270.);
        assert_eq!(value.layer, 31);
        assert!(!value.editing);
        assert!(serde_json::to_value(value)
            .unwrap()
            .get("editing")
            .is_none());
    }
}

pub fn sync_gear(
    app: &tauri::AppHandle,
    state: &Arc<AppState>,
    options: &Options,
) -> Result<(), String> {
    let gear = app
        .get_webview_window("gear")
        .ok_or("Gear window unavailable")?;
    if !options.enabled || options.normal_window() {
        gear.hide().map_err(|e| e.to_string())?;
        crate::overlay_platform::hide_controls(&gear)?;
        return Ok(());
    }
    gear.set_size(tauri::LogicalSize::new(154., 28.))
        .map_err(|e| e.to_string())?;
    position_gear(app)?;
    if !gear.is_visible().map_err(|e| e.to_string())? {
        gear.show().map_err(|e| e.to_string())?;
    }
    gear.set_ignore_cursor_events(false)
        .map_err(|e| e.to_string())?;
    gear.set_focusable(false).map_err(|e| e.to_string())?;
    gear.set_always_on_top(!options.normal_window())
        .map_err(|e| e.to_string())?;
    crate::overlay_platform::prepare(&gear, !options.normal_window())?;
    app.emit_to(
        "gear",
        "viewer:gear",
        serde_json::json!({"normal":options.normal_window(),"editing":options.editing,"options":options,"appearance":crate::appearance::selected(&state.appearance.lock().unwrap())}),
    )
    .map_err(|e| e.to_string())?;
    crate::reload::sync_controls(app, state);
    Ok(())
}
/// Geometry updates must not re-show/style the controls or resend their state.
/// On macOS movement itself is handled by AppKit's child-window relationship.
pub fn placement_changed(app: &tauri::AppHandle, resized: bool) {
    if resized || !cfg!(target_os = "macos") {
        let _ = position_gear(app);
    }
}
fn position_gear(app: &tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<Arc<AppState>>();
    let options = state.options.lock().unwrap().clone();
    if !options.enabled || options.normal_window() {
        return Ok(());
    }
    let overlay = app
        .get_webview_window("overlay")
        .ok_or("Display window unavailable")?;
    let gear = app
        .get_webview_window("gear")
        .ok_or("Gear window unavailable")?;
    #[cfg(target_os = "macos")]
    {
        crate::overlay_platform::position_controls(&overlay, &gear)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let position = overlay.inner_position().map_err(|e| e.to_string())?;
        let size = overlay.inner_size().map_err(|e| e.to_string())?;
        let scale = overlay.scale_factor().map_err(|e| e.to_string())?;
        let (x, y) = gear_anchor(
            position.x as f64 / scale,
            position.y as f64 / scale,
            size.width as f64 / scale,
            gear.inner_size().map_err(|e| e.to_string())?.width as f64 / scale,
        );
        gear.set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|e| e.to_string())
    }
}
#[cfg(any(not(target_os = "macos"), test))]
fn gear_anchor(x: f64, y: f64, width: f64, controls_width: f64) -> (f64, f64) {
    (x + (width - controls_width - 8.).max(0.), y + 6.)
}
/// Opens existing UI only; does not grant the control window access to settings data/transport.
#[derive(Clone, Copy, Debug)]
pub enum SettingsOrigin {
    Keymap,
    Menu,
}

/// A focused settings window must stay above our floating keymap. Restore
/// normal stacking when it loses focus so other applications remain usable.
pub fn settings_focus_changed(app: &tauri::AppHandle, focused: bool) {
    let Some(state) = app.try_state::<Arc<AppState>>() else {
        return;
    };
    let floating = {
        let options = state.options.lock().unwrap();
        focused && options.enabled && !options.normal_window()
    };
    if let Some(settings) = app.get_webview_window("main") {
        if settings.is_always_on_top().ok() != Some(floating) {
            let _ = settings.set_always_on_top(floating);
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct SettingsAnchor {
    pub x: f64,
    pub y: f64,
}
impl SettingsAnchor {
    fn checked(self) -> Result<Self, String> {
        if self.x.is_finite()
            && self.y.is_finite()
            && (0. ..=1.).contains(&self.x)
            && (0. ..=1.).contains(&self.y)
        {
            Ok(self)
        } else {
            Err("Invalid settings anchor".into())
        }
    }
}

/// Top-left coordinates in one consistent unit; prefer beside/below the anchor,
/// flip at the screen edges, and keep the title bar inside the work area.
pub fn settings_near_point(
    area: (f64, f64, f64, f64),
    size: (f64, f64),
    point: (f64, f64),
    gap: f64,
) -> (f64, f64) {
    let (left, top, width, height) = area;
    let x = if point.0 + gap + size.0 <= left + width {
        point.0 + gap
    } else {
        point.0 - gap - size.0
    };
    let y = if point.1 + gap + size.1 <= top + height {
        point.1 + gap
    } else {
        point.1 - gap - size.1
    };
    (
        x.clamp(left, (left + width - size.0).max(left)),
        y.clamp(top, (top + height - size.1).max(top)),
    )
}

#[cfg(not(target_os = "macos"))]
fn place_settings(
    app: &tauri::AppHandle,
    settings: &WebviewWindow,
    origin: SettingsOrigin,
    anchor: Option<(WebviewWindow, SettingsAnchor)>,
) -> Result<(), String> {
    let point = anchor
        .and_then(|(window, anchor)| {
            let position = window.inner_position().ok()?;
            let size = window.inner_size().ok()?;
            Some(tauri::PhysicalPosition::new(
                position.x as f64 + size.width as f64 * anchor.x,
                position.y as f64 + size.height as f64 * anchor.y,
            ))
        })
        .or_else(|| app.cursor_position().ok());
    let current = settings.current_monitor().ok().flatten();
    let requested = match origin {
        SettingsOrigin::Keymap => app
            .get_webview_window("overlay")
            .and_then(|w| w.current_monitor().ok().flatten()),
        SettingsOrigin::Menu => point.and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten()),
    };
    if let Some(target) = requested
        .or_else(|| current.clone())
        .or_else(|| app.primary_monitor().ok().flatten())
    {
        let area = target.work_area();
        let size = settings.outer_size().map_err(|e| e.to_string())?;
        if let Some(point) = point {
            let scale = settings.scale_factor().map_err(|e| e.to_string())?;
            let destination_scale = target.scale_factor();
            let (x, y) = settings_near_point(
                (
                    area.position.x as f64,
                    area.position.y as f64,
                    area.size.width as f64,
                    area.size.height as f64,
                ),
                (
                    size.width as f64 / scale * destination_scale,
                    size.height as f64 / scale * destination_scale,
                ),
                (point.x, point.y),
                12. * destination_scale,
            );
            settings
                .set_position(tauri::PhysicalPosition::new(
                    x.round() as i32,
                    y.round() as i32,
                ))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub fn show_settings(app: &tauri::AppHandle, origin: SettingsOrigin) -> Result<(), String> {
    show_settings_anchored(app, origin, None)
}

#[cfg(target_os = "macos")]
fn show_settings_anchored(
    app: &tauri::AppHandle,
    origin: SettingsOrigin,
    anchor: Option<(WebviewWindow, SettingsAnchor)>,
) -> Result<(), String> {
    settings_focus_changed(app, true);
    crate::overlay_platform::show_settings(app, origin, anchor)
}

#[cfg(not(target_os = "macos"))]
fn show_settings_anchored(
    app: &tauri::AppHandle,
    origin: SettingsOrigin,
    anchor: Option<(WebviewWindow, SettingsAnchor)>,
) -> Result<(), String> {
    settings_focus_changed(app, true);
    let settings = app
        .get_webview_window("main")
        .ok_or("Settings window unavailable")?;
    if let Err(error) = place_settings(app, &settings, origin, anchor) {
        crate::diagnostics::record(
            app,
            serde_json::json!({"phase":"window","action":"settings-position","level":"warn","message":error}),
        );
    }
    settings.show().map_err(|e| e.to_string())?;
    settings.unminimize().map_err(|e| e.to_string())?;
    settings.set_focus().map_err(|e| e.to_string())?;
    if let (Ok(Some(monitor)), Ok(position)) =
        (settings.current_monitor(), settings.outer_position())
    {
        crate::diagnostics::record(
            app,
            serde_json::json!({
                "phase":"window", "action":"settings-shown", "state":format!("{origin:?}"),
                "message":format!("設定画面を表示: monitor=({},{}), scale={}, window=({},{})", monitor.position().x, monitor.position().y, monitor.scale_factor(), position.x, position.y)
            }),
        );
    }
    Ok(())
}

#[tauri::command]
pub fn open_settings(
    window: WebviewWindow,
    app: tauri::AppHandle,
    anchor: Option<SettingsAnchor>,
) -> Result<(), String> {
    crate::access::require(window.label(), crate::access::Scope::OpenSettings)?;
    let anchor = anchor.map(SettingsAnchor::checked).transpose()?;
    crate::diagnostics::record(
        &app,
        serde_json::json!({"phase":"window","action":"open-settings","state":window.label(),"message":"設定画面の表示を要求"}),
    );
    show_settings_anchored(
        &app,
        if window.label() == "main" {
            SettingsOrigin::Menu
        } else {
            SettingsOrigin::Keymap
        },
        anchor.map(|point| (window, point)),
    )
}
#[tauri::command]
pub fn gear_ready(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    crate::access::require(window.label(), crate::access::Scope::Gear)?;
    let options = state.options.lock().unwrap().clone();
    sync_gear(&app, state.inner(), &options)
}
#[tauri::command]
pub fn gear_toggle(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    crate::access::require(window.label(), crate::access::Scope::Gear)?;
    let mut options = state.options.lock().unwrap().clone();
    if !options.enabled {
        return Err("Display is hidden".into());
    }
    if options.normal_window() {
        return Err("通常ウィンドウはタイトルバーとウィンドウ端で調整できます".into());
    }
    options.editing = !options.editing;
    crate::diagnostics::record(
        &app,
        serde_json::json!({"phase":"window","action":"adjust","state":options.editing,"message":"位置・サイズ調整を切替"}),
    );
    if !options.editing {
        *state.resize.lock().unwrap() = None;
    }
    apply_options(&app, state.inner(), options)?;
    remember(&app, state.inner().clone());
    Ok(())
}
pub fn set_visible(
    app: &tauri::AppHandle,
    state: &Arc<AppState>,
    visible: bool,
) -> Result<bool, String> {
    let mut options = state.options.lock().unwrap().clone();
    options.enabled = visible;
    if !visible {
        options.editing = false;
        *state.resize.lock().unwrap() = None;
    }
    apply_options(app, state, options)?;
    Ok(visible)
}
#[cfg(test)]
mod gear_tests {
    use super::*;
    #[test]
    fn gear_stays_at_the_right_edge_in_logical_coordinates() {
        assert_eq!(gear_anchor(100., 200., 780., 80.), (792., 206.));
        assert_eq!(gear_anchor(100., 200., 780., 120.), (752., 206.));
        assert_eq!(gear_anchor(-100., 0., 320., 80.), (132., 6.));
    }
    #[test]
    fn settings_open_next_to_the_anchor_and_flip_at_edges() {
        assert_eq!(
            settings_near_point((0., 0., 1920., 1080.), (600., 660.), (100., 100.), 12.),
            (112., 112.)
        );
        assert_eq!(
            settings_near_point((0., 0., 1920., 1080.), (600., 660.), (1900., 1060.), 12.),
            (1288., 388.)
        );
        assert_eq!(
            settings_near_point((-1920., 24., 1920., 1056.), (600., 660.), (-10., 40.), 12.),
            (-622., 52.)
        );
        assert_eq!(
            settings_near_point(
                (1920., 40., 2560., 1400.),
                (1600., 1200.),
                (4400., 200.),
                24.
            ),
            (2776., 224.)
        );
        assert_eq!(
            settings_near_point((0., 24., 400., 300.), (600., 660.), (380., 200.), 12.),
            (0., 24.)
        );
    }
    #[test]
    fn settings_stay_in_the_work_area_including_offscreen_anchors() {
        for (left, top, width, height) in [
            (0., 24., 1920., 1056.),
            (-1920., -1080., 1920., 1080.),
            (2560., 0., 2560., 1440.),
        ] {
            for x in [
                left - 100.,
                left,
                left + width / 2.,
                left + width,
                left + width + 100.,
            ] {
                for y in [
                    top - 100.,
                    top,
                    top + height / 2.,
                    top + height,
                    top + height + 100.,
                ] {
                    let (px, py) =
                        settings_near_point((left, top, width, height), (600., 660.), (x, y), 12.);
                    assert!(px >= left && px + 600. <= left + width);
                    assert!(py >= top && py + 660. <= top + height);
                }
            }
        }
    }
    #[test]
    fn settings_anchor_accepts_only_normalized_finite_coordinates() {
        assert!(SettingsAnchor { x: 0., y: 1. }.checked().is_ok());
        for x in [-0.1, 1.1, f64::NAN, f64::INFINITY] {
            assert!(SettingsAnchor { x, y: 0.5 }.checked().is_err());
        }
    }
}
