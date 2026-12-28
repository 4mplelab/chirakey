use crate::{access, app_settings::Settings, diagnostics, main_only, AppState};
use serde::Serialize;
use serde_json::json;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{Emitter, Manager, State, WebviewWindow};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct Updates {
    pending: Mutex<Option<Update>>,
    operation: tokio::sync::Mutex<()>,
    /// The version closed with 「あとで」: it doesn't pop up again until the next launch.
    dismissed: Mutex<Option<String>>,
}
impl Updates {
    fn set_pending(&self, app: &tauri::AppHandle, update: Option<Update>) {
        let available = update.is_some();
        *self.pending.lock().unwrap() = update;
        // The keymap shows 「更新あり」 while an update is waiting.
        let _ = app.emit_to("overlay", "app:update-state", available);
    }
    /// 「あとで」 or the window's close button.
    pub fn dismiss(&self) {
        *self.dismissed.lock().unwrap() =
            self.pending.lock().unwrap().as_ref().map(|u| u.version.clone());
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateView {
    status: &'static str,
    version: Option<String>,
    notes: Option<String>,
    message: String,
}
impl UpdateView {
    fn new(status: &'static str, message: &str) -> Self {
        Self {
            status,
            version: None,
            notes: None,
            message: message.into(),
        }
    }
}
#[tauri::command]
pub async fn check_update(
    window: WebviewWindow,
    app: tauri::AppHandle,
    updates: State<'_, Updates>,
) -> Result<UpdateView, String> {
    main_only(&window)?;
    let _operation = updates
        .operation
        .try_lock()
        .map_err(|_| "更新の確認または適用中です")?;
    diagnostics::record(
        &app,
        json!({"phase":"update","action":"check","message":"更新を確認"}),
    );
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(mut update)) => {
            update.timeout = Some(Duration::from_secs(300));
            if update.download_url.scheme() != "https" {
                return Err("更新ファイルの配布先がHTTPSではありません".into());
            }
            let view = UpdateView {
                status: "available",
                version: Some(update.version.clone()),
                notes: update.body.clone().map(|v| v.chars().take(8000).collect()),
                message: format!("バージョン {} を利用できます。", update.version),
            };
            diagnostics::record(
                &app,
                json!({"phase":"update","action":"available","message":view.message}),
            );
            updates.set_pending(&app, Some(update));
            Ok(view)
        }
        Ok(None) => {
            updates.set_pending(&app, None);
            Ok(UpdateView::new("current", "最新のバージョンです。"))
        }
        Err(tauri_plugin_updater::Error::ReleaseNotFound) => {
            updates.set_pending(&app, None);
            diagnostics::record(
                &app,
                json!({"phase":"update","action":"check","state":"unavailable","message":"有効な更新情報を取得できませんでした"}),
            );
            Ok(UpdateView::new(
                "unavailable",
                "更新情報をまだ取得できません。配布先の公開状況やネット接続をご確認ください。",
            ))
        }
        Err(error) => {
            updates.set_pending(&app, None);
            diagnostics::record(
                &app,
                json!({"phase":"update","action":"check","level":"error","message":error.to_string()}),
            );
            Err(format!("更新の確認に失敗しました：{error}"))
        }
    }
}
#[tauri::command]
pub async fn install_update(
    window: WebviewWindow,
    app: tauri::AppHandle,
    updates: State<'_, Updates>,
    settings: State<'_, Settings>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    access::require(window.label(), access::Scope::UpdateInstall)?;
    let _operation = updates
        .operation
        .try_lock()
        .map_err(|_| "更新の確認または適用中です")?;
    let update = updates
        .pending
        .lock()
        .unwrap()
        .clone()
        .ok_or("先に更新を確認してください")?;
    if update.download_url.scheme() != "https" {
        return Err("更新ファイルの配布先が不正です".into());
    }
    diagnostics::record(
        &app,
        json!({"phase":"update","action":"download","message":format!("バージョン {} をダウンロード",update.version)}),
    );
    let handle = app.clone();
    let mut downloaded = 0u64;
    let bytes = update
        .download(
            move |length, total| {
                downloaded += length as u64;
                for label in ["main", "update"] {
                    let _ = handle.emit_to(
                        label,
                        "app:update-progress",
                        json!({"downloaded":downloaded,"total":total}),
                    );
                }
            },
            || {},
        )
        .await
        .map_err(|e| {
            diagnostics::record(
                &app,
                json!({"phase":"update","action":"verify","level":"error","message":e.to_string()}),
            );
            format!("更新ファイルの取得・署名確認に失敗しました：{e}")
        })?;
    // Download verifies the artifact and its signed version before stopping the keyboard.
    settings.set_update_resume(true).await?;
    if let Err(error) = state.command(&app, "prepare-update").await {
        let _ = settings.set_update_resume(false).await;
        let _ = state.command(&app, "resume-update").await;
        return Err(format!("キーボード接続を終了できませんでした：{error}"));
    }
    diagnostics::record(
        &app,
        json!({"phase":"update","action":"install","message":"署名確認済みの更新を適用"}),
    );
    let result = tauri::async_runtime::spawn_blocking(move || {
        update.install(bytes).map_err(|e| e.to_string())
    })
    .await
    .unwrap_or_else(|e| Err(e.to_string()));
    match result {
        Ok(()) => {
            app.restart();
        }
        Err(error) => {
            diagnostics::record(
                &app,
                json!({"phase":"update","action":"install","level":"error","message":error}),
            );
            let _ = settings.set_update_resume(false).await;
            let _ = state.command(&app, "resume-update").await;
            Err(format!("更新を適用できませんでした：{error}"))
        }
    }
}

const PROMPT_WIDTH: f64 = 420.;
const PROMPT_HEIGHT: f64 = 200.;
/// Where the update window goes, in physical pixels: just above the keymap with the right edges
/// lined up, else just below it, else the screen's corner (top right on macOS, bottom right on
/// Windows, where the menu bar and the notification area are). Always inside the work area.
pub fn prompt_position(
    area: (f64, f64, f64, f64),
    size: (f64, f64),
    keymap: Option<(f64, f64, f64, f64)>,
    gap: f64,
    bottom_corner: bool,
) -> (f64, f64) {
    let (left, top, width, height) = area;
    let (w, h) = size;
    let clamp_x = |x: f64| x.min(left + width - w).max(left);
    if let Some((x, y, kw, kh)) = keymap {
        let px = clamp_x(x + kw - w);
        if y - gap - h >= top {
            return (px, y - gap - h);
        }
        if y + kh + gap + h <= top + height {
            return (px, y + kh + gap);
        }
    }
    let x = clamp_x(left + width - w - gap);
    let y = if bottom_corner {
        top + height - h - gap
    } else {
        top + gap
    };
    (x, y.max(top))
}
/// Also run when the window has resized, since the new size is known only then.
pub fn place_prompt(app: &tauri::AppHandle, prompt: &tauri::Window) -> Result<(), String> {
    let keymap = app
        .get_webview_window("overlay")
        .filter(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
    let monitor = match &keymap {
        Some(w) => w.current_monitor().ok().flatten(),
        None => app
            .cursor_position()
            .ok()
            .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten()),
    }
    .or_else(|| app.primary_monitor().ok().flatten())
    .ok_or("画面の情報を取得できませんでした")?;
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let size = prompt.outer_size().map_err(|e| e.to_string())?;
    let rect = keymap.and_then(|w| {
        let p = w.outer_position().ok()?;
        let s = w.outer_size().ok()?;
        Some((p.x as f64, p.y as f64, s.width as f64, s.height as f64))
    });
    let (x, y) = prompt_position(
        (
            area.position.x as f64,
            area.position.y as f64,
            area.size.width as f64,
            area.size.height as f64,
        ),
        (size.width as f64, size.height as f64),
        rect,
        8. * scale,
        !cfg!(target_os = "macos"),
    );
    prompt
        .set_position(tauri::PhysicalPosition::new(x.round() as i32, y.round() as i32))
        .map_err(|e| e.to_string())
}
/// Shows the update window. `automatic` is the background check: it stays quiet for a version
/// closed with 「あとで」. The keymap's 「更新あり」 always opens it.
// Async on purpose: on Windows, making a window inside a synchronous command deadlocks the app.
#[tauri::command]
pub async fn update_prompt(
    window: WebviewWindow,
    app: tauri::AppHandle,
    updates: State<'_, Updates>,
    automatic: bool,
) -> Result<bool, String> {
    access::require(window.label(), access::Scope::UpdatePrompt)?;
    let Some(version) = updates.pending.lock().unwrap().as_ref().map(|u| u.version.clone()) else {
        return Err("利用できる更新はありません".into());
    };
    if automatic && updates.dismissed.lock().unwrap().as_deref() == Some(version.as_str()) {
        return Ok(false);
    }
    let prompt = match app.get_webview_window("update") {
        Some(prompt) => prompt,
        None => tauri::WebviewWindowBuilder::new(
            &app,
            "update",
            tauri::WebviewUrl::App("update.html".into()),
        )
        .title(crate::i18n::window_title("update").unwrap_or("Chirakey"))
        .inner_size(PROMPT_WIDTH, PROMPT_HEIGHT)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        // Typing in another app keeps going: the window shows without taking the keyboard.
        .focused(false)
        .accept_first_mouse(true)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?,
    };
    place_prompt(&app, &prompt.as_ref().window())?;
    prompt.show().map_err(|e| e.to_string())?;
    let _ = prompt.emit("app:update-refresh", ());
    diagnostics::record(
        &app,
        json!({"phase":"update","action":"prompt","message":format!("更新の窓を表示（{version}）")}),
    );
    Ok(true)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptView {
    version: String,
    current: String,
    notes: Vec<String>,
}
/// The release notes' bullet points (RELEASE-NOTES.md), without the heading.
pub fn note_items(body: &str) -> Vec<String> {
    body.lines()
        .map(str::trim)
        .filter_map(|line| line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")))
        .map(|line| line.trim().chars().take(400).collect())
        .filter(|line: &String| !line.is_empty())
        .take(30)
        .collect()
}
#[tauri::command]
pub fn update_info(
    window: WebviewWindow,
    app: tauri::AppHandle,
    updates: State<'_, Updates>,
) -> Result<PromptView, String> {
    access::require(window.label(), access::Scope::Update)?;
    let pending = updates.pending.lock().unwrap();
    let update = pending.as_ref().ok_or("利用できる更新はありません")?;
    Ok(PromptView {
        version: update.version.clone(),
        current: app.package_info().version.to_string(),
        notes: note_items(update.body.as_deref().unwrap_or("")),
    })
}
/// The page asks for its own height (the notes open and close), and stays where it belongs.
#[tauri::command]
pub fn update_fit(window: WebviewWindow, height: f64) -> Result<(), String> {
    access::require(window.label(), access::Scope::Update)?;
    if !height.is_finite() {
        return Err("高さが不正です".into());
    }
    window
        .set_size(tauri::LogicalSize::new(PROMPT_WIDTH, height.clamp(120., 720.)))
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn update_state(window: WebviewWindow, updates: State<'_, Updates>) -> Result<bool, String> {
    access::require(window.label(), access::Scope::UpdatePrompt)?;
    Ok(updates.pending.lock().unwrap().is_some())
}
/// 「あとで」: closes the window; the background check won't show this version again this run.
#[tauri::command]
pub fn update_dismiss(window: WebviewWindow, updates: State<'_, Updates>) -> Result<(), String> {
    access::require(window.label(), access::Scope::Update)?;
    updates.dismiss();
    window.hide().map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    const AREA: (f64, f64, f64, f64) = (0., 25., 1920., 1055.);
    #[test]
    fn the_window_sits_above_the_keymap_with_the_right_edges_lined_up() {
        let keymap = Some((800., 600., 780., 270.));
        assert_eq!(prompt_position(AREA, (420., 200.), keymap, 8., false), (1160., 392.));
    }
    #[test]
    fn it_goes_below_when_the_keymap_is_at_the_top() {
        let keymap = Some((800., 40., 780., 270.));
        assert_eq!(prompt_position(AREA, (420., 200.), keymap, 8., false), (1160., 318.));
    }
    #[test]
    fn a_tall_keymap_sends_it_to_the_corner() {
        let keymap = Some((0., 100., 1920., 900.));
        assert_eq!(prompt_position(AREA, (420., 200.), keymap, 8., false), (1492., 33.));
        assert_eq!(prompt_position(AREA, (420., 200.), keymap, 8., true), (1492., 872.));
    }
    #[test]
    fn it_stays_on_the_screen() {
        let keymap = Some((-300., 600., 400., 200.));
        assert_eq!(prompt_position(AREA, (420., 200.), keymap, 8., false).0, 0.);
        assert_eq!(prompt_position(AREA, (420., 200.), None, 8., true), (1492., 872.));
    }
    #[test]
    fn notes_are_the_bullet_points() {
        let body = "# Chirakey 1.0.1\n\n- 更新を知らせます。\n- ショートカット\n\n補足";
        assert_eq!(note_items(body), vec!["更新を知らせます。", "ショートカット"]);
    }
}
