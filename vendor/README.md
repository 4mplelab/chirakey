# Vendored protocol sources

Studio TS client: MIT; cormoran/zmk-studio-ts-client commit
3a759c4bd259d8d8f7c3783a9fa90a3048adfc47 (custom-studio-protocol), version 0.0.18.
The generated lib is unchanged. Only scripts and devDependencies were removed
from package.json so installation does not need its generation toolchain.

Source: https://github.com/cormoran/zmk-studio-ts-client/tree/3a759c4bd259d8d8f7c3783a9fa90a3048adfc47

DYA proto files and MIT licenses are in keebline/packages/zmk/proto:
- input-stream: aeb015908a42a7615ccdccc7feb3a10d23132a71
- fast-keymap: 8dac76de0ba38588ba39ca498910e24f8332bc6b

wire.mjs was generated with protobufjs-cli 1.1.3, static-module/es6, then its
minimal.js import changed to a default import. Runtime code generation is not needed.

Archive SHA-256: 738da4560064a0db5ae7807397099b912c7b1e23b177cfeb0a81ee4769cfeb7d
