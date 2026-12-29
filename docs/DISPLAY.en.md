# Display YAML

[日本語](DISPLAY.md) | **English**

[← User guide](usage.en.md)

ZMK Studio does not reveal combos or what is inside tap dances, macros and the like. To show them, define them in this YAML.

- Where: Settings → "Characters & Symbols" → "Combos and multi-action keys" → "Edit YAML…"
- Saved for each connected keyboard (it stays when you switch presets)
- The definitions are for display only. The firmware does not change.

> [!TIP]
> If the firmware has [runtime-combo](https://github.com/cormoran/zmk-feature-runtime-combo), combos are read from the keyboard and need no YAML. For a combo with the same keys in the YAML, the label and position from the YAML are used.

## Combos

```yaml
combos:
  - p: [0, 1]     # key positions, starting at 0
    k: Esc        # text to show
    l: [Base]     # layers (all layers if left out)
    a: top        # placement: mid / top / bottom / left / right (optional)
```

The [combo format of keymap-drawer](https://github.com/caksoylar/keymap-drawer/blob/main/KEYMAP_SPEC.md#combos) (`key_positions` and so on) works too. "Import YAML…" reads a file.

## Multi-action keys

Tap dances, mod-morphs, macros and hold-taps are shown with their actions side by side.

```yaml
behaviors:
  '&td0':
    kind: tap-dance
    name: Tab / Esc
    actions:
      - {tap: Tab}    # 1×
      - {tap: Esc}    # 2×
keys:
  - position: 5       # by position, if you do not know the behavior's name
    kind: mod-morph
    actions:
      - {label: Normal, tap: Esc}
      - {label: Shift, tap: Grave}
```

- `kind`: `tap-dance`, `mod-morph`, `macro` or `hold-tap`
- A name such as `&td0` has to match the one in the key's tooltip.

The demo contains examples of a combo, a tap dance, a mod-morph and a macro.
