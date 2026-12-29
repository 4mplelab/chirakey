mod access;
mod app_settings;
mod appearance;
mod battery;
mod browser_bridge;
mod connection_controls;
mod control;
mod coordination;
mod devices;
mod diagnostics;
mod i18n;
mod input_state;
mod input_wire;
mod keyboard_layout;
#[cfg(target_os = "macos")]
mod macos_credentials;
mod native_input;
mod overlay_platform;
mod reload;
mod resident;
mod secure;
mod studio_ws;
mod theme;
mod transport;
mod shortcut;
mod updates;
mod window;
use coordination::Gate;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State, WebviewWindow};
use tokio::sync::oneshot;
use uuid::Uuid;
pub struct AppState {
    pub transport: transport::Transport,
    pub native_input: Mutex<native_input::Pipeline>,
    pub gate: Gate,
    pub options: Mutex<window::Options>,
    pub cache: Mutex<Value>,
    pub appearance: Mutex<Value>,
    pub theme: Mutex<theme::Preference>,
    pending: Mutex<HashMap<String, oneshot::Sender<Result<(), String>>>>,
    pub exiting: AtomicBool,
    yielding: AtomicBool,
    pub save_task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    pub resize: Mutex<Option<window::Resize>>,
    pub position_ready: AtomicBool,
    pub control: Mutex<Option<control::Service>>,
    pub tray_visible: Mutex<Option<tauri::menu::CheckMenuItem<tauri::Wry>>>,
    pub tray_reload: Mutex<Option<tauri::menu::MenuItem<tauri::Wry>>>,
    pub reloading: AtomicBool,
    pub device_menu: Mutex<Option<tauri::menu::Submenu<tauri::Wry>>>,
    pub menu_texts: Mutex<resident::Texts>,
}
impl AppState {
    async fn command(&self, app: &tauri::AppHandle, action: &str) -> Result<(), String> {
        let id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id.clone(), tx);
        if let Err(error) = app.emit_to("main", "source:command", json!({"id":id,"action":action}))
        {
            self.pending.lock().unwrap().remove(&id);
            return Err(error.to_string());
        }
        let response = tokio::time::timeout(
            Duration::from_secs(
                if action == "reload"
                    || action == "toggle-connection"
                    || action.starts_with("switch:")
                {
                    60
                } else {
                    12
                },
            ),
            rx,
        )
        .await;
        self.pending.lock().unwrap().remove(&id);
        response
            .map_err(|_| {
                if action == "reload" {
                    "キーマップの再読み込みがタイムアウトしました"
                } else if action.starts_with("switch:") {
                    "接続先の切替がタイムアウトしました"
                } else {
                    "表示側の切断確認がタイムアウトしました"
                }
                .to_string()
            })?
            .map_err(|_| "表示側から処理結果を受け取れませんでした".to_string())?
    }
}
fn main_only(window: &WebviewWindow) -> Result<(), String> {
    access::require(window.label(), access::Scope::Settings)
}
#[tauri::command]
async fn list_devices(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    kind: String,
) -> Result<Vec<transport::Device>, String> {
    main_only(&window)?;
    let started = Instant::now();
    let phase = Mutex::new(String::from("検索の準備"));
    let result = tokio::time::timeout(
        Duration::from_secs(12),
        state.transport.scan_with_progress(&kind, |step| {
            *phase.lock().unwrap() = step.to_string();
            diagnostics::record(
                window.app_handle(),
                json!({"phase":"discovery","transport":kind,"action":"progress","message":step}),
            );
        }),
    )
    .await
    .map_err(|_| {
        let step = phase.lock().unwrap();
        if step.as_str() == "BLEアダプターの初期化" {
            "BLEの準備がタイムアウトしました。OSからBluetooth使用の確認が出ていないか確認し、許可後に再検索してください。".to_string()
        } else {
            format!("{step}がタイムアウトしました。接続状態を確認し、もう一度検索してください")
        }
    })
    .and_then(|v| v);
    diagnostics::record(
        window.app_handle(),
        json!({"phase":"discovery","transport":kind,"elapsedMs":started.elapsed().as_millis(),"level":if result.is_ok(){"info"}else{"error"},"message":match &result {Ok(devices)=>format!("検索完了：{}件",devices.len()),Err(error)=>error.clone()}}),
    );
    result
}
#[tauri::command]
async fn recover_device(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    device: transport::Device,
    kind: String,
) -> Result<transport::Device, String> {
    main_only(&window)?;
    if !state.gate.owns()
        || state.yielding.load(Ordering::Acquire)
        || state.exiting.load(Ordering::Acquire)
    {
        return Err("接続先の復帰処理は接続権の取得後に行います".into());
    }
    tokio::time::timeout(
        Duration::from_secs(20),
        state.transport.recover(device, &kind),
    )
    .await
    .map_err(|_| "機器の復帰確認がタイムアウトしました".to_string())?
}
#[tauri::command]
async fn open_transport(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    id: String,
    on_data: tauri::ipc::Channel<transport::Message>,
) -> Result<transport::Connected, String> {
    main_only(&window)?;
    if !state.gate.owns()
        || state.yielding.load(Ordering::Acquire)
        || state.exiting.load(Ordering::Acquire)
    {
        return Err("設定アプリが接続を使用中です".into());
    }
    let started = Instant::now();
    let result = state.transport.connect(&id, on_data).await;
    diagnostics::record(
        window.app_handle(),
        json!({"phase":"transport","action":"connect","device":id,"elapsedMs":started.elapsed().as_millis(),"level":if result.is_ok(){"info"}else{"error"},"message":match &result {Ok(_)=>"通信接続が完了".to_string(),Err(error)=>error.clone()}}),
    );
    result
}
#[tauri::command]
async fn write_transport(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    id: String,
    data: Vec<u8>,
) -> Result<(), String> {
    main_only(&window)?;
    state.transport.write(&id, data).await
}
#[tauri::command]
async fn close_transport(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    id: Option<String>,
    secure: State<'_, secure::Manager>,
) -> Result<(), String> {
    main_only(&window)?;
    state.native_input.lock().unwrap().clear();
    secure.clear();
    let result = state.transport.close(id.as_deref()).await;
    diagnostics::record(
        window.app_handle(),
        json!({"phase":"transport","action":"disconnect","level":if result.is_ok(){"info"}else{"error"},"message":match &result {Ok(_)=>"通信接続を解放".to_string(),Err(error)=>error.clone()}}),
    );
    result
}
#[tauri::command]
async fn acquire_connection(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<bool, String> {
    main_only(&window)?;
    if state.yielding.load(Ordering::Acquire) {
        return Ok(false);
    }
    let state = state.inner().clone();
    let owner = state.clone();
    let callback: coordination::Release = Arc::new(move || {
        let state = state.clone();
        let app = app.clone();
        Box::pin(async move {
            state.yielding.store(true, Ordering::Release);
            let result = state.command(&app, "yield").await;
            let result = match result {
                Ok(()) => state.transport.close(None).await,
                Err(error) => Err(error),
            };
            // Prevent the reconnect poll from taking the lease during its release acknowledgement.
            let reset = state.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(200)).await;
                reset.yielding.store(false, Ordering::Release);
            });
            result
        })
    });
    owner.gate.acquire(callback).await
}
#[tauri::command]
async fn release_connection(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    main_only(&window)?;
    if !state.transport.is_closed().await {
        return Err("通信の解放が確認できないため接続を渡しません".into());
    }
    state.gate.release()
}
#[tauri::command]
fn command_reply(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    id: String,
    error: Option<String>,
) -> Result<(), String> {
    main_only(&window)?;
    if let Some(reply) = state.pending.lock().unwrap().remove(&id) {
        let _ = reply.send(error.map_or(Ok(()), Err));
    }
    Ok(())
}
#[tauri::command]
fn source_event(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    value: Value,
) -> Result<(), String> {
    main_only(&window)?;
    if value.to_string().len() > 2_000_000 {
        return Err("Display data too large".into());
    }
    if value["type"] == "key" && !state.options.lock().unwrap().highlight {
        return Ok(());
    }
    let mut cache = state.cache.lock().unwrap();
    let kind = value["type"].as_str().ok_or("Missing event type")?;
    let mut delta = match kind {
        "snapshot" => {
            let snapshot = &value["snapshot"];
            if snapshot["schemaVersion"] != 1
                || snapshot["keys"]
                    .as_array()
                    .is_none_or(|a| a.is_empty() || a.len() > 512)
                || snapshot["layers"]
                    .as_array()
                    .is_none_or(|a| a.is_empty() || a.len() > 32)
            {
                return Err("Invalid snapshot".into());
            }
            cache["snapshot"] = snapshot.clone();
            cache["activeLayer"] = Value::Null;
            cache["layerState"] = Value::Null;
            cache["currentPressed"] = json!([]);
            json!({"snapshot":snapshot})
        }
        "battery" => {
            let batteries = battery::validate(&value["batteries"])?;
            cache["batteries"] = serde_json::to_value(&batteries).map_err(|e| e.to_string())?;
            json!({"batteries": batteries})
        }
        "key" | "state" => {
            input_state::update(&mut cache, &value, state.options.lock().unwrap().highlight)?
        }
        "layer" => {
            let index = value["index"]
                .as_u64()
                .filter(|n| *n < 32)
                .ok_or("Invalid layer index")?;
            cache["activeLayer"] = json!(index);
            json!({"event":{"kind":"layer","index":index}})
        }
        "status" => {
            let status = value["state"]
                .as_str()
                .filter(|s| ["connecting", "ready", "locked", "disconnected", "error"].contains(s))
                .ok_or("Invalid status")?;
            cache["status"] = json!(status);
            cache["input"] = value["input"].clone();
            cache["message"] = value["message"].clone();
            if ["connecting", "disconnected", "error"].contains(&status) {
                cache["batteries"] = json!([]);
            }
            cache["reloadMessage"] = Value::Null;
            cache["live"] = json!(value["live"].as_bool().unwrap_or(false));
            cache["canReload"] = json!(value["canReload"].as_bool().unwrap_or(false));
            if cache["live"] != true || (status != "ready" && status != "locked") {
                cache["activeLayer"] = Value::Null;
                cache["layerState"] = Value::Null;
                cache["currentPressed"] = json!([]);
            }
            let options = if status == "connecting" {
                cache["snapshot"] = Value::Null;
                let mut options = state.options.lock().unwrap();
                options.layer = 0;
                Some(options.clone())
            } else {
                None
            };
            json!({"batteries":cache["batteries"],"status":status,"message":cache["message"],"input":cache["input"],"live":cache["live"],"reset":status == "connecting","options":options})
        }
        _ => return Err("Unknown source event".into()),
    };
    if kind == "snapshot" || kind == "status" && cache["live"] == true {
        let highlight = state.options.lock().unwrap().highlight;
        let current = state.native_input.lock().unwrap().current_event(highlight);
        if let Some(current) = current {
            if let Ok(Value::Object(values)) = input_state::update(&mut cache, &current, highlight)
            {
                if let Some(delta) = delta.as_object_mut() {
                    delta.extend(values);
                }
            }
        }
    }
    drop(cache);
    if matches!(kind, "snapshot" | "status") {
        reload::sync_controls(&app, state.inner());
        connection_controls::sync(&app, state.inner());
    }
    app.emit_to("overlay", "keymap:data", delta)
        .map_err(|e| e.to_string())
}
fn shutdown(app: tauri::AppHandle, state: Arc<AppState>) {
    finish(app, state, false);
}
/// Stop the keyboard's stream and release the connection, then exit or restart.
fn finish(app: tauri::AppHandle, state: Arc<AppState>, restart: bool) {
    if state.exiting.swap(true, Ordering::AcqRel) {
        return;
    }
    diagnostics::record(
        &app,
        json!({"phase":"shutdown","action":"begin","message":"終了処理を開始"}),
    );
    tauri::async_runtime::spawn(async move {
        if !state.transport.is_closed().await {
            let started = Instant::now();
            let result = state.command(&app, "shutdown").await;
            diagnostics::record(
                &app,
                json!({"phase":"shutdown","action":"stop-source","elapsedMs":started.elapsed().as_millis(),"level":if result.is_ok(){"info"}else{"error"},"message":match result {Ok(_)=>"表示側の送信停止と切断を確認".to_string(),Err(error)=>error}}),
            );
        }
        state.control.lock().unwrap().take();
        match state.transport.close(None).await {
            Ok(()) => {
                let _ = state.gate.release();
                diagnostics::record(
                    &app,
                    json!({"phase":"shutdown","action":"complete","message":"通信を解放して終了"}),
                );
            }
            Err(error) => diagnostics::record(
                &app,
                json!({"phase":"shutdown","action":"close","level":"error","message":error}),
            ),
        }
        if restart {
            app.restart();
        }
        app.exit(0);
    });
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if browser_bridge::try_run() {
        return;
    }
    tauri::Builder::default()
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("works.simplelab.keyboard-viewer")
                .arg("--autostart")
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(shortcut::plugin())
        .manage(secure::Manager::default())
        .manage(keyboard_layout::Layout::default())
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            // A reset asked for in the last run is applied before anything is loaded.
            app_settings::apply_pending_reset(app.handle());
            app.manage(app_settings::Settings::load(app.handle())?);
            i18n::set(app.state::<app_settings::Settings>().values.lock().unwrap().language);
            keyboard_layout::init(app.handle());
            app.manage(updates::Updates::default());
            app.manage(diagnostics::Diagnostics::new(
                app.path().app_log_dir()?.join("keymap-viewer.log"),
            ));
            app.state::<diagnostics::Diagnostics>().configure(
                app.state::<app_settings::Settings>()
                    .values
                    .lock()
                    .unwrap()
                    .logging,
            )?;
            diagnostics::record(
                app.handle(),
                json!({"phase":"app","action":"startup","message":"Chirakeyを起動"}),
            );
            let directory = dirs::config_dir()
                .ok_or("Configuration directory unavailable")?
                .join("4mplelab/studio-connection");
            // 4mple Keeb Studio hands the keyboard over through this socket (no extension needed).
            let log_handle = app.handle().clone();
            studio_ws::spawn(directory.clone(), move |message| {
                diagnostics::record(&log_handle, json!({"phase":"handoff","action":"keeb-studio","level":"warn","message":message}));
            });
            let options = window::load(app.handle());
            let appearance = appearance::load(app.handle());
            let theme = theme::load(app.handle(), &appearance);
            app.set_theme(theme.native());
            app.manage(Arc::new(AppState {
                transport: transport::Transport::default(),
                native_input: Mutex::default(),
                gate: Gate::new(directory),
                options: Mutex::new(options),
                cache: Mutex::new(json!({"status":"disconnected","activeLayer":null})),
                appearance: Mutex::new(appearance),
                theme: Mutex::new(theme),
                pending: Mutex::new(HashMap::new()),
                exiting: AtomicBool::new(false),
                yielding: AtomicBool::new(false),
                save_task: Mutex::new(None),
                resize: Mutex::new(None),
                position_ready: AtomicBool::new(false),
                control: Mutex::new(None),
                tray_visible: Mutex::new(None),
                tray_reload: Mutex::new(None),
                reloading: AtomicBool::new(false),
                device_menu: Mutex::new(None),
                menu_texts: Mutex::default(),
            }));
            // Windows are created only now (`create: false` in tauri.conf.json):
            // WebView2 pumps messages while it starts, so a page created before
            // setup could invoke commands whose state isn't managed yet.
            for config in app.config().app.windows.clone() {
                let mut builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?;
                if let Some(title) = i18n::window_title(&config.label) {
                    builder = builder.title(title);
                }
                // Windows: clicking the overlay (adjust mode) raises it within the
                // topmost band and hid the control buttons behind it. An owned
                // window always stays above its owner. (macOS attaches it natively.)
                #[cfg(target_os = "windows")]
                if config.label == "gear" {
                    if let Some(overlay) = app.get_webview_window("overlay") {
                        builder = builder.parent(&overlay)?;
                    }
                }
                builder.build()?;
            }
            for label in ["overlay", "gear"] {
                if let Some(overlay) = app.get_webview_window(label) {
                    overlay.set_ignore_cursor_events(label == "overlay")?;
                    overlay.set_focusable(false)?;
                }
            }
            let state = app.state::<Arc<AppState>>().inner().clone();
            let input_app = app.handle().clone();
            let input_state = Arc::downgrade(&state);
            state.transport.set_receiver(move |connection, frame| {
                input_state.upgrade().is_some_and(|state| {
                    native_input::receive(&input_app, &state, connection, frame)
                })
            });
            let diagnostic_app = app.handle().clone();
            state
                .transport
                .set_diagnostics(move |value| diagnostics::record(&diagnostic_app, value));
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let options = state.options.lock().unwrap().clone();
            window::apply_options(app.handle(), &state, options)?;
            resident::setup(app, &state)?;
            app_settings::apply_tray(app.handle(), app_settings::tray_visible(app.handle()))?;
            shortcut::apply_saved(app.handle());
            // With no tray, keep an entry point in the taskbar even at resident startup.
            #[cfg(not(target_os = "macos"))]
            if !app_settings::tray_visible(app.handle()) {
                if let Some(main) = app.get_webview_window("main") {
                    main.show()?;
                    main.minimize()?;
                }
            }
            let handle = app.handle().clone();
            let weak = Arc::downgrade(&state);
            let directory = dirs::config_dir()
                .ok_or("Configuration directory unavailable")?
                .join("4mplelab/studio-connection");
            tauri::async_runtime::spawn(async move {
                let diagnostic_handle = handle.clone();
                let handler: control::Handler = Arc::new(move |action| {
                    let weak = weak.clone();
                    let app = handle.clone();
                    Box::pin(async move {
                        let (tx, rx) = oneshot::channel();
                        let dispatcher = app.clone();
                        dispatcher
                            .run_on_main_thread(move || {
                                let result = weak
                                    .upgrade()
                                    .ok_or_else(|| "Display is exiting".to_string())
                                    .and_then(|state| match action {
                                        control::Action::Status => {
                                            Ok(state.options.lock().unwrap().enabled)
                                        }
                                        control::Action::Show => {
                                            window::set_visible(&app, &state, true)
                                        }
                                        control::Action::Hide => {
                                            window::set_visible(&app, &state, false)
                                        }
                                    });
                                let _ = tx.send(result);
                            })
                            .map_err(|e| e.to_string())?;
                        rx.await.map_err(|e| e.to_string())?
                    })
                });
                match control::Service::start(directory, handler).await {
                    Ok(service) => *state.control.lock().unwrap() = Some(service),
                    Err(error) => {
                        diagnostics::record(
                            &diagnostic_handle,
                            json!({"phase":"handoff","level":"error","message":error}),
                        );
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_settings::app_settings_read,
            app_settings::reset_settings,
            app_settings::known_targets,
            app_settings::forget_target,
            app_settings::rename_target,
            devices::keyboard_menu,
            app_settings::app_settings_write,
            app_settings::diagnostic_settings_write,
            app_settings::remember_target,
            app_settings::previous_target,
            connection_controls::connection_state,
            connection_controls::connection_toggle,
            app_settings::startup_target,
            app_settings::open_conversion_docs,
            app_settings::quit_app,
            updates::check_update,
            updates::install_update,
            updates::update_prompt,
            updates::update_info,
            updates::update_fit,
            updates::update_state,
            updates::update_dismiss,
            shortcut::shortcut_write,
            shortcut::shortcut_recording,
            diagnostics::diagnostic_log,
            diagnostics::diagnostic_path,
            diagnostics::diagnostic_reveal,
            list_devices,
            recover_device,
            keyboard_layout::keyboard_layout_read,
            keyboard_layout::keyboard_layout_set_enabled,
            secure::secure_action,
            native_input::native_input_start,
            native_input::native_input_state,
            native_input::native_input_stop,
            native_input::native_input_retry,
            open_transport,
            write_transport,
            close_transport,
            acquire_connection,
            release_connection,
            command_reply,
            source_event,
            theme::theme_read,
            theme::theme_write,
            i18n::language_read,
            i18n::language_write,
            appearance::profiles_read,
            appearance::profiles_write,
            appearance::viewport_change,
            window::preferences,
            window::configure,
            window::adjust,
            window::overlay_ready,
            window::gear_ready,
            window::open_settings,
            window::gear_toggle,
            reload::reload_keymap,
            devices::device_menu
        ])
        .on_window_event(|window, event| {
            let app = window.app_handle();
            if window.label() == "update" {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        app.state::<updates::Updates>().dismiss();
                        let _ = window.hide();
                    }
                    tauri::WindowEvent::Resized(_) => {
                        let _ = updates::place_prompt(app, window);
                    }
                    _ => {}
                }
                return;
            }
            let Some(state) = app.try_state::<Arc<AppState>>() else {
                return;
            };
            if window.label() == "overlay" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window::set_visible(app, state.inner(), false);
                    return;
                }
                let resized = matches!(
                    event,
                    tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
                );
                if resized || matches!(event, tauri::WindowEvent::Moved(_)) {
                    if state.position_ready.load(Ordering::Acquire) {
                        window::placement_changed(app, resized);
                    }
                    window::remember(app, state.inner().clone());
                }
            }
            if window.label() == "main" {
                if let tauri::WindowEvent::Focused(focused) = event {
                    window::settings_focus_changed(app, *focused);
                }
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if !state.exiting.load(Ordering::Acquire) {
                        api.prevent_close();
                        #[cfg(target_os = "macos")]
                        let _ = window.hide();
                        #[cfg(not(target_os = "macos"))]
                        {
                            if app_settings::tray_visible(app) {
                                let _ = window.hide();
                            } else {
                                let _ = window.minimize();
                            }
                        }
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Could not build Chirakey")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::RunEvent::Reopen { .. }) && !app_settings::tray_visible(app) {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.show();
                    let _ = main.set_focus();
                }
            }
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                let state = app.state::<Arc<AppState>>();
                if !state.exiting.load(Ordering::Acquire) {
                    api.prevent_exit();
                    shutdown(app.clone(), state.inner().clone());
                }
            }
        });
}
