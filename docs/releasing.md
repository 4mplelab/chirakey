# リリース手順

[← 開発ガイド](development.md) · [使い方](usage.md#アプリの設定と更新)

署名済み配布物と、GitHub Releasesの更新情報を作成する手順です。コマンドはリポジトリのルートで実行します。

## 署名鍵を準備する

更新ファイルの署名と、OSのアプリ署名は別です。

| 用途 | 設定・保存先 |
| --- | --- |
| 更新署名 | 公開鍵を `src-tauri/tauri.conf.json` へ設定。秘密鍵はGit管理外で保管 |
| macOSの自己署名 | 公開証明書は `build-support/macos-signing-certificate.pem`。秘密情報は `~/.config/4mplelab/chirakey/codesigning/` |
| macOSの固定認証部品 | `vendor/macos-credentials-v1.xpc.tar.gz` と `build-support/macos-credentials-v1.json` |

**秘密鍵・P12・署名パスワードをGit、公開ZIP、ログへ含めないでください。** 秘密情報の保存ディレクトリは700、ファイルは600とし、安全にバックアップします。更新署名鍵を失うと、既存アプリが新しい更新を信頼できなくなります。

macOSでは同じ証明書と鍵を使い続けます。`setup:mac-signing` は既存の鍵を確認し、署名ツールを準備します。鍵がない場合は、新しい証明書を自動生成せず停止します。

別のMacやCIでも同じP12を復元してください。フォークで独自の証明書を使う場合は、公開証明書と、本体・認証部品の相互署名条件を揃えてください。

## 固定認証部品を維持する

macOS版の認証部品は、通常の本体更新で再コンパイル・再署名しません。初回のキーチェーン許可を引き継ぐため、署名済みの同じ部品を同梱します。

- ソース：`native/macos-credentials/`。`client.m` は本体の橋渡し、`service.m` は認証部品です。
- 配布部品：`vendor/macos-credentials-v1.xpc.tar.gz`。arm64／x86_64を含みます。
- 固定条件：`build-support/macos-credentials-v1.json`。ソース・アーカイブ・実行ファイル・署名リソースのSHA256を照合します。

`python3 scripts/macos-credentials.py build` は、固定済みの部品がある場合は検査だけを行います。ソースだけを変更すると通常ビルドも停止します。

部品を変更する場合は、本体と別に部品の版を上げ、相互署名条件と更新前後のアクセス許可を確認してください。部品・証明書の変更や許可の初期化で、キーチェーンの再確認が必要になる場合があります。

開発時にmacOSの認証を使う場合も、同梱工程を通る署名済みビルドを起動します。

```sh
npm run setup:mac-signing
npm run package -- --debug --bundles app
```

`npm start` やTauri CLIの直接呼出しは、この仕上げ工程を通りません。認証部品が使えない場合、本体の直接キーチェーン読出しへは戻りません。

## ローカルで配布物を作る

1. `package.json`、`package-lock.json`、`Cargo.toml`、`Cargo.lock`、`tauri.conf.json` の版を揃え、`RELEASE-NOTES.md` を更新します。
2. 更新署名鍵を指定し、配布ビルドを作成します。
3. 更新用ファイルをまとめ、署名・バージョン・改変ファイルの拒否を確認します。

macOS Apple Siliconの例です。署名鍵のパスは保存先に合わせて変更してください。

```sh
export TAURI_SIGNING_PRIVATE_KEY="$HOME/.config/4mplelab/chirakey/updater/update.key"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=''
npm run setup:mac-signing
npm run package -- --bundles app
node scripts/stage-update.mjs darwin-aarch64 src-tauri/target/release/bundle
cargo run --locked --manifest-path src-tauri/Cargo.toml --example verify_update -- release-assets
```

macOSの配布ラッパーは、固定部品の同梱とアプリの自己署名の**後**に、同じ `.app` から初回インストール用の `.app.zip` と更新用の `.app.tar.gz` を作成します。ZIPの作成で再署名は行いません。

`stage-update.mjs` はmacOSのZIPも `release-assets/` へコピーし、Releaseへ同梱します。更新署名と `latest.json` の対象は従来どおりtar.gzで、ZIPは自動更新には使用しません。

DMG／PKGは対象外です。Windows／LinuxではTauriの配布ビルドを使います。

`verify_update` とmanifestの事前検査は両方実行します。実際に作成していないOSの項目をmanifestへ含めないでください。配布URLとタグは公開先に一致させます。

## GitHub Releasesへ公開する

GitHub Actionsに次のSecretsを設定します。

| Secret | 内容 |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | 更新署名用の秘密鍵 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 更新署名鍵のパスワード（必要な場合） |
| `MACOS_SELF_SIGN_P12` | 同じmacOS署名証明書・秘密鍵を含むP12のbase64 |
| `MACOS_SELF_SIGN_PASSWORD` | P12のパスワード |

1. `package.json` などの版を揃え、`RELEASE-NOTES.md` を書いてコミットします。リリースの本文はこのファイルです。
2. main と、版と同じ名前のタグ（例：`v1.1.3`）を push します。
   タグの push で `.github/workflows/release.yml` が動きます。タグと `package.json` の版が違うと止まります。
3. 作られたDraft Releaseの本文と、各OSの配布物を確認します。
4. 「Publish release」で公開します。

ワークフローはmacOS arm64／Intel・Windows x64をビルドし、署名の検証後に `latest.json` とDraft Releaseを作成します。いずれかのビルドが失敗した場合はドラフト作成へ進みません。

ビルドだけを試すときは、Actionsの画面から手動で実行し、`draft` をオフにします。

公開すると、自動確認を有効にしている利用者へ更新が案内されます。フォークで配布する場合は、アプリ内の更新先と署名公開鍵も変更してください。

macOSの自己署名はDeveloper ID署名・Appleの公証とは異なります。WindowsのOSコード署名も別途必要です。

参考：[Tauri Updater](https://v2.tauri.app/plugin/updater/) · [Tauri Autostart](https://v2.tauri.app/plugin/autostart/) · [rcodesign](https://github.com/indygreg/apple-platform-rs)
