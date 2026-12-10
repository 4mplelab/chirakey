fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=../native/macos-credentials/client.m");
        println!("cargo:rerun-if-changed=../native/macos-credentials/Protocol.h");
        cc::Build::new()
            .file("../native/macos-credentials/client.m")
            .flag("-fobjc-arc")
            .flag("-mmacosx-version-min=13.0")
            .compile("credentials_bridge");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rerun-if-changed=../native/macos-layout/layout.m");
        cc::Build::new()
            .file("../native/macos-layout/layout.m")
            .flag("-fobjc-arc")
            .flag("-mmacosx-version-min=13.0")
            .compile("keyboard_layout_bridge");
        println!("cargo:rustc-link-lib=framework=Carbon");
    }
    println!("cargo:rerun-if-changed=../native/desktop-layout/keys.h");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=../native/desktop-layout/windows.c");
        cc::Build::new()
            .file("../native/desktop-layout/windows.c")
            .compile("keyboard_layout_bridge");
        println!("cargo:rustc-link-lib=user32");
        println!("cargo:rerun-if-changed=../native/windows-usb/name.c");
        cc::Build::new()
            .file("../native/windows-usb/name.c")
            .compile("usb_name_bridge");
        println!("cargo:rustc-link-lib=setupapi");
        println!("cargo:rustc-link-lib=cfgmgr32");
        println!("cargo:rustc-link-lib=advapi32");
    }
    #[cfg(target_os = "linux")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        println!("cargo:rerun-if-changed=../native/desktop-layout/linux.c");
        let gdk = pkg_config::Config::new()
            .probe("gdk-x11-3.0")
            .expect("GDK3 X11 development files are required");
        let x11 = pkg_config::Config::new()
            .probe("x11")
            .expect("X11 development files are required");
        let mut build = cc::Build::new();
        for path in gdk.include_paths.iter().chain(x11.include_paths.iter()) {
            build.include(path);
        }
        build
            .file("../native/desktop-layout/linux.c")
            .compile("keyboard_layout_bridge");
    }
    tauri_build::build()
}
