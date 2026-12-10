# 依存関係の保守

[← 開発ガイド](development.md)

`vendor/` のローカル版を更新・監査するときのガイドです。上流のライセンスと、各ディレクトリの `KEYMAP-VIEWER-PATCH.md` を保持してください。

## ローカル版の役割

| 対象 | ローカル差分の目的 |
| --- | --- |
| btleplug | macOSの記憶済み機器の取得、同じUUIDを持つ複数の電池残量項目の保持 |
| glib | GTK3互換版へ[公式修正PR #1343](https://github.com/gtk-rs/gtk-rs-core/pull/1343)の安全性修正を適用 |
| glib-macros／gtk3-macros | マクロのエラー処理にproc-macro-error3を使用 |
| tauri-plugin-single-instance | Linuxの多重起動防止でzbus 6を使用 |
| keyring | 同期Secret Serviceの暗号化を維持し、未使用の非同期バックエンドへの依存指定を除外 |

Rustのローカル版は `[patch.crates-io]` で指定します。元の配布物・ハッシュ・変更点・参照元は、それぞれの変更記録を参照してください。

## 監査する

path依存は、通常のregistry依存と同じようには脆弱性検査されません。元になったregistry版も監査するため、監査専用の一覧を生成します。ビルド用の `Cargo.lock` は変更しません。

```sh
node scripts/audit-vendored-inventory.mjs > /tmp/keymap-viewer-audit.lock
cargo audit --file /tmp/keymap-viewer-audit.lock
```

> [!IMPORTANT]
> glibはGTK3互換性のため、元のバージョン番号を維持しています。版番号で検査するツールでは、修正済みでも元の版に対する警告が出る場合があります。
>
> 警告の有無だけで判断せず、公式修正とローカル差分を照合してください。

上流のGTK／Tauri構成が修正版に対応したら、不要になったローカル差分を削除します。ローカル版を使う間は、上流の新しい修正や注意事項も追跡してください。

## Linux向けの変更を確認する

GTK開発パッケージとD-BusがあるLinux環境で実行します。

```sh
sh scripts/test-linux-dependencies.sh
dbus-run-session -- env KEYMAP_VIEWER_PRIVATE_BUS_TEST=1 cargo test --locked --manifest-path test/linux-single-instance/Cargo.toml
cargo check --locked --manifest-path src-tauri/Cargo.toml
```

これらはGTK関連の回帰、多重起動防止、鍵保存時の暗号化要求を確認するためのテストです。デスクトップ画面、実機のBluetooth／USB、Secret Serviceへの保存は別に確認してください。

### keyringを更新するとき

`crypto-rust` はkeyring本体と同期バックエンドの両方で維持します。keyring本体から外して同期バックエンドへ直接指定するだけでは、keyring内部で暗号化なしのセッションが選ばれるため使用できません。

ローカル版では `async-secret-service` を有効にするとコンパイルエラーになります。非同期バックエンドへ変更する場合は、依存関係と鍵保存の暗号化設定を見直してください。
