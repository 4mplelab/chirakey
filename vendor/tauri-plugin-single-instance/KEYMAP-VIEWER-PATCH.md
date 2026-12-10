# Local single-instance dependency migration

Base: tauri-plugin-single-instance 2.3.7, crates.io SHA-256 `acba6b5ca527a96cdfcc96ae09b09ccb91ddff5e33978ca6873b96ea16bb404c`.

Use maintained zbus 6.2.1 on Linux rather than zbus 5 and its deprecated standalone zvariant/zbus_names crates. Preserve D-Bus name, path and callback semantics; no change to macOS/Windows implementation or registration. Retain all upstream licenses.

Reference: https://github.com/z-galaxy/zbus/issues/2043

zbus 6 removed its blocking module. Use its public block_on adapter with the async connection API. The Linux bus implementation is isolated in linux_bus.rs and exercised against a private dbus-run-session bus (claim, conflict, callback, release, reclaim). The Tauri callback and bus address remain unchanged.
