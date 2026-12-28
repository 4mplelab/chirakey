# 開発・ビルド

[← README](../README.md)

ソースパスとコマンドの実行位置は、リポジトリのルートを基準とします。

## ビルドする

各OSの開発環境は[Tauri公式の前提条件](https://v2.tauri.app/start/prerequisites/)を参照してください。

キーボードとのやり取りと描画の共通部品は、サブモジュール `keebline/`（[4mplelab/keebline](https://github.com/4mplelab/keebline)、4mple Keeb Studio と共有）にあります。clone は `git clone --recurse-submodules`、既に clone 済みなら `git submodule update --init` を先に実行します。共通部品を直すときは keebline 側で直し、このリポジトリではサブモジュールの参照先を更新します。

```sh
npm ci
npm test
npm run test:native
npm start
npm run tauri -- build --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

配布物は `src-tauri/target/release/bundle/` に生成します。このコマンドは更新署名ファイルを作成しません。更新可能な配布版には署名鍵が必要です。

macOSの認証を含めて開発する場合は、固定認証部品を同梱する署名済みビルドを使用します。[リリース手順](releasing.md)を参照してください。

通常版と名前・識別子・保存先を分けたテスト版は、次のコマンドで作成できます。

```sh
npm run tauri -- build --debug --bundles app --config src-tauri/tauri.test.conf.json
```

テスト版は公開更新先を使用しません。

## ソースの構造

```text
packages/
  source-api/                  FW共通のKeyboardSourceと表示データ形式
  source-zmk/
    index.mjs, index.d.ts       再利用用ZMK接続インターフェース
    session.mjs                標準Studio／カスタムRPCからの取得
    studio-session.mjs         バイト通信上のStudio RPC
    browser-session.mjs        他ホスト向けの任意のWeb API実装
    model.mjs, proto/           ZMK固有の変換・プロトコル
apps/viewer/renderer/
  control.mjs                  接続操作・再接続・設定
  overlay.mjs                  FW共通データの差分描画
  host.mjs                     Tauri呼出し
  i18n.mjs, i18n-runtime.mjs   文言の取得と言語の切替（localization.md）
  native-source.mjs            Rustの通信をStudioSessionへ接続
  gear.*                       設定・調整モード・再読み込みの操作
src-tauri/src/
  lib.rs                       アプリ・コマンド・権限境界
  transport.rs                 USB serial／Bluetooth GATT
  coordination.rs              アプリ間の接続切替
  i18n.rs                      言語の設定、メニューとメッセージの翻訳
  window.rs                    ウィンドウと位置・サイズの保存
  resident.rs                  常駐アイコンとメニュー
  reload.rs                    再取得と操作可否の同期
  control.rs                   表示・非表示のアプリ間連携
  access.rs                    各WebViewの操作範囲
  secure.rs                    認証・暗号化とOSの鍵保存
  input_wire.rs                Studioフレームと操作情報の読取
  native_input.rs              操作情報の復号・順序確認・状態更新
  keyboard_layout.rs           OS入力配列の取得窓口
```

USBはserialport、Bluetoothはbtleplugを使うRust実装です。OSのWeb Serial／Web Bluetooth対応には依存しません。

表示側はFW共通データを扱います。他FWへ対応するには、同じ `KeyboardSource` を実装する接続機能を追加します。

`createZmkSource` には `StudioSession` を注入でき、取得・変換処理にDOMやTauriへの依存を含めません。

## ライセンス表示

ビルド時に、同梱するソフトウェア（npm・Keebline・Rust crate）のライセンスを `licenses.txt` に書き出します（Keeblineの `scripts/license-notices.mjs`・`scripts/cargo-notices.mjs`）。アプリでは設定画面の「ライセンス」から開けます。

## 関連ガイド

| 内容 | ガイド |
| --- | --- |
| FW共通のデータ形式・ZMK接続の再利用 | [接続インターフェース](interfaces.md) |
| ほかのアプリとの接続・表示連携 | [アプリ間の接続切替](connection-handoff.md) |
| ローカル依存の更新・監査 | [依存関係の保守](DEPENDENCY-HARDENING.md) |
| 署名鍵、固定認証部品、GitHub Releases | [リリース手順](releasing.md) |


## OSの入力配列

変換表をメモリにキャッシュし、各打鍵・描画のたびにはOSへ問い合わせません。現在、表の一覧表示UIやファイルへの保存はありません。

固定表はHIDのキー番号からOSのキー番号／XKBの物理キー名への対応です。US／JIS別の文字・記号の変換結果は固定せず、下記のOS APIから取得します。
利用者向けの確認方法は[使い方](usage.md#見た目を変える)を参照してください。

| OS | 取得・更新方法 | 実装 |
| --- | --- | --- |
| macOS | TIS/UCKeyTranslate。入力配列の変更通知で更新 | `native/macos-layout/layout.m` |
| Windows | 選択中プリセットがONの間だけ前面アプリのHKLを5秒ごとに確認。ON直後とHKL変更時に表を再生成 | `native/desktop-layout/windows.c` |
| Linux（X11） | XKBの物理キー名と有効グループを参照。配列・グループ変更イベントで更新 | `native/desktop-layout/linux.c` |

Windowsの監視は常駐main WebViewの選択中プリセットに連動します。OFFで `KillTimer`、ONで即時取得と `SetTimer` を開始します。OFF起動時のOS照会も行いません。切替コマンドは直列化し、main WebViewだけが実行でき、Win32タイマーはOSのメインスレッドで操作します。停止済みタイマーのキュー済みメッセージと、OFF後のキュー済み再取得は無視します。

Windowsは `ToUnicodeEx` の状態を変更しないフラグを使います。実際のキー入力状態は読みません。
macOS側の参考元のライセンスは `native/macos-layout/NOTICE` に収録しています。

Wayland／XWaylandセッションでは他のネイティブアプリの入力配列を保証できないため、既存のYAML表示を使用します。

Linuxのビルドには `libgtk-3-dev`・`libx11-dev` が必要です。pkg-configの `gdk-x11-3.0` と `x11` を使用します。

Linuxの変換・変更通知テストは `xvfb`・`xauth`・`x11-xkb-utils` をインストールして `sh scripts/test-linux-layout.sh` で実行できます。
Windowsの変換テストは通常のRustテストに含まれ、US・ドイツ語・日本語の配列を一時読込して確認します。入力配列の有効化やキー入力の送出は行いません。
