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
        <div className="flex max-w-full items-center gap-3 text-left">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
            {loading ? (
              <Loader2 className="h-7 w-7 animate-spin" />
            ) : (
              <Server className="h-7 w-7" />
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xl font-semibold leading-tight">{server}</div>
            {remotePath && (
              <div className="mt-0.5 truncate text-xs text-muted-foreground">{remotePath}</div>
            )}
          </div>
        </div>

        <div className="mt-6 text-base font-semibold">
          {loading ? t("正在连接…") : failed ? t("连接失败") : t("会话已恢复")}
        </div>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {loading
            ? t("正在连接「{server}」…", { server })
            : failed
              ? t("无法连接「{server}」，是否重新连接？", { server })
              : t("此标签仅在本地恢复，尚未建立任何网络连接。")}
        </p>
        {failed && (
          <p
            role="alert"
            className="mt-2 max-h-24 max-w-full overflow-auto break-all text-xs leading-relaxed text-destructive"
          >
            {prompt.error}
          </p>
        )}

        <div className="mt-6 flex items-center justify-center gap-3">
          <Button
            variant="outline"
            size="lg"
            className="h-10 w-28 rounded-lg"
            onClick={onDismiss}
          >
            {t("关闭")}
          </Button>
          <Button
            size="lg"
            className="h-10 w-28 rounded-lg"
            onClick={onConnect}
            disabled={loading}
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {failed ? t("重新连接") : t("连接")}
          </Button>
        </div>
      </div>
    </div>
  );
}
