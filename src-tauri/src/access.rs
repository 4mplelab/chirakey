#[derive(Clone, Copy)]
pub enum Scope {
    Settings,
    OpenSettings,
    Gear,
    Reload,
}
pub fn require(label: &str, scope: Scope) -> Result<(), String> {
    let allowed = match scope {
        Scope::Settings => label == "main",
        Scope::OpenSettings => matches!(label, "main" | "gear" | "overlay"),
        Scope::Gear => label == "gear",
        Scope::Reload => matches!(label, "main" | "gear" | "overlay"),
    };
    if allowed {
        Ok(())
    } else {
        Err("Permission denied for this window".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn controls_can_open_settings_without_reading_settings_or_transport() {
        assert!(require("gear", Scope::Gear).is_ok());
        for label in ["gear", "overlay", "other"] {
            assert!(require(label, Scope::Settings).is_err());
        }
        assert!(require("main", Scope::Settings).is_ok());
        assert!(require("main", Scope::Gear).is_err());
        assert!(require("gear", Scope::Reload).is_ok());
        assert!(require("main", Scope::Reload).is_ok());
        assert!(require("overlay", Scope::Reload).is_ok());
        assert!(require("other", Scope::Reload).is_err());
        for label in ["main", "gear", "overlay"] {
            assert!(require(label, Scope::OpenSettings).is_ok());
        }
        assert!(require("other", Scope::OpenSettings).is_err());
    }
}
