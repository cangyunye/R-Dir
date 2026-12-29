import { Loader2, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/LanguageProvider";
import { parseSftpAuthority } from "@/lib/sftp-path";
import type { SftpConnectPrompt } from "@/lib/types";

/**
 * 会话恢复/重开标签的 SFTP 窗格中央提示：不自动连接，由用户确认「连接」；
 * 无边框居中布局，连接失败后按钮变为「重新连接」并展示原因；「关闭」直接关闭该窗格/标签。
 */
export function SftpConnectPromptView({
  prompt,
  path,
  loading,
  onConnect,
  onDismiss,
}: {
  prompt: SftpConnectPrompt;
  /** 恢复的目标远程路径（作为服务器标题下的副标题） */
  path?: string;
  loading: boolean;
  onConnect: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  const failed = !!prompt.error;
  const server = prompt.serverId || t("远程服务器");
  const remotePath = path ? parseSftpAuthority(path)?.remotePath : null;
  return (
    <div
      data-sftp-connect-prompt=""
      className="flex min-h-0 flex-1 items-center justify-center p-6"
    >
      <div className="flex w-full max-w-md flex-col items-center text-center">
        <div className="flex max-w-full items-center gap-2.5 text-left">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Server className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-base font-semibold leading-tight">{server}</div>
            {remotePath && (
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{remotePath}</div>
            )}
          </div>
        </div>

        <div className="mt-5 text-sm font-semibold">
          {loading ? t("正在连接…") : failed ? t("连接失败") : t("会话已恢复")}
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {loading
            ? t("正在连接「{server}」…", { server })
            : failed
              ? t("无法连接「{server}」，是否重新连接？", { server })
              : t("此标签仅在本地恢复，尚未建立任何网络连接。")}
        </p>
        {failed && (
          <p
            role="alert"
            className="mt-1.5 max-h-24 max-w-full overflow-auto break-all text-[11px] leading-relaxed text-destructive"
          >
            {prompt.error}
          </p>
        )}

        <div className="mt-4 flex items-center justify-center gap-2.5">
          <Button
            variant="outline"
            size="sm"
            className="h-8 w-24 rounded-md text-xs"
            onClick={onDismiss}
          >
            {t("关闭")}
          </Button>
          <Button
            size="sm"
            className="h-8 w-24 rounded-md text-xs"
            onClick={onConnect}
            disabled={loading}
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {failed ? t("重新连接") : t("连接")}
          </Button>
        </div>
      </div>
    </div>
  );
}
