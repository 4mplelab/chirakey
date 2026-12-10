//! Hand-off with 4mple Keeb Studio without the browser extension: Keeb Studio (a web page) opens a WebSocket to
//! 127.0.0.1:PORT before it connects to the keyboard and keeps it open while connected. The messages are the
//! extension's (version 1, acquire / release with a lease); closing the socket (disconnecting, closing the tab)
//! releases everything it held, so the viewer reconnects. Only Keeb Studio's origins are accepted. Chrome asks the
//! user once whether the site may reach this computer's local network (Local Network Access).
use crate::browser_bridge::{apply, valid, Request};
use crate::coordination::{Gate, Release};
use futures::{SinkExt, StreamExt};
use serde_json::json;
use std::{collections::HashSet, path::PathBuf, sync::Arc, time::Duration};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::{
    handshake::server::{ErrorResponse, Request as HttpRequest, Response as HttpResponse},
    http::StatusCode,
    Message,
};

/// Keeb Studio connects here (fixed: a web page cannot read the registry file with the random port).
pub const PORT: u16 = 47321;
/// Keeb Studio as published, and its development server.
const ORIGINS: [&str; 2] = ["https://4mple-keeb-studio.pages.dev", "http://localhost:5173"];
const MAX_MESSAGE: usize = 2048;

fn allowed(origin: Option<&str>) -> bool {
    origin.is_some_and(|o| ORIGINS.contains(&o))
}

/// Listens for Keeb Studio. A port already in use (another copy, another app) only turns the hand-off off.
pub fn spawn(directory: PathBuf, log: impl Fn(String) + Send + Sync + 'static) {
    let log = Arc::new(log);
    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::bind(("127.0.0.1", PORT)).await {
            Ok(listener) => listener,
            Err(error) => {
                log(format!("Keeb Studio との連携を待てません（127.0.0.1:{PORT}）：{error}"));
                return;
            }
        };
        loop {
            let Ok((stream, _)) = listener.accept().await else { continue };
            let (directory, log) = (directory.clone(), log.clone());
            tauri::async_runtime::spawn(async move {
                if let Err(error) = serve(stream, Gate::named(directory, "keeb-studio")).await {
                    log(format!("Keeb Studio との連携：{error}"));
                }
            });
        }
    });
}

async fn serve(stream: TcpStream, gate: Gate) -> Result<(), String> {
    let check = |request: &HttpRequest, response: HttpResponse| -> Result<HttpResponse, ErrorResponse> {
        let origin = request.headers().get("origin").and_then(|v| v.to_str().ok());
        if allowed(origin) {
            Ok(response)
        } else {
            let mut refused = ErrorResponse::new(None);
            *refused.status_mut() = StatusCode::FORBIDDEN;
            Err(refused)
        }
    };
    let mut socket = tokio_tungstenite::accept_hdr_async(stream, check)
        .await
        .map_err(|e| e.to_string())?;
    let mut leases = HashSet::new();
    let deny: Release = Arc::new(|| Box::pin(async { Err("4mple Keeb Studio 使用中".into()) }));
    let result = async {
        while let Some(message) = socket.next().await {
            let text = match message.map_err(|e| e.to_string())? {
                Message::Text(text) if text.len() <= MAX_MESSAGE => text,
                Message::Close(_) => break,
                Message::Ping(_) | Message::Pong(_) => continue,
                _ => return Err("Invalid message".to_string()),
            };
            let r: Request = serde_json::from_str(&text).map_err(|_| "Invalid request")?;
            if !valid(&r) {
                return Err("Invalid request".into());
            }
            let id = r.id.clone();
            let change = apply(&mut leases, &gate, &deny, r).await;
            let reply = json!({"version":1,"id":id,"ok":change.is_ok(),"error":change.err()});
            socket
                .send(Message::Text(reply.to_string().into()))
                .await
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    .await;
    // As with the extension: let the browser finish closing the keyboard before the viewer takes it back.
    if gate.owns() {
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    let released = gate.release();
    result.and(released)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_keeb_studio_origins_are_accepted() {
        assert!(allowed(Some("https://4mple-keeb-studio.pages.dev")));
        assert!(allowed(Some("http://localhost:5173")));
        assert!(!allowed(Some("https://studio.dya.cormoran.works")));
        assert!(!allowed(Some("https://4mple-keeb-studio.pages.dev.evil.example")));
        assert!(!allowed(None));
    }

    #[tokio::test]
    async fn a_page_from_elsewhere_cannot_open_the_socket() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let address = listener.local_addr().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let gate = Gate::named(dir.path().to_path_buf(), "keeb-studio");
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            serve(stream, gate).await
        });
        let mut request = tokio_tungstenite::tungstenite::client::IntoClientRequest::into_client_request(
            format!("ws://{address}/"),
        )
        .unwrap();
        request.headers_mut().insert("origin", "https://example.com".parse().unwrap());
        assert!(tokio_tungstenite::connect_async(request).await.is_err());
        assert!(server.await.unwrap().is_err());
    }

    #[tokio::test]
    async fn keeb_studio_acquires_and_releases_through_the_socket() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let address = listener.local_addr().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let gate = Gate::named(dir.path().to_path_buf(), "keeb-studio");
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            serve(stream, gate).await
        });
        let mut request = tokio_tungstenite::tungstenite::client::IntoClientRequest::into_client_request(
            format!("ws://{address}/"),
        )
        .unwrap();
        request.headers_mut().insert("origin", "https://4mple-keeb-studio.pages.dev".parse().unwrap());
        let (mut socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
        for (id, action) in [("a1", "acquire"), ("r1", "release")] {
            let message = json!({"version":1,"id":id,"action":action,"lease":"lease-1"}).to_string();
            socket.send(Message::Text(message.into())).await.unwrap();
            let reply = socket.next().await.unwrap().unwrap();
            let reply: serde_json::Value = serde_json::from_str(reply.to_text().unwrap()).unwrap();
            assert_eq!(reply["id"], id);
            assert_eq!(reply["ok"], true, "{action}: {reply}");
        }
        socket.close(None).await.unwrap();
        assert!(server.await.unwrap().is_ok());
    }
}
