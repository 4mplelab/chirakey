//! The app's language: which one is used, the texts drawn natively (tray, menus, window titles) and the messages
//! the native side reports. The catalogs are shared with the pages (apps/viewer/renderer/i18n.mjs); see
//! docs/localization.md.
//!
//! Messages stay in the source language (Japanese) inside the app and over its connections, because some of them
//! are compared (Keebline tells a timeout by its text). They are translated where they are shown.
use crate::{app_settings, diagnostics, main_only};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        OnceLock,
    },
};
use tauri::{Emitter, Manager, State, WebviewWindow};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Locale {
    En,
    Ja,
}
/// What the user chose. A saved value this version does not know means "follow the system", so the other settings
/// in the file are still read.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase", from = "Value")]
pub enum Preference {
    #[default]
    System,
    En,
    Ja,
}
impl Preference {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "system" => Some(Self::System),
            "en" => Some(Self::En),
            "ja" => Some(Self::Ja),
            _ => None,
        }
    }
    fn resolve(self, system: Option<&str>) -> Locale {
        match self {
            Self::En => Locale::En,
            Self::Ja => Locale::Ja,
            Self::System => {
                let language = system.and_then(|tag| tag.split(['-', '_', '.']).next());
                if language.is_some_and(|language| language.eq_ignore_ascii_case("ja")) {
                    Locale::Ja
                } else {
                    Locale::En
                }
            }
        }
    }
}
impl From<Value> for Preference {
    fn from(value: Value) -> Self {
        value.as_str().and_then(Self::parse).unwrap_or_default()
    }
}

/// Until `set` is called the texts are the ones in the code.
static ENGLISH: AtomicBool = AtomicBool::new(false);
pub fn set(preference: Preference) {
    let locale = preference.resolve(sys_locale::get_locale().as_deref());
    ENGLISH.store(locale == Locale::En, Ordering::Release);
}
fn current() -> Locale {
    if ENGLISH.load(Ordering::Acquire) {
        Locale::En
    } else {
        Locale::Ja
    }
}

type Catalog = HashMap<String, String>;
fn catalog(locale: Locale) -> &'static Catalog {
    // Entries with plural forms are used by the pages only.
    fn parse(source: &str) -> Catalog {
        serde_json::from_str::<HashMap<String, Value>>(source)
            .expect("valid message catalog")
            .into_iter()
            .filter_map(|(key, value)| Some((key, value.as_str()?.to_string())))
            .collect()
    }
    static EN: OnceLock<Catalog> = OnceLock::new();
    static JA: OnceLock<Catalog> = OnceLock::new();
    match locale {
        Locale::En => EN.get_or_init(|| parse(include_str!("../../locales/en.json"))),
        Locale::Ja => JA.get_or_init(|| parse(include_str!("../../locales/ja.json"))),
    }
}
fn translate(locale: Locale, key: &'static str) -> &'static str {
    catalog(locale)
        .get(key)
        .or_else(|| catalog(Locale::En).get(key))
        .map_or(key, String::as_str)
}
/// The message `key` in the app's language.
pub fn t(key: &'static str) -> &'static str {
    translate(current(), key)
}
/// The same with its {placeholders} filled in.
pub fn tf(key: &'static str, values: &[(&str, &str)]) -> String {
    fill(t(key), |name| {
        values
            .iter()
            .find(|(n, _)| *n == name)
            .map(|(_, value)| value.to_string())
    })
}
fn fill(template: &str, value: impl Fn(&str) -> Option<String>) -> String {
    let (first, rest) = pieces(template);
    let mut text = first.to_string();
    for (name, literal) in rest {
        text.push_str(&value(name).unwrap_or_else(|| format!("{{{name}}}")));
        text.push_str(literal);
    }
    text
}
/// "a{x}b{y}" as "a" and [("x", "b"), ("y", "")]. Other braces are text.
fn pieces(template: &str) -> (&str, Vec<(&str, &str)>) {
    let mut holes = Vec::new();
    let mut from = 0;
    while let Some(open) = template[from..].find('{').map(|i| i + from) {
        let name_end = template[open + 1..]
            .find(|c: char| !c.is_ascii_alphanumeric() && c != '_')
            .map(|i| i + open + 1);
        match name_end {
            Some(end) if end > open + 1 && template[end..].starts_with('}') => {
                holes.push((open, end + 1));
                from = end + 1;
            }
            _ => from = open + 1,
        }
    }
    let first = &template[..holes.first().map_or(template.len(), |(open, _)| *open)];
    let rest = holes
        .iter()
        .enumerate()
        .map(|(i, (open, end))| {
            let next = holes.get(i + 1).map_or(template.len(), |(open, _)| *open);
            (&template[open + 1..end - 1], &template[*end..next])
        })
        .collect();
    (first, rest)
}

/// A message with placeholders: its key, the text before the first one, and each name with the text after it.
type Pattern = (
    &'static str,
    &'static str,
    Vec<(&'static str, &'static str)>,
);
struct Source {
    fixed: HashMap<&'static str, &'static str>,
    /// The most specific first.
    patterns: Vec<Pattern>,
}
fn source() -> &'static Source {
    static SOURCE: OnceLock<Source> = OnceLock::new();
    SOURCE.get_or_init(|| {
        let mut fixed = HashMap::new();
        let mut patterns = Vec::new();
        for (key, text) in catalog(Locale::Ja) {
            if !key.starts_with("source.") {
                continue;
            }
            let (first, rest) = pieces(text);
            if rest.is_empty() {
                fixed.insert(text.as_str(), key.as_str());
            } else {
                patterns.push((key.as_str(), first, rest));
            }
        }
        patterns.sort_by_key(|(key, first, rest)| {
            let size = first.len() + rest.iter().map(|(_, literal)| literal.len()).sum::<usize>();
            (std::cmp::Reverse(size), *key)
        });
        Source { fixed, patterns }
    })
}
/// The key of a reported message and what its placeholders stand for.
fn find(text: &str) -> Option<(&'static str, Vec<(&'static str, &str)>)> {
    let source = source();
    if let Some(key) = source.fixed.get(text) {
        return Some((key, Vec::new()));
    }
    source.patterns.iter().find_map(|(key, first, rest)| {
        let mut left = text.strip_prefix(first)?;
        let mut values = Vec::new();
        for (i, (name, literal)) in rest.iter().enumerate() {
            let value = if i + 1 == rest.len() {
                left.strip_suffix(literal)?
            } else {
                let at = left.find(literal)?;
                let value = &left[..at];
                left = &left[at + literal.len()..];
                value
            };
            // A step or a reason has to be a known message, otherwise the pattern is too general.
            if matches!(*name, "step" | "reason") {
                find(value)?;
            }
            values.push((*name, value));
        }
        Some((*key, values))
    })
}
fn localized(locale: Locale, text: &str) -> String {
    if locale == Locale::Ja || text.is_ascii() {
        return text.into();
    }
    let Some((key, values)) = find(text) else {
        return text.into();
    };
    fill(translate(locale, key), |name| {
        let (_, value) = values.iter().find(|(n, _)| *n == name)?;
        Some(if matches!(name, "step" | "reason" | "error" | "cleanup") {
            localized(locale, value)
        } else {
            value.to_string()
        })
    })
}
/// A message reported by the native side or Keebline, in the app's language. Other text stays as it is.
pub fn localize(text: &str) -> String {
    localized(current(), text)
}

/// The native title of a window, if it has words to translate.
pub fn window_title(label: &str) -> Option<&'static str> {
    match label {
        "overlay" => Some(t("native.overlayTitle")),
        "gear" => Some(t("overlay.controlsTitle")),
        "update" => Some(t("update.title")),
        _ => None,
    }
}
#[derive(Clone, Serialize)]
pub struct Language {
    preference: Preference,
    locale: Locale,
}
fn language(preference: Preference) -> Language {
    Language {
        preference,
        locale: current(),
    }
}
#[tauri::command]
pub fn language_read(
    window: WebviewWindow,
    settings: State<'_, app_settings::Settings>,
) -> Result<Language, String> {
    if !["main", "overlay", "gear", "update"].contains(&window.label()) {
        return Err("Invalid window".into());
    }
    let preference = settings.values.lock().unwrap().language;
    Ok(language(preference))
}
#[tauri::command]
pub async fn language_write(
    window: WebviewWindow,
    app: tauri::AppHandle,
    settings: State<'_, app_settings::Settings>,
    value: String,
) -> Result<Language, String> {
    main_only(&window)?;
    let preference = Preference::parse(&value).ok_or("Unknown language")?;
    settings.set_language(preference).await?;
    set(preference);
    crate::resident::relabel(&app);
    for (label, window) in app.webview_windows() {
        if let Some(title) = window_title(&label) {
            window.set_title(title).map_err(|e| e.to_string())?;
        }
    }
    let language = language(preference);
    app.emit("viewer:language", language.clone())
        .map_err(|e| e.to_string())?;
    diagnostics::record(
        &app,
        json!({"phase":"settings","action":"language","state":value}),
    );
    Ok(language)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_system_language_picks_japanese_or_english() {
        let system = |tag| Preference::System.resolve(tag);
        for tag in ["ja", "ja-JP", "ja_JP.UTF-8", "JA"] {
            assert_eq!(system(Some(tag)), Locale::Ja, "{tag}");
        }
        for tag in ["en-US", "en_GB", "de-DE", "zh-Hans-CN", "jam", "C", ""] {
            assert_eq!(system(Some(tag)), Locale::En, "{tag}");
        }
        assert_eq!(system(None), Locale::En);
        assert_eq!(Preference::En.resolve(Some("ja-JP")), Locale::En);
        assert_eq!(Preference::Ja.resolve(Some("en-US")), Locale::Ja);
    }
    #[test]
    fn unknown_saved_languages_follow_the_system() {
        for (saved, expected) in [
            (json!("system"), Preference::System),
            (json!("en"), Preference::En),
            (json!("ja"), Preference::Ja),
            (json!("fr"), Preference::System),
            (json!(""), Preference::System),
            (json!(3), Preference::System),
            (Value::Null, Preference::System),
        ] {
            assert_eq!(
                serde_json::from_value::<Preference>(saved).unwrap(),
                expected
            );
        }
        assert_eq!(serde_json::to_value(Preference::Ja).unwrap(), "ja");
        assert!(Preference::parse("fr").is_none());
    }
    #[test]
    fn every_native_text_exists_in_both_catalogs() {
        let ja = catalog(Locale::Ja);
        let en = catalog(Locale::En);
        for key in ja
            .keys()
            .filter(|key| key.starts_with("native.") || key.starts_with("source."))
        {
            assert!(en.contains_key(key), "{key}");
        }
        for label in ["overlay", "gear", "update"] {
            assert!(!window_title(label).unwrap().contains('.'), "{label}");
        }
        assert_eq!(translate(Locale::En, "missing.key"), "missing.key");
    }
    #[test]
    fn placeholders_are_filled_once_and_other_braces_are_kept() {
        let text = fill("{a}: {tap: Tab} {b}{missing}", |name| match name {
            "a" => Some("{b}".into()),
            "b" => Some("x".into()),
            _ => None,
        });
        assert_eq!(text, "{b}: {tap: Tab} x{missing}");
    }
    #[test]
    fn reported_messages_are_translated_with_their_details() {
        let english = |text| localized(Locale::En, text);
        assert_eq!(english("更新を確認"), "Checking for updates");
        assert_eq!(
            english("BLEスキャンの開始: denied ／ 接続の後始末：BLEの切断確認がタイムアウトしました"),
            "Starting the Bluetooth scan: denied / Connection cleanup: Timed out waiting for Bluetooth to disconnect"
        );
        assert_eq!(
            english("検索の内訳：OS接続済み1件・見つかった機器2件・対応キーボード3件"),
            "Search details: 1 connected to the OS, 2 devices found, 3 supported keyboards"
        );
        // Names and unknown texts are not touched, and neither is anything in the source language.
        for text in ["自宅のキーボード", "自宅: 仕事", "COM3", "Access denied"] {
            assert_eq!(english(text), text);
        }
        assert_eq!(localized(Locale::Ja, "更新を確認"), "更新を確認");
    }
}
