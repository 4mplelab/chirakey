# Display-channel security dependencies

The native display channel uses snow 0.10.0 (MIT OR Apache-2.0),
keyring 3.6.3 (MIT OR Apache-2.0), and zeroize (MIT OR Apache-2.0).
Their licenses and copyright notices are included alongside this notice.

- snow: https://github.com/mcginty/snow
- keyring: https://github.com/hwchen/keyring-rs
- zeroize: https://github.com/RustCrypto/utils/tree/master/zeroize

Protocol: Noise_IK_25519_ChaChaPoly_SHA256, with application prologue
`4mplelab/input-stream/v2`. The protocol and implementation details are
in docs/input-stream-security.md. Cryptographic primitives are provided
by established libraries; the integration has not received an independent
security audit.
