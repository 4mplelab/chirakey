# Local glib-macros patch

Base: glib-macros 0.18.5 from crates.io.
Archive SHA-256: `0bb0228f477c0900c880fd78c8759b95c7636dbd7842707f49e132378aa2acdc`.

Replace unmaintained proc-macro-error 1.x with proc-macro-error3 3.1.1 (syn2-error feature); update imports. GTK/GLib types and ABI are unchanged. Retain the upstream LICENSE.

Success and error diagnostics must be exercised by the upstream macro tests.

Reference: https://docs.rs/proc-macro-error3/3.1.1/proc_macro_error3/
