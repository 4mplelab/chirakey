#!/bin/sh
# Run the patched upstream tests without adding their dev dependencies to the app.
# Requires Rust 1.92 and GLib/GTK3 development packages. No display is needed.
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT HUP INT TERM
cp -R "$root/vendor/glib" "$root/vendor/glib-macros" "$root/vendor/gtk3-macros" "$scratch/"
cp "$root/src-tauri/Cargo.lock" "$scratch/glib/Cargo.lock"
cp "$root/src-tauri/Cargo.lock" "$scratch/glib-macros/Cargo.lock"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$root/src-tauri/target/dependency-tests}"
# trybuild launches Cargo in another directory, so command-line patch settings
# would be lost. An isolated Cargo home supplies the same patches to its children.
cache_home=${CARGO_HOME:-$HOME/.cargo}
mkdir -p "$scratch/cargo-home"
for cache in registry git; do
  if [ -d "$cache_home/$cache" ]; then
    ln -s "$cache_home/$cache" "$scratch/cargo-home/$cache"
  fi
done
export CARGO_HOME="$scratch/cargo-home"
cat > "$CARGO_HOME/config.toml" <<EOF
[patch.crates-io]
glib = { path = '$scratch/glib' }
glib-macros = { path = '$scratch/glib-macros' }
EOF
cargo test --release --manifest-path "$scratch/glib/Cargo.toml" --lib variant_iter::tests
cargo test --manifest-path "$scratch/glib-macros/Cargo.toml" --tests
