# Preparing the firmware

[日本語](zmk-setup.md) | **English**

[← README](../README.en.md)

All settings go into the central half (with a dongle, into the dongle).

| To show | You need |
| --- | --- |
| The keymap | Official ZMK as it is (with ZMK Studio enabled) |
| Pressed keys and the active layer | [4mple Lab's ZMK](https://github.com/4mplelab/zmk) instead of official ZMK, plus input-stream |
| Combos (without YAML) | Optional: [runtime-combo](https://github.com/cormoran/zmk-feature-runtime-combo) (with 4mple Lab's ZMK) |
| Reading the keymap faster | Optional: [fast-keymap](https://github.com/cormoran/zmk-feature-fast-keymap) (with 4mple Lab's ZMK) |

## Keymap only

Enable [ZMK Studio](https://zmk.dev/docs/features/studio).

- `CONFIG_ZMK_STUDIO=y` in the `.conf`
- A [physical layout](https://zmk.dev/docs/hardware-integration/physical-layouts) that supports Studio
- `&studio_unlock` (the unlock key) in the `.keymap`
- For USB, the `studio-rpc-usb-uart` snippet in the build

## Pressed keys and layers as well

This does not work with official ZMK.
Replace ZMK with [4mple Lab's version](https://github.com/4mplelab/zmk).
It is `main+dya` of [cormoran/zmk](https://github.com/cormoran/zmk) with the latest official ZMK merged in (plain `main+dya` works too).

Change `config/west.yml` like this:

```yaml
manifest:
  remotes:
    - name: 4mplelab
      url-base: https://github.com/4mplelab
  projects:
    - name: zmk
      remote: 4mplelab
      revision: 05d9b892582fb6c0896955a0f2f176a7ea3ce26f  # main+4mple
      import: app/west.yml
    - name: zmk-feature-input-stream
      remote: 4mplelab
      revision: b2d46c4fa4b34b39421c8335c52ce41853b64a11
  self:
    path: config
```

The central's `.conf`:

```ini
CONFIG_ZMK_STUDIO=y
CONFIG_ZMK_INPUT_STREAM_FEATURE=y
CONFIG_ZMK_INPUT_STREAM_FEATURE_STUDIO_RPC=y

# Encryption (recommended). Leave out the following to go without it
CONFIG_ZMK_INPUT_STREAM_SECURE=y
CONFIG_ZMK_STUDIO_LOCKING=y
CONFIG_ZMK_STUDIO_RPC_CUSTOM_SUBSYSTEM_REQUEST_PAYLOAD_MAX_BYTES=256
CONFIG_ZMK_STUDIO_RPC_THREAD_STACK_SIZE=6000
```

With encryption, unlock Studio once and the app registers itself. After that the display starts even while Studio is locked. To undo the registration, open Settings → "Connection" → "Keymap and key activity" → "App permissions".

How it works and what to watch out for: [Authentication and encryption of the display connection](input-stream-security.md) (Japanese).

## Battery level of split keyboards

To show the level of the peripheral halves too, add this to the central:

```ini
CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_FETCHING=y
CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_PROXY=y
```

## Notes

- A keymap saved with Studio takes precedence over changes to the `.keymap`. If a newly added `&studio_unlock` does nothing, "Restore Stock Settings" in Studio brings the `.keymap` back. It also discards the keymap you edited in Studio.
- Pressed keys are the physical keys. The results of hold-taps and combos are not shown.
