import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FolderCog, FolderOpen, KeyRound, Loader2, Lock, Server, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { getHomeDir, sftpCancelConnect, sftpConnect } from "@/lib/api";
import { dialogOpen } from "@/lib/fileDialog";
import { isCancelledError } from "@/lib/i18n";
import type { MasterKeyStatus, SftpServerConfig, SftpServerView } from "@/lib/types";
import { useT } from "@/lib/LanguageProvider";

/** 连接对话框的预填信息（来自地址栏 sftp:// 或侧边栏；编辑模式带完整字段） */
export interface SftpConnectInitial {
  id?: string;
  host?: string;
  port?: number;
  user?: string;
  name?: string;
  /** 默认远程目录（编辑回填） */
  root?: string;
  group?: string;
  /** "password" | "publicKey"（编辑回填；缺省视为密码） */
  auth?: "password" | "publicKey";
  /** 私钥路径（编辑回填；路径非凭据可明文展示，密码/口令不回填） */
  keyPath?: string;
}

/**
 * SFTP 连接对话框（v0.2）
 * - 认证：密码（可记住并加密保存）或 OpenSSH 私钥（可留空自动探测 ~/.ssh）
 * - 服务器可归组（分组名可选）
 * - 保存/解密密码需要 master-key：未设置或未输入时调 onNeedMasterKey
 *   （由 App 层弹出主密钥框；设置成功后自动重试连接）
 * - v0.31「保存」：只写清单不连接、不导航（改分组/改名等整理场景）
 * - v0.46 覆盖确认：身份即 user@host:port，提交撞到已有条目（且非编辑当前
 *   这台）时先经 confirmOverwrite 确认，取消则不动清单
 * - 连接可取消：握手期间「取消」/ 关闭 / 点遮罩照常可用，关框即刻生效（不等后端），
 *   在途建连由后端掐断；迟到的结果一律作废，不回写已关闭的框
 */
export function ConnectDialog({
  open,
  initial,
  masterKey,
  onNeedMasterKey,
  onSaveOnly,
  onClose,
  onConnected,
  servers,
  confirmOverwrite,
}: {
  open: boolean;
  initial?: SftpConnectInitial | null;
  /** master-key 状态（configured/active） */
  masterKey: MasterKeyStatus;
  /** 需要主密钥（连接解密或保存密码时）→ App 弹出主密钥框 */
  onNeedMasterKey: (config: SftpServerConfig) => void;
  /** v0.31 仅保存（不连接不导航）；缺省不显示「保存」按钮 */
  onSaveOnly?: (config: SftpServerConfig) => Promise<void>;
  onClose: () => void;
  onConnected: (server: SftpServerConfig, view: SftpServerView) => void;
  /** 当前服务器清单（撞名检查用） */
  servers?: SftpServerView[];
  /** 提交将覆盖已有服务器配置时弹确认（返回 false = 取消提交）；缺省不检查 */
  confirmOverwrite?: (existing: SftpServerView) => Promise<boolean>;
}) {
  const [host, setHost] = useState("");
  const [port, setPort] = useState(22);
  const [user, setUser] = useState("");
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [root, setRoot] = useState("");
  const [authMode, setAuthMode] = useState<"Password" | "PublicKey">("Password");
  const [password, setPassword] = useState("");
  const [savePassword, setSavePassword] = useState(true);
  const [keyPath, setKeyPath] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [savePassphrase, setSavePassphrase] = useState(false);
  const [loading, setLoading] = useState(false);
  /** loading 期间是否正处「连接在途」（可取消）；否则是仅保存等不可取消的短操作 */
  const [connecting, setConnecting] = useState(false);
  /** 连接尝试序号：取消/关框即自增，在途 promise 落定后据此判定已作废（迟到结果不回写） */
  const attemptRef = useRef(0);
  /** 在途连接的 requestId（取消时交给后端掐断） */
  const inflightRef = useRef<string | null>(null);
  const [error, setError] = useState("");
  /** 分组候选下拉（v0.52 datalist 原生白气泡不合主题，改主题化 combobox）：
   *  open=候选展开、hi=键盘高亮项 */
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupHi, setGroupHi] = useState(0);
  const t = useT();

  /** 现有分组名候选（去重、排除空=默认组、保持清单首现序，排除当前输入） */
  const groupCandidates = useMemo(
    () =>
      [...new Set((servers ?? []).map((s) => s.group).filter(Boolean))].filter(
        (g) => g !== group.trim(),
      ),
    [servers, group],
  );

  /** 掐断在途连接：作废其结果并通知后端中断握手，表单回到空闲。不必等后端，即刻生效 */
  const cancelInflight = useCallback(() => {
    const requestId = inflightRef.current;
    if (!requestId) return;
    inflightRef.current = null;
    attemptRef.current += 1;
    setLoading(false);
    setConnecting(false);
    void sftpCancelConnect(requestId).catch(() => {});
  }, []);

  /** 关框：在途连接一并放弃。对话框自己的关闭入口（取消/关闭/遮罩）都走这里；
   * 外部直接置 open=false 的路径由下方 effect 兜底 */
  const close = useCallback(() => {
    cancelInflight();
    onClose();
  }, [cancelInflight, onClose]);

  useEffect(() => {
    // 外部关框、或框开着却被重新预填另一台：在途连接一律作废
    cancelInflight();
    if (open) {
      setHost(initial?.host ?? "");
      setPort(initial?.port ?? 22);
      setUser(initial?.user ?? "");
      setName(initial?.name ?? "");
      setRoot(initial?.root ?? "");
      setGroup(initial?.group ?? "");
      setKeyPath(initial?.keyPath ?? "");
      setPassword("");
      setPassphrase("");
      setAuthMode(initial?.auth === "publicKey" ? "PublicKey" : "Password");
      setError("");
      setLoading(false);
      setConnecting(false);
    }
  }, [open, initial, cancelInflight]);

  /** 浏览选择私钥文件：对话框默认落 ~/.ssh（主目录不可得时交给系统对话框自行定位） */
  const browseKey = useCallback(async () => {
    let home = "";
    try {
      home = await getHomeDir();
    } catch {
      /* 取不到主目录则不带 defaultPath */
    }
    const base = home.replace(/[\\/]+$/, "");
    const sep = base.includes("\\") ? "\\" : "/";
    const picked = await dialogOpen({
      title: t("选择私钥文件"),
      multiple: false,
      defaultPath: base ? `${base}${sep}.ssh` : undefined,
    });
    if (typeof picked === "string" && picked) setKeyPath(picked);
  }, [t]);

  const buildConfig = useCallback((): SftpServerConfig | null => {
    if (!host.trim() || !user.trim()) {
      setError(t("主机与用户名必填"));
      return null;
    }
    return {
      id: `${user.trim()}@${host.trim()}:${port || 22}`,
      name: name.trim() || `${user.trim()}@${host.trim()}:${port || 22}`,
      host: host.trim(),
      port: port || 22,
      user: user.trim(),
      root: root.trim() || null,
      group: group.trim(),
      auth: authMode === "Password" ? "password" : "publicKey",
      ...(authMode === "Password"
        ? { password, savePassword }
        : {
            keyPath: keyPath.trim(),
            passphrase: passphrase || undefined,
            savePassphrase,
          }),
    };
  }, [host, port, user, name, group, root, authMode, password, savePassword, keyPath, passphrase, savePassphrase]);

  /** 覆盖检查：派生 id（user@host:port）命中已有条目且非编辑当前这台时，
   *  经 confirmOverwrite 确认；返回 false = 用户取消，提交中止 */
  const checkOverwrite = useCallback(
    async (cfg: SftpServerConfig): Promise<boolean> => {
      if (!servers || !confirmOverwrite) return true;
      const existing = servers.find((s) => s.id === cfg.id && s.id !== initial?.id);
      if (!existing) return true;
      return confirmOverwrite(existing);
    },
    [servers, confirmOverwrite, initial],
  );

  const submit = useCallback(
    async (config?: SftpServerConfig) => {
      const cfg = config ?? buildConfig();
      if (!cfg) return;
      if (inflightRef.current) return; // 已有连接在途（如密码框回车）：不重复发起
      if (!(await checkOverwrite(cfg))) return;
      const attempt = ++attemptRef.current;
      const requestId = `sftp-conn-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      inflightRef.current = requestId;
      setLoading(true);
      setConnecting(true);
      setError("");
      try {
        const view = await sftpConnect(cfg, { requestId });
        // 已取消（关框时序号自增）：迟到的成功作废，不导航
        if (attempt !== attemptRef.current) return;
        inflightRef.current = null;
        onConnected(cfg, view);
        onClose();
      } catch (e) {
        if (attempt !== attemptRef.current) return; // 已取消：迟到/取消的错误不展示
        const msg = String(e);
        if (isCancelledError(msg)) {
          setError(""); // 后端判定被取消：静默收尾，不当作错误
        } else if (msg.includes("NEED_MASTER_KEY")) {
          setError(t("需要设置/输入主密钥以解密保存的密码"));
          onNeedMasterKey(cfg);
        } else {
          setError(msg);
        }
      } finally {
        // 仅未作废的尝试回写状态（已取消的框可能已重新打开，别把新一轮的 loading 清掉）
        if (attempt === attemptRef.current) {
          inflightRef.current = null;
          setLoading(false);
          setConnecting(false);
        }
      }
    },
    [buildConfig, checkOverwrite, onConnected, onClose, onNeedMasterKey, t],
  );

  /** v0.31 仅保存：写清单后关闭，不发起连接、不切换目录 */
  const saveOnly = useCallback(async () => {
    if (!onSaveOnly) return;
    const cfg = buildConfig();
    if (!cfg) return;
    if (!(await checkOverwrite(cfg))) return;
    setLoading(true);
    setError("");
    try {
      await onSaveOnly(cfg);
      onClose();
    } catch (e) {
      setError(String(e));
      setLoading(false);
    }
  }, [buildConfig, checkOverwrite, onSaveOnly, onClose]);

  if (!open) return null;

  /** 仅保存等不可取消的短操作进行中：整框锁定（与旧行为一致）；连接在途时关闭类控件保持可用 */
  const locked = loading && !connecting;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !locked) close();
      }}
    >
      <div className="w-[460px] max-w-[94vw] rounded-lg border bg-background shadow-xl">
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Server className="h-4 w-4 text-muted-foreground" />
            {t("SFTP 连接")}
          </div>          <button
            onClick={close}
            disabled={locked}
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 px-4 py-4">
          <label className="col-span-2 grid grid-cols-[70px_1fr] items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("显示名")}</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("可选，默认 user@host")} />
          </label>
          <div className="col-span-2 grid grid-cols-[70px_1fr] items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("分组")}</span>
            <div className="relative">
              <Input
                value={group}
                onChange={(e) => {
                  setGroup(e.target.value);
                  setGroupHi(0);
                }}
                onFocus={() => setGroupOpen(true)}
                onBlur={() => window.setTimeout(() => setGroupOpen(false), 120)}
                placeholder={t("可选，用于侧边栏分组管理")}
                className="pr-7"
                onKeyDown={(e) => {
                  if (!groupOpen || groupCandidates.length === 0) return;
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setGroupHi((i) => (i + 1) % groupCandidates.length);
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setGroupHi((i) => (i - 1 + groupCandidates.length) % groupCandidates.length);
                  } else if (e.key === "Enter") {
                    // 表单里 Enter 未绑定提交（密码框才有），候选高亮时优先选中
                    e.preventDefault();
                    const g = groupCandidates[groupHi];
                    if (g) setGroup(g);
                    setGroupOpen(false);
                  } else if (e.key === "Escape") {
                    setGroupOpen(false);
                  }
                }}
              />
              {/* 主题化候选下拉（对齐地址栏补全：bg-popover + shadow-elevate +
                  bg-accent 高亮；↓↑ 选择 / Enter 选中 / Esc 关闭 / 点击外收口）。
                  datalist 原生下拉是白色气泡，暗色主题下突兀。 */}
              {groupOpen && groupCandidates.length > 0 && (
                <div
                  className="absolute left-0 right-0 top-full z-50 mt-1 max-h-40 overflow-y-auto rounded-md border bg-popover p-1 shadow-elevate"
                  role="listbox"
                >
                  {groupCandidates.map((g, i) => (
                    <button
                      key={g}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault(); // 抢在输入框 blur 之前落值
                        setGroup(g);
                        setGroupOpen(false);
                      }}
                      onMouseEnter={() => setGroupHi(i)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs",
                        i === groupHi ? "bg-accent text-accent-foreground" : "text-foreground",
                      )}
                    >
                      <span className="truncate">{g}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <label className="grid grid-cols-[70px_1fr] items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("主机")}</span>
            <Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="127.0.0.1" />
          </label>
          <label className="grid grid-cols-[48px_1fr] items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("端口")}</span>
            <Input
              type="number"
              value={port}
              onChange={(e) => setPort(Number(e.target.value) || 22)}
            />
          </label>
          <label className="col-span-2 grid grid-cols-[70px_1fr] items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("用户名")}</span>
            <Input value={user} onChange={(e) => setUser(e.target.value)} placeholder={t("登录用户")} />
          </label>
          <label className="col-span-2 grid grid-cols-[70px_1fr] items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("根目录")}</span>
            <Input value={root} onChange={(e) => setRoot(e.target.value)} placeholder={t("可选，默认远程家目录")} />
          </label>

          {/* 认证方式切换 */}
          <div className="col-span-2 mt-1 flex gap-1">
            <Button
              type="button"
              variant={authMode === "Password" ? "secondary" : "ghost"}
              size="sm"
              className="flex-1 text-xs"
              onClick={() => setAuthMode("Password")}
            >
              <Lock className="mr-1 h-3 w-3" /> {t("密码")}
            </Button>
            <Button
              type="button"
              variant={authMode === "PublicKey" ? "secondary" : "ghost"}
              size="sm"
              className="flex-1 text-xs"
              onClick={() => setAuthMode("PublicKey")}
            >
              <KeyRound className="mr-1 h-3 w-3" /> {t("私钥")}
            </Button>
          </div>

          {authMode === "Password" ? (
            <div className="col-span-2 grid gap-2">
              <label className="grid grid-cols-[70px_1fr] items-center gap-2 text-xs">
                <span className="text-muted-foreground">{t("密码")}</span>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void submit()}
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={savePassword}
                  onCheckedChange={(v) => setSavePassword(v === true)}
                />
                {t("记住密码（主密钥加密后保存到配置目录）")}
              </label>
            </div>
          ) : (
            <div className="col-span-2 grid gap-2">
              <div className="grid grid-cols-[70px_1fr_auto] items-center gap-2 text-xs">
                <span className="text-muted-foreground">{t("私钥")}</span>
                <Input
                  value={keyPath}
                  onChange={(e) => setKeyPath(e.target.value)}
                  placeholder={t("留空自动探测 ~/.ssh/id_*")}
                />
                <button
                  onClick={() => void browseKey()}
                  title={t("选择私钥文件")}
                  aria-label={t("选择私钥文件")}
                  className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              </div>
              <label className="grid grid-cols-[70px_1fr] items-center gap-2 text-xs">
                <span className="text-muted-foreground">{t("口令")}</span>
                <Input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder={t("加密私钥口令（可选）")}
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={savePassphrase}
                  onCheckedChange={(v) => setSavePassphrase(v === true)}
                />
                {t("记住口令（主密钥加密后保存到配置目录）")}
              </label>
            </div>
          )}

          {error && (
            <div className="col-span-2 rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs text-destructive">
              {error}
            </div>
          )}

          <div className="col-span-2 mt-1 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <FolderCog className="h-3 w-3" />
              {masterKey.active ? t("主密钥已解锁（本会话）") : masterKey.configured ? t("已设置主密钥") : t("未设置主密钥")}
            </span>
            <div className="flex gap-2">
              {/* 连接在途时即「取消连接」：关框即刻生效，在途握手由后端掐断 */}
              <Button variant="ghost" size="sm" onClick={close} disabled={locked}>
                {t("取消")}
              </Button>
              {onSaveOnly && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void saveOnly()}
                  disabled={loading}
                  title={t("只保存配置，不发起连接")}
                >
                  {t("保存")}
                </Button>
              )}
              <Button size="sm" onClick={() => void submit()} disabled={loading}>
                {connecting && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                {connecting ? t("{phase}中…", { phase: t("连接") }) : t("连接")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
