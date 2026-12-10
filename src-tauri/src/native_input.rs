//! Native steady-state input path. Setup/control RPC stays in the source adapter;
//! no key packet or decrypted input state makes a round trip through that WebView.
use crate::{
    input_state,
    input_wire::{self, Event, InputState},
    main_only, secure, AppState,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, Emitter, Manager, State, WebviewWindow};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub connection_id: u64,
    pub target: String,
    pub subsystem_index: u32,
    pub secure: bool,
    pub modern: bool,
    pub passive: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Signal {
    pub connection_id: u64,
    pub kind: &'static str,
}
struct Session {
    config: Config,
    signal: Channel<Signal>,
    primed: bool,
    pending: VecDeque<Vec<u8>>,
    epoch: Option<u32>,
    sequence: u32,
    resync: bool,
    live: bool,
    last_error: Option<Instant>,
    current: Option<InputState>,
}
#[derive(Default)]
pub struct Pipeline {
    session: Option<Session>,
}
#[derive(Default)]
pub struct Effects {
    pub events: Vec<Value>,
    pub signals: Vec<(Channel<Signal>, Signal)>,
    pub error: Option<String>,
}
impl Effects {
    fn extend(&mut self, mut other: Self) {
        self.events.append(&mut other.events);
        self.signals.append(&mut other.signals);
        if other.error.is_some() {
            self.error = other.error;
        }
    }
}
impl Session {
    fn signal(&self, kind: &'static str, e: &mut Effects) {
        e.signals.push((
            self.signal.clone(),
            Signal {
                connection_id: self.config.connection_id,
                kind,
            },
        ));
    }
    fn failure(&mut self, error: String, e: &mut Effects) {
        if self
            .last_error
            .is_none_or(|t| t.elapsed() >= Duration::from_secs(5))
        {
            self.last_error = Some(Instant::now());
            e.error = Some(error);
        }
        if self.config.modern && !self.config.passive && !self.resync {
            self.resync = true;
            self.signal("resync", e);
        }
    }
    fn live(&mut self, e: &mut Effects) {
        if !self.live {
            self.live = true;
            self.signal("live", e);
        }
    }
    fn state(&mut self, state: InputState, highlight: bool) -> Result<Effects, String> {
        state.validate()?;
        let mut e = Effects::default();
        if self.epoch == Some(state.epoch)
            && (state.sequence.wrapping_sub(self.sequence) as i32) < 0
        {
            return Ok(e);
        }
        self.current = Some(state.clone());
        self.epoch = Some(state.epoch);
        self.sequence = state.sequence;
        self.resync = false;
        e.events.push(state.event(highlight));
        self.live(&mut e);
        Ok(e)
    }
    fn packet(&mut self, packet: &[u8], crypto: &secure::Manager, highlight: bool) -> Effects {
        let mut e = Effects::default();
        let decoded = (|| {
            let secured = input_wire::secured(packet)?;
            let plaintext;
            let data = if self.config.secure {
                let Some((id, counter, payload)) = secured else {
                    return Ok(None);
                };
                plaintext = crypto.decrypt_input(&self.config.target, id, counter, payload)?;
                plaintext.as_slice()
            } else {
                if secured.is_some() {
                    return Ok(None);
                }
                packet
            };
            input_wire::notification(data).map(Some)
        })();
        match decoded {
            Err(error) => self.failure(error, &mut e),
            Ok(None) => {}
            Ok(Some(n)) => {
                if let Event::State(state) = n.event {
                    match self.state(state, highlight) {
                        Ok(v) => e.extend(v),
                        Err(error) => self.failure(error, &mut e),
                    }
                } else {
                    if self.config.modern {
                        if self.resync
                            || self.epoch != Some(n.epoch)
                            || n.sequence != self.sequence.wrapping_add(1)
                        {
                            self.failure("操作情報の抜けを検出。再同期します".into(), &mut e);
                            return e;
                        }
                        self.sequence = n.sequence;
                    }
                    if let Event::Key(position, pressed) = &n.event {
                        if let Some(state) = self.current.as_mut() {
                            let size = state.key_count.div_ceil(8) as usize;
                            state.pressed.resize(size, 0);
                            if *position < state.key_count {
                                let b = &mut state.pressed[(*position / 8) as usize];
                                if *pressed {
                                    *b |= 1 << (*position % 8);
                                } else {
                                    *b &= !(1 << (*position % 8));
                                }
                            }
                            state.sequence = n.sequence;
                        }
                    }
                    match n.event {
                        Event::Key(position, pressed) if highlight => {
                            e.events
                                .push(json!({"type":"key","position":position,"pressed":pressed}));
                            self.live(&mut e);
                        }
                        Event::Layer(index) => {
                            e.events.push(json!({"type":"layer","index":index}));
                            self.live(&mut e);
                        }
                        Event::Key(..) => self.live(&mut e),
                        _ => {}
                    }
                }
            }
        }
        e
    }
}
impl Pipeline {
    pub fn current_event(&self, highlight: bool) -> Option<Value> {
        self.session
            .as_ref()?
            .current
            .as_ref()
            .map(|s| s.event(highlight))
    }
    pub fn clear(&mut self) {
        self.session = None;
    }
    pub fn receive(
        &mut self,
        connection: u64,
        frame: &[u8],
        crypto: &secure::Manager,
        highlight: bool,
    ) -> Option<Effects> {
        let s = self.session.as_mut()?;
        if s.config.connection_id != connection {
            return None;
        }
        let (index, payload) = input_wire::custom_notification(frame)?;
        if index != s.config.subsystem_index {
            return None;
        }
        if payload.len() > 1024 {
            return Some(Effects::default());
        }
        if !s.primed {
            let mut e = Effects::default();
            if s.pending.len() < 128 {
                s.pending.push_back(payload.to_vec());
            } else {
                s.failure("操作情報の初期化待ちが上限に達しました".into(), &mut e);
            }
            return Some(e);
        }
        Some(s.packet(payload, crypto, highlight))
    }
    fn seed(
        &mut self,
        connection: u64,
        state: Option<InputState>,
        crypto: &secure::Manager,
        highlight: bool,
    ) -> Result<Effects, String> {
        let s = self
            .session
            .as_mut()
            .filter(|s| s.config.connection_id == connection)
            .ok_or("操作情報の接続が変更されました")?;
        let mut e = if let Some(state) = state {
            s.state(state, highlight)?
        } else {
            Effects::default()
        };
        s.primed = true;
        while let Some(packet) = s.pending.pop_front() {
            e.extend(s.packet(&packet, crypto, highlight));
        }
        Ok(e)
    }
}
fn deliver(app: &tauri::AppHandle, state: &Arc<AppState>, effects: Effects) {
    for value in effects.events {
        let highlight = state.options.lock().unwrap().highlight;
        let delta = {
            let mut cache = state.cache.lock().unwrap();
            if !matches!(
                cache["status"].as_str(),
                Some("connecting" | "ready" | "locked")
            ) {
                continue;
            }
            if value["type"] == "layer" {
                cache["activeLayer"] = value["index"].clone();
                Ok(json!({"event":{"kind":"layer","index":value["index"]}}))
            } else {
                input_state::update(&mut cache, &value, highlight)
            }
        };
        if let Ok(delta) = delta {
            let _ = app.emit_to("overlay", "keymap:data", delta);
        }
    }
    for (channel, signal) in effects.signals {
        let _ = channel.send(signal);
    }
    if let Some(error) = effects.error {
        crate::diagnostics::record(
            app,
            json!({"phase":"input","action":"native-receive","level":"warn","message":error}),
        );
    }
}
pub fn receive(
    app: &tauri::AppHandle,
    state: &Arc<AppState>,
    connection: u64,
    frame: &[u8],
) -> bool {
    let highlight = state.options.lock().unwrap().highlight;
    let e = state.native_input.lock().unwrap().receive(
        connection,
        frame,
        &app.state::<secure::Manager>(),
        highlight,
    );
    if let Some(e) = e {
        deliver(app, state, e);
        true
    } else {
        false
    }
}
#[tauri::command]
pub fn native_input_start(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    value: Config,
    on_signal: Channel<Signal>,
) -> Result<(), String> {
    main_only(&window)?;
    if value.target.is_empty()
        || value.target.len() > 512
        || value.subsystem_index > 1024
        || value.connection_id == 0
        || value.connection_id != state.transport.connection_id()
        || value.secure && !value.modern
    {
        return Err("Invalid native input configuration".into());
    }
    *state.native_input.lock().unwrap() = Pipeline {
        session: Some(Session {
            config: value,
            signal: on_signal,
            primed: false,
            pending: VecDeque::new(),
            epoch: None,
            sequence: 0,
            resync: false,
            live: false,
            last_error: None,
            current: None,
        }),
    };
    crate::diagnostics::record(
        window.app_handle(),
        json!({"phase":"input","action":"native-start","message":"操作情報の受信・復号・状態処理をRustへ接続"}),
    );
    Ok(())
}
#[tauri::command]
pub fn native_input_state(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    crypto: State<'_, secure::Manager>,
    connection_id: u64,
    value: Option<InputState>,
) -> Result<(), String> {
    main_only(&window)?;
    let highlight = state.options.lock().unwrap().highlight;
    let e = state
        .native_input
        .lock()
        .unwrap()
        .seed(connection_id, value, &crypto, highlight)?;
    deliver(window.app_handle(), state.inner(), e);
    Ok(())
}
#[tauri::command]
pub fn native_input_stop(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    connection_id: u64,
) -> Result<(), String> {
    main_only(&window)?;
    let mut p = state.native_input.lock().unwrap();
    if p.session
        .as_ref()
        .is_some_and(|s| s.config.connection_id == connection_id)
    {
        p.clear();
    }
    Ok(())
}
#[tauri::command]
pub fn native_input_retry(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    connection_id: u64,
) -> Result<(), String> {
    main_only(&window)?;
    if let Some(s) = state
        .native_input
        .lock()
        .unwrap()
        .session
        .as_mut()
        .filter(|s| s.config.connection_id == connection_id)
    {
        s.resync = false;
    }
    Ok(())
}

pub fn refresh(app: &tauri::AppHandle, state: &Arc<AppState>) {
    let highlight = state.options.lock().unwrap().highlight;
    let current = state.native_input.lock().unwrap().current_event(highlight);
    if let Some(current) = current {
        deliver(
            app,
            state,
            Effects {
                events: vec![current],
                ..Default::default()
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixtures() -> Value {
        serde_json::from_str(include_str!("../../test/fixtures/native-input.json")).unwrap()
    }
    fn data(name: &str, section: &str) -> Vec<u8> {
        fixtures()[section][name]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n.as_u64().unwrap() as u8)
            .collect()
    }
    fn pipeline(secure: bool, modern: bool) -> Pipeline {
        Pipeline {
            session: Some(Session {
                config: Config {
                    connection_id: 1,
                    target: "ble:test".into(),
                    subsystem_index: 3,
                    secure,
                    modern,
                    passive: false,
                },
                signal: Channel::new(|_| Ok(())),
                primed: false,
                pending: VecDeque::new(),
                epoch: None,
                sequence: 0,
                resync: false,
                live: false,
                last_error: None,
                current: None,
            }),
        }
    }
    fn initial() -> InputState {
        serde_json::from_value(fixtures()["state"].clone()).unwrap()
    }
    fn varint(mut n: u32, out: &mut Vec<u8>) {
        while n >= 128 {
            out.push((n as u8) | 128);
            n >>= 7;
        }
        out.push(n as u8);
    }
    fn bytes(tag: u32, value: &[u8]) -> Vec<u8> {
        let mut v = Vec::new();
        varint(tag << 3 | 2, &mut v);
        varint(value.len() as u32, &mut v);
        v.extend(value);
        v
    }
    fn envelope(payload: &[u8]) -> Vec<u8> {
        let mut c = vec![8, 3];
        c.extend(bytes(2, payload));
        bytes(2, &bytes(100, &bytes(1, &c)))
    }
    fn encrypted(peer: &snow::StatelessTransportState, counter: u32, plain: &[u8]) -> Vec<u8> {
        let mut cipher = [0u8; 256];
        let n = peer
            .write_message(counter as u64, plain, &mut cipher)
            .unwrap();
        let mut packet = vec![8, 7, 16];
        varint(counter, &mut packet);
        packet.extend(bytes(3, &cipher[..n]));
        envelope(&bytes(4, &packet))
    }
    #[test]
    fn only_target_notifications_are_consumed_and_initial_packets_are_ordered() {
        let crypto = secure::Manager::default();
        let mut p = pipeline(false, true);
        assert!(p
            .receive(2, &data("key", "envelopes"), &crypto, true)
            .is_none());
        let reply = fixtures()["reply"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n.as_u64().unwrap() as u8)
            .collect::<Vec<_>>();
        assert!(p.receive(1, &reply, &crypto, true).is_none());
        assert!(p
            .receive(1, &data("key", "envelopes"), &crypto, true)
            .unwrap()
            .events
            .is_empty());
        let e = p.seed(1, Some(initial()), &crypto, true).unwrap();
        assert_eq!(e.events.len(), 2);
        assert_eq!(e.events[0]["pressed"], json!([0]));
        assert_eq!(e.events[1]["pressed"], false);
        assert_eq!(p.current_event(true).unwrap()["pressed"], json!([]));
        assert!(p.seed(2, Some(initial()), &crypto, true).is_err());
        p.clear();
        assert!(p.current_event(true).is_none());
    }
    #[test]
    fn loss_requests_one_resync_and_full_state_repairs_pressed_and_layers() {
        let crypto = secure::Manager::default();
        let mut p = pipeline(false, true);
        p.seed(1, Some(initial()), &crypto, true).unwrap();
        let e = p
            .receive(1, &data("gap", "envelopes"), &crypto, true)
            .unwrap();
        assert!(e.events.is_empty());
        assert_eq!(e.signals.len(), 1);
        assert_eq!(e.signals[0].1.kind, "resync");
        let e = p
            .receive(1, &data("gap", "envelopes"), &crypto, true)
            .unwrap();
        assert!(e.signals.is_empty());
        let e = p
            .receive(1, &data("newState", "envelopes"), &crypto, true)
            .unwrap();
        assert_eq!(e.events[0]["activeLayerIds"], json!([0, 1]));
        assert_eq!(e.events[0]["pressed"], json!([]));
        assert!(p
            .receive(1, &data("state", "envelopes"), &crypto, true)
            .unwrap()
            .events
            .is_empty());
    }
    #[test]
    fn secure_input_keeps_crypto_replay_checks_and_never_uses_keychain_per_packet() {
        let (crypto, peer, reads) = secure::tests::input_peer();
        let count = reads();
        let mut p = pipeline(true, true);
        p.seed(1, Some(initial()), &crypto, true).unwrap();
        assert!(p
            .receive(1, &data("key", "envelopes"), &crypto, true)
            .unwrap()
            .events
            .is_empty());
        let frame = encrypted(&peer, 0, &data("key", "packets"));
        let e = p.receive(1, &frame, &crypto, true).unwrap();
        assert_eq!(e.events.len(), 1);
        assert_eq!(e.events[0]["position"], 0);
        let e = p.receive(1, &frame, &crypto, true).unwrap();
        assert!(e.events.is_empty());
        assert_eq!(e.signals[0].1.kind, "resync");
        assert_eq!(reads(), count);
    }
    #[test]
    fn tampered_ciphertext_does_not_modify_state_or_fall_back_to_plaintext() {
        let (crypto, peer, _) = secure::tests::input_peer();
        let mut p = pipeline(true, true);
        p.seed(1, Some(initial()), &crypto, true).unwrap();
        let mut frame = encrypted(&peer, 0, &data("key", "packets"));
        *frame.last_mut().unwrap() ^= 1;
        assert!(p
            .receive(1, &frame, &crypto, true)
            .unwrap()
            .events
            .is_empty());
        assert_eq!(p.current_event(true).unwrap()["pressed"], json!([0]));
        let valid = encrypted(&peer, 1, &data("newState", "packets"));
        assert_eq!(
            p.receive(1, &valid, &crypto, true).unwrap().events[0]["pressed"],
            json!([])
        );
    }
    #[test]
    fn disabling_highlights_preserves_sequence_and_layers_and_legacy_is_supported() {
        let crypto = secure::Manager::default();
        let mut p = pipeline(false, true);
        p.seed(1, Some(initial()), &crypto, false).unwrap();
        assert!(p
            .receive(1, &data("key", "envelopes"), &crypto, false)
            .unwrap()
            .events
            .is_empty());
        let e = p
            .receive(1, &data("newState", "envelopes"), &crypto, false)
            .unwrap();
        assert_eq!(e.events[0]["activeLayerIds"], json!([0, 1]));
        assert_eq!(e.events[0]["pressed"], json!([]));
        let mut legacy = pipeline(false, false);
        legacy.seed(1, None, &crypto, true).unwrap();
        assert_eq!(
            legacy
                .receive(1, &data("legacy", "envelopes"), &crypto, true)
                .unwrap()
                .events[0]["index"],
            2
        );
    }
    #[test]
    fn malformed_and_duplicate_layer_state_is_rejected() {
        let crypto = secure::Manager::default();
        let mut p = pipeline(false, true);
        let mut state = initial();
        state.layer_order.push(0);
        assert!(p.seed(1, Some(state), &crypto, true).is_err());
        p.seed(1, Some(initial()), &crypto, true).unwrap();
        assert!(p
            .receive(1, &envelope(&[10, 255]), &crypto, true)
            .unwrap()
            .events
            .is_empty());
    }
}

#[cfg(test)]
mod throughput_tests {
    use super::*;
    #[test]
    fn native_hot_path_decrypts_without_a_webview_or_credential_reads() {
        let (crypto, peer, reads) = secure::tests::input_peer();
        let baseline = reads();
        let mut session = Session {
            config: Config {
                connection_id: 1,
                target: "ble:test".into(),
                subsystem_index: 3,
                secure: true,
                modern: true,
                passive: false,
            },
            signal: Channel::new(|_| Ok(())),
            primed: true,
            pending: VecDeque::new(),
            epoch: Some(12),
            sequence: 0,
            resync: false,
            live: true,
            last_error: None,
            current: Some(InputState {
                active_layer_ids: vec![0, 2],
                default_layer_id: 0,
                layer_order: vec![0, 1, 2],
                pressed: vec![0],
                key_count: 48,
                sequence: 0,
                epoch: 12,
            }),
        };
        fn n(mut n: u32, out: &mut Vec<u8>) {
            while n >= 128 {
                out.push(n as u8 | 128);
                n >>= 7;
            }
            out.push(n as u8);
        }
        let mut times = Vec::new();
        let mut display = json!({"snapshot":{"layers":[{"id":0},{"id":2}]}});
        for seq in 1..=5000u32 {
            let mut plain = vec![10, 4, 8, 0, 16, (seq % 2) as u8, 80];
            n(seq, &mut plain);
            plain.extend([88, 12]);
            let mut cipher = [0u8; 256];
            let count = peer
                .write_message((seq - 1) as u64, &plain, &mut cipher)
                .unwrap();
            let mut packet = vec![8, 7, 16];
            n(seq - 1, &mut packet);
            packet.push(26);
            n(count as u32, &mut packet);
            packet.extend(&cipher[..count]);
            let mut payload = vec![34];
            n(packet.len() as u32, &mut payload);
            payload.extend(packet);
            let start = Instant::now();
            let e = session.packet(&payload, &crypto, true);
            assert_eq!(e.events.len(), 1);
            assert!(e.signals.is_empty());
            input_state::update(&mut display, &e.events[0], true).unwrap();
            times.push(start.elapsed().as_nanos());
        }
        times.sort_unstable();
        eprintln!("native decrypt + parse + state model: median {} ns, p95 {} ns; 5000 packets, zero WebView round trips; no BLE or paint measured",times[2500],times[4750]);
        assert_eq!(reads(), baseline);
        assert_eq!(display["currentPressed"], json!([]));
    }
}
