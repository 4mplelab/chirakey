#![cfg(target_os = "linux")]
#[cfg(test)]
#[path = "../../../vendor/tauri-plugin-single-instance/src/platform_impl/linux_bus.rs"]
mod bus;

#[test]
fn second_instance_notifies_owner_without_replacing_it_then_releases_the_name() {
    let name = format!(
        "org.KeymapViewerAudit.p{}.SingleInstance",
        std::process::id()
    );
    let path = "/org/KeymapViewerAudit/SingleInstance";
    let (send, receive) = std::sync::mpsc::channel();
    let owner = bus::claim(
        &name,
        path,
        Box::new(move |argv, cwd| send.send((argv, cwd)).unwrap()),
    )
    .unwrap();
    assert!(matches!(
        bus::claim(&name, path, Box::new(|_, _| {})),
        Err(zbus::Error::NameTaken)
    ));
    let args = vec!["keymap-viewer".into(), "日本語の引数".into()];
    bus::notify(&name, path, args.clone(), "/tmp/作業".into()).unwrap();
    assert_eq!(
        receive
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap(),
        (args, "/tmp/作業".into())
    );
    assert!(bus::release(&owner, &name).unwrap());
    let next = bus::claim(&name, path, Box::new(|_, _| {})).unwrap();
    assert!(bus::release(&next, &name).unwrap());
}

#[test]
fn synchronous_key_storage_requests_an_encrypted_session() {
    // This test must never replace the user's real Secret Service.
    assert_eq!(
        std::env::var("KEYMAP_VIEWER_PRIVATE_BUS_TEST").as_deref(),
        Ok("1"),
        "Run under dbus-run-session with KEYMAP_VIEWER_PRIVATE_BUS_TEST=1"
    );
    use dbus::{
        blocking::Connection,
        channel::{MatchingReceiver, Sender},
        message::MatchRule,
    };
    let (ready_send, ready) = std::sync::mpsc::channel();
    let (algorithm_send, algorithm) = std::sync::mpsc::channel();
    let service = std::thread::spawn(move || {
        let connection = Connection::new_session().unwrap();
        let result = connection
            .request_name("org.freedesktop.secrets", false, false, true)
            .unwrap();
        assert_eq!(
            result,
            dbus::blocking::stdintf::org_freedesktop_dbus::RequestNameReply::PrimaryOwner
        );
        let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let captured = done.clone();
        let rule = MatchRule::new_method_call()
            .with_interface("org.freedesktop.Secret.Service")
            .with_member("OpenSession");
        connection.start_receive(
            rule,
            Box::new(move |message, connection| {
                algorithm_send
                    .send(message.read1::<String>().unwrap())
                    .unwrap();
                let reply = message.error(
                    &"org.freedesktop.DBus.Error.NotSupported".into(),
                    &std::ffi::CString::new("Audit test: no secrets are read or written").unwrap(),
                );
                connection.send(reply).unwrap();
                captured.store(true, std::sync::atomic::Ordering::SeqCst);
                true
            }),
        );
        ready_send.send(()).unwrap();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !done.load(std::sync::atomic::Ordering::SeqCst) && std::time::Instant::now() < until {
            connection
                .process(std::time::Duration::from_millis(50))
                .unwrap();
        }
    });
    ready
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let result = keyring::Entry::new("keymap-viewer-audit", "test-account")
        .unwrap()
        .get_secret();
    assert!(result.is_err()); // The mock deliberately rejects opening a session.
    let requested = algorithm
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    service.join().unwrap();
    assert_eq!(requested, "dh-ietf1024-sha256-aes128-cbc-pkcs7");
}
