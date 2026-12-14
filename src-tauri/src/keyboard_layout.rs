//! OS-specific keyboard layout discovery. The renderer receives a cached table;
//! no OS translation call is made per key event or per rendered key.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::{Emitter, Manager};
#[derive(Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct Snapshot {
    pub supported: bool,
    pub name: String,
    #[serde(default)]
    pub platform: String,
    pub characters: HashMap<String, String>,
    #[serde(default)]
    pub reason: String,
}
fn publish(app: &tauri::AppHandle, mut value: Snapshot) {
    value.platform = std::env::consts::OS.into();
    let layout = app.state::<Layout>();
    let mut state = layout.0.lock().unwrap();
    if *state == value {
        return;
    }
    *state = value.clone();
    drop(state);
    let _ = app.emit("keyboard:layout", value);
}
#[derive(Default)]
pub struct Layout(pub std::sync::Mutex<Snapshot>);
#[tauri::command]
pub fn keyboard_layout_read(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Layout>,
) -> Result<Snapshot, String> {
    if !matches!(window.label(), "main" | "overlay") {
        return Err("Permission denied".into());
    }
    Ok(state.0.lock().unwrap().clone())
}
#[tauri::command]
pub async fn keyboard_layout_set_enabled(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<(), String> {
    // Only the resident main view owns the selected preset. Overlay windows must
    // not keep a timer alive for an old preset or race against the settings view.
    if window.label() != "main" {
        return Err("Permission denied".into());
    }
    #[cfg(target_os = "windows")]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        window
            .app_handle()
            .run_on_main_thread(move || {
                let _ = send.send(desktop::set_enabled(enabled));
            })
            .map_err(|error| error.to_string())?;
        return receive.await.map_err(|error| error.to_string())?;
    }
    #[cfg(not(target_os = "windows"))]
    let _ = enabled;
    #[cfg(not(target_os = "windows"))]
    Ok(())
}
#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::ffi::{c_char, c_void, CStr};
    extern "C" {
        fn kv_layout_snapshot() -> *mut c_char;
        fn kv_layout_free(data: *mut c_char);
        fn kv_layout_watch(callback: extern "C" fn(*mut c_void), context: *mut c_void);
    }
    fn refresh(app: &tauri::AppHandle) {
        let data = unsafe { kv_layout_snapshot() };
        if data.is_null() {
            return;
        }
        let value = serde_json::from_slice::<Snapshot>(unsafe { CStr::from_ptr(data) }.to_bytes());
        unsafe {
            kv_layout_free(data);
        }
        match value {
            Ok(value) => publish(app, value),
            Err(error) => crate::diagnostics::record(
                app,
                serde_json::json!({"phase":"app","action":"keyboard-layout","level":"warn","message":format!("OS入力配列の読取結果を解析できません：{error}")}),
            ),
        }
    }
    extern "C" fn changed(context: *mut c_void) {
        // The context is owned for the application lifetime; no input content is read.
        let app = unsafe { &*(context as *const tauri::AppHandle) }.clone();
        let dispatcher = app.clone();
        let _ = dispatcher.run_on_main_thread(move || refresh(&app));
    }
    pub fn init(app: &tauri::AppHandle) {
        refresh(app);
        let context = Box::into_raw(Box::new(app.clone())) as *mut c_void;
        unsafe {
            kv_layout_watch(changed, context);
        }
    }
}
#[cfg(any(target_os = "windows", target_os = "linux"))]
mod desktop {
    use super::*;
    use std::ffi::{c_char, c_void, CStr};
    extern "C" {
        fn kv_desktop_layout_read(
            context: *mut c_void,
            entry: extern "C" fn(*mut c_void, u32, u32, *const c_char),
        ) -> *mut c_char;
        fn kv_desktop_layout_free(data: *mut c_char);
        fn kv_desktop_layout_watch(callback: extern "C" fn(*mut c_void), context: *mut c_void);
        #[cfg(target_os = "windows")]
        fn kv_desktop_layout_set_enabled(enabled: i32) -> i32;
        #[cfg(target_os = "windows")]
        fn kv_desktop_layout_is_enabled() -> i32;
    }
    extern "C" fn entry(context: *mut c_void, usage: u32, mods: u32, text: *const c_char) {
        // C calls synchronously with a valid, NUL-terminated, printable UTF-8 value.
        if usage > 0xffff || mods > 255 || text.is_null() {
            return;
        }
        let snapshot = unsafe { &mut *(context as *mut Snapshot) };
        if let Ok(text) = unsafe { CStr::from_ptr(text) }.to_str() {
            let code = (mods << 24) | (7 << 16) | usage;
            snapshot
                .characters
                .insert(format!("zmk:kp:{code}:0"), text.to_owned());
        }
    }
    fn refresh(app: &tauri::AppHandle) {
        #[cfg(target_os = "windows")]
        if unsafe { kv_desktop_layout_is_enabled() } == 0 {
            return;
        }
        let mut snapshot = Snapshot::default();
        let name =
            unsafe { kv_desktop_layout_read(&mut snapshot as *mut Snapshot as *mut c_void, entry) };
        if !name.is_null() {
            snapshot.name = unsafe { CStr::from_ptr(name) }
                .to_string_lossy()
                .into_owned();
            unsafe {
                kv_desktop_layout_free(name);
            }
            snapshot.supported = !snapshot.characters.is_empty();
        }
        if !snapshot.supported {
            snapshot.reason = if cfg!(target_os = "linux") {
                "OS配列の自動取得はX11に対応しています。WaylandではYAMLで表示文字を設定してください。"
            } else {
                "現在の入力配列を取得できません。YAMLによる表示は利用できます。"
            }.into();
        }
        // Availability is distinct from a temporary missing foreground layout.
        // Keep the Windows toggle usable even while the desktop is locked.
        #[cfg(target_os = "windows")]
        {
            snapshot.supported = true;
        }
        publish(app, snapshot);
    }
    #[cfg(target_os = "windows")]
    pub fn set_enabled(enabled: bool) -> Result<(), String> {
        if unsafe { kv_desktop_layout_set_enabled(i32::from(enabled)) } == 0 {
            return Err("OS入力設定の定期確認を開始できませんでした".into());
        }
        Ok(())
    }
    extern "C" fn changed(context: *mut c_void) {
        let app = unsafe { &*(context as *const tauri::AppHandle) }.clone();
        let dispatcher = app.clone();
        let _ = dispatcher.run_on_main_thread(move || refresh(&app));
    }
    pub fn init(app: &tauri::AppHandle) {
        #[cfg(target_os = "linux")]
        refresh(app);
        // Capability is available while OFF, so users can enable it without probing.
        #[cfg(target_os = "windows")]
        publish(
            app,
            Snapshot {
                supported: true,
                ..Snapshot::default()
            },
        );
        // Native watchers run on the application's main loop and live until exit.
        let context = Box::into_raw(Box::new(app.clone())) as *mut c_void;
        unsafe {
            kv_desktop_layout_watch(changed, context);
        }
    }
    #[cfg(all(test, target_os = "windows"))]
    mod tests {
        use super::*;
        #[link(name = "user32")]
        extern "system" {
            fn LoadKeyboardLayoutW(name: *const u16, flags: u32) -> *mut c_void;
        }
        extern "C" {
            fn kv_windows_layout_read(
                layout: *mut c_void,
                context: *mut c_void,
                entry: extern "C" fn(*mut c_void, u32, u32, *const c_char),
            ) -> *mut c_char;
        }
        fn read(id: &str) -> Snapshot {
            let id: Vec<u16> = id.encode_utf16().chain(Some(0)).collect();
            // KLF_NOTELLSHELL; never activate or unload another app's layout.
            let hkl = unsafe { LoadKeyboardLayoutW(id.as_ptr(), 0x80) };
            assert!(!hkl.is_null());
            let mut value = Snapshot::default();
            let name = unsafe {
                kv_windows_layout_read(hkl, &mut value as *mut Snapshot as *mut c_void, entry)
            };
            assert!(!name.is_null());
            unsafe {
                kv_desktop_layout_free(name);
            }
            value
        }
        fn label(value: &Snapshot, usage: u32, mods: u32) -> Option<&str> {
            let code = (mods << 24) | (7 << 16) | usage;
            value
                .characters
                .get(&format!("zmk:kp:{code}:0"))
                .map(String::as_str)
        }
        #[test]
        fn windows_physical_keys_follow_us_german_and_japanese_layouts() {
            let us = read("00000409");
            assert_eq!(label(&us, 4, 0), Some("A"));
            assert_eq!(label(&us, 31, 2), Some("@"));
            assert_eq!(label(&us, 52, 2), Some("\""));
            for mods in [1, 4, 8] {
                assert_eq!(label(&us, 4, mods), None);
            }
            let de = read("00000407");
            assert_eq!(label(&de, 31, 2), Some("\""));
            assert_eq!(label(&de, 31, 0x20), Some("\""));
            assert_eq!(label(&de, 28, 0), Some("Z"));
            assert_eq!(label(&de, 8, 0x40), Some("€"));
            assert_eq!(label(&de, 53, 0), None);
            let jp = read("00000411");
            // Japanese follows the PC's hardware keyboard setting: only a 106/109-key PC
            // puts @ on the [ key (GitHub's Windows runners use the 101-key one).
            if label(&jp, 47, 0) == Some("@") {
                assert_eq!(label(&jp, 31, 2), Some("\""));
            }
        }
    }
}
pub fn init(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    mac::init(app);
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    desktop::init(app);
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    let _ = app;
}
