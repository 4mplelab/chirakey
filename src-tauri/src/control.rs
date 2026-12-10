//! Display visibility control, independent of Studio ownership. Wire protocol v1.
use serde::{Deserialize, Serialize};
use std::{
    future::Future,
    path::{Path, PathBuf},
    pin::Pin,
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    task::AbortHandle,
};
use uuid::Uuid;
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Status,
    Show,
    Hide,
}
pub type Handler =
    Arc<dyn Fn(Action) -> Pin<Box<dyn Future<Output = Result<bool, String>> + Send>> + Send + Sync>;
#[derive(Serialize, Deserialize)]
struct Record {
    version: u8,
    id: String,
    pid: u32,
    port: u16,
    token: String,
}
#[derive(Deserialize)]
struct Request {
    version: u8,
    token: String,
    action: Action,
}
#[derive(Serialize)]
struct Reply {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    visible: Option<bool>,
}
pub struct Service {
    path: PathBuf,
    id: String,
    abort: AbortHandle,
}
fn read(path: &Path) -> Result<Option<Record>, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}
impl Service {
    pub async fn start(directory: PathBuf, handler: Handler) -> Result<Self, String> {
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o700))
                .map_err(|e| e.to_string())?;
        }
        let path = directory.join("viewer-control-v1.json");
        if let Some(previous) = read(&path)? {
            if crate::coordination::alive(previous.pid) {
                return Err("Another display app is running".into());
            }
            std::fs::remove_file(&path).map_err(|e| e.to_string())?;
        }
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|e| e.to_string())?;
        let record = Record {
            version: 1,
            id: Uuid::new_v4().to_string(),
            pid: std::process::id(),
            port: listener.local_addr().map_err(|e| e.to_string())?.port(),
            token: format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()),
        };
        let temporary = directory.join(format!("control-{}.tmp", record.id));
        {
            use std::io::Write;
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options.open(&temporary).map_err(|e| e.to_string())?;
            file.write_all(&serde_json::to_vec(&record).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        }
        let linked = std::fs::hard_link(&temporary, &path);
        let _ = std::fs::remove_file(&temporary);
        linked.map_err(|e| e.to_string())?;
        let id = record.id.clone();
        let clients = Arc::new(tokio::sync::Semaphore::new(32));
        let task = tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let Ok(permit) = clients.clone().try_acquire_owned() else {
                    continue;
                };
                let token = record.token.clone();
                let handler = handler.clone();
                tokio::spawn(async move {
                    let _permit = permit;
                    let response = async {
                        let mut reader = BufReader::new((&mut socket).take(2048));
                        let mut line = String::new();
                        reader
                            .read_line(&mut line)
                            .await
                            .map_err(|e| e.to_string())?;
                        if !line.ends_with('\n') {
                            return Err("Invalid request".to_string());
                        }
                        let request: Request =
                            serde_json::from_str(&line).map_err(|e| e.to_string())?;
                        if request.version != 1 || request.token != token {
                            return Err("Unauthorized".into());
                        }
                        handler(request.action).await
                    };
                    let result = tokio::time::timeout(Duration::from_secs(3), response).await;
                    let reply = match result {
                        Ok(Ok(visible)) => Reply {
                            ok: true,
                            visible: Some(visible),
                        },
                        _ => Reply {
                            ok: false,
                            visible: None,
                        },
                    };
                    if let Ok(mut bytes) = serde_json::to_vec(&reply) {
                        bytes.push(b'\n');
                        let _ =
                            tokio::time::timeout(Duration::from_secs(3), socket.write_all(&bytes))
                                .await;
                    }
                });
            }
        });
        Ok(Self {
            path,
            id,
            abort: task.abort_handle(),
        })
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        self.abort.abort();
        if read(&self.path)
            .ok()
            .flatten()
            .is_some_and(|record| record.id == self.id)
        {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use tokio::net::TcpStream;
    async fn call(record: &Record, token: &str, action: &str) -> serde_json::Value {
        let mut socket = TcpStream::connect(("127.0.0.1", record.port))
            .await
            .unwrap();
        let mut request =
            serde_json::to_vec(&serde_json::json!({"version":1,"token":token,"action":action}))
                .unwrap();
        request.push(b'\n');
        socket.write_all(&request).await.unwrap();
        let mut line = String::new();
        BufReader::new(socket).read_line(&mut line).await.unwrap();
        serde_json::from_str(&line).unwrap()
    }
    #[tokio::test]
    async fn visibility_works_without_studio_and_rejects_other_controls() {
        let directory = tempfile::tempdir().unwrap();
        let visible = Arc::new(AtomicBool::new(true));
        let value = visible.clone();
        let handler: Handler = Arc::new(move |action| {
            let value = value.clone();
            Box::pin(async move {
                match action {
                    Action::Show => value.store(true, Ordering::SeqCst),
                    Action::Hide => value.store(false, Ordering::SeqCst),
                    Action::Status => {}
                }
                Ok(value.load(Ordering::SeqCst))
            })
        });
        let service = Service::start(directory.path().into(), handler)
            .await
            .unwrap();
        let record = read(&service.path).unwrap().unwrap();
        assert_eq!(call(&record, &record.token, "hide").await["visible"], false);
        assert_eq!(call(&record, "incorrect", "show").await["ok"], false);
        assert!(!visible.load(Ordering::SeqCst));
        assert_eq!(call(&record, &record.token, "settings").await["ok"], false);
        assert_eq!(call(&record, &record.token, "show").await["visible"], true);
        assert!(!directory.path().join("studio-owner-v1.json").exists());
        let path = service.path.clone();
        drop(service);
        assert!(!path.exists());
    }
    #[tokio::test]
    async fn partner_node_client_can_query_hide_and_show_the_rust_resident() {
        let directory = tempfile::tempdir().unwrap();
        let visible = Arc::new(AtomicBool::new(true));
        let handler: Handler = Arc::new(move |action| {
            let visible = visible.clone();
            Box::pin(async move {
                match action {
                    Action::Show => visible.store(true, Ordering::SeqCst),
                    Action::Hide => visible.store(false, Ordering::SeqCst),
                    Action::Status => {}
                }
                Ok(visible.load(Ordering::SeqCst))
            })
        });
        let _service = Service::start(directory.path().into(), handler)
            .await
            .unwrap();
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/display-client.cjs");
        let script="const {requestDisplay}=require(process.env.CLIENT);(async()=>{const states=[];for(const action of ['status','hide','show'])states.push(await requestDisplay(process.env.DIRECTORY,action));console.log(JSON.stringify(states));})().catch(e=>{console.error(e);process.exit(1);});";
        let result = tokio::process::Command::new("node")
            .arg("-e")
            .arg(script)
            .env("CLIENT", fixture)
            .env("DIRECTORY", directory.path())
            .kill_on_drop(true)
            .output()
            .await
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let states: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
        assert_eq!(states[0]["visible"], true);
        assert_eq!(states[1]["visible"], false);
        assert_eq!(states[2]["visible"], true);
    }
}
