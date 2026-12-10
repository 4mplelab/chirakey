use crate::{app_settings::Settings, diagnostics, main_only, AppState};
use serde::Serialize;
use serde_json::json;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{Emitter, State, WebviewWindow};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct Updates {
    pending: Mutex<Option<Update>>,
    operation: tokio::sync::Mutex<()>,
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
            *updates.pending.lock().unwrap() = Some(update);
            Ok(view)
        }
        Ok(None) => {
            *updates.pending.lock().unwrap() = None;
            Ok(UpdateView::new("current", "最新のバージョンです。"))
        }
        Err(tauri_plugin_updater::Error::ReleaseNotFound) => {
            *updates.pending.lock().unwrap() = None;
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
            *updates.pending.lock().unwrap() = None;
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
    main_only(&window)?;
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
                let _ = handle.emit_to(
                    "main",
                    "app:update-progress",
                    json!({"downloaded":downloaded,"total":total}),
                );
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
