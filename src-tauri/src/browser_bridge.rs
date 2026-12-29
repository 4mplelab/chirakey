//! Native Messaging host. This process never opens Bluetooth or reads credentials.
use crate::coordination::{Gate, Release};
use serde::Deserialize;
use serde_json::json;
use std::{collections::HashSet, sync::Arc, time::Duration};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
const ORIGIN: &str = "chrome-extension://kdopaijmgkahdnmeldgbpdcggpbegkga/";
const MAX_FRAME: usize = 2048;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    pub(crate) version: u8,
    pub(crate) id: String,
    pub(crate) action: String,
    pub(crate) lease: String,
}
pub(crate) fn valid(r: &Request) -> bool {
    r.version == 1
        && !r.id.is_empty()
        && r.id.len() <= 64
        && !r.lease.is_empty()
        && r.lease.len() <= 96
        && r.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && r.lease
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
        && matches!(r.action.as_str(), "acquire" | "release")
}
/// One acquire / release of a settings app (a browser tab): the gate is taken while any lease is held.
/// Shared by the extension's native host and the Keeb Studio WebSocket (studio_ws).
pub(crate) async fn apply(
    leases: &mut HashSet<String>,
    gate: &Gate,
    deny: &Release,
    r: Request,
) -> Result<(), String> {
    if r.action == "acquire" {
        if leases.len() >= 32 && !leases.contains(&r.lease) {
            Err("接続数の上限です".to_string())
        } else {
            match tokio::time::timeout(Duration::from_secs(18), gate.acquire(deny.clone()))
                .await
                .unwrap_or_else(|_| Err("接続の解放待ちがタイムアウトしました".into()))
            {
                Ok(true) => {
                    leases.insert(r.lease);
                    Ok(())
                }
                Ok(false) => Err("別の設定画面が使用中です".into()),
                Err(e) => Err(e),
            }
        }
    } else {
        leases.remove(&r.lease);
        if leases.is_empty() {
            gate.release()
        } else {
            Ok(())
        }
    }
}
async fn serve<R: AsyncRead + Unpin, W: AsyncWrite + Unpin>(
    mut input: R,
    mut output: W,
    gate: Gate,
) -> Result<(), String> {
    let mut leases = HashSet::new();
    let deny: Release = Arc::new(|| Box::pin(async { Err("DYA Studio使用中".into()) }));
    let result = async {
        loop {
            let mut header = [0; 4];
            match input.read_exact(&mut header).await {
                Ok(_) => {}
                Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
                Err(e) => return Err(e.to_string()),
            }
            let size = u32::from_ne_bytes(header) as usize;
            if size == 0 || size > MAX_FRAME {
                return Err("Invalid native message size".into());
            }
            let mut bytes = vec![0; size];
            input
                .read_exact(&mut bytes)
                .await
                .map_err(|e| e.to_string())?;
            let r: Request =
                serde_json::from_slice(&bytes).map_err(|_| "Invalid native message")?;
            if !valid(&r) {
                return Err("Invalid native request".into());
            }
            let id = r.id.clone();
            let change = apply(&mut leases, &gate, &deny, r).await;
            let response = serde_json::to_vec(
                &json!({"version":1,"id":id,"ok":change.is_ok(),"error":change.err().map(|e| crate::i18n::localize(&e))}),
            )
            .map_err(|e| e.to_string())?;
            output
                .write_all(&(response.len() as u32).to_ne_bytes())
                .await
                .map_err(|e| e.to_string())?;
            output
                .write_all(&response)
                .await
                .map_err(|e| e.to_string())?;
            output.flush().await.map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    .await;
    // Let browser teardown finish before another client acquires the released gate.
    if gate.owns() {
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    let released = gate.release();
    result.and(released)
}
pub fn try_run() -> bool {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(first) = args.first() else {
        return false;
    };
    if !first.starts_with("chrome-extension://") && first != "--studio-browser-bridge" {
        return false;
    }
    if first != ORIGIN && first != "--studio-browser-bridge" {
        eprintln!("Unknown browser extension");
        return true;
    }
    // Started by the browser, without the app's settings: its errors use the system's language.
    crate::i18n::set(Default::default());
    let result = (|| {
        let directory = dirs::config_dir()
            .ok_or("Configuration directory unavailable")?
            .join("4mplelab/studio-connection");
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())?;
        runtime.block_on(serve(
            tokio::io::stdin(),
            tokio::io::stdout(),
            Gate::named(directory, "dya-studio"),
        ))
    })();
    if let Err(error) = result {
        eprintln!("Chirakey browser bridge: {error}");
    }
    true
}
#[cfg(test)]
mod tests {
    use super::*;
    async fn call(
        stream: &mut tokio::io::DuplexStream,
        id: &str,
        action: &str,
        lease: &str,
    ) -> serde_json::Value {
        let b = serde_json::to_vec(&json!({"version":1,"id":id,"action":action,"lease":lease}))
            .unwrap();
        stream
            .write_all(&(b.len() as u32).to_ne_bytes())
            .await
            .unwrap();
        stream.write_all(&b).await.unwrap();
        let mut h = [0; 4];
        stream.read_exact(&mut h).await.unwrap();
        let mut b = vec![0; u32::from_ne_bytes(h) as usize];
        stream.read_exact(&mut b).await.unwrap();
        serde_json::from_slice(&b).unwrap()
    }
    #[tokio::test]
    async fn browser_waits_for_viewer_and_holds_until_all_connections_close() {
        let dir = tempfile::tempdir().unwrap();
        let viewer = Gate::new(dir.path().into());
        let released = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let r = released.clone();
        assert!(viewer
            .acquire(Arc::new(move || {
                let r = r.clone();
                Box::pin(async move {
                    r.store(true, std::sync::atomic::Ordering::Release);
                    Ok(())
                })
            }))
            .await
            .unwrap());
        let (mut client, server) = tokio::io::duplex(8192);
        let (rx, tx) = tokio::io::split(server);
        let bridge = Gate::named(dir.path().into(), "dya-studio");
        let task = tokio::spawn(serve(rx, tx, bridge));
        assert_eq!(call(&mut client, "1", "acquire", "one").await["ok"], true);
        assert!(released.load(std::sync::atomic::Ordering::Acquire));
        assert_eq!(call(&mut client, "2", "acquire", "two").await["ok"], true);
        assert_eq!(call(&mut client, "3", "release", "one").await["ok"], true);
        let deny: Release = Arc::new(|| Box::pin(async { Err("busy".into()) }));
        assert!(!viewer.acquire(deny.clone()).await.unwrap());
        assert_eq!(call(&mut client, "4", "release", "two").await["ok"], true);
        assert!(viewer.acquire(deny).await.unwrap());
        viewer.release().unwrap();
        drop(client);
        task.await.unwrap().unwrap();
    }
    #[tokio::test]
    async fn oversized_messages_fail_without_allocation() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = Gate::named(dir.path().into(), "dya-studio");
        let (client, server) = tokio::io::duplex(64);
        let (rx, tx) = tokio::io::split(server);
        let task = tokio::spawn(serve(rx, tx, bridge));
        let (mut a, mut b) = tokio::io::split(client);
        b.write_all(&((MAX_FRAME + 1) as u32).to_ne_bytes())
            .await
            .unwrap();
        assert!(task.await.unwrap().is_err());
        let mut z = [0];
        assert_eq!(a.read(&mut z).await.unwrap(), 0);
    }
    #[tokio::test]
    async fn browser_eof_releases_held_ownership_after_teardown_grace() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = Gate::named(dir.path().into(), "dya-studio");
        let (mut client, server) = tokio::io::duplex(8192);
        let (rx, tx) = tokio::io::split(server);
        let task = tokio::spawn(serve(rx, tx, bridge));
        assert_eq!(call(&mut client, "1", "acquire", "one").await["ok"], true);
        drop(client);
        tokio::time::timeout(Duration::from_secs(4), task)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        let viewer = Gate::new(dir.path().into());
        let deny: Release = Arc::new(|| Box::pin(async { Err("busy".into()) }));
        assert!(viewer.acquire(deny).await.unwrap());
        viewer.release().unwrap();
    }
    #[test]
    fn only_small_control_messages_are_allowed() {
        for action in ["acquire", "release"] {
            assert!(valid(&Request {
                version: 1,
                id: "1".into(),
                action: action.into(),
                lease: "abc-123".into()
            }));
        }
        assert!(!valid(&Request {
            version: 1,
            id: "1".into(),
            action: "read-keys".into(),
            lease: "x".into()
        }));
    }
}
