# Local glib patch

Base: glib 0.18.5 from crates.io.
Archive SHA-256: `233daaf6e83ae6a12a52055f568f9d7cf4671dabb78ff9560ab6da230ce00ee5`.

Backport upstream commit b5a4071e439bef2b5eea76c3aa25e5ae84839e34 (gtk-rs-core PR #1343): VariantStrIter::impl_get passes a mutable out pointer to g_variant_get_child. No API/ABI or version change. Retain the upstream LICENSE.

Source: https://github.com/gtk-rs/gtk-rs-core/pull/1343
Advisory: https://rustsec.org/advisories/RUSTSEC-2024-0429.html

Version-based scanners may still report this advisory for 0.18.5; cargo-audit currently skips this path dependency. Do not ignore the advisory or pretend this is glib 0.20. The source backport and optimized iterator tests are the evidence of remediation. Remove this local copy when the GTK/Tauri dependency chain can use a patched upstream version.
