# Local keyring feature restriction

Base: keyring 3.6.3, crates.io SHA-256 `eebcc3aff044e5944a8fbaf69eb277d11986064cba30c468730e8b9909fb551c`.

Remove only `secret-service?/crypto-rust` from the crypto-rust feature forwarding. Cargo otherwise retains the unused async backend in Cargo.lock. Keep crypto-rust itself and `dbus-secret-service?/crypto-rust`; these select EncryptionType::Dh and its implementation for the synchronous backend. Do not move crypto-rust solely to the backend dependency: keyring's own cfg would select EncryptionType::Plain.

An explicit compile_error rejects async-secret-service in this application-local copy, so it cannot be enabled later with the removed crypto forwarding. This is not a general-purpose replacement for upstream keyring. Windows native storage and macOS source are unchanged, as are synchronous entry identifiers and stored secrets. The application uses its fixed credential component on macOS.

All upstream licenses are retained. Revisit/remove this patch when keyring's maintained successor can preserve the existing stores without the unused dependencies. Do not delete lock entries manually.
