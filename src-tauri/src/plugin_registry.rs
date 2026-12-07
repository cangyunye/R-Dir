//! 插件注册表与更新检查（特性：插件发布后的更新模块）。
//!
//! 官方仓库 main 分支维护 `plugin-registry.json`（raw.githubusercontent.com 拉取——
//! 无 API 限额、无 Release 资产管理；theme-packs 教训：`releases/latest` 被应用内
//! 检查更新与 NFS 在线安装两处依赖，注册表不可占用它）。条目声明插件
//! id / 名称 / repo / 安装通道（kind）；当前唯一通道 = "nfs"（伴生进程 sidecar，
//! 复用 nfs_plugin 的在线安装/校验链）。新外置插件形态出现时扩展 kind，清单即市场。
//!
//! 拉取失败（离线/限流）降级为内置条目（仅 NFS）——检查功能不因网络瘫痪，
//! 已安装插件的「在线获取/导入」按钮也不依赖本模块。

use serde::{Deserialize, Serialize};

/// 注册表清单地址：官方仓库 main 分支固定路径（随代码评审变更，可回溯）
const REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/cangyunye/R-Dir/main/plugin-registry.json";

/// 注册表条目
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistryEntry {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// GitHub 仓库（owner/name），Release 资产按 nfs_plugin 资产命名约定发布
    pub repo: String,
    /// 安装通道：当前仅 "nfs"（伴生进程 sidecar）
    pub kind: String,
}

#[derive(Debug, Deserialize)]
struct RegistryFile {
    #[serde(default)]
    plugins: Vec<RegistryEntry>,
}

/// 内置兜底条目：清单拉取失败时保证 NFS 插件的检查/安装入口仍在
fn default_entries() -> Vec<RegistryEntry> {
    vec![RegistryEntry {
        id: "nfs".into(),
        name: "NFS 网络磁盘".into(),
        description: "连接 NFS 服务器浏览网络共享（伴生进程插件）".into(),
        repo: "cangyunye/R-Dir".into(),
        kind: "nfs".into(),
    }]
}

/// 拉取注册表清单；任何失败降级为内置条目（网络问题不瘫痪检查入口）
fn fetch_registry_blocking() -> Vec<RegistryEntry> {
    let result = (|| -> Result<Vec<RegistryEntry>, String> {
        let agent = crate::nfs_plugin::http_agent();
        let mut buf = Vec::new();
        use std::io::Read;
        agent
            .get(REGISTRY_URL)
            .set("User-Agent", crate::nfs_plugin::USER_AGENT)
            .timeout(crate::nfs_plugin::HTTP_TIMEOUT_JSON)
            .call()
            .map_err(crate::nfs_plugin::net_err_hint)?
            .into_reader()
            .read_to_end(&mut buf)
            .map_err(|e| format!("下载插件注册表中断：{e}"))?;
        let file: RegistryFile =
            serde_json::from_slice(&buf).map_err(|e| format!("解析插件注册表失败：{e}"))?;
        if file.plugins.is_empty() {
            return Err("注册表为空".into());
        }
        Ok(file.plugins)
    })();
    result.unwrap_or_else(|_| default_entries())
}

/// 单插件更新状态（plugins_check_updates 命令返回，前端徽标数据源）
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginUpdateStatus {
    pub id: String,
    pub name: String,
    pub description: String,
    /// 安装通道（前端据此接「安装/更新」动作；未知通道只展示不可按）
    pub kind: String,
    /// 已安装（install.json 有效）
    pub installed: bool,
    /// 本地已装版本
    pub current: Option<String>,
    /// 远端最新版本（Release 检索失败时为 None）
    pub latest: Option<String>,
    /// latest > current
    pub has_update: bool,
    /// latest 满足宿主最低版本要求（false = 需先升级 R-Dir 本体）
    pub host_ok: bool,
    /// 平台资产缺失等非致命问题（该平台无官方构建等），前端展示用
    pub note: Option<String>,
}

/// 对单个条目查最新 Release 的平台清单版本（不下载包本体）
fn check_entry(config_dir: &std::path::Path, entry: &RegistryEntry) -> PluginUpdateStatus {
    let mut st = PluginUpdateStatus {
        id: entry.id.clone(),
        name: entry.name.clone(),
        description: entry.description.clone(),
        kind: entry.kind.clone(),
        installed: false,
        current: None,
        latest: None,
        has_update: false,
        host_ok: true,
        note: None,
    };

    // 本地安装态：当前仅 nfs 通道有安装形态
    if entry.kind == "nfs" && entry.id == "nfs" {
        let dir = config_dir.join("plugins").join(crate::nfs_plugin::DIR_NAME);
        if let Some(info) = crate::nfs_plugin::installed_info_in(&dir) {
            st.installed = true;
            st.current = Some(info.version.clone());
        }
    }

    // 远端最新版本：repo releases/latest → 平台 manifest
    let target = crate::nfs_plugin::current_target();
    let api = format!(
        "https://api.github.com/repos/{}/releases/latest",
        entry.repo
    );
    let agent = crate::nfs_plugin::http_agent();
    let release: serde_json::Value =
        match crate::nfs_plugin::http_get_json(&agent, &api, "最新版本信息") {
            Ok(v) => v,
            Err(e) => {
                st.note = Some(format!("检查失败：{e}"));
                return st;
            }
        };
    let manifest_asset = format!("rdir-{id}-manifest-{target}.json", id = entry.id);
    let assets = release.get("assets").and_then(|v| v.as_array());
    let manifest_url = assets.and_then(|a| {
        a.iter()
            .find(|a| a.get("name").and_then(|n| n.as_str()) == Some(manifest_asset.as_str()))
            .and_then(|a| {
                a.get("browser_download_url")
                    .and_then(|u| u.as_str())
                    .map(|s| s.to_string())
            })
    });
    let Some(manifest_url) = manifest_url else {
        st.note = Some(format!(
            "最新版本未提供 {target} 平台的安装包（该平台无官方构建）"
        ));
        return st;
    };
    let manifest: crate::nfs_plugin::ReleaseManifest =
        match crate::nfs_plugin::http_get_json(&agent, &manifest_url, "校验清单") {
            Ok(m) => m,
            Err(e) => {
                st.note = Some(format!("检查失败：{e}"));
                return st;
            }
        };
    st.latest = Some(manifest.version.clone());
    // 宿主最低版本：min_host_version ≤ 当前版本才可安装
    if !manifest.min_host_version.is_empty() {
        let cur = env!("CARGO_PKG_VERSION");
        st.host_ok = !crate::nfs_plugin::version_lt(cur, &manifest.min_host_version);
    }
    if let (Some(cur), true) = (&st.current, st.host_ok) {
        st.has_update = crate::nfs_plugin::version_lt(cur, &manifest.version);
    }
    st
}

/// 检查全部注册表插件的更新状态（UI「检查更新」按钮数据源）。
/// 逐条串行（条目少；未认证 releases/latest 限流 60 次/小时，不做并发轰炸）。
pub fn check_updates_in(config_dir: &std::path::Path) -> Result<Vec<PluginUpdateStatus>, String> {
    let entries = fetch_registry_blocking();
    Ok(entries.iter().map(|e| check_entry(config_dir, e)).collect())
}

// ==================== Tauri 命令 ====================

/// 插件更新检查（设置 → 插件「检查更新」）
#[tauri::command]
pub async fn plugins_check_updates(
    app: tauri::AppHandle,
) -> Result<Vec<PluginUpdateStatus>, String> {
    let config_dir = crate::paths::config_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || check_updates_in(&config_dir))
        .await
        .map_err(|e| format!("REGISTRY_ERR|{e}"))?
}

// ==================== 测试 ====================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_entry_has_nfs_channel() {
        let v = default_entries();
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].id, "nfs");
        assert_eq!(v[0].kind, "nfs");
        assert!(!v[0].repo.is_empty());
    }

    #[test]
    fn registry_file_parses() {
        let json = r#"{"version":1,"plugins":[{"id":"nfs","name":"NFS 网络磁盘","repo":"cangyunye/R-Dir","kind":"nfs","description":"d"}]}"#;
        let f: RegistryFile = serde_json::from_str(json).unwrap();
        assert_eq!(f.plugins.len(), 1);
        assert_eq!(f.plugins[0].repo, "cangyunye/R-Dir");
        assert_eq!(f.plugins[0].kind, "nfs");
    }

    #[test]
    fn registry_missing_fields_defaults() {
        let json = r#"{"plugins":[{"id":"x","name":"X","repo":"o/r","kind":"nfs"}]}"#;
        let f: RegistryFile = serde_json::from_str(json).unwrap();
        assert_eq!(f.plugins[0].description, "");
    }

    #[test]
    fn registry_rejects_unknown_shape() {
        assert!(serde_json::from_str::<RegistryFile>(
            r#"`"`).is_err());
        assert!(serde_json::from_str::<RegistryFile>(r#"[]"#
        )
        .is_err());
    }
}
