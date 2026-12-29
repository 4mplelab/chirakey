# FWの準備

**日本語** | [English](zmk-setup.en.md)

[← README](../README.md)

設定はすべて central に入れます（ドングル構成ではドングル）。

| 表示したいもの | 必要なもの |
| --- | --- |
| キーマップ | 公式ZMKのままでOK（ZMK Studioを有効に） |
| 押したキー・いまのレイヤー | ZMK本体を[4mple Lab版](https://github.com/4mplelab/zmk)に替え、input-streamを追加 |
| コンボ（YAMLなし） | 任意：[runtime-combo](https://github.com/cormoran/zmk-feature-runtime-combo)（ZMK本体は4mple Lab版） |
| キーマップを速く読む | 任意：[fast-keymap](https://github.com/cormoran/zmk-feature-fast-keymap)（ZMK本体は4mple Lab版） |

## キーマップの表示だけ

[ZMK Studio](https://zmk.dev/docs/features/studio)を有効にします。

- `.conf` に `CONFIG_ZMK_STUDIO=y`
- Studio対応の[物理レイアウト](https://zmk.dev/docs/hardware-integration/physical-layouts)
- `.keymap` に `&studio_unlock`（ロック解除キー）
- USBで使う場合は、ビルドに `studio-rpc-usb-uart` snippet

## 押したキーとレイヤーも表示する

公式のZMK本体では動きません。
ZMK本体を[4mple Lab版](https://github.com/4mplelab/zmk)に替えます。
[cormoran/zmk](https://github.com/cormoran/zmk) の `main+dya` に、公式ZMKの最新を取り込んだものです（`main+dya` のままでも動きます）。

`config/west.yml` を次のようにします。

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

central の `.conf`：

```ini
CONFIG_ZMK_STUDIO=y
CONFIG_ZMK_INPUT_STREAM_FEATURE=y
CONFIG_ZMK_INPUT_STREAM_FEATURE_STUDIO_RPC=y

# 暗号化（推奨）。使わない場合は以下を省きます
CONFIG_ZMK_INPUT_STREAM_SECURE=y
CONFIG_ZMK_STUDIO_LOCKING=y
CONFIG_ZMK_STUDIO_RPC_CUSTOM_SUBSYSTEM_REQUEST_PAYLOAD_MAX_BYTES=256
CONFIG_ZMK_STUDIO_RPC_THREAD_STACK_SIZE=6000
```

暗号化ありの場合、最初に一度だけStudioのロックを解除すると、アプリが自動で登録されます。以後はロックしたままでも表示が始まります。登録の取り消しは、設定 →「接続」→「キーマップと操作」の「アプリへの送信許可」から行います。

仕組みと注意点は[表示用通信の認証・暗号化](input-stream-security.md)を参照してください。

## 分割キーボードの電池残量

ペリフェラル側の残量も表示するには、central に次を追加します。

```ini
CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_FETCHING=y
CONFIG_ZMK_SPLIT_BLE_CENTRAL_BATTERY_LEVEL_PROXY=y
```

## 注意

- Studioで保存したキーマップがあると、`.keymap` の変更より優先されます。追加した `&studio_unlock` が効かないときは、Studioの「Restore Stock Settings」で戻します（編集したキーマップも戻ります）。
- 押したキーの表示は物理キーの押下です。tap-hold・コンボの結果を表示するものではありません。
