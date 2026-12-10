use serde::{Deserialize, Serialize};
use std::{
    future::Future,
    path::{Path, PathBuf},
    pin::Pin,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    task::AbortHandle,
};
use uuid::Uuid;
pub type Release =
    Arc<dyn Fn() -> Pin<Box<dyn Future<Output = Result<(), String>> + Send>> + Send + Sync>;
#[derive(Clone, Serialize, Deserialize)]
struct Owner {
    version: u8,
    owner: String,
    id: String,
    token: String,
    pid: u32,
    port: u16,
}
#[derive(Serialize, Deserialize)]
struct Request {
    version: u8,
    token: String,
    action: String,
}
#[derive(Serialize, Deserialize)]
struct Response {
    ok: bool,
}
#[derive(Default)]
struct Inner {
    held: Mutex<Option<Owner>>,
    server: Mutex<Option<AbortHandle>>,
    acquiring: tokio::sync::Mutex<()>,
}
#[derive(Clone)]
pub struct Gate {
    owner: String,
    directory: PathBuf,
    inner: Arc<Inner>,
}
fn read(path: &Path) -> Result<Option<Owner>, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}
pub(crate) fn alive(pid: u32) -> bool {
    let pid = sysinfo::Pid::from_u32(pid);
    let mut system = sysinfo::System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
    system.process(pid).is_some()
}
async fn request(owner: &Owner) -> Result<bool, String> {
    let task = async {
        let mut socket = TcpStream::connect(("127.0.0.1", owner.port))
            .await
            .map_err(|e| e.to_string())?;
        let mut bytes = serde_json::to_vec(&Request {
            version: 1,
            token: owner.token.clone(),
            action: "yield".into(),
        })
        .map_err(|e| e.to_string())?;
        bytes.push(b'\n');
        socket.write_all(&bytes).await.map_err(|e| e.to_string())?;
        let mut reader = BufReader::new(socket.take(2048));
        let mut reply = String::new();
        reader
            .read_line(&mut reply)
            .await
            .map_err(|e| e.to_string())?;
        if !reply.ends_with('\n') {
            return Err("Invalid owner response".into());
        }
        serde_json::from_str::<Response>(&reply)
            .map(|r| r.ok)
            .map_err(|e| e.to_string())
    };
    tokio::time::timeout(Duration::from_secs(15), task)
        .await
        .map_err(|_| "Connection handoff timed out".to_string())?
}
impl Gate {
    pub fn new(directory: PathBuf) -> Self {
        Self::named(directory, "keyboard-viewer")
    }
    pub fn named(directory: PathBuf, owner: &str) -> Self {
        Self {
            owner: owner.into(),
            directory,
            inner: Arc::new(Inner::default()),
        }
    }
    fn path(&self) -> PathBuf {
        self.directory.join("studio-owner-v1.json")
    }
    pub fn owns(&self) -> bool {
        self.inner.held.lock().unwrap().is_some()
    }
    pub fn release(&self) -> Result<(), String> {
        let mut held = self.inner.held.lock().unwrap();
        if let Some(ours) = held.as_ref() {
            if let Some(current) = read(&self.path())? {
                if current.id == ours.id {
                    std::fs::remove_file(self.path()).map_err(|e| e.to_string())?;
                }
            }
        }
        *held = None;
        if let Some(server) = self.inner.server.lock().unwrap().take() {
            server.abort();
        }
        Ok(())
    }
    pub async fn acquire(&self, on_yield: Release) -> Result<bool, String> {
        let _serial = self.inner.acquiring.lock().await;
        if self.owns() {
            return Ok(true);
        }
        std::fs::create_dir_all(&self.directory).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&self.directory, std::fs::Permissions::from_mode(0o700))
                .map_err(|e| e.to_string())?;
        }
        for _ in 0..8 {
            if let Some(current) = read(&self.path())? {
                if current.version != 1 {
                    return Err("Unsupported connection owner protocol".into());
                }
                if !alive(current.pid) {
                    if read(&self.path())?.is_some_and(|again| again.id == current.id) {
                        std::fs::remove_file(self.path()).map_err(|e| e.to_string())?;
                    }
                    continue;
                }
                if !request(&current).await? {
                    return Ok(false);
                }
                continue;
            }
            let listener = TcpListener::bind(("127.0.0.1", 0))
                .await
                .map_err(|e| e.to_string())?;
            let owner = Owner {
                version: 1,
                owner: self.owner.clone(),
                id: Uuid::new_v4().to_string(),
                token: format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()),
                pid: std::process::id(),
                port: listener.local_addr().map_err(|e| e.to_string())?.port(),
            };
            let temporary = self.directory.join(format!("owner-{}.tmp", owner.id));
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
                file.write_all(&serde_json::to_vec(&owner).map_err(|e| e.to_string())?)
                    .map_err(|e| e.to_string())?;
            }
            let linked = std::fs::hard_link(&temporary, self.path());
            let _ = std::fs::remove_file(&temporary);
            match linked {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    continue;
                }
                Err(e) => return Err(e.to_string()),
            }
            *self.inner.held.lock().unwrap() = Some(owner.clone());
            let gate = self.clone();
            let clients = Arc::new(tokio::sync::Semaphore::new(32));
            let task = tokio::spawn(async move {
                while let Ok((mut socket, _)) = listener.accept().await {
                    let Ok(permit) = clients.clone().try_acquire_owned() else {
                        continue;
                    };
                    let owner = owner.clone();
                    let gate = gate.clone();
                    let callback = on_yield.clone();
                    tokio::spawn(async move {
                        let _permit = permit;
                        let mut reader = BufReader::new((&mut socket).take(2048));
                        let mut input = String::new();
                        let received = tokio::time::timeout(
                            Duration::from_secs(15),
                            reader.read_line(&mut input),
                        )
                        .await;
                        if !matches!(received, Ok(Ok(_))) || !input.ends_with('\n') {
                            return;
                        }
                        let valid = serde_json::from_str::<Request>(&input).is_ok_and(|r| {
                            r.version == 1 && r.token == owner.token && r.action == "yield"
                        });
                        let ok = valid && callback().await.is_ok() && gate.release().is_ok();
                        let _ = tokio::time::timeout(
                            Duration::from_secs(3),
                            socket.write_all(if ok {
                                b"{\"ok\":true}\n"
                            } else {
                                b"{\"ok\":false}\n"
                            }),
                        )
                        .await;
                    });
                }
            });
            *self.inner.server.lock().unwrap() = Some(task.abort_handle());
            return Ok(true);
        }
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    fn deny() -> Release {
        Arc::new(|| Box::pin(async { Err("Busy".into()) }))
    }
    #[tokio::test]
    async fn oversized_owner_response_is_rejected_before_waiting_for_a_newline() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            let (read, mut write) = socket.into_split();
            let mut line = String::new();
            BufReader::new(read).read_line(&mut line).await.unwrap();
            write.write_all(&[b'x'; 2048]).await.unwrap();
            std::future::pending::<()>().await;
        });
        let owner = Owner {
            version: 1,
            owner: "test".into(),
            id: "test".into(),
            token: "test".into(),
            pid: std::process::id(),
            port,
        };
        let result = tokio::time::timeout(Duration::from_secs(1), request(&owner)).await;
        server.abort();
        assert!(result
            .expect("oversized response must not wait for timeout")
            .is_err());
    }
    #[tokio::test]
    async fn waits_for_close_and_does_not_take_an_active_settings_connection() {
        let directory = tempfile::tempdir().unwrap();
        let viewer = Gate::new(directory.path().into());
        let settings = Gate::new(directory.path().into());
        let notified = Arc::new(tokio::sync::Notify::new());
        let may_close = Arc::new(tokio::sync::Notify::new());
        let disconnected = Arc::new(AtomicBool::new(false));
        let callback: Release = {
            let notified = notified.clone();
            let may_close = may_close.clone();
            let disconnected = disconnected.clone();
            Arc::new(move || {
                let notified = notified.clone();
                let may_close = may_close.clone();
                let disconnected = disconnected.clone();
                Box::pin(async move {
                    notified.notify_one();
                    may_close.notified().await;
                    disconnected.store(true, Ordering::Release);
                    Ok(())
                })
            })
        };
        assert!(viewer.acquire(callback).await.unwrap());
        let request = {
            let settings = settings.clone();
            tokio::spawn(async move { settings.acquire(deny()).await })
        };
        tokio::time::timeout(Duration::from_secs(5), notified.notified())
            .await
            .unwrap();
        assert!(!request.is_finished());
        assert!(viewer.owns());
        may_close.notify_one();
        assert!(request.await.unwrap().unwrap());
        assert!(disconnected.load(Ordering::Acquire));
        assert!(!viewer.owns());
        assert!(!viewer.acquire(deny()).await.unwrap());
        settings.release().unwrap();
        assert!(viewer.acquire(deny()).await.unwrap());
        viewer.release().unwrap();
    }
    #[tokio::test]
    async fn node_partner_can_request_a_rust_viewer_to_yield() {
        let directory = tempfile::tempdir().unwrap();
        let viewer = Gate::new(directory.path().into());
        let closed = Arc::new(AtomicBool::new(false));
        let callback: Release = {
            let closed = closed.clone();
            Arc::new(move || {
                let closed = closed.clone();
                Box::pin(async move {
                    closed.store(true, Ordering::Release);
                    Ok(())
                })
            })
        };
        assert!(viewer.acquire(callback).await.unwrap());
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/node-connection-gate.cjs");
        let script="const {createGate}=require(process.env.GATE_MODULE);const gate=createGate({directory:process.env.GATE_DIR,owner:'settings'});gate.acquire().then(()=>{console.log('acquired');setInterval(()=>{},1000);}).catch(e=>{console.error(e);process.exit(1);});";
        let mut child = tokio::process::Command::new("node")
            .arg("-e")
            .arg(script)
            .env("GATE_MODULE", fixture)
            .env("GATE_DIR", directory.path())
            .stdout(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(8), lines.next_line())
                .await
                .unwrap()
                .unwrap()
                .unwrap(),
            "acquired"
        );
        assert!(closed.load(Ordering::Acquire));
        assert!(!viewer.owns());
        child.kill().await.unwrap();
    }
    #[tokio::test]
    async fn rust_viewer_waits_until_node_settings_releases() {
        let directory = tempfile::tempdir().unwrap();
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/node-connection-gate.cjs");
        let script="const {createGate}=require(process.env.GATE_MODULE);const gate=createGate({directory:process.env.GATE_DIR,owner:'settings'});gate.acquire().then(()=>{console.log('ready');process.stdin.once('data',async()=>{await gate.release();console.log('released');});}).catch(e=>{console.error(e);process.exit(1);});";
        let mut child = tokio::process::Command::new("node")
            .arg("-e")
            .arg(script)
            .env("GATE_MODULE", fixture)
            .env("GATE_DIR", directory.path())
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        assert_eq!(lines.next_line().await.unwrap().unwrap(), "ready");
        let viewer = Gate::new(directory.path().into());
        assert!(!viewer.acquire(deny()).await.unwrap());
        child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(b"release\n")
            .await
            .unwrap();
        assert_eq!(lines.next_line().await.unwrap().unwrap(), "released");
        assert!(viewer.acquire(deny()).await.unwrap());
        viewer.release().unwrap();
        child.wait().await.unwrap();
    }
}
