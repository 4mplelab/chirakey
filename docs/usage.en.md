# User guide

[日本語](usage.md) | **English**

[← README](../README.en.md)

- [Connecting](#connecting)
- [The keymap window](#the-keymap-window)
- [Changing the appearance](#changing-the-appearance)
- [App settings and updates](#app-settings-and-updates)
- [Troubleshooting](#troubleshooting)

## Connecting

Open Settings → "Connection" → "Keyboard" and choose "+ Add via USB" or "+ Add via Bluetooth". For Bluetooth, pair the keyboard in your OS first.

- The keymap is read when the keyboard connects. After changing the keymap, read it again with the reload icon in the keymap window or "Reload Keymap" in the menu.
- The keyboard may ask you to unlock Studio, for example the first time.
- If the connection is lost, Chirakey reconnects to the same keyboard. It also connects to the last keyboard when it starts.

### Several keyboards

Keyboards you have connected are listed under "Keyboard". You can switch from any of these places:

- "Switch" on the keyboard's card in Settings
- "Switch Keyboard" in the menu
- ⇄ in the keymap window

One keyboard can be connected at a time. Each keyboard remembers its own look (preset).

- The pencil icon gives a keyboard a name. The same device has the same name over USB and Bluetooth.
- The red trash icon removes a keyboard from the list. The Bluetooth pairing in your OS is kept.

## The keymap window

Choose the behavior under "Display" → "Window behavior".

| Behavior | What it does |
| --- | --- |
| Automatic (default) | A normal window when the background is 100% opaque, an overlay below that |
| Normal Window | Moves and resizes like any other window |
| Overlay | Stays on top and lets clicks through to the window behind it. Move and resize it with the four-way arrow at the top right, then finish with ✓ |

The icons at the top right are ⇄ to switch keyboards and the gear for Settings.

The bottom left shows a status only while Chirakey is waiting for a connection or after a failure.

## Changing the appearance

The look is saved as a "preset". There are two at first: "Standard" and "Symbols (US)".

| Tab | Main settings |
| --- | --- |
| Appearance | Colors, background and font (General), keys, size and position of labels, transparent keys, combos, colors by function, zoom and position |
| Characters & Symbols | How key labels are chosen (replacements, conversion rules, OS input layout), names as symbols, display YAML |

- To change colors, set "Colors" to "Custom colors" under "Appearance" → "General". "Standard colors" follow the theme (light or dark).
- The label of a key is decided in this order: ① text replacements → ② conversion rules → ③ OS input layout → ④ the firmware's name. "Try it with an example key" shows which step decides.
- "Match the OS input layout" shows symbols for the layout of your OS, such as JIS. Keys with a conversion rule use the rule.
- Conversion rules can be imported from a keymap-drawer configuration YAML, and switched on or off.
- Combos appear automatically when the firmware has [runtime-combo](https://github.com/cormoran/zmk-feature-runtime-combo). Otherwise define them with the [display YAML](DISPLAY.en.md).

The language of the app and the symbols on the keys are independent: an English interface can show a JIS layout and the other way around.

## App settings and updates

The "Application" tab has the language, theme, menu bar or tray icon, launch at login, shortcut, updates, diagnostic log and reset.

### Language

"Match system" uses Japanese when your OS is in Japanese and English otherwise. "English" and "日本語" always use that language. Every window and the menu change at once. Names you entered, layer names and the text of saved YAML are not translated.

### Updates

Chirakey looks for a new version when it starts and every 6 hours ("Check Now" does it at once). It never updates without asking.

When there is a new version, the "Chirakey Update" window opens near the keymap.

- "Changes" shows what is different.
- "Update and Restart" installs it. After "Later", the window for that version stays closed until the next start.
- "Update available" appears in the bottom row of the keymap. Press it to open the window again.

### Shortcut

A shortcut shows and hides the keymap even while you use another app.

| OS | Default |
| --- | --- |
| macOS | ⌃⌥K (control + option + K) |
| Windows | Ctrl + Alt + K |

Change it under "Application" → "Shortcuts": press the box, then the keys you want (Esc cancels). You can also turn it off.
If another app already uses the same keys, Chirakey says so. Choose different ones.

With `LC(LA(K))` on a key in your ZMK keymap, one press on the keyboard toggles the display.

### Reset

| Action | What is removed |
| --- | --- |
| Reset display settings | Presets, theme, position and size of the keymap window |
| Reset everything | The above, plus the display YAML, the list of keyboards and the app settings, including the language |

Both restart the app. The registration with the keyboard (for encryption) is kept. To reset a single preset, use "Restore Defaults…" in the "Appearance" tab.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| The keymap cannot be read | Unlock Studio on the keyboard. Close other Studio apps such as ZMK Studio |
| The display does not react to key presses | Whether the firmware supports it ([Preparing the firmware](zmk-setup.en.md)) |
| Bluetooth does not connect | Whether the keyboard is paired in your OS, and whether its Bluetooth profile points to this PC |
| macOS asks for the keychain password | Needed for the encrypted display. Enter it in the macOS dialog and choose "Always Allow" |
| The keymap is out of date | Reload Keymap |

To look closer, open "Application" → "Diagnostic log", set the level to "Detailed", repeat the action, and read the file in the log folder. The log never contains what you type.

Chirakey and 4mple Keeb Studio hand the connection to each other automatically. To take turns with DYA Studio in the browser in the same way, install the [browser extension](STUDIO-HANDOFF.en.md).
