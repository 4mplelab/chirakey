# Localization

[← README](../README.en.md) · [日本語の README](../README.md)

Chirakey is written in Japanese and translated into English. All texts are in two catalogs with the same keys:

- [`locales/ja.json`](../locales/ja.json): the source language
- [`locales/en.json`](../locales/en.json): English, also used for every language without a catalog

## Choosing the language

The user chooses "Match system", "English" or "日本語" under Settings → "Application". The choice is saved as `language` (`system`, `en` or `ja`) in `app-settings.json`. A missing or unknown value means `system`: Japanese on a Japanese OS, English on any other. The native side ([`src-tauri/src/i18n.rs`](../src-tauri/src/i18n.rs)) resolves the language, relabels the menus and window titles, and tells every window with the `viewer:language` event. No restart is needed.

The language does not affect the symbols on the keys (US or JIS), names entered by the user, layer names, keycodes or anything sent to the keyboard.

## Changing a text

Edit the entry in both files. Keep the `{placeholders}`; their order may differ. A text that depends on a number can have plural forms:

```json
"keymap.keys": {"one": "{count} key", "other": "{count} keys"}
```

Which forms a language needs comes from `Intl.PluralRules`. Plural forms work in the windows, not in native menus.

The texts in the HTML files are the Japanese ones, so they have to change together with `ja.json` (a test checks this).

## Adding a text

Add the key to both catalogs at the same position, named after where it is used (`display.opacity`), and then use it:

| Where | How |
| --- | --- |
| HTML | `data-i18n="key"` replaces the whole text of an element; `data-i18n-title` and `data-i18n-aria-label` set the attributes |
| A window's script | `t('key',{name})` from `i18n-runtime.mjs`. For a text that stays on screen, `setText(node,()=>t('key'))` keeps it in the current language; or draw again in `onLanguageChange` |
| Native menus and titles | `i18n::t("key")` or `i18n::tf("key", &[("name", value)])`; relabel them in `resident::relabel` |
| Browser extension | `extensions/studio-handoff/_locales/*/messages.json`. The browser chooses the language. `page.js` runs inside the web page and has its few texts in the file |

Texts are always inserted as text, never as HTML.

### Errors and log messages

The native side and Keebline (the `keebline` submodule) report errors in Japanese, and some of them are compared: Keebline recognizes a timeout by its message. So these messages **stay in Japanese in the code** and are translated only where they are shown or logged, with `localize(text)` or `errorText(error)` in the windows and `i18n::localize` on the native side.

For a new message, write it in Japanese in the code and add the same text to `ja.json` under `source.*`, with `{names}` for the inserted values, and the translation to `en.json`:

```rust
format!("更新を適用できませんでした：{error}")
```

```json
"source.update.applyFailed": "更新を適用できませんでした：{error}"
```

A message inside `{error}`, `{cleanup}`, `{step}` or `{reason}` is translated too. Other values, such as names and system errors, are left as they are.

## Adding a language

1. Copy `locales/en.json` to `locales/<language>.json` and translate it.
2. Add it to `catalogs` in `apps/viewer/renderer/i18n.mjs`.
3. Add it to `Locale` and `Preference` (including `parse` and `resolve`) and `catalog` in `src-tauri/src/i18n.rs`.
4. Add an `<option>` with the language's own name to `#app-language` in `apps/viewer/renderer/index.html`.
5. Add `extensions/studio-handoff/_locales/<language>/messages.json`, and the language to the NSIS installer's `languages` in `src-tauri/tauri.conf.json`.

## Checks

```sh
npm test                 # includes test/i18n.test.mjs and test/i18n-runtime.test.mjs
npm run test:native      # includes the tests in src-tauri/src/i18n.rs and app_settings.rs
```

The tests fail when

- the catalogs differ in keys, order, placeholders or plural forms, or English contains Japanese text
- a used key does not exist, or a key is no longer used
- the HTML differs from `ja.json` or has Japanese text without a marker
- a window's script contains Japanese text outside comments
- a Japanese message in the native side or a Keebline module in use has no `source.*` entry

The few exceptions are listed in `test/i18n.test.mjs` with the reason. After updating the `keebline` submodule, this is where new messages show up.

On Windows, check the repository out with LF line endings, otherwise unrelated tests fail: `git clone -c core.autocrlf=false --recurse-submodules <url>`.

Also look at the result: switch the language in the settings, open every tab, and check a narrow window and 125–150% scaling for cut-off text. The demo works without a keyboard.
