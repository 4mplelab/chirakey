# Local gtk3-macros patch

Base: gtk3-macros 0.18.2 from crates.io.
Archive SHA-256: `52ff3c5b21f14f0736fed6dcfc0bfb4225ebf5725f3c0209edeec181e4d73e9d`.

Replace unmaintained proc-macro-error 1.x with proc-macro-error3 3.1.1 (syn2-error feature); update imports. GTK/GLib types and ABI are unchanged. Retain the upstream LICENSE.

Success and error diagnostics must be exercised by the upstream macro tests.

Reference: https://docs.rs/proc-macro-error3/3.1.1/proc_macro_error3/
