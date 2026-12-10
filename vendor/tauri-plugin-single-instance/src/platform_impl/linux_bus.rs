// Copyright 2019-2023 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

use zbus::{block_on, connection::Builder, interface, Connection};

type Callback = dyn FnMut(Vec<String>, String) + Send + Sync + 'static;
struct SingleInstanceDBus(Box<Callback>);

#[interface(name = "org.SingleInstance.DBus")]
impl SingleInstanceDBus {
    fn execute_callback(&mut self, argv: Vec<String>, cwd: String) {
        (self.0)(argv, cwd);
    }
}

pub(super) fn claim(name: &str, path: &str, callback: Box<Callback>) -> zbus::Result<Connection> {
    block_on(
        Builder::session()
            .name(name)
            .replace_existing_names(false)
            .allow_name_replacements(false)
            .serve_at(path, SingleInstanceDBus(callback))
            .build(),
    )
}

pub(super) fn notify(name: &str, path: &str, argv: Vec<String>, cwd: String) -> zbus::Result<()> {
    block_on(async {
        Connection::session()
            .await?
            .call_method(
                Some(name),
                path,
                Some("org.SingleInstance.DBus"),
                "ExecuteCallback",
                &(argv, cwd),
            )
            .await?;
        Ok(())
    })
}

pub(super) fn release(connection: &Connection, name: &str) -> zbus::Result<bool> {
    block_on(connection.release_name(name))
}
