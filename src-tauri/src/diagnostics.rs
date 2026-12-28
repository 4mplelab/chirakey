use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, State, WebviewWindow};

const LIMIT: u64 = 1024 * 1024;
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Error,
    Warn,
    #[default]
    Info,
    Debug,
    Trace,
}
impl Level {
    fn from_value(value: &Value) -> Self {
        value
            .as_str()
            .and_then(|s| serde_json::from_value(Value::String(s.into())).ok())
            .unwrap_or(Self::Info)
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct LogOptions {
    pub enabled: bool,
    pub level: Level,
}
impl Default for LogOptions {
    fn default() -> Self {
        Self {
            enabled: true,
            level: Level::Info,
        }
    }
}
pub struct Diagnostics {
    path: PathBuf,
    options: Mutex<LogOptions>,
}
impl Diagnostics {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            options: Mutex::new(LogOptions::default()),
        }
    }
    pub fn configure(&self, options: LogOptions) -> Result<(), String> {
        *self.options.lock().map_err(|e| e.to_string())? = options;
        Ok(())
    }
    pub fn write(&self, value: Value) -> Result<(), String> {
        // The same lock serializes writes and configuration: OFF cannot race a queued write.
        let options = self.options.lock().map_err(|e| e.to_string())?;
        let level = Level::from_value(&value["level"]);
        if !options.enabled || level > options.level {
            return Ok(());
        }
        let mut entry = Map::new();
        entry.insert(
            "timestampMs".into(),
            json!(SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_millis()),
        );
        entry.insert("version".into(), json!(env!("CARGO_PKG_VERSION")));
        entry.insert("level".into(), json!(level));
        // Never accept raw packets, credentials, pressed positions or key labels.
        for key in [
            "phase",
            "action",
            "message",
            "device",
            "transport",
            "state",
            "code",
            "elapsedMs",
            "attempt",
            "layers",
            "keys",
            "connectionId",
            "stage",
            "nativeState",
            "adapterState",
            "nativeEvent",
            "pendingConnect",
            "pendingDisconnect",
            "nativeErrorDomain",
            "nativeErrorCode",
            "nativeError",
            "services",
            "characteristics",
            "pendingServices",
            "pendingCharacteristics",
            "timeoutMs",
            "outcome",
            "request",
            "requestId",
            "rxBytes",
            "txBytes",
            "rxChunks",
            "txChunks",
        ] {
            if let Some(v) = value.get(key) {
                if [
                    "elapsedMs",
                    "attempt",
                    "layers",
                    "keys",
                    "connectionId",
                    "nativeErrorCode",
                    "services",
                    "characteristics",
                    "pendingServices",
                    "pendingCharacteristics",
                    "timeoutMs",
                    "requestId",
                    "rxBytes",
                    "txBytes",
                    "rxChunks",
                    "txChunks",
                ]
                .contains(&key)
                    && !v.is_number()
                {
                    continue;
                }
                let safe = match v {
                    Value::String(s) if key == "message" => {
                        Value::String(crate::i18n::localize(s).chars().take(2000).collect())
                    }
                    Value::String(s) => Value::String(s.chars().take(2000).collect()),
                    Value::Number(_) | Value::Bool(_) => v.clone(),
                    _ => continue,
                };
                entry.insert(key.into(), safe);
            }
        }
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        if fs::metadata(&self.path)
            .map(|m| m.len() >= LIMIT)
            .unwrap_or(false)
        {
            let one = self.path.with_extension("log.1");
            let two = self.path.with_extension("log.2");
            if two.exists() {
                fs::remove_file(&two).map_err(|e| e.to_string())?;
            }
            if one.exists() {
                fs::rename(&one, &two).map_err(|e| e.to_string())?;
            }
            fs::rename(&self.path, &one).map_err(|e| e.to_string())?;
        }
        let mut options = OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&self.path).map_err(|e| e.to_string())?;
        writeln!(file, "{}", Value::Object(entry)).map_err(|e| e.to_string())
    }
}
pub fn record(app: &tauri::AppHandle, value: Value) {
    if let Some(logger) = app.try_state::<Diagnostics>() {
        if let Err(error) = logger.write(value) {
            eprintln!("Diagnostic log: {error}");
        }
    }
}
#[tauri::command]
pub fn diagnostic_log(
    window: WebviewWindow,
    logger: State<'_, Diagnostics>,
    value: Value,
) -> Result<(), String> {
    super::main_only(&window)?;
    logger.write(value)
}
#[tauri::command]
pub fn diagnostic_path(
    window: WebviewWindow,
    logger: State<'_, Diagnostics>,
) -> Result<String, String> {
    super::main_only(&window)?;
    Ok(logger.path.display().to_string())
}
#[tauri::command]
pub async fn diagnostic_reveal(
    window: WebviewWindow,
    logger: State<'_, Diagnostics>,
) -> Result<(), String> {
    super::main_only(&window)?;
    let path = logger
        .path
        .parent()
        .ok_or("ログの保存先がありません")?
        .to_path_buf();
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(target_os = "windows")]
    let program = "explorer";
    #[cfg(target_os = "linux")]
    let program = "xdg-open";
    tauri::async_runtime::spawn_blocking(move || {
        let status = std::process::Command::new(program)
            .arg(path)
            .status()
            .map_err(|e| e.to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err("ログフォルダを開けませんでした".into())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn logs_only_allowed_fields_and_rotates_without_losing_latest_error() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("keymap-viewer.log");
        let log = Diagnostics::new(path.clone());
        log.write(json!({"phase":"input","message":"Studio解除待ち","privateKey":"NEVER","payload":[1,2],"pressed":[4]})).unwrap();
        let saved = fs::read_to_string(&path).unwrap();
        assert!(!saved.contains("NEVER"));
        assert!(!saved.contains("payload"));
        assert!(!saved.contains("pressed"));
        let entry: Value = serde_json::from_str(saved.trim()).unwrap();
        assert_eq!(entry["phase"], "input");
        assert!(entry["timestampMs"].is_number());
        fs::write(&path, vec![b' '; LIMIT as usize]).unwrap();
        log.write(json!({"phase":"connection","message":"Failed","level":"error"}))
            .unwrap();
        assert!(path.with_extension("log.1").exists());
        assert!(fs::read_to_string(&path).unwrap().contains("Failed"));
    }
    #[test]
    fn off_never_creates_a_file_and_level_filters_native_and_renderer_events() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs/diagnostic.log");
        let log = Diagnostics::new(path.clone());
        log.configure(LogOptions {
            enabled: false,
            level: Level::Trace,
        })
        .unwrap();
        log.write(json!({"level":"error","message":"must not write"}))
            .unwrap();
        assert!(!path.exists());
        for (threshold, count) in [
            (Level::Error, 1),
            (Level::Warn, 2),
            (Level::Info, 3),
            (Level::Debug, 4),
            (Level::Trace, 5),
        ] {
            if path.exists() {
                std::fs::remove_file(&path).unwrap();
            }
            log.configure(LogOptions {
                enabled: true,
                level: threshold,
            })
            .unwrap();
            for level in [
                Level::Error,
                Level::Warn,
                Level::Info,
                Level::Debug,
                Level::Trace,
            ] {
                log.write(json!({"level":level,"message":"event"})).unwrap();
            }
            assert_eq!(fs::read_to_string(&path).unwrap().lines().count(), count);
        }
        let before = fs::read(&path).unwrap();
        log.configure(LogOptions {
            enabled: false,
            level: Level::Trace,
        })
        .unwrap();
        log.write(json!({"level":"error","message":"late"}))
            .unwrap();
        assert_eq!(before, fs::read(&path).unwrap());
    }
    #[test]
    fn native_failure_metadata_is_preserved_but_payloads_and_keys_are_never_written() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("log");
        let log = Diagnostics::new(path.clone());
        log.write(json!({"phase":"bluetooth","level":"error","connectionId":3,"nativeState":"disconnected","nativeErrorDomain":"CBErrorDomain","nativeErrorCode":6,"nativeError":"Connection timed out","pendingConnect":true,"rxBytes":120,"txBytes":200,"request":"core.getDeviceInfo","requestId":9,"payload":"NEVER_SECRET","keyLabels":"NEVER_LABEL","ciphertext":"NEVER_CIPHER"})).unwrap();
        let raw = fs::read_to_string(path).unwrap();
        assert!(!raw.contains("NEVER"));
        let saved: Value = serde_json::from_str(raw.trim()).unwrap();
        assert_eq!(saved["nativeErrorCode"], 6);
        assert_eq!(saved["request"], "core.getDeviceInfo");
        assert_eq!(saved["pendingConnect"], true);
        assert_eq!(saved["level"], "error");
    }
}
