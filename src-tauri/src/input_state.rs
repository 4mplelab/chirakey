use serde_json::{json, Value};
pub fn update(cache: &mut Value, value: &Value, highlight: bool) -> Result<Value, String> {
    match value["type"].as_str().unwrap_or("") {
        "key" => {
            let position = value["position"]
                .as_u64()
                .filter(|p| *p < 512)
                .ok_or("Invalid key position")?;
            let down = value["pressed"].as_bool().ok_or("Invalid key state")?;
            if highlight {
                let mut pressed = cache["currentPressed"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                pressed.retain(|p| p.as_u64() != Some(position));
                if down {
                    pressed.push(json!(position));
                }
                cache["currentPressed"] = json!(pressed);
            }
            Ok(json!({"event":{"kind":"key","position":position,"pressed":down}}))
        }
        "state" => {
            let ids = value["activeLayerIds"]
                .as_array()
                .ok_or("Missing active layers")?;
            let order = value["layerOrder"]
                .as_array()
                .ok_or("Missing layer order")?;
            let pressed = value["pressed"].as_array().ok_or("Missing pressed state")?;
            if ids.is_empty()
                || order.is_empty()
                || ids.len() > 32
                || order.len() > 32
                || pressed.len() > 512
                || order.iter().any(|id| id.as_u64().is_none_or(|id| id > 255))
                || ids.iter().any(|id| !order.contains(id))
                || !ids.contains(&value["defaultLayerId"])
                || pressed.iter().any(|p| p.as_u64().is_none_or(|p| p >= 512))
            {
                return Err("Invalid input state".into());
            }
            let layer_state = json!({"activeLayerIds":ids,"defaultLayerId":value["defaultLayerId"],"layerOrder":order});
            let current = order.iter().rev().find(|id| ids.contains(id));
            let index = current.and_then(|id| {
                cache["snapshot"]["layers"]
                    .as_array()?
                    .iter()
                    .position(|l| l["id"] == *id)
            });
            cache["layerState"] = layer_state.clone();
            cache["activeLayer"] = json!(index);
            let current_pressed = if highlight {
                value["pressed"].clone()
            } else {
                json!([])
            };
            cache["currentPressed"] = current_pressed.clone();
            Ok(
                json!({"layerState":layer_state,"activeLayer":index,"currentPressed":current_pressed}),
            )
        }
        _ => Err("Invalid input event".into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recreated_overlay_uses_current_keys_not_the_initial_snapshot() {
        let mut cache = json!({"snapshot":{"layers":[{"id":0},{"id":2}]}});
        let initial = json!({"type":"state","activeLayerIds":[0,2],"defaultLayerId":0,"layerOrder":[0,1,2],"pressed":[1]});
        update(&mut cache, &initial, true).unwrap();
        assert_eq!(cache["activeLayer"], 1);
        update(
            &mut cache,
            &json!({"type":"key","position":1,"pressed":false}),
            true,
        )
        .unwrap();
        update(
            &mut cache,
            &json!({"type":"key","position":2,"pressed":true}),
            true,
        )
        .unwrap();
        assert_eq!(cache["currentPressed"], json!([2]));
        update(&mut cache, &initial, false).unwrap();
        assert_eq!(cache["currentPressed"], json!([]));
    }
}
