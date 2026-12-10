use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BatteryLevel {
    pub id: String,
    pub name: String,
    pub level: Option<u8>,
}
pub fn validate(value: &serde_json::Value) -> Result<Vec<BatteryLevel>, String> {
    let items: Vec<BatteryLevel> =
        serde_json::from_value(value.clone()).map_err(|_| "Invalid batteries")?;
    let mut ids = std::collections::HashSet::new();
    if items.len() > 32
        || items.iter().any(|b| {
            b.id.is_empty()
                || b.id.len() > 96
                || b.name.is_empty()
                || b.name.chars().count() > 96
                || b.name.chars().any(char::is_control)
                || b.level.is_some_and(|n| n > 100)
                || !ids.insert(&b.id)
        })
    {
        return Err("Invalid batteries".into());
    }
    Ok(items)
}
pub fn description(bytes: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(bytes)
        .ok()?
        .chars()
        .filter(|c| !c.is_control())
        .take(96)
        .collect::<String>();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn repeated_gatt_types_keep_every_service_and_characteristic_instance() {
        use btleplug::api::{CharPropFlags, Characteristic};
        use uuid::Uuid;
        let make = |id, service_id| Characteristic {
            id: Uuid::from_u128(id),
            service_id: Uuid::from_u128(service_id),
            uuid: Uuid::from_u128(0x2a19),
            service_uuid: Uuid::from_u128(0x180f),
            properties: CharPropFlags::READ | CharPropFlags::NOTIFY,
            descriptors: Default::default(),
        };
        let all = std::collections::BTreeSet::from([make(1, 1), make(2, 2), make(3, 2)]);
        assert_eq!(all.len(), 3);
        assert_eq!(
            all.iter()
                .filter(|c| c.service_id == Uuid::from_u128(2))
                .count(),
            2
        );
    }
    #[test]
    fn multiple_peripherals_keep_distinct_ids_and_unknown_is_not_zero() {
        let rows = json!([{"id":"c","name":"Central","level":100},{"id":"p0","name":"Peripheral 0","level":0},{"id":"p1","name":"Peripheral 1","level":null}]);
        let values = validate(&rows).unwrap();
        assert_eq!(values[1].level, Some(0));
        assert_eq!(values[2].level, None);
        assert!(validate(&json!([{"id":"same","name":"Central","level":2},{"id":"same","name":"Peripheral 0","level":3}])).is_err());
        assert!(validate(&json!([{"id":"c","name":"Central","level":101}])).is_err());
        assert_eq!(description(b"Peripheral 2\0"), Some("Peripheral 2".into()));
    }
}
