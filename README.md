# Chirakey

**日本語** | [English](README.en.md)

[![CI](https://github.com/4mplelab/chirakey/actions/workflows/ci.yml/badge.svg)](https://github.com/4mplelab/chirakey/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/4mplelab/chirakey)](https://github.com/4mplelab/chirakey/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**ZMKキーボードのキーマップを、画面に常に表示しておくアプリです。**

読み：チラキー（チラ見 ＋ key）

![Chirakey：デモのキーマップを通常ウィンドウで表示したところ](docs/images/screenshot.png)

- USB・BLEでつなぎ、キーボードからキーマップを読み取ります
- 押したキーと、いまのレイヤーに表示が追従します（対応FWが必要）
- 半透明のオーバーレイにして、作業中の画面に重ねられます
- コンボ・電池残量も表示します。複数のキーボードを切り替えて使えます

キーマップの編集やFWの書き込みはしません。

## インストール

[Releases](https://github.com/4mplelab/chirakey/releases) から、OSに合うファイルを入手します。

| OS | ファイル名の末尾 |
| --- | --- |
| macOS 13以降（Apple Silicon） | `macos-apple-silicon.app.zip` |
| macOS 13以降（Intel） | `macos-intel.app.zip` |
| Windows 10／11 | `windows-x64.exe` |
| Linux | まだ配布していません（要望があれば対応を検討します） |

> [!WARNING]
> 署名は自己署名（macOS）・なし（Windows）です。
> - macOS：開けない場合は[Appleの案内](https://support.apple.com/ja-jp/102445)の手順で開きます。
> - Windows：「WindowsによってPCが保護されました」と出たら「詳細情報」→「実行」を選びます。

## はじめに

1. キーボードをUSBでつなぐか、OSのBluetooth設定でペアリングします。
2. メニューバー（Windowsはタスクバー右端の通知領域）のアイコン →「設定…」を開きます。
3. 「キーボード」の「＋ USBで追加」「＋ BLEで追加」から選びます。
4. 求められたら、キーボードでStudioのロックを解除します。

接続できなくても「デモを見る」で表示を試せます。

## FWの準備

キーマップを表示するだけなら、公式ZMKでStudioを有効にすれば使えます。押したキーやレイヤーの表示には、対応FWが必要です。

→ [FWの準備](docs/zmk-setup.md)

## ドキュメント

- [使い方](docs/usage.md)：接続、表示、見た目、更新、困ったとき
- [FWの準備](docs/zmk-setup.md)：ZMKの設定
- [表示用YAML](docs/DISPLAY.md)：コンボ・複合動作の定義
- [開発ガイド](docs/development.md)：ビルド、構成、他アプリとの連携
- [翻訳](docs/localization.md)（英語）：画面の文言の追加・変更

## ライセンス

[MIT](LICENSE)。同梱しているほかのソフトウェアのライセンスは、設定画面のいちばん下の「ライセンス」から確認できます。
