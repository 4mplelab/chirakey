# ZMK 設定アプリとの自動切替：Chrome拡張

**日本語** | [English](STUDIO-HANDOFF.en.md)

[← README](../README.md)

「**Chirakey — ZMK 設定アプリ連携**」は、Chrome・Vivaldi・Edge向けの拡張です。

対象の設定アプリ：[DYA Studio](https://studio.dya.cormoran.works/)（以下「設定アプリ」）

> [!TIP]
> [4mple Keeb Studio](https://4mple-keeb-studio.pages.dev/) は、この拡張なしで連携できます。Keeb Studio の「設定」で「Chirakey と接続を受け渡す」をオンにしてください。
> Keeb Studio は、Viewer が `127.0.0.1:47321` で開いている WebSocket に、キーボードを開く前に接続します（`src-tauri/src/studio_ws.rs`）。受け付けるのは Keeb Studio のサイトからの接続だけです。はじめてのとき、Chrome が「ローカルネットワークへのアクセス」の許可を求めます。
>
> 連携していない設定アプリが同じ BLE の接続で Studio を使い始めた場合、Viewer はそれに気づいて自分から切断します（自動では再接続しません）。

設定アプリの接続操作に合わせてViewerが通信を譲り、設定アプリの切断後に同じキーボードへ再接続します。導入は任意です。ストア経由ではなく、ソースを手動で読み込みます。

## 切替時の動作

- 設定アプリがBLE／USB接続を開く前に、Viewerの切断完了を待ちます。
- 設定アプリの使用中も取得済みのキーマップを表示します。押下ハイライト・レイヤー追従は停止します。
- 設定アプリの切断・タブ終了・再読み込み後、Viewerが自動再接続し、キーマップを読み直します。
- 複数の設定アプリのタブが接続中の場合は、最後の接続が終わるまで待機します。Viewerから手動切断すると、自動復帰を中止できます。
- 設定アプリのデモ（キーボードなしで試す）では通信を譲りません。

> [!NOTE]
> 接続権は同じOSユーザー内で1つです。設定アプリが別のキーボードへ接続する場合も、Viewerは待機します。
>
> デスクトップアプリ（DYA Studio のアプリ版など）、対象外のサイト、別ユーザー・別PCは連携の対象外です。

## 初回設定

Chirakey 0.15.0以降の配布ビルド、Python 3、このリポジトリのソース一式が必要です。Windows／Linuxは開発中です。

1. リポジトリのルートで、使用するブラウザの連携部品を登録します。`--app` はアプリの保存先に置き換えます。`plan` は登録予定の確認だけを行います。

   ```sh
   python3 scripts/studio-browser-host.py plan --browser vivaldi --app '/Applications/Chirakey.app'
   python3 scripts/studio-browser-host.py install --browser vivaldi --app '/Applications/Chirakey.app'
   ```

   Chromeは `--browser chrome`、Edgeは `--browser edge` です。管理者権限は不要です。アプリを別の場所へ移した場合は再登録してください。

2. ブラウザの拡張管理で「デベロッパーモード」をONにします。

   | ブラウザ | 拡張管理のURL |
   | --- | --- |
   | Chrome | `chrome://extensions` |
   | Vivaldi | `vivaldi://extensions` |
   | Edge | `edge://extensions` |

3. 「パッケージ化されていない拡張機能を読み込む」（Edgeは「展開して読み込み」）で、[`extensions/studio-handoff`](../extensions/studio-handoff) フォルダを選びます。`.crx`へのパッケージ化は不要です。
4. 開いている設定アプリのタブを再読み込みします。編集途中なら先に保存・切断してください。
5. Viewerを接続した状態で、設定アプリからキーボードへ接続します。機器一覧に出ない場合は、キーボード側のStudioロックを解除して再検索してください。
6. 設定アプリを切断すると、Viewerが自動復帰します。

Windowsでは `--app` にViewerの `.exe` を指定します。Linuxでは実行可能なViewerバイナリを指定してください。AppImage内の一時パスは使用できません。

## 更新・削除

**更新するとき**は、先に設定アプリを切断します。拡張管理画面で拡張を再読み込みし、設定アプリのタブも再読み込みしてください。アプリの保存先が変わった場合は、連携部品も登録し直します。

**削除するとき**は、拡張管理画面で拡張を削除し、次のコマンドで対象ブラウザの連携部品を解除します。

```sh
python3 scripts/studio-browser-host.py uninstall --browser vivaldi
```

ほかの拡張・ペアリング・認証情報は削除しません。

## 権限とデータ

対象サイトは `https://studio.dya.cormoran.works/`、拡張API権限は `nativeMessaging` です。

拡張は接続の開始・終了をViewerの同梱プログラムへ伝えます。キーマップの内容、キー入力、暗号鍵、キーチェーン項目は読みません。独自サーバーへの送信もありません。

ブラウザは対象サイトのデータへのアクセス権を表示します。対象はWeb Bluetooth／Web Serialの接続操作です。

## うまく切り替わらないとき

設定アプリやブラウザの変更によって連携できない場合は、先に設定アプリを切断してから拡張をOFFにし、Viewerの切断・再接続ボタンで切り替えてください。

設定アプリの接続中の拡張の無効化・再読み込みは避けてください。拡張の通信が失われた場合は設定アプリ側の接続を閉じ、Viewerの解放が確認できない場合は設定アプリの接続を進めません。

ブラウザの強制終了後は、OSがBluetooth／USB接続を解放するまで再接続を待つ場合があります。

参考：[Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) · [ローカル拡張の読込み](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
