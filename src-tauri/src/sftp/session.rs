//! SFTP 会话：基于 russh（SSH 传输）+ 自实现 SFTP v3 子协议。
//! 支持密码 / OpenSSH 私钥（含 passphrase）认证；列目录、stat、下载、上传、建删改。

#![allow(dead_code)] // 部分会话操作在写操作接入前未使用

use std::io::Read;
use std::path::Path;
use std::sync::Arc;

use tokio::sync::mpsc;

use russh::client;
use russh::{Channel, ChannelMsg};
use russh_keys::key::PublicKey;

use super::proto::{self, Buf, SftpAttrs};

/// v0.44.0 流式中转的在途读请求数（download_pipe 读窗口，channel 容量同值 = 天然背压）：
/// 16 × 128KB ≈ 2MB 在途数据；比写窗口（32）保守——读响应包更大，服务端并发余量未知
pub const RELAY_WINDOW: usize = 16;

/// 远程文件名字节 → 展示名。合法 UTF-8 原样（OpenSSH 默认）；否则按 GB18030
/// （GBK 的超集，中文服务器最常见的历史编码）解码；仍有坏字节时回退 lossy
/// UTF-8——展示尽力而为，操作不受影响（会话内 raw 路径登记按字节往返）。
fn decode_remote_name(raw: &[u8]) -> String {
    match std::str::from_utf8(raw) {
        Ok(s) => s.to_string(),
        Err(_) => {
            let (cow, _, had_errors) = encoding_rs::GB18030.decode(raw);
            if had_errors {
                String::from_utf8_lossy(raw).into_owned()
            } else {
                cow.into_owned()
            }
        }
    }
}

/// 拼接原始字节路径（与 mod::join_remote 同规则，但作用于字节）
fn join_raw(dir: &[u8], name: &[u8]) -> Vec<u8> {
    let mut out = dir.to_vec();
    if !out.ends_with(b"/") {
        out.push(b'/');
    }
    out.extend_from_slice(name);
    out
}

/// raw 路径解析（[`SftpSession::raw_path`] 的纯函数形态，便于单测）：
/// 全路径命中 → 原始字节；否则父路径命中 → 父原始字节 + UTF-8 子名（递归到根）；
/// 整链未命中 → UTF-8。
fn resolve_raw(map: &std::collections::HashMap<String, Vec<u8>>, path: &str) -> Vec<u8> {
    if let Some(raw) = map.get(path) {
        return raw.clone();
    }
    if path == "/" {
        return b"/".to_vec();
    }
    if let Some((parent, name)) = path.rsplit_once('/') {
        let parent = if parent.is_empty() { "/" } else { parent };
        let mut raw = resolve_raw(map, parent);
        if !raw.ends_with(b"/") {
            raw.push(b'/');
        }
        raw.extend_from_slice(name.as_bytes());
        return raw;
    }
    path.as_bytes().to_vec()
}

/// 认证方式
#[derive(Debug, Clone)]
pub enum AuthMethod {
    /// 密码（存 app 配置目录）
    Password(String),
    /// OpenSSH 私钥（~/.ssh 常规方案），passphrase 为加密私钥口令
    PublicKey {
        key_path: String,
        passphrase: Option<String>,
    },
}

/// 远程服务器配置
#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub name: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub auth: AuthMethod,
    /// 连接后默认进入的远程目录（None = 家目录）
    pub root: Option<String>,
    /// 是否保存密码/口令到配置目录（密钥路径总是保存）
    pub save_secret: bool,
}

/// host key 处理器：v0.2 先接受全部并记录指纹（known_hosts 校验在 v0.2 后期强化）
#[derive(Clone, Default)]
struct SshHandler;

#[async_trait::async_trait]
impl client::Handler for SshHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        _server_public_key: &PublicKey,
    ) -> Result<bool, Self::Error> {
        Ok(true)
    }
}

/// SFTP 会话：持有已认证并进入 sftp 子系统的 channel
pub struct SftpSession {
    channel: Channel<client::Msg>,
    next_id: u32,
    buf: Vec<u8>,
    /// 认证后默认目录（通常是用户 home，供空 root 时导航）
    pub home: String,
    /// 远程路径（Unicode 展示名）→ 原始字节。GBK 等非 UTF-8 文件名在 NAME 报文里
    /// 是任意字节，不能转成 String 再发回（U+FFFD 的 UTF-8 编码 EF BF BD 与服务器
    /// 字节不符 → 「文件不存在」）。list_dir 对每个条目登记
    /// 「展示路径 → 原始路径字节」；所有路径操作据此还原请求字节，未登记的路径
    /// 按「父目录已登记 → 父原始字节 + UTF-8 子名」逐级拼，仍无则回退 UTF-8。
    raw_paths: std::collections::HashMap<String, Vec<u8>>,
}

impl SftpSession {
    /// 建立 SSH 连接 + 认证 + 打开 sftp 子系统
    pub async fn connect(cfg: &ServerConfig) -> Result<Self, String> {
        let config = Arc::new(client::Config::default());
        let mut session =
            client::connect(config.clone(), (cfg.host.as_str(), cfg.port), SshHandler)
                .await
                .map_err(|e| format!("连接 {}:{} 失败：{}", cfg.host, cfg.port, e))?;

        let authed = match &cfg.auth {
            AuthMethod::Password(pw) => session
                .authenticate_password(&cfg.user, pw.as_str())
                .await
                .map_err(|e| format!("密码认证失败：{e}"))?,
            AuthMethod::PublicKey {
                key_path,
                passphrase,
            } => {
                let mut authed = false;
                for p in key_candidates(key_path) {
                    let Ok(key) = load_key(&p, passphrase.as_deref()) else {
                        continue;
                    };
                    match session.authenticate_publickey(&cfg.user, key.clone()).await {
                        Ok(true) => {
                            authed = true;
                            break;
                        }
                        _ => continue,
                    }
                }
                authed
            }
        };
        if !authed {
            return Err(format!("认证失败：用户名 {} 被拒绝", cfg.user));
        }

        let channel = session
            .channel_open_session()
            .await
            .map_err(|e| format!("打开会话失败：{e}"))?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| format!("sftp 子系统失败：{e}"))?;

        // SFTP 握手：INIT → VERSION
        let mut s = Self {
            channel,
            next_id: 0,
            buf: Vec::new(),
            home: String::new(),
            raw_paths: Default::default(),
        };
        let mut b = Buf::new();
        b.u8(proto::INIT);
        b.u32(3);
        let (ty, body) = s.exchange(&b.finalize()).await?;
        if ty != proto::VERSION {
            return Err("sftp 握手失败：未收到 VERSION".into());
        }
        let _ver = proto::parse_version(&body)?;
        // 默认目录：会话 cwd（通常为 home）
        s.home = s.realpath(".").await.unwrap_or_else(|_| "/".into());
        Ok(s)
    }

    fn next_id(&mut self) -> u32 {
        self.next_id += 1;
        self.next_id
    }

    /// 远程路径（展示名）→ 请求字节。登记命中用原始字节（GBK 名的往返保真）；
    /// 未登记时按「父目录已登记 → 父原始字节 + UTF-8 子名」逐级拼（GBK 父目录下
    /// 新建/改名/上传的子项），整条链都未登记回退 UTF-8（OpenSSH 默认编码）。
    fn raw_path(&self, path: &str) -> Vec<u8> {
        resolve_raw(&self.raw_paths, path)
    }

    /// 登记展示路径 → 原始字节（list_dir 逐条目 / realpath / 建删改收尾时调用）
    fn register_path(&mut self, path: &str, raw: Vec<u8>) {
        self.raw_paths.insert(path.to_string(), raw);
    }

    /// 发送一个请求并等待对应 id 的回复，返回 (type, body)
    async fn exchange(&mut self, packet: &[u8]) -> Result<(u8, Vec<u8>), String> {
        self.send_packet(packet).await?;
        loop {
            let (ty, body) = self.receive_packet().await?;
            if ty == proto::STATUS {
                let mut r = proto::Reader::new(&body);
                let code = r.u32()?;
                if code == 0 || code == proto::err::EOF {
                    // 成功或 EOF：都是该请求的最终应答，交给调用方判断
                    return Ok((proto::STATUS, body));
                }
                let msg = proto::parse_status(&body)?.unwrap_or_default();
                // SSH_FX_NO_SUCH_FILE（目标不存在）按码产出（NO_SUCH_PATH|详情，
                // i18n 错误码契约）：与本地 ENOENT / NFS NOENT 同码——前端据此判定
                // 无效路径（isNoSuchPathError 回滚路径栏+报错），不依赖中文匹配
                if code == proto::err::NO_SUCH_FILE {
                    return Err(format!("NO_SUCH_PATH|{}", proto::err_str(code, &msg)));
                }
                return Err(msg);
            }
            return Ok((ty, body));
        }
    }

    /// 发送一个 SFTP 包（不等待应答；流水线上传用）
    async fn send_packet(&mut self, packet: &[u8]) -> Result<(), String> {
        self.channel
            .data(&packet[..])
            .await
            .map_err(|e| format!("发送失败：{e}"))
    }

    /// 接收并组装一个完整 SFTP 包（处理跨 Data 报文），返回 (type, request-id, body owned)
    async fn receive_packet_id(&mut self) -> Result<(u8, u32, Vec<u8>), String> {
        loop {
            if self.buf.len() >= 4 {
                let len = u32::from_be_bytes(self.buf[0..4].try_into().unwrap()) as usize;
                if self.buf.len() >= 4 + len {
                    let packet: Vec<u8> = self.buf[4..4 + len].to_vec();
                    self.buf.drain(..4 + len);
                    if packet.len() < 5 {
                        return Err("SFTP 包过短".into());
                    }
                    let ty = packet[0];
                    let id = u32::from_be_bytes(packet[1..5].try_into().unwrap());
                    let body = packet[5..].to_vec();
                    return Ok((ty, id, body));
                }
            }
            match self.channel.wait().await {
                Some(ChannelMsg::Data { data }) => self.buf.extend_from_slice(&data),
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                    return Err("远程连接已关闭".into())
                }
                _ => {}
            }
        }
    }

    /// 接收并组装一个完整 SFTP 包，返回 (type, body owned)
    async fn receive_packet(&mut self) -> Result<(u8, Vec<u8>), String> {
        let (ty, _id, body) = self.receive_packet_id().await?;
        Ok((ty, body))
    }

    /// 构造请求并等待回复（自动 id）
    async fn request(
        &mut self,
        type_: u8,
        build: impl FnOnce(&mut Buf),
    ) -> Result<(u8, Vec<u8>), String> {
        let id = self.next_id();
        let mut b = Buf::new();
        b.u8(type_);
        b.u32(id);
        build(&mut b);
        let (ty, body) = self.exchange(&b.finalize()).await?;
        let _ = id;
        Ok((ty, body.to_vec()))
    }

    /// 解析路径（服务端 realpath），用于展开 ~ 与相对路径
    pub async fn realpath(&mut self, path: &str) -> Result<String, String> {
        let raw = self.raw_path(path);
        let (_ty, body) = self.request(proto::REALPATH, |b| b.bytes(&raw)).await?;
        let names = proto::parse_name(&body)?;
        let (raw_name, _) = names.first().ok_or_else(|| "realpath 无结果".to_string())?;
        let display = decode_remote_name(raw_name);
        // 登记真实路径 → 原始字节（GBK 组件的 home 等从这里保真）
        self.register_path(&display, raw_name.clone());
        Ok(display)
    }

    /// 列目录：opendir + readdir 直至 EOF；跳过 "." 与 ".."。
    /// 条目名按原始字节收发（GBK 名保真），展示名经 GB18030 解码，
    /// 每个条目的「展示路径 → 原始路径字节」登记进会话 raw_paths。
    pub async fn list_dir(&mut self, path: &str) -> Result<Vec<(String, SftpAttrs)>, String> {
        let raw_dir = self.raw_path(path);
        let raw_for_req = raw_dir.clone();
        let (_ty, body) = self.request(proto::OPENDIR, |b| b.bytes(&raw_for_req)).await?;
        let handle = read_handle(&body)?;
        let mut out = Vec::new();
        loop {
            let (ty, body) = self.request(proto::READDIR, |b| b.str(&handle)).await?;
            match ty {
                proto::NAME => {
                    for (raw_name, attrs) in proto::parse_name(&body)? {
                        if raw_name == b"." || raw_name == b".." {
                            continue;
                        }
                        let display = decode_remote_name(&raw_name);
                        // 登记子路径原始字节：后续 stat/remove/download 等按展示路径还原
                        let child_display = if path.ends_with('/') {
                            format!("{path}{display}")
                        } else {
                            format!("{path}/{display}")
                        };
                        self.raw_paths
                            .insert(child_display, join_raw(&raw_dir, &raw_name));
                        out.push((display, attrs));
                    }
                }
                proto::STATUS => break, // EOF：目录读取结束
                _ => return Err("readdir 意外回复".into()),
            }
        }
        self.request(proto::CLOSE, |b| b.str(&handle)).await?;
        // 登记目录自身（即使本次打开用的是 UTF-8 回退，也固化本次实际字节）
        self.raw_paths.insert(path.to_string(), raw_dir);
        Ok(out)
    }

    /// stat（SSH_FXP_STAT=17，**跟随**符号链接；不跟随的是 LSTAT=7，本协议层
    /// 未封装。调用方若需 lstat 语义应走 readdir 的 attrs——OpenSSH readdir
    /// 对条目即 lstat 语义）
    pub async fn stat(&mut self, path: &str) -> Result<SftpAttrs, String> {
        let raw = self.raw_path(path);
        let (_ty, body) = self.request(proto::STAT, |b| b.bytes(&raw)).await?;
        let mut r = proto::Reader::new(&body);
        proto::parse_attrs(&mut r)
    }

    /// 打开远程文件并下载到本地路径（dest 为临时目录内的目标文件）
    /// cb(done, total)：已下载字节 / 远程文件总字节；返回 false 中止下载
    /// （关闭远程句柄、删除本地半成品文件，返回「已取消」）
    pub async fn download(
        &mut self,
        remote: &str,
        dest: &Path,
        mut cb: impl FnMut(u64, u64) -> bool,
    ) -> Result<u64, String> {
        let total = self.stat(remote).await?.size;
        let raw = self.raw_path(remote);
        let (_ty, body) = self
            .request(proto::OPEN, |b| {
                b.bytes(&raw);
                b.u32(proto::FXF_READ);
                b.u32(0); // attrs: 无
            })
            .await?;
        let handle = read_handle(&body)?;
        let mut f = std::fs::File::create(dest).map_err(|e| format!("本地写入失败：{e}"))?;
        let mut offset: u64 = 0;
        let mut total_done: u64 = 0;
        loop {
            let (ty, body) = self
                .request(proto::READ, |b| {
                    b.str(&handle);
                    b.u64(offset);
                    b.u32(64 * 1024);
                })
                .await?;
            match ty {
                proto::DATA => {
                    let mut r = proto::Reader::new(&body);
                    let _len = r.u32()?;
                    let chunk = r.remaining();
                    std::io::Write::write_all(&mut f, &body[r.pos..])
                        .map_err(|e| format!("本地写入失败：{e}"))?;
                    offset += chunk as u64;
                    total_done += chunk as u64;
                    if !cb(total_done, total) {
                        let _ = self.request(proto::CLOSE, |b| b.str(&handle)).await;
                        drop(f);
                        let _ = std::fs::remove_file(dest);
                        return Err(crate::ERR_CANCELLED.into());
                    }
                }
                proto::STATUS => break, // EOF：文件读取结束
                _ => return Err("read 意外回复".into()),
            }
        }
        self.request(proto::CLOSE, |b| b.str(&handle)).await?;
        Ok(total_done)
    }

    /// 上传本地文件到远程路径（覆盖）。
    /// **流水线并发写**：此前逐包停等（32KB/RTT，一条 50ms RTT 链路顶天 ~0.6MB/s，
    /// 不如命令行 sftp 的并发窗口）；现一次发出至多 WINDOW 个写请求、按 request-id
    /// 对账应答（应答可乱序），配合 128KB 大包，吞吐 ≈ 窗口×包长/RTT，受链路带宽约束。
    /// 上传暂存名：目标同目录下 `<名>.rdir-<pid>-<序号>.part`（与中转 B 端 .part
    /// 同款命名，原文件名在暂存名中可见便于排查）。
    /// 覆盖写先落暂存名、成功后 rename_over 原子替换——旧实现 OPEN 即 FXF_TRUNC
    /// 截断目标本体，「写失败/取消」直接毁掉用户原文件（0 字节残留或内容消失），
    /// 且放大了扫描与落盘之间的 TOCTOU 窗口；暂存化后任何失败路径目标都完好。
    /// 附带语义：上传落到「指向别处的符号链接」上是替换链接本身而非穿透写目标
    /// （与旧 OPEN 跟随链接行为不同）——对文件管理器而言「粘到这个名字 = 这个
    /// 名字变成粘的内容」更可预期，且不会静默改写链接目标处的数据。
    fn staged_upload_path(remote: &str) -> String {
        format!("{remote}.rdir-{}.part", crate::remote_temp::relay_suffix())
    }

    /// cb(done, total)：已确认字节 / 本地文件总字节；返回 false 中止上传
    /// （排空在途应答后关闭远程句柄并尽力删除远端暂存文件，返回「已取消」）。
    /// 写循环失败统一走 [`Self::abort_upload`]：清理远端暂存残留（目标本体全程
    /// 不受影响）+ 磁盘满分级警告。成功后经 [`Self::rename_over`] 原子替换落地。
    pub async fn upload(
        &mut self,
        local: &Path,
        remote: &str,
        mut cb: impl FnMut(u64, u64) -> bool,
    ) -> Result<u64, String> {
        /// 单包载荷：SFTP 常见服务器（OpenSSH）单包上限 256KB，取一半留余量
        const CHUNK: usize = 128 * 1024;
        /// 在途写请求数（并发窗口）：窗口×包长 = 4MB 在途数据，量级对齐 OpenSSH sftp 客户端
        const WINDOW: usize = 32;

        let total = std::fs::metadata(local).map(|m| m.len()).unwrap_or(0);
        let mut f = std::fs::File::open(local).map_err(|e| format!("读取本地失败：{e}"))?;
        let staged = Self::staged_upload_path(remote);
        let raw_staged = self.raw_path(&staged);
        let (_ty, body) = self
            .request(proto::OPEN, |b| {
                b.bytes(&raw_staged);
                b.u32(proto::FXF_WRITE | proto::FXF_CREAT | proto::FXF_TRUNC);
                b.u32(proto::ATTR_PERMISSIONS);
                b.u32(proto::DEFAULT_FILE_PERM);
            })
            .await?;
        let handle = read_handle(&body)?;
        match self
            .upload_loop(&handle, &staged, &mut f, total, &mut cb)
            .await
        {
            Ok(acked) => {
                self.request(proto::CLOSE, |b| b.str(&handle)).await?;
                // 原子替换落地：posix-rename 覆盖已存在目标；不支持该扩展的服务器
                // 在 rename_over 内回退「删目标 + 普通 rename」（此时上传已成功，
                // 回退窗口仅剩目标短暂缺失，无内容损毁面）
                if let Err(e) = self.rename_over(&staged, remote).await {
                    let _ = self.remove(&staged).await;
                    return Err(format!("{e}（上传已完成，目标原内容未受影响）"));
                }
                // 固化目标路径实际字节（GBK 父目录下的新建子项走父原始字节 + UTF-8 名）
                let raw_remote = self.raw_path(remote);
                self.raw_paths.insert(remote.to_string(), raw_remote);
                Ok(acked)
            }
            Err((orig, code)) => Err(self.abort_upload(&handle, &staged, orig, code).await),
        }
    }

    /// [`Self::upload`] 的写循环（OPEN 之后）：错误以 (原始消息, STATUS 码位) 抛出，
    /// 由调用方收口清理与分类。目标路径仅供调用方收口使用，循环内不需要。
    async fn upload_loop(
        &mut self,
        handle: &str,
        _remote: &str,
        f: &mut std::fs::File,
        total: u64,
        cb: &mut impl FnMut(u64, u64) -> bool,
    ) -> Result<u64, (String, Option<u32>)> {
        const CHUNK: usize = 128 * 1024;
        const WINDOW: usize = 32;
        let mut offset = 0u64; // 已发出的写偏移
        let mut acked = 0u64; // 已确认的写偏移（进度按确认字节上报）
        let mut eof = false;
        let mut cancel = false;
        let mut in_flight: std::collections::VecDeque<(u32, usize)> =
            std::collections::VecDeque::new(); // (request-id, 字节)
        while !eof || !in_flight.is_empty() {
            if !eof && in_flight.len() < WINDOW {
                let mut buf = vec![0u8; CHUNK];
                let n = f
                    .read(&mut buf)
                    .map_err(|e| (format!("读取本地失败：{e}"), None))?;
                if n == 0 {
                    eof = true;
                } else {
                    let id = self.next_id();
                    let mut b = Buf::new();
                    b.u8(proto::WRITE);
                    b.u32(id);
                    b.str(handle);
                    b.u64(offset);
                    b.u32(n as u32);
                    b.raw(&buf[..n]);
                    self.send_packet(&b.finalize())
                        .await
                        .map_err(|e| (e, None))?;
                    in_flight.push_back((id, n));
                    offset += n as u64;
                }
                continue; // 先把窗口填满，再收应答
            }
            // 窗口已满（或文件读完）：收一个应答并按 id 对账（应答顺序不保证）
            let (ty, id, body) = self.receive_packet_id().await.map_err(|e| (e, None))?;
            let Some(pos) = in_flight.iter().position(|(i, _)| *i == id) else {
                return Err(("write 应答 id 不匹配".into(), None));
            };
            let (_, n) = in_flight.remove(pos).unwrap();
            if ty != proto::STATUS {
                return Err(("write 意外回复".into(), None));
            }
            if let Some((code, msg)) = proto::parse_status_full(&body).map_err(|e| (e, None))? {
                return Err((msg, Some(code)));
            }
            acked += n as u64;
            if !cancel && !cb(acked, total) {
                // 取消：停发新包，排空在途应答后关闭句柄并删除远端半成品
                cancel = true;
                eof = true;
            }
        }
        if cancel {
            return Err((crate::ERR_CANCELLED.into(), None));
        }
        Ok(acked)
    }

    /// v0.44.0 流式读取远程文件到 channel（SFTP↔SFTP 中转的 A 端）。
    /// **流水线并发读**：镜像 [`Self::upload`] 的窗口模式——至多 [`RELAY_WINDOW`] 个
    /// READ 在途、按 request-id 对账（应答可乱序，按显式 offset 交付，消费方按
    /// offset 写即可，无需保序）。offset 不越过调用方传入的 stat 总长。
    /// cb(done, total)：已交付字节 / 远程文件总字节，返回 false 中止
    /// （关闭句柄，返回「已取消」）；channel 关闭（消费方退出）同样中止。
    /// 返回实际交付的总字节数。
    ///
    /// **短读服务器修复（v0.52.x）**：部分服务器（Windows OpenSSH 等）对超过
    /// 内部缓冲的 READ 返回不足 CHUNK 的短读。此前的「从实得位置补发」会与窗口里
    /// 已发出的后续 READ 范围重叠——重叠段同一批字节被交付两次，交付/确认字节
    /// 数永远对不上 stat 总长，跨服务器复制大文件报「中转数据不完整」。现按
    /// **覆盖区间**对账：交付前裁掉已覆盖部分（去重），收尾校验区间并集必须
    /// 恰好铺满 [0, total)，短读/乱序/重复都不再破坏计数。
    pub async fn download_pipe(
        &mut self,
        remote: &str,
        total: u64,
        tx: mpsc::Sender<(u64, Vec<u8>)>,
        mut cb: impl FnMut(u64, u64) -> bool,
    ) -> Result<u64, String> {
        /// 单包载荷：与 upload 一致（128KB，OpenSSH 单包上限 256KB 的一半）
        const CHUNK: usize = 128 * 1024;

        let raw = self.raw_path(remote);
        let (_ty, body) = self
            .request(proto::OPEN, |b| {
                b.bytes(&raw);
                b.u32(proto::FXF_READ);
                b.u32(0); // attrs: 无
            })
            .await?;
        let handle = read_handle(&body)?;
        let mut offset = 0u64; // 已发出的读偏移
        let mut delivered = 0u64; // 已交付字节（去重后，进度）
        let mut eof_early = false; // 服务端提前 EOF（读请求落在 EOF 上）
        let mut cancel = false;
        let mut coverage = ByteCoverage::new();
        let mut in_flight: std::collections::VecDeque<(u32, u64)> =
            std::collections::VecDeque::new(); // (request-id, 读偏移)
        while offset < total && !eof_early || !in_flight.is_empty() {
            if offset < total && !eof_early && in_flight.len() < RELAY_WINDOW {
                let id = self.next_id();
                let mut b = Buf::new();
                b.u8(proto::READ);
                b.u32(id);
                b.str(&handle);
                b.u64(offset);
                b.u32(CHUNK as u32);
                self.send_packet(&b.finalize()).await?;
                in_flight.push_back((id, offset));
                offset += CHUNK as u64;
                continue; // 先把窗口填满，再收应答
            }
            // 窗口已满（或已发完）：收一个应答并按 id 对账（应答顺序不保证）
            let (ty, id, body) = self.receive_packet_id().await?;
            let Some(pos) = in_flight.iter().position(|(i, _)| *i == id) else {
                return Err("read 应答 id 不匹配".into());
            };
            let (_, req_offset) = in_flight.remove(pos).unwrap();
            match ty {
                proto::DATA => {
                    let mut r = proto::Reader::new(&body);
                    r.u32()?; // data 长度前缀
                    let data = body[r.pos..].to_vec();
                    let got = data.len() as u64;
                    // 越过 stat 总长的部分丢弃（源文件在传输中增长：复制以 stat
                    // 快照为准）；短读重发与窗口重叠的部分按覆盖区间去重后再交付
                    let end = (req_offset + got).min(total);
                    if end > req_offset {
                        for (ms, me) in coverage.missing(req_offset, end) {
                            let off = (ms - req_offset) as usize;
                            let len = (me - ms) as usize;
                            if tx.send((ms, data[off..off + len].to_vec()))
                                .await
                                .is_err()
                            {
                                // 消费方（B 端写）已退出：中止读，错误交由消费方传递
                                self.request(proto::CLOSE, |b| b.str(&handle)).await?;
                                return Err(crate::ERR_CANCELLED.into());
                            }
                            delivered += len as u64;
                        }
                        coverage.insert(req_offset, end);
                    }
                    // 短读防御：SFTP READ 以请求 offset 定位，短读不推进文件位置；
                    // offset 已按整块乐观前移，短读会在流里留洞——从实得位置补发一个
                    // READ（got==0 视作 EOF 停发；每轮至少交付 1 字节，不会空转）。
                    // 补发范围可能与窗口内既有请求重叠：重叠段由上面的覆盖去重兜住。
                    // OpenSSH 只在 EOF 处短读（其后跟 STATUS）；Windows OpenSSH 等
                    // 服务器对超过内部缓冲的请求整段短读，此分支即为其常态路径。
                    if got == 0 {
                        eof_early = true;
                    } else if got < CHUNK as u64 && req_offset + got < offset {
                        let id = self.next_id();
                        let mut b = Buf::new();
                        b.u8(proto::READ);
                        b.u32(id);
                        b.str(&handle);
                        b.u64(req_offset + got);
                        b.u32(CHUNK as u32);
                        self.send_packet(&b.finalize()).await?;
                        in_flight.push_back((id, req_offset + got));
                    }
                    if !cancel && !cb(delivered, total) {
                        cancel = true;
                        eof_early = true;
                        offset = total; // 停发新请求，排空在途后关闭
                    }
                }
                proto::STATUS => {
                    // EOF（code 0/1）= 读请求落在文件尾（含短读防御的补发请求越过 EOF）：
                    // 正常收尾，停发后续；其余为真实错误
                    let mut r = proto::Reader::new(&body);
                    let code = r.u32()?;
                    if code != 0 && code != proto::err::EOF {
                        self.request(proto::CLOSE, |b| b.str(&handle)).await?;
                        return Err(proto::err_str(
                            code,
                            &proto::parse_status(&body)?.unwrap_or_default(),
                        ));
                    }
                    eof_early = true;
                }
                _ => return Err("read 意外回复".into()),
            }
        }
        self.request(proto::CLOSE, |b| b.str(&handle)).await?;
        if cancel {
            return Err(crate::ERR_CANCELLED.into());
        }
        // 全覆盖校验：区间并集必须恰好铺满 [0, total)。源文件传输中被截断、
        // 服务端异常短读等情况在这里显式报错，绝不静默交付残缺数据。
        if coverage.covered_len() != total {
            return Err(format!(
                "源端读取不完整：实际读到 {}/{} 字节（源文件可能在传输中被修改或截断）",
                coverage.covered_len(),
                total
            ));
        }
        Ok(delivered)
    }

    /// v0.44.0 从 channel 流式写入远程文件（SFTP↔SFTP 中转的 B 端）。
    /// 复用 [`Self::upload`] 的滑动窗口写（WINDOW 个在途写、乱序对账、128KB 包）；
    /// chunk 由调用方经 channel 送达（(offset, data)，按显式偏移写，无需保序）。
    /// channel 关闭且在途写排空后 CLOSE。返回已确认字节数。
    /// cb(done, total)：已确认字节 / 预期总字节；返回 false 中止
    /// （排空在途应答后关闭句柄并删除远端半成品，返回「已取消」）。
    pub async fn upload_pipe(
        &mut self,
        remote: &str,
        total: u64,
        mut rx: mpsc::Receiver<(u64, Vec<u8>)>,
        mut cb: impl FnMut(u64, u64) -> bool,
    ) -> Result<u64, String> {
        let raw = self.raw_path(remote);
        let (_ty, body) = self
            .request(proto::OPEN, |b| {
                b.bytes(&raw);
                b.u32(proto::FXF_WRITE | proto::FXF_CREAT | proto::FXF_TRUNC);
                b.u32(proto::ATTR_PERMISSIONS);
                b.u32(proto::DEFAULT_FILE_PERM);
            })
            .await?;
        let handle = read_handle(&body)?;
        // 与 [`Self::upload`] 同一收口：失败清理远端残留 + 磁盘满分级警告
        match self
            .upload_pipe_loop(&handle, remote, &mut rx, total, &mut cb)
            .await
        {
            Ok(acked) => {
                self.request(proto::CLOSE, |b| b.str(&handle)).await?;
                Ok(acked)
            }
            Err((orig, code)) => Err(self.abort_upload(&handle, remote, orig, code).await),
        }
    }

    /// [`Self::upload_pipe`] 的写循环（OPEN 之后）。错误以 (原始消息, STATUS 码位) 抛出。
    /// 目标路径（暂存名）仅供调用方收口使用，循环内不需要。
    async fn upload_pipe_loop(
        &mut self,
        handle: &str,
        _remote: &str,
        rx: &mut mpsc::Receiver<(u64, Vec<u8>)>,
        total: u64,
        cb: &mut impl FnMut(u64, u64) -> bool,
    ) -> Result<u64, (String, Option<u32>)> {
        let mut acked = 0u64; // 已确认字节（进度）
        let mut closed = false; // channel 已关闭（读端结束）
        let mut cancel = false;
        let mut in_flight: std::collections::VecDeque<(u32, usize)> =
            std::collections::VecDeque::new(); // (request-id, 字节)
        while !closed || !in_flight.is_empty() {
            if !closed && in_flight.len() < RELAY_WINDOW {
                match rx.recv().await {
                    Some((offset, data)) => {
                        let id = self.next_id();
                        let mut b = Buf::new();
                        b.u8(proto::WRITE);
                        b.u32(id);
                        b.str(handle);
                        b.u64(offset);
                        b.u32(data.len() as u32);
                        b.raw(&data);
                        self.send_packet(&b.finalize())
                            .await
                            .map_err(|e| (e, None))?;
                        in_flight.push_back((id, data.len()));
                    }
                    None => closed = true,
                }
                continue; // 先把窗口填满，再收应答
            }
            let (ty, id, body) = self.receive_packet_id().await.map_err(|e| (e, None))?;
            let Some(pos) = in_flight.iter().position(|(i, _)| *i == id) else {
                return Err(("write 应答 id 不匹配".into(), None));
            };
            let (_, n) = in_flight.remove(pos).unwrap();
            if ty != proto::STATUS {
                return Err(("write 意外回复".into(), None));
            }
            if let Some((code, msg)) = proto::parse_status_full(&body).map_err(|e| (e, None))? {
                return Err((msg, Some(code)));
            }
            acked += n as u64;
            if !cancel && !cb(acked, total) {
                cancel = true;
                closed = true;
            }
        }
        if cancel {
            return Err((crate::ERR_CANCELLED.into(), None));
        }
        Ok(acked)
    }

    /// statvfs@openssh.com（OpenSSH 扩展，SFTP v3 无原生命令）：查目录可用字节数。
    /// None = 扩展不支持 / 查询失败（调用方降级为纯文本判定）。
    pub async fn statvfs_available(&mut self, dir: &str) -> Option<u64> {
        let raw = self.raw_path(dir);
        let (ty, body) = self
            .request(proto::EXTENDED, |b| {
                b.str("statvfs@openssh.com");
                b.bytes(&raw);
            })
            .await
            .ok()?;
        if ty != proto::EXTENDED_REPLY {
            return None;
        }
        proto::parse_statvfs_available(&body)
    }

    /// 上传失败收口（[`Self::upload`] / [`Self::upload_pipe`] 共用）：
    /// 上传失败收口：①关闭句柄；②删除远端残留——调用方传入的是暂存名（v0.50
    /// 评审起 upload 全量暂存化），删除只落在 `.rdir-*.part` 上，目标本体全程
    /// 不受影响（旧实现 OPEN 即截断目标，失败残留是「0 字节空文件」甚至内容
    /// 消失）；③磁盘满分级警告：先文本匹配（跨服务器通用），FAILURE 码位再查
    /// statvfs@openssh.com 可用空间 <4MB 兜底（OpenSSH 把 ENOSPC 归入 FAILURE
    /// 且常不带文本，单靠文本匹配漏报）。
    async fn abort_upload(
        &mut self,
        handle: &str,
        remote: &str,
        orig: String,
        status_code: Option<u32>,
    ) -> String {
        let _ = self.request(proto::CLOSE, |b| b.str(handle)).await;
        let _ = self.remove(remote).await;
        let dir = match remote.rfind('/') {
            Some(0) => "/",
            Some(i) => &remote[..i],
            None => ".",
        };
        let disk_full = disk_full_by_text(&orig)
            || (status_code == Some(proto::err::FAILURE)
                && matches!(
                    self.statvfs_available(dir).await,
                    Some(avail) if avail < 4 * 1024 * 1024
                ));
        if disk_full {
            format!("目标磁盘空间不足，上传已中止并清理远端残留文件（SFTP：{orig}）")
        } else {
            orig
        }
    }

    /// 新建空文件（open write+creat 后立即关闭）
    pub async fn touch(&mut self, path: &str) -> Result<(), String> {
        let raw = self.raw_path(path);
        let (_ty, body) = self
            .request(proto::OPEN, |b| {
                b.bytes(&raw);
                b.u32(proto::FXF_WRITE | proto::FXF_CREAT);
                b.u32(proto::ATTR_PERMISSIONS);
                b.u32(proto::DEFAULT_FILE_PERM);
            })
            .await?;
        let handle = read_handle(&body)?;
        self.request(proto::CLOSE, |b| b.str(&handle)).await?;
        self.register_path(path, raw);
        Ok(())
    }

    /// 新建目录（0755）
    pub async fn mkdir(&mut self, path: &str) -> Result<(), String> {
        let raw = self.raw_path(path);
        self.request(proto::MKDIR, |b| {
            b.bytes(&raw);
            b.u32(proto::ATTR_PERMISSIONS);
            b.u32(proto::DEFAULT_DIR_PERM);
        })
        .await?;
        self.register_path(path, raw);
        Ok(())
    }

    /// 删除文件
    pub async fn remove(&mut self, path: &str) -> Result<(), String> {
        let raw = self.raw_path(path);
        self.request(proto::REMOVE, |b| b.bytes(&raw)).await?;
        // 登记保留：删除后同名条目会在下一次 list_dir 刷新；删掉会让「删除 →
        // 重新注入/重建前」的同路径后续操作（重试、连删改）回退 UTF-8 而失败
        Ok(())
    }

    /// 测试专用：按**原始字节**路径创建空文件（向远端注入 GBK 等非 UTF-8 名的
    /// 集成夹具用；正式代码路径一律走展示名 → raw 登记解析）
    #[cfg(test)]
    pub async fn touch_raw_for_test(&mut self, raw: &[u8]) -> Result<(), String> {
        let raw = raw.to_vec();
        let (_ty, body) = self
            .request(proto::OPEN, |b| {
                b.bytes(&raw);
                b.u32(proto::FXF_WRITE | proto::FXF_CREAT);
                b.u32(proto::ATTR_PERMISSIONS);
                b.u32(proto::DEFAULT_FILE_PERM);
            })
            .await?;
        let handle = read_handle(&body)?;
        self.request(proto::CLOSE, |b| b.str(&handle)).await?;
        Ok(())
    }

    /// 删除目录（仅空目录）
    pub async fn rmdir(&mut self, path: &str) -> Result<(), String> {
        let raw = self.raw_path(path);
        self.request(proto::RMDIR, |b| b.bytes(&raw)).await?;
        // 同 remove：登记保留
        Ok(())
    }

    /// 递归删除目录（先删内容再删目录本身，支持非空目录）
    pub async fn remove_recursive(&mut self, remote: &str) -> Result<(), String> {
        self.remove_recursive_boxed(remote).await
    }

    fn remove_recursive_boxed<'a>(
        &'a mut self,
        remote: &'a str,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            let entries = self.list_dir(remote).await?;
            for (name, attrs) in entries {
                let child = format!("{}/{}", remote.trim_end_matches('/'), name);
                if attrs.is_dir {
                    self.remove_recursive_boxed(&child).await?;
                } else {
                    self.remove(&child).await?;
                }
            }
            self.rmdir(remote).await?;
            Ok(())
        })
    }

    /// 重命名/移动
    pub async fn rename(&mut self, old: &str, new: &str) -> Result<(), String> {
        let old_raw = self.raw_path(old);
        let new_raw = self.raw_path(new);
        self.request(proto::RENAME, |b| {
            b.bytes(&old_raw);
            b.bytes(&new_raw);
        })
        .await?;
        self.register_path(new, new_raw);
        // 旧路径登记保留（陈旧无害，list_dir 会刷新；与 remove 同理）
        Ok(())
    }

    /// v0.44.0 覆盖式重命名（SFTP↔SFTP 中转收尾：暂存名 → 正式名）。
    /// 优先 `posix-rename@openssh.com` 扩展——目标已存在时原子覆盖（OpenSSH 系均支持，
    /// 普通 RENAME 在 OpenSSH 上遇已存在目标会报 FAILURE）；服务器不支持该扩展
    /// （STATUS OP_UNSUPPORTED）时回退「删目标 + 普通 RENAME」（覆盖语义已由调用方
    /// 确认，非原子但等效）。
    ///
    /// FAILURE 不回退（v0.50 评审修正）：此前 FAILURE 也走「删目标 + 改名」，
    /// 但 FAILURE 同样是 EXDEV（源/目标跨挂载点）、权限等真实错误的回复——
    /// 先删掉目标再 rename 失败 = 目标内容被毁、操作失败、无补偿。真正遇到
    /// 「未知扩展名回 FAILURE 而非 OP_UNSUPPORTED」的服务器时，这里会以清晰
    /// 错误失败（可恢复、可见），比静默毁掉目标安全；届时再按服务器做能力
    /// 探测选路径，而不是破坏性回退。
    pub async fn rename_over(&mut self, old: &str, new: &str) -> Result<(), String> {
        let old_raw = self.raw_path(old);
        let new_raw = self.raw_path(new);
        let id = self.next_id();
        let mut b = Buf::new();
        b.u8(proto::EXTENDED);
        b.u32(id);
        b.str("posix-rename@openssh.com");
        b.bytes(&old_raw);
        b.bytes(&new_raw);
        self.send_packet(&b.finalize()).await?;
        let (ty, body) = self.receive_packet().await?;
        if ty == proto::STATUS {
            let mut r = proto::Reader::new(&body);
            let code = r.u32()?;
            if code == 0 {
                self.register_path(new, new_raw);
                // 旧路径登记保留（同 rename）
                return Ok(());
            }
            if code == proto::err::OP_UNSUPPORTED {
                // 回退：删目标再普通改名（目标不存在时顺序无损）
                let _ = self.remove(new).await;
                let r = self.rename(old, new).await;
                return r;
            }
            let msg = proto::parse_status(&body)?.unwrap_or_default();
            if code == proto::err::FAILURE {
                return Err(format!(
                    "{msg}（posix-rename 失败；若服务器不支持该扩展，请反馈此错误提示）"
                ));
            }
            return Err(msg);
        }
        Err("rename 意外回复".into())
    }

    /// 断开
    pub async fn close(&mut self) {
        let _ = self.channel.eof().await;
    }
}

fn read_handle(body: &[u8]) -> Result<String, String> {
    let mut r = proto::Reader::new(body);
    r.str()
}

/// 远端磁盘满/配额超限的文本识别（跨服务器通用的一级判定；OpenSSH 的 ENOSPC
/// 归入 FAILURE 且部分版本不带文本，漏报由 statvfs@openssh.com 二级判定兜底）。
fn disk_full_by_text(msg: &str) -> bool {
    let l = msg.to_lowercase();
    [
        "no space left",
        "disk full",
        "disk quota",
        "quota exceeded",
        "out of space",
        "space left on",
        "空间不足",
        "磁盘满",
    ]
    .iter()
    .any(|p| l.contains(p))
}

/// 密钥候选：指定路径优先，随后按 .ssh 常规方案探测常见私钥
fn key_candidates(specified: &str) -> Vec<String> {
    let home = dirs::home_dir().unwrap_or_default();
    let common = ["id_ed25519", "id_rsa", "id_ecdsa", "id_ed25519_sk"];
    let mut out = Vec::new();
    if !specified.is_empty() {
        out.push(expand_home(specified));
    }
    for name in common {
        let p = home.join(".ssh").join(name).to_string_lossy().to_string();
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

fn expand_home(path: &str) -> String {
    if path == "~" {
        dirs::home_dir()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string()
    } else if let Some(rest) = path.strip_prefix("~/") {
        dirs::home_dir()
            .map(|h| h.join(rest).to_string_lossy().to_string())
            .unwrap_or_else(|| path.to_string())
    } else {
        path.to_string()
    }
}

/// 加载 OpenSSH 私钥（自动探测常见路径）
fn load_key(
    path: &str,
    passphrase: Option<&str>,
) -> Result<Arc<russh::keys::key::KeyPair>, String> {
    let expanded = expand_home(path);
    let p = Path::new(&expanded);
    if !p.exists() {
        return Err(format!("私钥不存在：{expanded}"));
    }
    let bytes = std::fs::read(p).map_err(|e| format!("读取私钥失败：{e}"))?;
    let text = String::from_utf8_lossy(&bytes);
    russh::keys::decode_secret_key(&text, passphrase)
        .map(Arc::new)
        .map_err(|e| format!("解析私钥失败（如需口令请填写 passphrase）：{e}"))
}

/// 已交付字节的覆盖区间集合（半开 [start,end)，有序不重叠）。
/// download_pipe 用它对账流式读取：短读重发与窗口内既有请求范围重叠时，
/// 重叠段（同一批字节）在交付前被裁掉，收尾用区间并集校验 [0,total) 全覆盖——
/// 字节计数在重叠存在时不可信，覆盖关系才等价于「文件完整」。
#[derive(Default)]
struct ByteCoverage {
    ranges: Vec<(u64, u64)>,
}

impl ByteCoverage {
    fn new() -> Self {
        Self::default()
    }

    /// [start,end) 中尚未覆盖的子区间（有序）
    fn missing(&self, start: u64, end: u64) -> Vec<(u64, u64)> {
        if start >= end {
            return Vec::new();
        }
        let mut out = Vec::new();
        let mut cur = start;
        for (s, e) in &self.ranges {
            if *e <= cur {
                continue; // 区间整体在 cur 之前
            }
            if *s >= end {
                break; // 区间整体在目标之后（ranges 有序）
            }
            if *s > cur {
                out.push((cur, (*s).min(end)));
            }
            cur = cur.max(*e);
            if cur >= end {
                break;
            }
        }
        if cur < end {
            out.push((cur, end));
        }
        out
    }

    /// 插入并合并相交/相邻区间（保持有序不重叠）。区间数量与窗口×短读重发同阶，
    /// 直接收集合并即可。
    fn insert(&mut self, start: u64, end: u64) {
        if start >= end {
            return;
        }
        let (mut lo, mut hi) = (start, end);
        let mut kept: Vec<(u64, u64)> = Vec::with_capacity(self.ranges.len());
        for (s, e) in self.ranges.drain(..) {
            if e < lo || s > hi {
                kept.push((s, e));
            } else {
                lo = lo.min(s);
                hi = hi.max(e);
            }
        }
        kept.push((lo, hi));
        kept.sort_unstable();
        self.ranges = kept;
    }

    fn covered_len(&self) -> u64 {
        self.ranges.iter().map(|(s, e)| e - s).sum()
    }
}

#[cfg(test)]
mod tests {
    use super::disk_full_by_text;

    /// 磁盘满文本判定：OpenSSH/常见服务器中英文表述 + 负例（普通失败不误报）
    #[test]
    fn disk_full_text_match() {
        assert!(disk_full_by_text("write failed: No space left on device"));
        assert!(disk_full_by_text(
            "FAILURE
No space left on device"
        ));
        assert!(disk_full_by_text("Disk quota exceeded"));
        assert!(disk_full_by_text("quota exceeded: /data"));
        assert!(disk_full_by_text("write error: The device is out of space"));
        assert!(disk_full_by_text("目标磁盘空间不足"));
        assert!(!disk_full_by_text("操作失败"));
        assert!(!disk_full_by_text("Permission denied"));
        assert!(!disk_full_by_text(""));
    }

    /// GB18030（GBK 超集）解码中文文件名；合法 UTF-8 原样直通
    #[test]
    fn decode_remote_name_gbk_and_utf8() {
        let (gbk, _, had_err) = encoding_rs::GB18030.encode("中文测试.txt");
        assert!(!had_err);
        assert_eq!(super::decode_remote_name(&gbk), "中文测试.txt");
        assert_eq!(super::decode_remote_name("ascii.bin".as_bytes()), "ascii.bin");
        // UTF-8 中文不得被 GB18030 二次解码（合法 UTF-8 走直通分支）
        assert_eq!(super::decode_remote_name("目录".as_bytes()), "目录");
    }

    /// raw 路径解析：全路径命中 / 父命中拼子名 / 整链未命中回退 UTF-8 / 根
    #[test]
    fn resolve_raw_registry_fallbacks() {
        let mut map = std::collections::HashMap::new();
        let gbk: Vec<u8> = {
            let (e, _, _) = encoding_rs::GB18030.encode("中文目录");
            e.into_owned()
        };
        map.insert("/home/中文目录".to_string(), {
            let mut p = b"/home".to_vec();
            p.push(b'/');
            p.extend_from_slice(&gbk);
            p
        });
        // 全路径命中
        assert_eq!(
            super::resolve_raw(&map, "/home/中文目录"),
            map["/home/中文目录"]
        );
        // 父命中：子名（新建的 UTF-8 名）拼在父原始字节后
        assert_eq!(
            super::resolve_raw(&map, "/home/中文目录/new.txt"),
            {
                let mut p = map["/home/中文目录"].clone();
                p.push(b'/');
                p.extend_from_slice(b"new.txt");
                p
            }
        );
        // 整链未命中：UTF-8 回退
        assert_eq!(
            super::resolve_raw(&map, "/home/plain/x.txt"),
            "/home/plain/x.txt".as_bytes()
        );
        // 根
        assert_eq!(super::resolve_raw(&map, "/"), b"/");
    }

    /// ByteCoverage：missing 计算缺口、insert 合并相邻/相交、covered_len 汇总。
    /// 对应 download_pipe 的短读重叠去重与收尾全覆盖校验。
    #[test]
    fn byte_coverage_clip_merge_and_total() {
        let mut c = super::ByteCoverage::new();
        assert_eq!(c.missing(0, 100), vec![(0, 100)]);
        c.insert(0, 64);
        // 请求 [0,128) 但已覆盖 [0,64)：只补 [64,128)
        assert_eq!(c.missing(0, 128), vec![(64, 128)]);
        c.insert(0, 128);
        assert!(c.missing(0, 128).is_empty());
        assert_eq!(c.covered_len(), 128);
        // 与既有区间相交/相邻的插入合并为一段
        c.insert(100, 200);
        assert_eq!(c.ranges, vec![(0, 200)]);
        c.insert(300, 400);
        assert_eq!(c.ranges, vec![(0, 200), (300, 400)]);
        assert_eq!(c.covered_len(), 300);
        // 乱序插入桥接两段
        c.insert(150, 350);
        assert_eq!(c.ranges, vec![(0, 400)]);
        // 空区间忽略
        c.insert(500, 500);
        assert_eq!(c.ranges, vec![(0, 400)]);
    }
}
