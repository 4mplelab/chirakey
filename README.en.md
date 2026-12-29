# Chirakey

[日本語](README.md) | **English**

[![CI](https://github.com/4mplelab/chirakey/actions/workflows/ci.yml/badge.svg)](https://github.com/4mplelab/chirakey/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/4mplelab/chirakey)](https://github.com/4mplelab/chirakey/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Keeps the keymap of your ZMK keyboard on screen.**

The name is pronounced "chira-key": Japanese *chira-mi* (a quick glance) + key.

![Chirakey showing the demo keymap in a normal window (Japanese interface)](docs/images/screenshot.png)

- Connects over USB or Bluetooth and reads the keymap from the keyboard
- Follows the keys you press and the active layer (needs supported firmware)
- Can float over your work as a translucent overlay
- Shows combos and battery levels, and switches between several keyboards

Chirakey does not edit keymaps or flash firmware.

## Install

Download the file for your OS from [Releases](https://github.com/4mplelab/chirakey/releases).

| OS | File name ends with |
| --- | --- |
| macOS 13 or later (Apple Silicon) | `macos-apple-silicon.app.zip` |
| macOS 13 or later (Intel) | `macos-intel.app.zip` |
| Windows 10 / 11 | `windows-x64.exe` |
| Linux | Not distributed yet (may be considered on request) |

> [!WARNING]
> The macOS app is self-signed and the Windows app is not signed.
> - macOS: if it does not open, follow [Apple's instructions](https://support.apple.com/en-us/102445).
> - Windows: if "Windows protected your PC" appears, choose "More info", then "Run anyway".

## Getting started

1. Connect the keyboard over USB, or pair it in the Bluetooth settings of your OS.
2. Open "Settings…" from the icon in the menu bar (on Windows, the notification area at the right end of the taskbar).
3. Under "Keyboard", choose "+ Add via USB" or "+ Add via Bluetooth".
4. If asked, unlock Studio on the keyboard.

Without a keyboard, "View Demo" lets you try the display.

### Language

Chirakey is available in English and Japanese. It uses Japanese when your OS is in Japanese and English otherwise. To choose a language yourself, open Settings → "Application" → "Language (言語)". The change applies at once.

## Firmware

To show the keymap only, official ZMK with Studio enabled is enough. Showing pressed keys and the active layer needs supported firmware.

→ [Preparing the firmware](docs/zmk-setup.en.md)

## Documentation

- [User guide](docs/usage.en.md): connecting, the keymap window, appearance, updates, troubleshooting
- [Preparing the firmware](docs/zmk-setup.en.md): ZMK configuration
- [Display YAML](docs/DISPLAY.en.md): defining combos and multi-action keys
- [Handoff with ZMK settings apps](docs/STUDIO-HANDOFF.en.md): the browser extension for DYA Studio
- [Localization](docs/localization.md): adding or changing a translation
- [Development guide](docs/development.md) (Japanese): building, structure, integration with other apps

## License

[MIT](LICENSE). The licenses of bundled software are listed under "Licenses" at the bottom of the settings window.
