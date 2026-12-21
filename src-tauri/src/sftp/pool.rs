//! SFTP 会话池：key = user@host:port。
//! 同一服务器最多保留 MAX_SESSIONS_PER_SERVER 条连接：每次操作经 acquire() 借出
//! SessionLease（Semaphore 限并发，空闲连接复用；无空闲时按建连配置懒建新连接），
//! 租约 Drop 归还空闲列表（服务器已断开/重连则直接丢弃）。池内映射只用
//! std::sync::Mutex 短临界区，绝不在持锁期间执行网络 IO。

use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant};

use tokio::sync::{Mutex, OwnedSemaphorePermit, Semaphore};

use super::session::{ServerConfig, SftpSession};

/// 池中最多保留的服务器条目数（按服务器 key 计）
pub const POOL_MAX: usize = 8;
/// 单服务器并发操作/连接上限（本地 → SFTP 多文件并发上传的硬上限）
pub const MAX_SESSIONS_PER_SERVER: usize = 5;
/// 空闲连接保留时长：超过后下次取池时顺手关闭，避免并发高峰后长期挂着多条 SSH
const IDLE_TTL: Duration = Duration::from_secs(120);

type RawPaths = Arc<StdMutex<HashMap<String, Vec<u8>>>>;

struct IdleSession {
    session: Arc<Mutex<SftpSession>>,
    since: Instant,
}

struct ServerEntry {
    cfg: ServerConfig,
    generation: u64,
    idle: Arc<StdMutex<Vec<IdleSession>>>,
    sem: Arc<Semaphore>,
    raw_paths: RawPaths,
    home: String,
}

impl ServerEntry {
    fn prune_idle(&self) {
        let mut q = self.idle.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        q.retain(|s| now.duration_since(s.since) < IDLE_TTL);
    }
}

#[derive(Default)]
struct PoolInner {
    entries: HashMap<String, ServerEntry>,
    next_generation: u64,
}

/// 会话池本体（Clone 共享内部表；AppState 直接持有即可，不需要外层 tokio Mutex）
#[derive(Default)]
pub struct SessionPool {
    inner: Arc<StdMutex<PoolInner>>,
}

impl SessionPool {
    fn not_connected() -> String {
        "未连接到该服务器，请在地址栏输入 sftp://user@host 进行连接".to_string()
    }

    /// 借出一条会话租约：同一服务器最多同时 MAX_SESSIONS_PER_SERVER 个操作，
    /// 超出的在这里异步排队；无空闲连接时按入池时保存的配置懒建新连接。
    pub async fn acquire(&self, key: &str) -> Result<SessionLease, String> {
        let (cfg, generation, idle, semames, raw_paths) = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let entry = inner.entries.get(key).ok_or_else(Self::not_connected)?;
            entry.prune_idle();
            (
                entry.cfg.clone(),
                entry.generation,
                entry.idle.clone(),
                entry.sem.clone(),
                entry.raw_paths.clone(),
            )
        };
        let permit = semames
            .acquire_owned()
            .await
            .map_err(|_| "SFTP 会话池已关闭".to_string())?;
        // 等待许可期间服务器可能被断开或重连：重新校验条目代次
        {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            match inner.entries.get(key) {
                Some(e) if e.generation == generation => {}
                _ => return Err(Self::not_connected()),
            }
        }
        let reused = {
            let mut q = idle.lock().unwrap_or_else(|e| e.into_inner());
            q.pop().map(|s| s.session)
        };
        let session = match reused {
            Some(s) => s,
            None => {
                let mut s = super::connect_session(&cfg, None).await?;
                // 同服务器各连接共享原始路径登记表（GBK 等非 UTF-8 路径保真）
                s.adopt_raw_paths(raw_paths);
                Arc::new(Mutex::new(s))
            }
        };
        Ok(SessionLease {
            inner: self.inner.clone(),
            key: key.to_string(),
            generation,
            idle,
            session: Some(session),
            _permit: permit,
        })
    }

    /// 新建连接入池（由 sftp_connect 在建连成功后调用）
    pub fn put(&self, key: &str, cfg: ServerConfig, session: SftpSession) {
        let raw_paths = session.raw_path_handle();
        let home = session.home.clone();
        let wrapped = Arc::new(Mutex::new(session));
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if inner.entries.len() >= POOL_MAX && !inner.entries.contains_key(key) {
            // 简单 LRU：超过上限时移除最早插入的（HashMap 顺序不稳定，够用）
            if let Some(k) = inner.entries.keys().next().cloned() {
                inner.entries.remove(&k);
            }
        }
        inner.next_generation += 1;
        let generation = inner.next_generation;
        inner.entries.insert(
            key.to_string(),
            ServerEntry {
                cfg,
                generation,
                idle: Arc::new(StdMutex::new(vec![IdleSession {
                    session: wrapped,
                    since: Instant::now(),
                }])),
                sem: Arc::new(Semaphore::new(MAX_SESSIONS_PER_SERVER)),
                raw_paths,
                home,
            },
        );
    }

    /// 断开服务器：移除条目并关闭空闲连接；在途租约结束时会发现代次失效而自行丢弃
    pub fn remove(&self, key: &str) -> bool {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.entries.remove(key).is_some()
    }

    /// 是否已连接（池中存在该服务器条目）
    pub fn contains(&self, key: &str) -> bool {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.entries.contains_key(key)
    }

    /// 该服务器首次建连时的 home（未连接返回 None）
    pub fn home(&self, key: &str) -> Option<String> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.entries.get(key).map(|e| e.home.clone())
    }

    pub fn keys(&self) -> Vec<String> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.entries.keys().cloned().collect()
    }

    /// 仅测试用：当前某服务器的连接总数（空闲 + 在途）
    #[cfg(test)]
    pub fn idle_len(&self, key: &str) -> usize {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner
            .entries
            .get(key)
            .map(|e| e.idle.lock().unwrap_or_else(|err| err.into_inner()).len())
            .unwrap_or(0)
    }
}

/// 一次会话操作的租约：持有一个并发许可与一条连接，Drop 时归还空闲列表并释放许可
pub struct SessionLease {
    inner: Arc<StdMutex<PoolInner>>,
    key: String,
    generation: u64,
    idle: Arc<StdMutex<Vec<IdleSession>>>,
    session: Option<Arc<Mutex<SftpSession>>>,
    _permit: OwnedSemaphorePermit,
}

impl SessionLease {
    /// 独占该租约连接（同一会话的 SFTP 报文仍串行收发，避免请求/应答交错）
    pub async fn lock(&self) -> tokio::sync::MutexGuard<'_, SftpSession> {
        self.session
            .as_ref()
            .expect("会话租约已归还")
            .lock()
            .await
    }
}

impl Drop for SessionLease {
    fn drop(&mut self) {
        let Some(session) = self.session.take() else {
            return;
        };
        let mut returned = false;
        {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = inner.entries.get(&self.key) {
                if entry.generation == self.generation {
                    let mut q = self.idle.lock().unwrap_or_else(|e| e.into_inner());
                    q.push(IdleSession {
                        session: session.clone(),
                        since: Instant::now(),
                    });
                    returned = true;
                }
            }
        }
        if !returned {
            // 服务器已断开 / 条目已被重连替换：连接随最后一个引用释放而关闭
            drop(session);
        }
    }
}
