use btleplug::api::{Central, CharPropFlags, Manager as _, Peripheral as _, ScanFilter, WriteType};
use btleplug::platform::{Adapter, Manager, Peripheral};
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{Read, Write},
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
        Arc, Mutex as StdMutex,
    },
    time::{Duration, Instant},
};
use tauri::ipc::Channel;
use tokio::{sync::Mutex, task::JoinHandle};
use uuid::Uuid;
const SERVICE: Uuid = Uuid::from_u128(0x0000000001966107c967c5cfb1c2482a);
// ZMK advertises HID + Battery, not necessarily its custom Studio UUID.
// Match the standard Studio client's Battery fallback, then validate the RPC
// service/characteristic only after the user explicitly selects a device.
const BATTERY_SERVICE: Uuid = Uuid::from_u128(0x0000180f_0000_1000_8000_00805f9b34fb);
const BATTERY_LEVEL: Uuid = Uuid::from_u128(0x00002a19_0000_1000_8000_00805f9b34fb);
fn battery_level(data: &[u8]) -> Option<u8> {
    match data {
        [level] if *level <= 100 => Some(*level),
        _ => None,
    }
}
const DISCOVERY_SERVICES: [Uuid; 2] = [SERVICE, BATTERY_SERVICE];
fn is_studio_candidate(advertised: &[Uuid]) -> bool {
    advertised
        .iter()
        .any(|uuid| DISCOVERY_SERVICES.contains(uuid))
}
const CHARACTERISTIC: Uuid = Uuid::from_u128(0x0000000101966107c967c5cfb1c2482a);
#[derive(Clone, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    #[serde(rename = "profileKey")]
    pub profile_key: String,
    /// The other serial ports of the same USB keyboard (same serial number). A keyboard can
    /// have more than one (e.g. a log port); only one answers Studio, so the app tries them in turn.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ports: Vec<String>,
}
#[derive(Clone)]
enum Target {
    Serial(String),
    Ble(Peripheral),
}
#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Message {
    Data {
        data: Vec<u8>,
    },
    Battery {
        battery: crate::battery::BatteryLevel,
    },
    Closed,
}
#[derive(Serialize)]
pub struct Connected {
    #[serde(rename = "connectionId")]
    pub connection_id: u64,
    pub id: String,
    pub label: String,
}
// USB serials survive port renumbering. Without one, keep distinct port identities.
/// The keyboard's own USB product name. On Windows, serialport reports the
/// driver's text ("USB シリアル デバイス (COM4)"), so ask the USB device itself.
fn usb_port_name(port: &serialport::SerialPortInfo) -> String {
    let serialport::SerialPortType::UsbPort(info) = &port.port_type else {
        return port.port_name.clone();
    };
    #[cfg(target_os = "windows")]
    if let Some(name) = windows_usb_name(&port.port_name) {
        return name;
    }
    info.product.clone().unwrap_or_else(|| port.port_name.clone())
}
#[cfg(target_os = "windows")]
fn windows_usb_name(port_name: &str) -> Option<String> {
    extern "C" {
        fn kv_usb_port_name(port: *const u16, out: *mut u16, len: u32) -> i32;
    }
    let port: Vec<u16> = port_name.encode_utf16().chain(Some(0)).collect();
    let mut out = [0u16; 256];
    // SAFETY: both buffers are NUL-terminated/sized as declared; the C side bounds writes by len.
    if unsafe { kv_usb_port_name(port.as_ptr(), out.as_mut_ptr(), out.len() as u32) } == 0 {
        return None;
    }
    let end = out.iter().position(|c| *c == 0).unwrap_or(out.len());
    let name = String::from_utf16_lossy(&out[..end]).trim().to_string();
    (!name.is_empty()).then_some(name)
}
fn usb_profile_key(port: &serialport::SerialPortInfo) -> String {
    if let serialport::SerialPortType::UsbPort(info) = &port.port_type {
        if let Some(serial) = info
            .serial_number
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            let key = format!("usb-serial:{:04x}:{:04x}:{}", info.vid, info.pid, serial);
            if key.len() <= 512 {
                return key;
            }
        }
    }
    format!("usb:{}", port.port_name)
}
// CoreBluetooth removes a handle after its disconnect acknowledgement. Querying
// is_connected on that old btleplug 0.11.8 handle can wait forever. The successful
// disconnect acknowledgement is sufficient on macOS; other backends still verify.
async fn close_ble_link<P, PF, C, CF, D, DF>(
    present: P,
    connected: C,
    disconnect: D,
    verify_after: bool,
    cancel_pending: bool,
    limit: Duration,
) -> Result<(), String>
where
    P: Fn() -> PF,
    PF: std::future::Future<Output = Result<bool, String>>,
    C: Fn() -> CF,
    CF: std::future::Future<Output = Result<bool, String>>,
    D: Fn() -> DF,
    DF: std::future::Future<Output = Result<(), String>>,
{
    if !present().await? {
        return Ok(());
    }
    let is_connected = if cancel_pending {
        // A Connecting peripheral reports false from is_connected. Always send
        // cancellation for an incomplete open, and await its acknowledgement.
        true
    } else {
        match tokio::time::timeout(limit, connected()).await {
            Ok(result) => result?,
            Err(_) => {
                if !present().await? {
                    return Ok(());
                }
                return Err("BLEの接続状態を確認できませんでした".into());
            }
        }
    };
    if is_connected {
        match tokio::time::timeout(limit, disconnect()).await {
            Ok(result) => result?,
            Err(_) => {
                if !present().await? {
                    return Ok(());
                }
                return Err("BLEの切断確認がタイムアウトしました".into());
            }
        }
    }
    if verify_after
        && tokio::time::timeout(limit, connected())
            .await
            .map_err(|_| "BLEの切断確認がタイムアウトしました")??
    {
        return Err("Bluetooth is still connected".into());
    }
    Ok(())
}
// Some CoreBluetooth operations never complete when a cached peripheral has
// disappeared, or a Studio client already owns the device. Bound the native
// operation itself so it also releases the transport mutex on timeout.
async fn ble_request<T, E: std::fmt::Display>(
    phase: &str,
    limit: Duration,
    request: impl std::future::Future<Output = Result<T, E>>,
) -> Result<T, String> {
    tokio::time::timeout(limit, request)
        .await
        .map_err(|_| {
            format!("{phase}がタイムアウトしました。詳しい接続状態は診断ログで確認できます")
        })?
        .map_err(|e| format!("{phase}: {e}"))
}
type Writer = Arc<StdMutex<Option<Box<dyn serialport::SerialPort>>>>;
/// Windows serializes synchronous I/O on one COM handle (and its duplicates):
/// a write waits for the reader's pending ReadFile. The reader keeps its waits
/// short and pauses while a write is pending, or requests stalled for seconds.
#[cfg(target_os = "windows")]
const SERIAL_READ_TIMEOUT: Duration = Duration::from_millis(10);
#[cfg(not(target_os = "windows"))]
const SERIAL_READ_TIMEOUT: Duration = Duration::from_millis(100);
enum Driver {
    UncertainBle {
        peripheral: Peripheral,
    },
    Serial {
        writer: Writer,
        writes: Arc<AtomicUsize>,
        stop: Arc<AtomicBool>,
        reader: Option<JoinHandle<()>>,
    },
    Ble {
        peripheral: Peripheral,
        characteristic: btleplug::api::Characteristic,
        reader: Option<JoinHandle<()>>,
    },
}
type Receiver = Arc<dyn Fn(u64, &[u8]) -> bool + Send + Sync>;
struct InputRouter {
    decoder: crate::input_wire::Frames,
    receiver: Option<Receiver>,
    connection: u64,
}
impl InputRouter {
    fn send(&mut self, channel: &Channel<Message>, data: &[u8]) -> Result<(), String> {
        for frame in self.decoder.feed(data) {
            if !self
                .receiver
                .as_ref()
                .is_some_and(|receive| receive(self.connection, &frame))
            {
                channel
                    .send(Message::Data {
                        data: crate::input_wire::frame(&frame),
                    })
                    .map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
}
type Diagnostic = Arc<dyn Fn(Value) + Send + Sync>;
fn emit_diagnostic(callback: &Option<Diagnostic>, value: Value) {
    if let Some(callback) = callback {
        callback(value);
    }
}
#[cfg(target_os = "macos")]
fn native_details(status: btleplug::platform::ConnectionStatus) -> Value {
    json!({"nativeState":status.state,"adapterState":status.adapter_state,"pendingConnect":status.pending_connect,"pendingDisconnect":status.pending_disconnect,"nativeEvent":status.last_event,"nativeErrorDomain":status.error_domain,"nativeErrorCode":status.error_code,"nativeError":status.error_message,"services":status.services,"characteristics":status.characteristics,"pendingServices":status.pending_services,"pendingCharacteristics":status.pending_characteristics})
}
async fn link_details(peripheral: &Peripheral) -> Value {
    #[cfg(target_os = "macos")]
    {
        return match tokio::time::timeout(Duration::from_secs(2), peripheral.connection_status())
            .await
        {
            Ok(Ok(status)) => native_details(status),
            Ok(Err(error)) => json!({"nativeState":"unavailable","nativeError":error.to_string()}),
            Err(_) => {
                json!({"nativeState":"unavailable","nativeError":"CoreBluetooth state query timed out"})
            }
        };
    }
    #[cfg(not(target_os = "macos"))]
    {
        match tokio::time::timeout(Duration::from_secs(2), peripheral.is_connected()).await {
            Ok(Ok(value)) => json!({"nativeState":if value{"connected"}else{"disconnected"}}),
            Ok(Err(error)) => json!({"nativeState":"unavailable","nativeError":error.to_string()}),
            Err(_) => json!({"nativeState":"unavailable","nativeError":"State query timed out"}),
        }
    }
}

#[derive(Default)]
pub struct Transport {
    diagnostics: StdMutex<Option<Diagnostic>>,
    receiver: StdMutex<Option<Receiver>>,
    generation: AtomicU64,
    targets: Mutex<HashMap<String, (String, Target)>>,
    adapter: Mutex<Option<Adapter>>,
    live: Mutex<Option<(String, Driver)>>,
}
impl Transport {
    pub fn connection_id(&self) -> u64 {
        self.generation.load(Ordering::Acquire)
    }
    pub fn set_receiver(&self, receiver: impl Fn(u64, &[u8]) -> bool + Send + Sync + 'static) {
        *self.receiver.lock().unwrap() = Some(Arc::new(receiver));
    }
    pub fn set_diagnostics(&self, callback: impl Fn(Value) + Send + Sync + 'static) {
        *self.diagnostics.lock().unwrap() = Some(Arc::new(callback));
    }
    fn log(&self, mut value: Value) {
        if let Some(object) = value.as_object_mut() {
            object
                .entry("connectionId")
                .or_insert(json!(self.generation.load(Ordering::Relaxed)));
        }
        emit_diagnostic(&self.diagnostics.lock().unwrap().clone(), value);
    }
    async fn log_link(&self, peripheral: &Peripheral, stage: &str, level: &str, message: &str) {
        let mut details = link_details(peripheral).await;
        if let Some(object) = details.as_object_mut() {
            object.extend(json!({"phase":"bluetooth","stage":stage,"level":level,"message":message,"device":format!("ble:{}",peripheral.id())}).as_object().unwrap().clone());
        }
        self.log(details);
    }

    async fn release_incomplete(
        &self,
        live: &mut Option<(String, Driver)>,
    ) -> Result<bool, String> {
        if let Some((_, Driver::UncertainBle { peripheral })) = live.as_ref() {
            self.log_link(
                peripheral,
                "recover-incomplete",
                "warn",
                "前回の未完了接続を確認・キャンセル",
            )
            .await;
            self.disconnect_ble(peripheral, true).await?;
            *live = None;
            self.log(json!({"phase":"bluetooth","stage":"recover-incomplete","outcome":"released","message":"前回の接続を解放。新しい接続を開始します"}));
            return Ok(true);
        }
        Ok(false)
    }
    async fn bluetooth_adapter(&self) -> Result<Adapter, String> {
        let mut adapter_slot = self.adapter.lock().await;
        if adapter_slot.is_none() {
            let manager = Manager::new().await.map_err(|e| e.to_string())?;
            *adapter_slot = manager
                .adapters()
                .await
                .map_err(|e| e.to_string())?
                .into_iter()
                .next();
        }
        let adapter = adapter_slot
            .as_ref()
            .ok_or("Bluetooth adapter unavailable")?
            .clone();
        Ok(adapter)
    }
    pub async fn recover(&self, previous: Device, kind: &str) -> Result<Device, String> {
        if previous.id.len() > 512 || previous.name.len() > 512 || previous.profile_key.len() > 512
        {
            return Err("保存された接続先が不正です".into());
        }
        {
            let mut live = self.live.lock().await;
            self.release_incomplete(&mut live).await?;
        }
        #[cfg(target_os = "macos")]
        if kind == "ble" {
            let uuid = previous
                .id
                .strip_prefix("ble:")
                .and_then(|s| Uuid::parse_str(s).ok())
                .ok_or("BLE機器の識別子が不正です")?;
            let adapter = self.bluetooth_adapter().await?;
            let known = ble_request(
                "記憶したBLE機器の取得",
                Duration::from_secs(5),
                adapter.retrieve_peripherals(vec![uuid], vec![]),
            )
            .await?;
            if let Some(peripheral) = known
                .into_iter()
                .find(|p| format!("ble:{}", p.id()) == previous.id)
            {
                self.targets.lock().await.insert(
                    previous.id.clone(),
                    (previous.name.clone(), Target::Ble(peripheral)),
                );
                return Ok(Device {
                    profile_key: previous.id.clone(),
                    ..previous
                });
            }
        }
        let devices = self.scan(kind).await?;
        let serial = kind == "usb" && previous.profile_key.starts_with("usb-serial:");
        let mut matches = devices.into_iter().filter(|device| {
            if serial {
                device.profile_key == previous.profile_key
            } else {
                device.id == previous.id || device.ports.contains(&previous.id)
            }
        });
        let mut found = matches
            .next()
            .ok_or("選択したキーボードの復帰を待っています")?;
        if matches.next().is_some() {
            return Err("同じ識別子の機器が複数あります".into());
        }
        // The port that answered last time goes first.
        if found.ports.contains(&previous.id) {
            let first = std::mem::replace(&mut found.id, previous.id.clone());
            found.ports.retain(|p| *p != previous.id);
            found.ports.insert(0, first);
        }
        Ok(found)
    }
    pub async fn scan(&self, kind: &str) -> Result<Vec<Device>, String> {
        self.scan_with_progress(kind, |_| {}).await
    }
    pub async fn scan_with_progress(
        &self,
        kind: &str,
        progress: impl Fn(&str) + Send + Sync,
    ) -> Result<Vec<Device>, String> {
        progress("検索の準備");
        if kind == "usb" {
            let list = tokio::task::spawn_blocking(|| {
                serialport::available_ports().map(|ports| {
                    ports
                        .into_iter()
                        // Keyboards are USB devices. macOS lists each one twice
                        // (/dev/cu.* and /dev/tty.*); keep the cu.* side only.
                        .filter(|port| {
                            matches!(port.port_type, serialport::SerialPortType::UsbPort(_))
                                && !(cfg!(target_os = "macos")
                                    && port.port_name.starts_with("/dev/tty."))
                        })
                        .map(|port| {
                            let name = usb_port_name(&port);
                            (port, name)
                        })
                        .collect::<Vec<_>>()
                })
            })
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
            let mut targets = self.targets.lock().await;
            let mut devices: Vec<Device> = vec![];
            for (port, name) in list {
                let id = format!("usb:{}", port.port_name);
                let profile_key = usb_profile_key(&port);
                targets.insert(id.clone(), (name.clone(), Target::Serial(port.port_name)));
                // One entry per keyboard: ports with the same USB serial are the same keyboard.
                if profile_key.starts_with("usb-serial:") {
                    if let Some(device) = devices.iter_mut().find(|d| d.profile_key == profile_key) {
                        device.ports.push(id);
                        continue;
                    }
                }
                devices.push(Device {
                    id,
                    name,
                    profile_key,
                    ports: vec![],
                });
            }
            return Ok(devices);
        }
        if kind != "ble" {
            return Err("Unknown transport".into());
        }
        progress("BLEアダプターの初期化");
        let adapter = self.bluetooth_adapter().await?;
        progress("OS接続機器の取得");
        // Existing OS connections may not advertise while Studio is locked.
        #[cfg(target_os = "macos")]
        let known = ble_request(
            "OS接続機器の確認",
            Duration::from_secs(5),
            adapter.retrieve_peripherals(vec![], DISCOVERY_SERVICES.to_vec()),
        )
        .await;
        // A keyboard Windows is connected to has stopped advertising, so a scan alone misses it.
        #[cfg(target_os = "windows")]
        let known = ble_request(
            "OS接続機器の確認",
            Duration::from_secs(5),
            adapter.retrieve_connected_peripherals(DISCOVERY_SERVICES.to_vec()),
        )
        .await;
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let known: Result<Vec<Peripheral>, String> = Ok(vec![]);
        let known = match known {
            Ok(known) => known,
            Err(error) => {
                self.log(json!({"phase":"discovery","transport":"ble","level":"warn","message":format!("OS接続機器を取得できませんでした：{error}")}));
                vec![]
            }
        };
        let known_ids = known
            .iter()
            .map(|p| p.id())
            .collect::<std::collections::HashSet<_>>();
        progress("BLEスキャンの開始");
        adapter
            .start_scan(ScanFilter {
                services: DISCOVERY_SERVICES.to_vec(),
            })
            .await
            .map_err(|e| e.to_string())?;
        progress("BLEスキャンの待機");
        tokio::time::sleep(Duration::from_secs(4)).await;
        progress("検索結果の取得");
        let scanned = adapter.peripherals().await;
        progress("スキャンの停止");
        let stop_result = adapter.stop_scan().await;
        let peripherals = scanned.map_err(|e| e.to_string())?;
        stop_result.map_err(|e| e.to_string())?;
        let mut devices = vec![];
        let mut targets = self.targets.lock().await;
        progress("機器情報の取得");
        let seen = peripherals.len();
        for peripheral in peripherals {
            if let Some(properties) = peripheral.properties().await.map_err(|e| e.to_string())? {
                if !known_ids.contains(&peripheral.id())
                    && !is_studio_candidate(&properties.services)
                {
                    continue;
                }
                let id = format!("ble:{}", peripheral.id());
                let name = properties
                    .local_name
                    .unwrap_or_else(|| "ZMK Keyboard".into());
                targets.insert(id.clone(), (name.clone(), Target::Ble(peripheral)));
                devices.push(Device {
                    profile_key: id.clone(),
                    id,
                    name,
                    ports: vec![],
                });
            }
        }
        self.log(json!({"phase":"discovery","transport":"ble","level":"info","osConnected":known_ids.len(),"seen":seen,"candidates":devices.len(),"message":format!("検索の内訳：OS接続済み{}件・見つかった機器{}件・対応キーボード{}件",known_ids.len(),seen,devices.len())}));
        Ok(devices)
    }
    pub async fn connect(&self, id: &str, channel: Channel<Message>) -> Result<Connected, String> {
        let (label, mut target) = self
            .targets
            .lock()
            .await
            .get(id)
            .cloned()
            .ok_or("Select a listed keyboard first")?;
        let mut live = self.live.lock().await;
        let recovered = self.release_incomplete(&mut live).await?;
        // CoreBluetooth drops a peripheral's handle once it is disconnected and cleaned up (a
        // keyboard chosen again from the menu after using another one), so always take a fresh one.
        #[cfg(target_os = "macos")]
        {
            if let Target::Ble(previous) = &target {
                let uuid =
                    Uuid::parse_str(&previous.id().to_string()).map_err(|e| e.to_string())?;
                let adapter = self.bluetooth_adapter().await?;
                let fresh = ble_request(
                    "BLE機器ハンドルの取得",
                    Duration::from_secs(5),
                    adapter.retrieve_peripherals(vec![uuid], vec![]),
                )
                .await?
                .into_iter()
                .find(|p| p.id() == previous.id());
                match fresh {
                    Some(fresh) => target = Target::Ble(fresh),
                    // Right after a forced release the OS may not list it yet: retry later.
                    None if recovered => return Err("同じキーボードの再取得を待っています".into()),
                    None => {}
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = recovered;
        if live.is_some() {
            return Err(
                "前の接続の解放を確認できません。診断ログの切断状態を確認してください".into(),
            );
        }
        let connection_id = self.generation.fetch_add(1, Ordering::Relaxed) + 1;
        self.log(json!({"phase":"transport","stage":"open","action":"begin","device":id,"connectionId":connection_id,"message":"通信接続の試行を開始"}));
        let mut input_router = InputRouter {
            decoder: Default::default(),
            receiver: self.receiver.lock().unwrap().clone(),
            connection: connection_id,
        };
        let driver = match target {
            Target::Serial(path) => {
                let (writer, mut reader) =
                    tokio::task::spawn_blocking(move || -> Result<_, String> {
                        let mut port = serialport::new(path, 12500)
                            .timeout(SERIAL_READ_TIMEOUT)
                            .open()
                            .map_err(|e| e.to_string())?;
                        port.write_data_terminal_ready(true)
                            .map_err(|e| e.to_string())?;
                        let reader = port.try_clone().map_err(|e| e.to_string())?;
                        Ok((port, reader))
                    })
                    .await
                    .map_err(|e| e.to_string())??;
                let writer = Arc::new(StdMutex::new(Some(writer)));
                let stop = Arc::new(AtomicBool::new(false));
                let signal = stop.clone();
                let writes = Arc::new(AtomicUsize::new(0));
                #[cfg(target_os = "windows")]
                let pending = writes.clone();
                let task = tokio::task::spawn_blocking(move || {
                    let mut buffer = [0u8; 1024];
                    while !signal.load(Ordering::Acquire) {
                        #[cfg(target_os = "windows")]
                        if pending.load(Ordering::Acquire) > 0 {
                            std::thread::sleep(Duration::from_millis(1));
                            continue;
                        }
                        match reader.read(&mut buffer) {
                            Ok(n) if n > 0 => {
                                if input_router.send(&channel, &buffer[..n]).is_err() {
                                    break;
                                }
                            }
                            Ok(_) => {}
                            Err(error) if error.kind() == std::io::ErrorKind::TimedOut => {}
                            Err(_) => break,
                        }
                    }
                    drop(reader);
                    let _ = channel.send(Message::Closed);
                });
                Driver::Serial {
                    writer,
                    writes,
                    stop,
                    reader: Some(task),
                }
            }
            Target::Ble(peripheral) => {
                // Record the outstanding attempt before it can time out. A timeout
                // must not report the physical transport as released.
                *live = Some((
                    Uuid::new_v4().to_string(),
                    Driver::UncertainBle {
                        peripheral: peripheral.clone(),
                    },
                ));
                self.log_link(&peripheral, "connect-before", "debug", "OSの接続状態を確認")
                    .await;
                let started = Instant::now();
                let connected = ble_request(
                    "BLE接続・GATT検出",
                    Duration::from_secs(15),
                    peripheral.connect(),
                )
                .await;
                if let Err(error) = connected {
                    self.log_link(&peripheral, "connect-failed", "error", &error)
                        .await;
                    self.log(json!({"phase":"bluetooth","stage":"connect-failed","level":"error","code":"BLE_CONNECT_FAILED","elapsedMs":started.elapsed().as_millis(),"timeoutMs":15000,"message":error}));
                    // Attempt cleanup here, preserving the original connection error as well.
                    match self.disconnect_ble(&peripheral, true).await {
                        Ok(()) => {
                            *live = None;
                            return Err(error);
                        }
                        Err(cleanup) => return Err(format!("{error} ／ 接続の後始末：{cleanup}")),
                    }
                }
                self.log_link(&peripheral, "gatt-discovered", "debug", "GATT検出が完了")
                    .await;
                let setup = async {
                    peripheral
                        .discover_services()
                        .await
                        .map_err(|e| e.to_string())?;
                    let characteristic = peripheral
                        .characteristics()
                        .into_iter()
                        .find(|c| c.uuid == CHARACTERISTIC && c.service_uuid == SERVICE)
                        .ok_or(
                            "Studio接続が見つかりません。Studio対応FWと接続先を確認してください",
                        )?;
                    let stream = peripheral
                        .notifications()
                        .await
                        .map_err(|e| e.to_string())?;
                    self.log(json!({"phase":"bluetooth","stage":"studio-subscribe","level":"debug","message":"Studioの応答受信を購読"}));
                    peripheral
                        .subscribe(&characteristic)
                        .await
                        .map_err(|e| e.to_string())?;
                    Ok::<_, String>((characteristic, stream))
                };
                let setup = ble_request("Studio通信の準備", Duration::from_secs(10), setup).await;
                let (characteristic, mut stream) = match setup {
                    Ok(value) => value,
                    Err(error) => {
                        self.log_link(&peripheral, "studio-setup-failed", "error", &error)
                            .await;
                        if let Err(close_error) = self.disconnect_ble(&peripheral, true).await {
                            return Err(format!("{error}; 切断確認: {close_error}"));
                        }
                        *live = None;
                        return Err(error);
                    }
                };
                let device = peripheral.clone();
                let batteries = peripheral
                    .characteristics()
                    .into_iter()
                    .filter(|c| c.service_uuid == BATTERY_SERVICE && c.uuid == BATTERY_LEVEL)
                    .take(32)
                    .collect::<Vec<_>>();
                let diagnostic = self.diagnostics.lock().unwrap().clone();
                let task = tokio::spawn(async move {
                    let mut poll = tokio::time::interval(Duration::from_secs(1));
                    let mut known = HashMap::<Uuid, crate::battery::BatteryLevel>::new();
                    let battery_device = device.clone();
                    let mut initial =
                        futures::stream::iter(batteries.into_iter().map(|characteristic| {
                            let device = battery_device.clone();
                            async move {
                                let name = if let Some(descriptor) =
                                    characteristic.descriptors.iter().find(|d| {
                                        d.uuid
                                            == Uuid::from_u128(
                                                0x00002901_0000_1000_8000_00805f9b34fb,
                                            )
                                    }) {
                                    match tokio::time::timeout(
                                        Duration::from_secs(2),
                                        device.read_descriptor(descriptor),
                                    )
                                    .await
                                    {
                                        Ok(Ok(bytes)) => crate::battery::description(&bytes),
                                        _ => None,
                                    }
                                } else {
                                    None
                                };
                                let mut battery = crate::battery::BatteryLevel {
                                    id: characteristic.id.to_string(),
                                    name: name.unwrap_or_else(|| "Central".into()),
                                    level: None,
                                };
                                if characteristic.properties.contains(CharPropFlags::NOTIFY) {
                                    let _ = tokio::time::timeout(
                                        Duration::from_secs(2),
                                        device.subscribe(&characteristic),
                                    )
                                    .await;
                                }
                                if let Ok(Ok(bytes)) = tokio::time::timeout(
                                    Duration::from_secs(2),
                                    device.read(&characteristic),
                                )
                                .await
                                {
                                    battery.level = battery_level(&bytes);
                                }
                                (characteristic.id, battery)
                            }
                        }))
                        .buffer_unordered(4);
                    loop {
                        tokio::select! {
                            Some((id, battery)) = initial.next() => {
                                known.insert(id, battery.clone());
                                let _ = channel.send(Message::Battery { battery });
                            },
                            next = stream.next() => match next {
                                Some(notification) if notification.uuid == CHARACTERISTIC => {
                                    if input_router.send(&channel, &notification.value).is_err() { break; }
                                },
                                Some(notification) if notification.uuid == BATTERY_LEVEL => {
                                    if let Some(level) = battery_level(&notification.value) {
                                        if let Some(battery) = known.get_mut(&notification.characteristic_id) {
                                            battery.level = Some(level);
                                            let _ = channel.send(Message::Battery { battery: battery.clone() });
                                        }
                                    }
                                },
                                Some(_) => {}, None => {emit_diagnostic(&diagnostic,json!({"phase":"bluetooth","stage":"receive","level":"warn","connectionId":connection_id,"code":"BLE_NOTIFICATION_STREAM_ENDED","message":"OSの受信経路が終了"}));break;},
                            },
                            _ = poll.tick() => {
                                let mut details=link_details(&device).await;
                                if details["nativeState"]!="connected" {
                                    if let Some(object)=details.as_object_mut(){object.extend(json!({"phase":"bluetooth","stage":"liveness","level":"warn","connectionId":connection_id,"code":"BLE_LINK_LOST","message":"OSの接続状態から通信の終了を検出"}).as_object().unwrap().clone());}
                                    emit_diagnostic(&diagnostic,details);break;
                                }
                                else {
                                    if let Some(object)=details.as_object_mut(){object.extend(json!({"phase":"bluetooth","stage":"liveness","level":"trace","connectionId":connection_id,"message":"接続状態の定期確認"}).as_object().unwrap().clone());}
                                    emit_diagnostic(&diagnostic,details);
                                }

                            }
                        }
                    }
                    let mut details = link_details(&device).await;
                    if let Some(object) = details.as_object_mut() {
                        object.extend(json!({"phase":"bluetooth","stage":"reader-ended","level":"warn","connectionId":connection_id,"message":"BLE受信処理が終了"}).as_object().unwrap().clone());
                    }
                    emit_diagnostic(&diagnostic, details);
                    let _ = channel.send(Message::Closed);
                });
                Driver::Ble {
                    peripheral,
                    characteristic,
                    reader: Some(task),
                }
            }
        };
        let session = Uuid::new_v4().to_string();
        *live = Some((session.clone(), driver));
        Ok(Connected {
            id: session,
            label,
            connection_id,
        })
    }
    pub async fn write(&self, id: &str, data: Vec<u8>) -> Result<(), String> {
        if data.is_empty() || data.len() > 65536 {
            return Err("Invalid frame length".into());
        }
        let live = tokio::time::timeout(Duration::from_secs(5), self.live.lock())
            .await
            .map_err(|_| "通信処理の完了待ちがタイムアウトしました".to_string())?;
        let (active, driver) = live.as_ref().ok_or("Not connected")?;
        if active != id {
            return Err("Stale connection".into());
        }
        match driver {
            Driver::UncertainBle { .. } => Err("Connection cleanup required".into()),
            Driver::Serial { writer, writes, .. } => {
                let writer = writer.clone();
                let writes = writes.clone();
                tokio::task::spawn_blocking(move || {
                    struct Pending(Arc<AtomicUsize>);
                    impl Drop for Pending {
                        fn drop(&mut self) {
                            self.0.fetch_sub(1, Ordering::AcqRel);
                        }
                    }
                    writes.fetch_add(1, Ordering::AcqRel);
                    let _pending = Pending(writes);
                    let mut lock = writer.lock().map_err(|e| e.to_string())?;
                    let port = lock.as_mut().ok_or("Serial port closed")?;
                    port.write_all(&data)
                        .and_then(|_| port.flush())
                        .map_err(|e| e.to_string())
                })
                .await
                .map_err(|e| e.to_string())?
            }
            Driver::Ble {
                peripheral,
                characteristic,
                ..
            } => {
                let kind = if characteristic
                    .properties
                    .contains(CharPropFlags::WRITE_WITHOUT_RESPONSE)
                {
                    WriteType::WithoutResponse
                } else {
                    WriteType::WithResponse
                };
                ble_request("BLE送信", Duration::from_secs(5), async {
                    for chunk in data.chunks(20) {
                        peripheral.write(characteristic, chunk, kind).await?;
                    }
                    Ok::<_, btleplug::Error>(())
                })
                .await
            }
        }
    }
    async fn disconnect_ble(
        &self,
        peripheral: &Peripheral,
        cancel_pending: bool,
    ) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        let adapter = self
            .adapter
            .lock()
            .await
            .clone()
            .ok_or("Bluetooth adapter unavailable")?;
        self.log_link(
            peripheral,
            "disconnect-before",
            "debug",
            "OSへ切断・接続試行のキャンセルを要求",
        )
        .await;
        let started = Instant::now();
        let result = close_ble_link(
            || async {
                #[cfg(target_os = "macos")]
                {
                    return match adapter.peripheral(&peripheral.id()).await {
                        Ok(_) => Ok(true),
                        Err(btleplug::Error::DeviceNotFound) => Ok(false),
                        Err(e) => Err(e.to_string()),
                    };
                }
                #[cfg(not(target_os = "macos"))]
                {
                    Ok(true)
                }
            },
            || async { peripheral.is_connected().await.map_err(|e| e.to_string()) },
            || async { peripheral.disconnect().await.map_err(|e| e.to_string()) },
            !cfg!(target_os = "macos"),
            cancel_pending,
            Duration::from_secs(5),
        )
        .await;
        self.log_link(
            peripheral,
            if result.is_ok() {
                "disconnect-complete"
            } else {
                "disconnect-failed"
            },
            if result.is_ok() { "debug" } else { "error" },
            result
                .as_ref()
                .err()
                .map(String::as_str)
                .unwrap_or("このアプリの接続を解放"),
        )
        .await;
        self.log(json!({"phase":"bluetooth","stage":"disconnect","level":if result.is_ok(){"debug"}else{"error"},"elapsedMs":started.elapsed().as_millis(),"timeoutMs":5000,"outcome":if result.is_ok(){"released"}else{"unconfirmed"},"message":if result.is_ok(){"切断完了を確認"}else{"切断を確認できないため接続権を保持"}}));
        result
    }
    pub async fn close(&self, id: Option<&str>) -> Result<(), String> {
        let mut live = self.live.lock().await;
        if let Some((active, driver)) = live.as_mut() {
            if id.is_some_and(|value| value != active) {
                return Ok(());
            }
            match driver {
                Driver::UncertainBle { peripheral } => {
                    self.disconnect_ble(peripheral, true).await?;
                }
                Driver::Serial {
                    writer,
                    stop,
                    reader,
                    ..
                } => {
                    stop.store(true, Ordering::Release);
                    {
                        let mut lock = writer.lock().map_err(|e| e.to_string())?;
                        if let Some(mut port) = lock.take() {
                            let _ = port.write_data_terminal_ready(false);
                            drop(port);
                        }
                    }
                    if let Some(task) = reader.take() {
                        task.await.map_err(|e| e.to_string())?;
                    }
                }
                Driver::Ble {
                    peripheral, reader, ..
                } => {
                    self.disconnect_ble(peripheral, false).await?;
                    if let Some(task) = reader.take() {
                        task.abort();
                        let _ = task.await;
                    }
                }
            }
        }
        *live = None;
        Ok(())
    }
    pub async fn is_closed(&self) -> bool {
        self.live.lock().await.is_none()
    }
}

#[cfg(test)]
mod discovery_tests {
    use super::*;
    #[tokio::test]
    async fn mac_disconnect_ack_does_not_query_a_removed_handle() {
        let checks = std::cell::Cell::new(0);
        close_ble_link(
            || async { Ok(true) },
            || {
                checks.set(checks.get() + 1);
                async { Ok(true) }
            },
            || async { Ok(()) },
            false,
            false,
            Duration::from_millis(10),
        )
        .await
        .unwrap();
        assert_eq!(checks.get(), 1);
        close_ble_link(
            || async { Ok(false) },
            || async { panic!("removed handle must not be queried") },
            || async { panic!("already released") },
            false,
            false,
            Duration::from_millis(10),
        )
        .await
        .unwrap();
    }
    #[tokio::test]
    async fn unconfirmed_disconnect_fails_instead_of_hanging_or_releasing_ownership() {
        let result = close_ble_link(
            || async { Ok(true) },
            || async { Ok(true) },
            || std::future::pending::<Result<(), String>>(),
            false,
            false,
            Duration::from_millis(10),
        )
        .await;
        assert!(result.unwrap_err().contains("タイムアウト"));
        assert!(close_ble_link(
            || async { Ok(true) },
            || async { Ok(true) },
            || async { Ok(()) },
            true,
            false,
            Duration::from_millis(10)
        )
        .await
        .is_err());
    }
    #[tokio::test]
    async fn pending_connection_is_cancelled_even_before_it_reports_connected() {
        let cancelled = std::cell::Cell::new(false);
        close_ble_link(
            || async { Ok(true) },
            || async { Ok(false) },
            || {
                cancelled.set(true);
                async { Ok(()) }
            },
            false,
            true,
            Duration::from_millis(10),
        )
        .await
        .unwrap();
        assert!(cancelled.get());
        assert!(close_ble_link(
            || async { Ok(true) },
            || async { Ok(false) },
            || std::future::pending::<Result<(), String>>(),
            false,
            true,
            Duration::from_millis(10),
        )
        .await
        .is_err());
    }
    #[tokio::test]
    async fn stalled_bluetooth_operation_releases_mutex_but_keeps_uncertain_ownership() {
        // Simulate CoreBluetooth accepting an operation without replying. A close
        // must be able to acquire the mutex after the operation's own deadline.
        for phase in ["BLE接続", "Studio通信の準備", "BLE送信"] {
            let live = Arc::new(Mutex::new(false));
            let entered = Arc::new(tokio::sync::Notify::new());
            let state = live.clone();
            let signal = entered.clone();
            let opening = tokio::spawn(async move {
                let mut slot = state.lock().await;
                *slot = true;
                signal.notify_one();
                ble_request(
                    phase,
                    Duration::from_millis(10),
                    std::future::pending::<Result<(), String>>(),
                )
                .await
            });
            entered.notified().await;
            let slot = tokio::time::timeout(Duration::from_millis(200), live.lock())
                .await
                .unwrap();
            assert!(*slot, "a timeout must not report the transport as released");
            let message = opening.await.unwrap().unwrap_err();
            assert!(message.contains(phase));
            assert!(message.contains("タイムアウト"));
            assert!(!message.contains("Studioを解除"));
        }
        assert_eq!(
            ble_request("BLE接続", Duration::from_millis(10), async {
                Ok::<_, String>(42)
            })
            .await
            .unwrap(),
            42
        );
    }
    #[test]
    fn usb_presets_use_serials_and_do_not_merge_same_named_keyboards() {
        let make = |path: &str, serial: Option<&str>| serialport::SerialPortInfo {
            port_name: path.into(),
            port_type: serialport::SerialPortType::UsbPort(serialport::UsbPortInfo {
                vid: 0x1234,
                pid: 0x5678,
                serial_number: serial.map(str::to_string),
                manufacturer: None,
                product: Some("ZMK".into()),
            }),
        };
        assert_eq!(
            usb_profile_key(&make("port-a", Some("ABC"))),
            usb_profile_key(&make("port-b", Some("ABC")))
        );
        assert_ne!(
            usb_profile_key(&make("port-a", Some("ABC"))),
            usb_profile_key(&make("port-a", Some("DEF")))
        );
        assert_ne!(
            usb_profile_key(&make("port-a", None)),
            usb_profile_key(&make("port-b", None))
        );
    }
    #[test]
    fn battery_percent_is_optional_and_strictly_bounded() {
        assert_eq!(battery_level(&[0]), Some(0));
        assert_eq!(battery_level(&[100]), Some(100));
        for bytes in [&[][..], &[101][..], &[255][..], &[50, 0][..]] {
            assert_eq!(battery_level(bytes), None);
        }
    }
    #[test]
    fn zmk_advertisement_without_custom_uuid_is_a_candidate() {
        // Actual cormoran/main+dya ble.c advertisement: HID + Battery only.
        let firmware_advertisement = [
            Uuid::from_u128(0x00001812_0000_1000_8000_00805f9b34fb),
            Uuid::from_u128(0x0000180f_0000_1000_8000_00805f9b34fb),
        ];
        assert!(!firmware_advertisement.contains(&SERVICE));
        assert!(is_studio_candidate(&firmware_advertisement));
        assert!(is_studio_candidate(&[SERVICE]));
        assert!(!is_studio_candidate(&[]));
        assert!(!is_studio_candidate(&[Uuid::nil()]));
    }
}

#[cfg(test)]
mod input_router_tests {
    use super::*;
    #[test]
    fn input_notification_channel_is_consumed_but_rpc_bytes_reach_the_source_unchanged() {
        let fixtures: Value =
            serde_json::from_str(include_str!("../../test/fixtures/native-input.json")).unwrap();
        let read = |v: &Value| {
            v.as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_u64().unwrap() as u8)
                .collect::<Vec<_>>()
        };
        let reply = read(&fixtures["reply"]);
        let notification = read(&fixtures["envelopes"]["key"]);
        let received = Arc::new(StdMutex::new(Vec::new()));
        let capture = received.clone();
        let channel = Channel::<Message>::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(body) = body {
                capture
                    .lock()
                    .unwrap()
                    .push(serde_json::from_str::<Value>(&body).unwrap());
            }
            Ok(())
        });
        let mut router = InputRouter {
            decoder: Default::default(),
            connection: 4,
            receiver: Some(Arc::new(|connection, frame| {
                assert_eq!(connection, 4);
                crate::input_wire::custom_notification(frame).is_some_and(|(id, _)| id == 3)
            })),
        };
        let mut stream = crate::input_wire::frame(&notification);
        stream.extend(crate::input_wire::frame(&reply));
        stream.extend(crate::input_wire::frame(&notification));
        for byte in stream {
            router.send(&channel, &[byte]).unwrap();
        }
        let received = received.lock().unwrap();
        assert_eq!(received.len(), 1);
        assert_eq!(received[0]["data"], json!(crate::input_wire::frame(&reply)));
    }
}
