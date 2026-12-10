//! Bounded Studio framing and the small read-only input-stream protobuf subset.
//! Wire numbers mirror studio.proto, custom.proto and input_stream.proto.
use serde::{Deserialize, Serialize};

#[derive(Default)]
pub struct Frames {
    data: Vec<u8>,
    started: bool,
    escaped: bool,
}
impl Frames {
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        let mut frames = Vec::new();
        for &b in bytes {
            if !self.started {
                if b == 0xab {
                    self.started = true;
                }
                continue;
            }
            if self.escaped {
                self.data.push(b);
                self.escaped = false;
            } else {
                match b {
                    0xab => self.data.clear(),
                    0xac => self.escaped = true,
                    0xad => {
                        frames.push(std::mem::take(&mut self.data));
                        self.started = false;
                    }
                    _ => self.data.push(b),
                }
            }
            if self.data.len() > 2_000_000 {
                self.data.clear();
                self.started = false;
                self.escaped = false;
            }
        }
        frames
    }
}
pub fn frame(bytes: &[u8]) -> Vec<u8> {
    let mut out = vec![0xab];
    for &b in bytes {
        if (0xab..=0xad).contains(&b) {
            out.push(0xac);
        }
        out.push(b);
    }
    out.push(0xad);
    out
}
#[derive(Clone, Copy)]
pub enum Field<'a> {
    Number(u32, u32),
    Bytes(u32, &'a [u8]),
    Other,
}
pub fn varint(data: &mut &[u8]) -> Result<u32, String> {
    let mut n = 0;
    for i in 0..5 {
        let (&b, rest) = data.split_first().ok_or("Truncated varint")?;
        *data = rest;
        if i == 4 && b > 15 {
            return Err("Varint overflow".into());
        }
        n |= ((b & 127) as u32) << (7 * i);
        if b & 128 == 0 {
            return Ok(n);
        }
    }
    Err("Invalid varint".into())
}
pub fn fields(mut data: &[u8]) -> Result<Vec<Field<'_>>, String> {
    let mut out = Vec::new();
    while !data.is_empty() {
        if out.len() >= 1024 {
            return Err("Too many fields".into());
        }
        let tag = varint(&mut data)?;
        let number = tag >> 3;
        if number == 0 {
            return Err("Invalid field".into());
        }
        out.push(match tag & 7 {
            0 => Field::Number(number, varint(&mut data)?),
            2 => {
                let n = varint(&mut data)? as usize;
                if n > data.len() {
                    return Err("Truncated field".into());
                }
                let (value, rest) = data.split_at(n);
                data = rest;
                Field::Bytes(number, value)
            }
            1 | 5 => {
                let n = if tag & 7 == 1 { 8 } else { 4 };
                if data.len() < n {
                    return Err("Truncated fixed field".into());
                }
                data = &data[n..];
                Field::Other
            }
            _ => return Err("Unsupported wire type".into()),
        });
    }
    Ok(out)
}
pub fn bytes<'a>(f: &[Field<'a>], id: u32) -> Option<&'a [u8]> {
    f.iter().rev().find_map(|v| {
        if let Field::Bytes(n, b) = v {
            (*n == id).then_some(*b)
        } else {
            None
        }
    })
}
pub fn number(f: &[Field<'_>], id: u32) -> u32 {
    f.iter()
        .rev()
        .find_map(|v| {
            if let Field::Number(n, b) = v {
                (*n == id).then_some(*b)
            } else {
                None
            }
        })
        .unwrap_or(0)
}
pub fn custom_notification(frame: &[u8]) -> Option<(u32, &[u8])> {
    let top = fields(frame).ok()?;
    if bytes(&top, 1).is_some() {
        return None;
    }
    let n = fields(bytes(&top, 2)?).ok()?;
    let custom = fields(bytes(&n, 100)?).ok()?;
    let value = fields(bytes(&custom, 1)?).ok()?;
    Some((number(&value, 1), bytes(&value, 2).unwrap_or(&[])))
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputState {
    pub active_layer_ids: Vec<u32>,
    pub default_layer_id: u32,
    pub layer_order: Vec<u32>,
    pub pressed: Vec<u8>,
    pub key_count: u32,
    pub sequence: u32,
    pub epoch: u32,
}
impl InputState {
    pub fn validate(&self) -> Result<(), String> {
        let mut order = self.layer_order.clone();
        order.sort_unstable();
        order.dedup();
        let mut active = self.active_layer_ids.clone();
        active.sort_unstable();
        active.dedup();
        if self.key_count > 512
            || self.pressed.len() > 64
            || self.layer_order.is_empty()
            || self.layer_order.len() > 32
            || self.active_layer_ids.is_empty()
            || self.active_layer_ids.len() > 32
            || order.len() != self.layer_order.len()
            || active.len() != self.active_layer_ids.len()
            || self.layer_order.iter().any(|n| *n > 255)
            || !self.active_layer_ids.contains(&self.default_layer_id)
            || self
                .active_layer_ids
                .iter()
                .any(|n| !self.layer_order.contains(n))
        {
            return Err("Invalid input state".into());
        }
        Ok(())
    }
    pub fn event(&self, keys: bool) -> serde_json::Value {
        serde_json::json!({"type":"state","activeLayerIds":self.active_layer_ids,"defaultLayerId":self.default_layer_id,"layerOrder":self.layer_order,"pressed":if keys {(0..self.key_count).filter(|i|self.pressed.get((i/8)as usize).is_some_and(|b|b&(1<<(i%8))!=0)).collect::<Vec<_>>()}else{vec![]}})
    }
}
fn repeated(f: &[Field<'_>], id: u32) -> Result<Vec<u32>, String> {
    let mut result = Vec::new();
    for v in f {
        match v {
            Field::Number(n, v) if *n == id => result.push(*v),
            Field::Bytes(n, bytes) if *n == id => {
                let mut bytes = *bytes;
                while !bytes.is_empty() {
                    result.push(varint(&mut bytes)?);
                    if result.len() > 32 {
                        return Err("Too many layer IDs".into());
                    }
                }
            }
            _ => {}
        }
        if result.len() > 32 {
            return Err("Too many layer IDs".into());
        }
    }
    Ok(result)
}
fn state(data: &[u8]) -> Result<InputState, String> {
    let f = fields(data)?;
    let state = InputState {
        active_layer_ids: repeated(&f, 1)?,
        default_layer_id: number(&f, 2),
        layer_order: repeated(&f, 3)?,
        pressed: bytes(&f, 4).unwrap_or(&[]).to_vec(),
        key_count: number(&f, 5),
        sequence: number(&f, 6),
        epoch: number(&f, 7),
    };
    state.validate()?;
    Ok(state)
}
pub enum Event {
    State(InputState),
    Key(u32, bool),
    Layer(u32),
    None,
}
pub struct Notification {
    pub event: Event,
    pub epoch: u32,
    pub sequence: u32,
}
pub fn notification(data: &[u8]) -> Result<Notification, String> {
    let f = fields(data)?;
    let event = if let Some(b) = bytes(&f, 3) {
        Event::State(state(b)?)
    } else if let Some(b) = bytes(&f, 1) {
        let k = fields(b)?;
        let pos = number(&k, 1);
        if pos >= 512 {
            return Err("Invalid key position".into());
        }
        Event::Key(pos, number(&k, 2) != 0)
    } else if let Some(b) = bytes(&f, 2) {
        let l = fields(b)?;
        let index = number(&l, 1);
        if index >= 32 {
            return Err("Invalid layer index".into());
        }
        Event::Layer(index)
    } else {
        Event::None
    };
    Ok(Notification {
        event,
        sequence: number(&f, 10),
        epoch: number(&f, 11),
    })
}
pub fn secured(data: &[u8]) -> Result<Option<(u32, u32, &[u8])>, String> {
    let f = fields(data)?;
    let Some(data) = bytes(&f, 4) else {
        return Ok(None);
    };
    let p = fields(data)?;
    let payload = bytes(&p, 3).ok_or("Missing encrypted payload")?;
    if payload.len() > 224 {
        return Err("Encrypted input too large".into());
    }
    Ok(Some((number(&p, 1), number(&p, 2), payload)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fragmented_escaped_and_joined_frames() {
        let payload = vec![1, 0xab, 0xac, 0xad, 2];
        let wire = frame(&payload);
        for split in 0..=wire.len() {
            let mut d = Frames::default();
            let mut got = d.feed(&wire[..split]);
            got.extend(d.feed(&wire[split..]));
            assert_eq!(got, vec![payload.clone()]);
        }
        let mut d = Frames::default();
        let mut joined = wire.clone();
        joined.extend(&wire);
        assert_eq!(d.feed(&joined).len(), 2);
        assert!(fields(&[0x0a, 255]).is_err());
        assert!(fields(&[8, 255, 255, 255, 255, 255]).is_err());
    }
    #[test]
    fn bounded_frame_recovers_at_next_start() {
        let mut d = Frames::default();
        let mut too_big = vec![0xab];
        too_big.extend(vec![0; 2_000_001]);
        assert!(d.feed(&too_big).is_empty());
        assert_eq!(d.feed(&frame(&[8, 1])), vec![vec![8, 1]]);
    }
}
