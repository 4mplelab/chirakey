//! Display-only Noise sessions. Secret keys never cross the renderer boundary.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use snow::{Builder, HandshakeState, StatelessTransportState};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use zeroize::Zeroizing;
const PROTOCOL: &str = "Noise_IK_25519_ChaChaPoly_SHA256";
const PROLOGUE: &[u8] = b"4mplelab/input-stream/v2";
#[cfg(not(target_os = "macos"))]
const SERVICE: &str = "works.simplelab.keymap-viewer.input-stream.v2";
trait Store: Send + Sync {
    fn load(&self, target: &str) -> Result<Option<Vec<u8>>, String>;
    fn save(&self, target: &str, secret: &[u8]) -> Result<(), String>;
    fn delete(&self, target: &str) -> Result<(), String>;
}
struct OsStore;
#[cfg(not(target_os = "macos"))]
fn entry(target: &str) -> Result<keyring::Entry, String> {
    let account = format!("{:x}", Sha256::digest(target.as_bytes()));
    keyring::Entry::new(SERVICE, &account).map_err(|e| format!("鍵保存先を開けません: {e}"))
}
#[cfg(not(target_os = "macos"))]
impl Store for OsStore {
    fn load(&self, target: &str) -> Result<Option<Vec<u8>>, String> {
        match entry(target)?.get_secret() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("登録鍵を取得できません: {e}")),
        }
    }
    fn save(&self, target: &str, secret: &[u8]) -> Result<(), String> {
        entry(target)?
            .set_secret(secret)
            .map_err(|e| format!("登録鍵を保存できません: {e}"))
    }
    fn delete(&self, target: &str) -> Result<(), String> {
        match entry(target)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("登録鍵を削除できません: {e}")),
        }
    }
}
#[cfg(target_os = "macos")]
impl Store for OsStore {
    fn load(&self, target: &str) -> Result<Option<Vec<u8>>, String> {
        super::macos_credentials::request(
            "read",
            &format!("{:x}", Sha256::digest(target.as_bytes())),
            &[],
        )
    }
    fn save(&self, target: &str, secret: &[u8]) -> Result<(), String> {
        super::macos_credentials::request(
            "write",
            &format!("{:x}", Sha256::digest(target.as_bytes())),
            secret,
        )
        .map(|_| ())
    }
    fn delete(&self, target: &str) -> Result<(), String> {
        super::macos_credentials::request(
            "delete",
            &format!("{:x}", Sha256::digest(target.as_bytes())),
            &[],
        )
        .map(|_| ())
    }
}
#[derive(Default)]
struct Session {
    pending: Option<Zeroizing<Vec<u8>>>,
    handshake: Option<HandshakeState>,
    channel: Option<StatelessTransportState>,
    id: u32,
    send: u32,
    received: Option<u32>,
    replay: u64,
}
#[derive(Clone)]
pub struct Manager {
    sessions: Arc<Mutex<HashMap<String, Session>>>,
    generation: Arc<AtomicU64>,
    store: Arc<dyn Store>,
}
impl Default for Manager {
    fn default() -> Self {
        Self {
            sessions: Arc::default(),
            generation: Arc::default(),
            store: Arc::new(OsStore),
        }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub target: String,
    pub action: String,
    #[serde(default)]
    pub data: Vec<u8>,
    #[serde(default)]
    pub session_id: u32,
    #[serde(default)]
    pub counter: u32,
}
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    pub data: Vec<u8>,
    pub session_id: u32,
    pub counter: u32,
    pub registered: bool,
}
fn builder() -> Builder<'static> {
    Builder::new(PROTOCOL.parse().expect("constant Noise parameters"))
}
impl Manager {
    pub fn decrypt_input(
        &self,
        target: &str,
        session_id: u32,
        counter: u32,
        data: &[u8],
    ) -> Result<Vec<u8>, String> {
        self.action_at(
            Command {
                target: target.into(),
                action: "decrypt".into(),
                data: data.to_vec(),
                session_id,
                counter,
            },
            self.generation.load(Ordering::Acquire),
        )
        .map(|v| v.data)
    }
    pub fn clear(&self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
        self.sessions.lock().unwrap().clear();
    }
    fn credentials(&self, target: &str) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        let result = self.store.load(target)?.map(Zeroizing::new);
        if result.as_ref().is_some_and(|v| v.len() != 64) {
            return Err("保存された登録鍵が不正です".into());
        }
        Ok(result)
    }
    #[cfg(test)]
    fn action(&self, cmd: Command) -> Result<Reply, String> {
        self.action_at(cmd, self.generation.load(Ordering::Acquire))
    }
    fn action_at(&self, cmd: Command, generation: u64) -> Result<Reply, String> {
        if cmd.target.is_empty() || cmd.target.len() > 512 || cmd.data.len() > 256 {
            return Err("認証要求が不正です".into());
        }
        let credentials = if matches!(cmd.action.as_str(), "inspect" | "enroll-prepare" | "begin") {
            self.credentials(&cmd.target)?
        } else {
            None
        };
        if self.generation.load(Ordering::Acquire) != generation {
            return Err("接続が変更されたため認証処理を中止しました".into());
        }
        if cmd.action == "forget" {
            self.store.delete(&cmd.target)?;
            if self.generation.load(Ordering::Acquire) == generation {
                self.sessions.lock().unwrap().remove(&cmd.target);
            }
            return Ok(Reply::default());
        }
        if cmd.action == "enroll-commit" {
            if cmd.data.len() != 32 || cmd.data.iter().all(|b| *b == 0) {
                return Err("キーボードの公開鍵が不正です".into());
            }
            let mut record = {
                let sessions = self.sessions.lock().unwrap();
                let pending = sessions
                    .get(&cmd.target)
                    .and_then(|s| s.pending.as_ref())
                    .ok_or("登録操作を開始してください")?;
                Zeroizing::new(pending.to_vec())
            };
            record.extend_from_slice(&cmd.data);
            // OS credential UI may block; never hold the session mutex across it.
            self.store.save(&cmd.target, &record)?;
            let mut sessions = self.sessions.lock().unwrap();
            if self.generation.load(Ordering::Acquire) != generation {
                return Err("接続が変更されたため登録処理を中止しました".into());
            }
            if let Some(s) = sessions.get_mut(&cmd.target) {
                s.pending = None;
            }
            return Ok(Reply {
                registered: true,
                ..Default::default()
            });
        }
        let mut sessions = self.sessions.lock().unwrap();
        if self.generation.load(Ordering::Acquire) != generation {
            return Err("接続が変更されたため認証処理を中止しました".into());
        }
        if cmd.action == "close" {
            sessions.remove(&cmd.target);
            return Ok(Reply::default());
        }
        if !sessions.contains_key(&cmd.target) && sessions.len() >= 8 {
            return Err("認証セッション数の上限です".into());
        }
        let s = sessions.entry(cmd.target.clone()).or_default();
        let mut reply = Reply {
            registered: credentials.is_some(),
            ..Default::default()
        };
        match cmd.action.as_str() {
            "inspect" => {
                if let Some(c) = credentials {
                    let h = builder()
                        .local_private_key(&c[..32])
                        .unwrap()
                        .remote_public_key(&c[32..])
                        .unwrap()
                        .build_initiator()
                        .map_err(|e| e.to_string())?;
                    drop(h);
                }
            }
            "enroll-prepare" => {
                let private = if let Some(pending) = s.pending.as_ref() {
                    pending.to_vec()
                } else if let Some(c) = credentials {
                    c[..32].to_vec()
                } else {
                    builder()
                        .generate_keypair()
                        .map_err(|e| e.to_string())?
                        .private
                };
                // Derive the matching public key through the same Noise resolver.
                let resolver = snow::resolvers::DefaultResolver;
                use snow::resolvers::CryptoResolver;
                let mut dh = resolver
                    .resolve_dh(&snow::params::DHChoice::Curve25519)
                    .ok_or("鍵生成を利用できません")?;
                dh.set(&private);
                reply.data = dh.pubkey().to_vec();
                s.pending = Some(Zeroizing::new(private));
            }
            "begin" => {
                let c = credentials.ok_or("通知用の初回登録が必要です")?;
                let mut h = builder()
                    .local_private_key(&c[..32])
                    .map_err(|e| e.to_string())?
                    .remote_public_key(&c[32..])
                    .map_err(|e| e.to_string())?
                    .prologue(PROLOGUE)
                    .map_err(|e| e.to_string())?
                    .build_initiator()
                    .map_err(|e| e.to_string())?;
                let mut bytes = [0u8; 128];
                let n = h
                    .write_message(&[], &mut bytes)
                    .map_err(|e| e.to_string())?;
                reply.data = bytes[..n].to_vec();
                *s = Session {
                    handshake: Some(h),
                    ..Default::default()
                };
            }
            "finish" => {
                let mut h = s.handshake.take().ok_or("認証が開始されていません")?;
                let mut bytes = [0u8; 32];
                let n = h
                    .read_message(&cmd.data, &mut bytes)
                    .map_err(|_| "キーボードの認証に失敗しました")?;
                if n != 4
                    || u32::from_le_bytes(bytes[..4].try_into().unwrap()) != cmd.session_id
                    || cmd.session_id == 0
                {
                    return Err("認証セッションが一致しません".into());
                }
                s.channel = Some(
                    h.into_stateless_transport_mode()
                        .map_err(|e| e.to_string())?,
                );
                s.id = cmd.session_id;
                reply.session_id = s.id;
            }
            "encrypt" => {
                if cmd.data.len() > 208 || s.send == u32::MAX {
                    return Err("認証セッションを更新してください".into());
                }
                let channel = s.channel.as_ref().ok_or("認証されていません")?;
                let mut bytes = [0u8; 224];
                let n = channel
                    .write_message(s.send as u64, &cmd.data, &mut bytes)
                    .map_err(|e| e.to_string())?;
                reply.data = bytes[..n].to_vec();
                reply.counter = s.send;
                reply.session_id = s.id;
                s.send += 1;
            }
            "decrypt" => {
                if cmd.session_id != s.id
                    || cmd.counter == u32::MAX
                    || s.received.is_some_and(|old| {
                        cmd.counter <= old
                            && (old - cmd.counter >= 64
                                || s.replay & (1u64 << (old - cmd.counter)) != 0)
                    })
                {
                    return Err("古い通知または別セッションの通知です".into());
                }
                let channel = s.channel.as_ref().ok_or("認証されていません")?;
                let mut bytes = [0u8; 224];
                let n = channel
                    .read_message(cmd.counter as u64, &cmd.data, &mut bytes)
                    .map_err(|_| "通知の認証に失敗しました")?;
                if let Some(old) = s.received {
                    if cmd.counter > old {
                        let gap = cmd.counter - old;
                        s.replay = if gap >= 64 { 1 } else { (s.replay << gap) | 1 };
                        s.received = Some(cmd.counter);
                    } else {
                        s.replay |= 1u64 << (old - cmd.counter);
                    }
                } else {
                    s.received = Some(cmd.counter);
                    s.replay = 1;
                }
                reply.data = bytes[..n].to_vec();
            }
            _ => return Err("不明な認証操作です".into()),
        }
        Ok(reply)
    }
}
#[tauri::command]
pub async fn secure_action(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Manager>,
    command: Command,
) -> Result<Reply, String> {
    super::main_only(&window)?;
    let manager = state.inner().clone();
    let generation = manager.generation.load(Ordering::Acquire);
    let worker = manager.clone();
    let task = tauri::async_runtime::spawn_blocking(move || worker.action_at(command, generation));
    match tokio::time::timeout(std::time::Duration::from_secs(20), task).await {
        Ok(result) => result.map_err(|e| e.to_string())?,
        Err(_) => {
            if manager.generation.load(Ordering::Acquire) == generation {
                manager.clear();
            }
            Err(if cfg!(target_os = "macos") {
                "キーチェーンへの確認が完了していません。Macに表示された確認画面で許可した後、「再読み込み」を押してください。"
            } else {
                "OSに保存した接続情報を確認できません。OSの確認画面で許可した後、「再読み込み」を押してください。"
            }.into())
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    #[derive(Default)]
    struct Memory {
        value: Mutex<HashMap<String, Vec<u8>>>,
        reads: Mutex<u32>,
    }
    impl Store for Memory {
        fn load(&self, t: &str) -> Result<Option<Vec<u8>>, String> {
            *self.reads.lock().unwrap() += 1;
            Ok(self.value.lock().unwrap().get(t).cloned())
        }
        fn save(&self, t: &str, v: &[u8]) -> Result<(), String> {
            self.value.lock().unwrap().insert(t.into(), v.to_vec());
            Ok(())
        }
        fn delete(&self, t: &str) -> Result<(), String> {
            self.value.lock().unwrap().remove(t);
            Ok(())
        }
    }
    fn cmd(m: &Manager, action: &str, data: &[u8], id: u32, counter: u32) -> Result<Reply, String> {
        m.action(Command {
            target: "ble:test".into(),
            action: action.into(),
            data: data.to_vec(),
            session_id: id,
            counter,
        })
    }
    pub(crate) fn input_peer() -> (Manager, StatelessTransportState, impl Fn() -> u32) {
        let (manager, store, private, own) = enrolled();
        let peer = connect(&manager, &private, &own, 7);
        (manager, peer, move || *store.reads.lock().unwrap())
    }
    fn enrolled() -> (Manager, Arc<Memory>, Vec<u8>, Vec<u8>) {
        let store = Arc::new(Memory::default());
        let m = Manager {
            sessions: Arc::default(),
            generation: Arc::default(),
            store: store.clone(),
        };
        let peer = builder().generate_keypair().unwrap();
        let own = cmd(&m, "enroll-prepare", &[], 0, 0).unwrap().data;
        cmd(&m, "enroll-commit", &peer.public, 0, 0).unwrap();
        (m, store, peer.private, own)
    }
    fn connect(m: &Manager, private: &[u8], trusted: &[u8], id: u32) -> StatelessTransportState {
        let begin = cmd(m, "begin", &[], 0, 0).unwrap();
        let mut h = builder()
            .local_private_key(private)
            .unwrap()
            .prologue(PROLOGUE)
            .unwrap()
            .build_responder()
            .unwrap();
        let mut bytes = [0u8; 224];
        assert_eq!(h.read_message(&begin.data, &mut bytes).unwrap(), 0);
        assert_eq!(h.get_remote_static().unwrap(), trusted);
        let n = h.write_message(&id.to_le_bytes(), &mut bytes).unwrap();
        cmd(m, "finish", &bytes[..n], id, 0).unwrap();
        h.into_stateless_transport_mode().unwrap()
    }
    #[test]
    fn authenticated_sessions_roundtrip_and_do_not_read_keychain_per_packet() {
        let (m, store, private, trusted) = enrolled();
        let peer = connect(&m, &private, &trusted, 7);
        let reads = *store.reads.lock().unwrap();
        let sent = cmd(&m, "encrypt", b"subscribe", 0, 0).unwrap();
        assert_eq!(sent.session_id, 7);
        assert_eq!(sent.counter, 0);
        let mut bytes = [0u8; 224];
        let n = peer.read_message(0, &sent.data, &mut bytes).unwrap();
        assert_eq!(&bytes[..n], b"subscribe");
        let n = peer.write_message(0, b"notification", &mut bytes).unwrap();
        let got = cmd(&m, "decrypt", &bytes[..n], 7, 0).unwrap();
        assert_eq!(got.data, b"notification");
        assert_eq!(*store.reads.lock().unwrap(), reads);
        m.clear();
        let _peer = connect(&m, &private, &trusted, 8);
    }
    #[test]
    fn replays_tampering_wrong_sessions_and_wrong_server_keys_are_rejected() {
        let (m, _store, private, trusted) = enrolled();
        let peer = connect(&m, &private, &trusted, 7);
        let mut bytes = [0u8; 224];
        let n = peer.write_message(0, b"keys", &mut bytes).unwrap();
        assert!(cmd(&m, "decrypt", &bytes[..n], 9, 0).is_err());
        let original = bytes[..n].to_vec();
        bytes[0] ^= 1;
        assert!(cmd(&m, "decrypt", &bytes[..n], 7, 0).is_err());
        assert_eq!(cmd(&m, "decrypt", &original, 7, 0).unwrap().data, b"keys");
        assert!(cmd(&m, "decrypt", &original, 7, 0).is_err());
        let wrong = builder().generate_keypair().unwrap();
        let begin = cmd(&m, "begin", &[], 0, 0).unwrap();
        let mut h = builder()
            .local_private_key(&wrong.private)
            .unwrap()
            .prologue(PROLOGUE)
            .unwrap()
            .build_responder()
            .unwrap();
        assert!(h.read_message(&begin.data, &mut bytes).is_err());
    }
    #[test]
    fn independent_reply_and_notification_scheduling_allows_bounded_reordering() {
        let (m, _store, private, trusted) = enrolled();
        let peer = connect(&m, &private, &trusted, 7);
        let mut bytes = [0u8; 224];
        for nonce in [2u32, 0, 1, 67] {
            let n = peer
                .write_message(nonce as u64, b"state", &mut bytes)
                .unwrap();
            assert!(cmd(&m, "decrypt", &bytes[..n], 7, nonce).is_ok());
        }
        let n = peer.write_message(2, b"state", &mut bytes).unwrap();
        assert!(cmd(&m, "decrypt", &bytes[..n], 7, 2).is_err());
    }
    #[test]
    fn missing_keys_never_generate_unapproved_replacement_credentials() {
        let store = Arc::new(Memory::default());
        let m = Manager {
            sessions: Arc::default(),
            generation: Arc::default(),
            store: store.clone(),
        };
        assert!(!cmd(&m, "inspect", &[], 0, 0).unwrap().registered);
        assert!(cmd(&m, "begin", &[], 0, 0).is_err());
        assert!(store.value.lock().unwrap().is_empty());
        assert!(cmd(&m, "enroll-commit", &[0u8; 32], 0, 0).is_err());
    }
    #[test]
    fn snow_matches_the_same_published_noise_ik_vector_as_firmware() {
        let v: serde_json::Value =
            serde_json::from_str(include_str!("../../test/fixtures/noise-ik-vector.json")).unwrap();
        fn hex(s: &str) -> Vec<u8> {
            s.as_bytes()
                .chunks_exact(2)
                .map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap(), 16).unwrap())
                .collect()
        }
        let private = hex(v["init_static"].as_str().unwrap());
        let remote = hex(v["init_remote_static"].as_str().unwrap());
        let ephemeral = hex(v["init_ephemeral"].as_str().unwrap());
        let prologue = hex(v["init_prologue"].as_str().unwrap());
        let mut h = builder()
            .local_private_key(&private)
            .unwrap()
            .remote_public_key(&remote)
            .unwrap()
            .fixed_ephemeral_key_for_testing_only(&ephemeral)
            .prologue(&prologue)
            .unwrap()
            .build_initiator()
            .unwrap();
        let messages = v["messages"].as_array().unwrap();
        let mut buf = [0u8; 256];
        let payload = hex(messages[0]["payload"].as_str().unwrap());
        let n = h.write_message(&payload, &mut buf).unwrap();
        assert_eq!(&buf[..n], hex(messages[0]["ciphertext"].as_str().unwrap()));
        let n = h
            .read_message(&hex(messages[1]["ciphertext"].as_str().unwrap()), &mut buf)
            .unwrap();
        assert_eq!(&buf[..n], hex(messages[1]["payload"].as_str().unwrap()));
        let channel = h.into_stateless_transport_mode().unwrap();
        for (i, m) in messages.iter().enumerate().skip(2) {
            let payload = hex(m["payload"].as_str().unwrap());
            let ciphertext = hex(m["ciphertext"].as_str().unwrap());
            let nonce = ((i - 2) / 2) as u64;
            if i % 2 == 0 {
                let n = channel.write_message(nonce, &payload, &mut buf).unwrap();
                assert_eq!(&buf[..n], ciphertext);
            } else {
                let n = channel.read_message(nonce, &ciphertext, &mut buf).unwrap();
                assert_eq!(&buf[..n], payload);
            }
        }
    }
    #[test]
    fn credential_prompts_never_hold_the_session_lock_or_revive_a_closed_connection() {
        struct Slow {
            save: bool,
            entered: std::sync::mpsc::Sender<()>,
            release: Arc<(Mutex<bool>, std::sync::Condvar)>,
        }
        impl Slow {
            fn wait(&self) {
                self.entered.send(()).unwrap();
                let (lock, cv) = &*self.release;
                let mut go = lock.lock().unwrap();
                while !*go {
                    go = cv.wait(go).unwrap();
                }
            }
        }
        impl Store for Slow {
            fn load(&self, _: &str) -> Result<Option<Vec<u8>>, String> {
                if !self.save {
                    self.wait();
                }
                Ok(None)
            }
            fn save(&self, _: &str, _: &[u8]) -> Result<(), String> {
                if self.save {
                    self.wait();
                }
                Ok(())
            }
            fn delete(&self, _: &str) -> Result<(), String> {
                Ok(())
            }
        }
        for save in [false, true] {
            let (entered, rx) = std::sync::mpsc::channel();
            let release = Arc::new((Mutex::new(false), std::sync::Condvar::new()));
            let m = Manager {
                sessions: Arc::default(),
                generation: Arc::default(),
                store: Arc::new(Slow {
                    save,
                    entered,
                    release: release.clone(),
                }),
            };
            if save {
                cmd(&m, "enroll-prepare", &[], 0, 0).unwrap();
            }
            let task = m.clone();
            let action = if save { "enroll-commit" } else { "inspect" };
            let work = std::thread::spawn(move || {
                cmd(&task, action, if save { &[1; 32] } else { &[] }, 0, 0)
            });
            rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap();
            let (done, done_rx) = std::sync::mpsc::channel();
            let closer = m.clone();
            let close = std::thread::spawn(move || {
                closer.clear();
                done.send(()).unwrap();
            });
            let closed_before_prompt_resolved = done_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .is_ok();
            let (lock, cv) = &*release;
            *lock.lock().unwrap() = true;
            cv.notify_all();
            close.join().unwrap();
            assert!(work.join().unwrap().is_err());
            assert!(closed_before_prompt_resolved);
            assert!(m.sessions.lock().unwrap().is_empty());
        }
    }
}
