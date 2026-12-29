# 表示用YAML

**日本語** | [English](DISPLAY.en.md)

[← 使い方](usage.md)

ZMK Studioからは、コンボや Tap Dance・マクロなどの中身を読み取れません。表示したいときは、このYAMLで定義します。

- 書く場所：設定 →「文字・記号」→「コンボ・複合動作の表示用YAML」
- 保存先：つないでいるキーボードごと（プリセットを替えても残ります）
- 表示だけの定義です。FWの動作は変わりません。

> [!TIP]
> FWに[runtime-combo](https://github.com/cormoran/zmk-feature-runtime-combo)があれば、コンボはキーボードから読むのでYAMLは要りません。同じキーのコンボをYAMLにも書くと、YAMLのラベル・位置を使います。

## コンボ

```yaml
combos:
  - p: [0, 1]     # キー位置（0始まり）
    k: Esc        # 表示する文字
    l: [Base]     # レイヤー（省略で全レイヤー）
    a: top        # 置き場所：mid / top / bottom / left / right（省略可）
```

[keymap-drawerのコンボ](https://github.com/caksoylar/keymap-drawer/blob/main/KEYMAP_SPEC.md#combos)の書き方（`key_positions` など）も読めます。「YAMLを読み込む…」でファイルから取り込めます。

## 複合動作

Tap Dance・Mod Morph・マクロ・Hold Tapを、動作ごとに並べて表示します。

```yaml
behaviors:
  '&td0':
    kind: tap-dance
    name: Tab / Esc
    actions:
      - {tap: Tab}    # 1回
      - {tap: Esc}    # 2回
keys:
  - position: 5       # 動作名が分からないときは位置で指定
    kind: mod-morph
    actions:
      - {label: 通常, tap: Esc}
      - {label: Shift, tap: Grave}
```

- `kind`：`tap-dance`、`mod-morph`、`macro`、`hold-tap`
- `&td0` などの名前は、キーのツールチップに出る名前と合わせます。

デモに、コンボ・Tap Dance・Mod Morph・マクロの例が入っています。
