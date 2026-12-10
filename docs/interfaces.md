# 接続機能のインターフェース

[← README](../README.md)

他のFWやアプリから表示機能を利用するための、接続とデータ形式のガイドです。

`keebline/packages/api/index.d.ts`（サブモジュール [Keebline](https://github.com/4mplelab/keebline)） がFW共通の契約です。

```ts
interface KeyboardSource {
  readonly id: string;
  connect(target: unknown): Promise<void>;
  disconnect(): Promise<void>;
  reload(): Promise<void>;
  setInputEnabled(enabled: boolean): Promise<void>;
  setKeyEventsEnabled(enabled: boolean): Promise<void>;
  subscribe(listener: (event: SourceEvent) => void): () => void;
}
```

`disconnect()` は物理通信路の解放を確認してから完了します。接続処理中なら、その処理が遅れて通信路を開いても閉じ終わるまで待ちます。解放できなければ例外を返し、別アプリへ接続権を渡しません。

**このページの内容**

- [表示側へのイベント](#表示側へのイベント)
- [ZMK接続の再利用](#zmk接続の再利用)
- [他FWの追加](#他fwの追加)
- [表示変換とテーマ](#表示変換とテーマ)
- [input-stream v2のホスト認証アダプター](#input-stream-v2のホスト認証アダプター)
- [任意のコンボ・複合動作・機能分類](#任意のコンボ複合動作機能分類)

---

## 表示側へのイベント

- `snapshot`: 接続・手動再読み込み時の全レイヤーのキーマップと物理レイアウト。`schemaVersion:1`、機器名、形状、レイヤー名と表示文字列。

  任意の `legends` 配列で `tap` / `hold` / `shifted` / `kind`（normal, dual, layer, transparent, none, custom）を渡せます。

  既存のlabelsのみでも表示できます。
- `key`: 物理位置の `position` と `pressed`。ZMKのキーコードやOS上の文字入力ではありません。
- `layer`: `layers` 配列内の `index`。レイヤーIDと同一とは限りません。
- `state`: 現在有効な `activeLayerIds`、`defaultLayerId`、低優先順の `layerOrder` と、押下中の `pressed` 位置配列。

  ZMK固有のビットマスクを表示側へ渡さず、他FWも同じ契約を実装できます。
- `status`: 接続中／接続済み／ロック中／未接続／エラーと、入力通知対応の `live`。`locked` かつ `live:true` は、既に開始済みの通知を同じ接続で継続中です。

  初回解除前の `locked/live:false` と区別し、表示側は前者でレイヤーと押下を受け付けます。

形状の単位は1/100キー、回転は1/100度。形状配列の順序とpositionを一致させます。FWの固有コードは接続側で表示文字列へ変換します。未知のコードは文字列として保持できます。

## ZMK接続の再利用

```js
import {createZmkSource} from '@4mplelab/keebline-zmk';
const source=createZmkSource({open: openStudioSession});
const unsubscribe=source.subscribe(event=>updateDisplay(event));
await source.connect(target);
await source.reload();
await source.disconnect();
unsubscribe();
```

注入する `StudioSession` は `keebline/packages/zmk/index.d.ts` に定義しています。

RPC、custom RPC、サブシステム検索、通知購読、ロック／切断通知、非同期closeのインターフェースです。

`createZmkSource` はDOMやElectronをimportしません。

Tauri版は apps/viewer/renderer/native-source.mjs と src-tauri/src/transport.rs を使います。RustでStudioのフレームを復元し、操作情報だけをnative_input.rsへ渡して復号・順序確認・状態更新を行い、表示窓へ送ります。通常のRPC応答と他の通知はstudio-session.mjsへ渡します。

`StudioSession.nativeInput` は任意の受信アダプターです。`start` で接続・サブシステム・暗号化モードを結び付け、`state` で購読時/再同期時の確定状態を渡し、`stop` で受信を終了します。`live` と `resync` の制御情報だけを接続側へ返します。このアダプターは表示イベントの配信も担当し、通常のキー・状態イベントをJavaScriptの購読者へ戻しません。未実装のホストは従来のJavaScript受信処理を使います。認証・暗号方式・FWのメッセージ形式は同じです。

ZMK取得・変換にTauri呼出しを含めません。

他ホストで再利用するためのWeb API実装は `@4mplelab/keebline-zmk/browser` の `selectTarget` と `openBrowserSession` です。

異なるネイティブの通信実装でも同じStudioSessionを渡せます。

`source-api` と `source-zmk` は同じ独立リポジトリ内のnpm workspaceです。

別リポジトリから再利用する際は、この2パッケージをパッケージとして配布・依存指定する構成にできます。現在はnpm公開・他リポジトリへの依存追加はしていません。

## 他FWの追加

例えば `keebline/packages/qmk`（`@4mplelab/keebline-qmk`） を作り、同じKeyboardSourceを実装します。FW側の情報提供方法は別途必要です。**表示側でQMK/ZMKを分岐させません。**

将来の接続UIが接続機能を選び、同じイベントを描画側へ渡します。

`setInputEnabled(false)`は接続を保ったまま入力通知をFWへ停止要求します。全通知を止めます。v2のキー通知だけの切替とは別です。

OFFの状態で接続・再読み込みしてもenable_streamを送りません。

接続中の切替はStudio解除中のみ可能で、disable_streamの成功応答後に購読を外します。拒否された場合は旧状態を維持します。切断時のbest-effort停止とは区別しています。


アプリの「キー押下をハイライト」は `setKeyEventsEnabled(false)` を使います。v2対応時はキー購読だけを変更します。

暗号化OFFでロック中、または従来FWではアプリ側のキー通知だけのフィルタにフォールバックし、レイヤー通知とFWストリームを維持し、Studioロック中も変更できます。

ZMKでは先頭タグがキー通知のパケットを詳細デコード前に無視し、それ以外もデコード後のkindでフィルタします。アプリ側フィルタの場合はFWの通信量は減りません。

`setInputEnabled` は全通知を止めたい接続側の利用者向けに残し、ハイライトUIからは呼びません。

表示プリセットは描画側だけの設定です。FW共通Snapshotに表示用の意味を含め、ZMKのbehaviorIdやparam値を描画側に渡しません。

透過キーの参照表示はv2のstateがあればその有効層・優先順を使います。

従来FWのみ固定参照の参考表示です。最上位番号だけから構成を推測しません。


接続先別のプリセットは、接続インターフェースとは独立した `profile-store.mjs` が管理します。

コントローラと設定UIが同じストアを使用し、接続前の `setTarget` で識別子に対応する選択を復元・適用します。

接続先は選択時のtargetの `profileKey`（なければ `id`）を使い、接続ごとに変わるセッションIDやSnapshotのdeviceNameを識別子に使いません。

native USB targetはシリアル番号を優先、BLE targetはperipheral IDです。他FW・他ホストからも同じ表示ストアを使えます。

## 表示変換とテーマ

任意のlegendフィールド `lookupKeys: string[]`、`tapKey: string`、`holdKey: string` は、接続側が生成する不透明な表示変換キーです。

描画側は登録ルールとの完全一致だけを行い、FW固有のコードを解釈しません。既存の文字列だけのSnapshotも利用できます。

ZMK用YAMLの解釈と数値コードへの変換は `source-zmk/drawer-config` に置きます。

`parse_config.zmk_keycode_map`／`raw_binding_map` を読み、共通の表示変換ルールを返します。ZMKキーコード別名は同じ値なら同一の変換キーになります。

方向指定のマウス移動・スクロールは速度の違いに依存しない方向キーも返します。

アプリ全体のテーマは `theme-runtime.mjs` とnativeの `theme.rs` が管理し、プリセットの選択・接続先との紐づけとは独立します。

プリセット色の `auto` をテーマの色へ解決した後、描画へ渡します。独自の色は保持します。

## input-stream v2のホスト認証アダプター

StudioSessionの任意の `security(action,data,packet)` は、鍵登録準備・保存・Noise認証・暗号化・復号・破棄を提供します。

Tauri版はRustの `secure.rs` に実装し、秘密鍵をrendererへ渡しません。別ホストは同じインターフェースでOSの安全な鍵保存と標準Noise実装を注入できます。

暗号化FWに対してアダプターが無ければ明示的に失敗し、平文に戻しません。長期鍵は接続時に読み、各通知ごとにはOSの鍵保存へアクセスしません。

`createZmkSource` はZMK向けの追加操作として `registerClient()`、`revokeClient(all=false)` を返します。

通常表示と区別した明示的なユーザー操作です。

FW共通のKeyboardSourceへZMK登録の概念を強制しません。通常の切断では登録鍵を削除しません。

初回v2購読時のstateを先に適用し、同時到着した通知は待機させます。連番に抜けがあればget_stateで修復します。

接続毎にNoiseのセッション鍵・暗号カウンターを更新し、復号に成功したパケットだけを再送検出の対象へ追加します。


ZMK adapterの `autoRegisterInput`（既定false）をホストが明示的に有効にした場合、未登録かつStudio解除中の接続でクライアント登録を自動実行します。

既存の登録先で認証が失敗しても、自動で登録を上書きしません。Chirakeyはこのオプションを有効にしています。

`diagnostics` callbackは段階・経過・失敗を受け取り、キーイベントや秘密データを含みません。

statusイベントの `input` は、キーマップ取得と独立した操作表示の状態（needs_unlock/registering/authenticating/live/unsupported/error/revoked）を表します。

初回登録待ちで通信接続を破棄しません。


## 任意のコンボ・複合動作・機能分類

Snapshotは任意の`combos: Combo[]`、Legendは`composite: Composite`／`category: Category`／`behavior: string`を持てます。

契約は`keebline/packages/api/index.d.ts`（サブモジュール [Keebline](https://github.com/4mplelab/keebline)）。schemaVersion1の既存データはそのまま利用できます。

コンボの`positions`は物理レイアウト上のキー位置（0始まり）、数値layersはID、文字列は名前。

`behavior`は表示用補足との完全一致にのみ使う不透明な識別子です。実行可能なコードやFW操作を渡しません。

描画はFW非依存です。ZMKの分類はmodel.mjsで数値・動作から求め、描画側へcategoryを渡します。表示用YAMLはsource-api/display.mjsの共通正規化を通します。

現在のZMK Studio/fast-keymap自体はコンボ・Tap Dance/Mod Morphの子binding・標準マクロの手順を返さないため、アダプターの自動取得はせずYAMLで補います。

`viewport_change`はoverlayだけに公開する倍率/位置の小さい操作です。

mainへ検証済みviewportだけを伝え、既存のprofile-storeが単一の保存先として書き込みます。overlayから全プリセットや認証情報へのアクセスは追加しません。
