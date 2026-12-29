import { Link2, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/LanguageProvider";
import type { SftpConnectPrompt } from "@/lib/types";

/**
 * 会话恢复/重开标签的 SFTP 窗格中央提示：不自动连接，由用户确认「连接」；
 * 连接失败后按钮变为「重新连接」并展示原因；「取消并关闭」直接关闭该窗格/标签。
 */
export function SftpConnectPromptView({
  prompt,
  loading,
  onConnect,
  onDismiss,
}: {
  prompt: SftpConnectPrompt;
  loading: boolean;
  onConnect: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  const failed = !!prompt.error;
  const server = prompt.serverId || t("远程服务器");
  return (
    <div
      data-sftp-connect-prompt=""
      className="flex min-h-0 flex-1 items-center justify-center p-4"
    >
      <div className="w-full max-w-sm rounded-lg border bg-background p-4 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-medium">
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : failed ? (
            <RefreshCw className="h-4 w-4 text-destructive" />
          ) : (
            <Link2 className="h-4 w-4 text-muted-foreground" />
          )}
          <span>
            {loading
              ? t("正在连接…")
              : failed
                ? t("SFTP 连接失败")
                : t("连接 SFTP 服务器")}
          </span>
        </div>
        <p className="mt-2 break-all text-xs leading-relaxed text-muted-foreground">
          {loading
            ? t("正在连接「{server}」…", { server })
            : failed
              ? t("无法连接「{server}」，是否重新连接？", { server })
              : t("是否连接「{server}」并打开此远程目录？", { server })}
        </p>
        {failed && (
          <p
            role="alert"
            className="mt-2 max-h-24 overflow-auto break-all rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs text-destructive"
          >
            {prompt.error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onDismiss}>
            {t("取消并关闭")}
          </Button>
          <Button size="sm" onClick={onConnect} disabled={loading}>
            {loading && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
            {failed ? t("重新连接") : t("连接")}
          </Button>
        </div>
      </div>
    </div>
  );
}
