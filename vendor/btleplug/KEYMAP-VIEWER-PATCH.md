# Local btleplug extensions

Base: btleplug 0.11.8 from crates.io, checksum c9a11621cb2c8c024e444734292482b1ad86fb50ded066cf46252e46643c8748.

## CoreBluetooth retrieval

`Adapter::retrieve_peripherals` restores OS-known UUIDs and OS-connected service candidates with Apple public APIs. Registration completes before return. Fresh channels replace stale cached handles after disconnection. Pairing/security settings are unchanged.

## Repeated GATT service/characteristic UUIDs

ZMK exposes its central BAS and a peripheral BAS proxy with the same standard service UUID. The proxy may contain multiple Battery Level characteristics with the same UUID. UUID identifies an attribute type, not an attribute instance. Upstream 0.11.8 UUID-keyed maps discard these entries.

The application-local API adds `Characteristic.id` / `service_id`, `Descriptor.characteristic_id` / `service_id`, and both instance IDs on `ValueNotification`. CoreBluetooth uses retained native object identities; BlueZ and WinRT keep connection-local IDs beside the native attribute objects. Service/characteristic maps, reads, writes, subscriptions, descriptor access, and notifications route through those IDs. Public `uuid` and `service_uuid` remain the actual standard UUIDs. IDs must never be persisted across connections.

Android is not a Keymap Viewer target; its existing UUID-based behavior is retained while populating the added fields. macOS has native runtime verification; Windows/Linux changes require their normal CI/platform validation.

Sources describing the standard BAS layout:
- https://github.com/zmkfirmware/zmk/blob/main/app/src/split/bluetooth/central_bas_proxy.c
- https://github.com/kot149/zmk-battery-center/blob/main/src-tauri/src/ble.rs

No application-specific battery protocol or second BLE connection is introduced. This is a private vendored API extension, not a source-compatible upstream btleplug update. Retain all upstream licenses when redistributing.

## CoreBluetooth connection lifecycle and diagnostics (0.14.0)

The native owner now answers status/connect/disconnect requests even for absent handles. A peripheral already in `Disconnected` completes cancellation locally; `Connecting`/`Connected` requests cancellation and `Disconnecting` waits for its terminal callback. `didFailToConnect` settles both the connection and cancellation waiters. Repeated cancellation callers share a bounded queue instead of overwriting the prior waiter. A delayed terminal callback is ignored while the native object reports a newer nonterminal connection state.

`Peripheral::connection_status()` (macOS extension) returns owner-thread state, GATT discovery counts and the last native connection/disconnection NSError domain/code/description. It never returns notification bytes or key contents. The app's diagnostic output switch and level control all file logging. `recovery.rs` includes deterministic tests for stale handles, terminal callbacks and bounded cancellation waiters. No pairing, Studio-lock, authentication or encryption policy is weakened.

## WinRT retrieval of OS-connected devices

A ZMK keyboard connected to Windows as HID stops advertising, so the watcher never reports it. `Adapter::retrieve_connected_peripherals(services)` (Windows extension) lists LE devices with `BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(Connected)`, reads each device's GATT service UUIDs (OS cache first, then the device), and registers those offering one of `services` with their OS name. Connection still goes through `FromBluetoothAddressAsync`. Adds the `Devices_Enumeration` feature. Pairing/security settings are unchanged.
