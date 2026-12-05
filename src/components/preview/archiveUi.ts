/** 压缩包查看 UI（浏览窗口 / 预览栏内嵌卡）注入的应用侧能力 */
export interface ArchiveUiActions {
  /** 危险操作确认框（覆盖 / 删除等；Promise<boolean>） */
  onConfirm: (req: { title: string; message: string; confirmLabel: string }) => Promise<boolean>;
  /** 失败信息（App showError 红色浮层） */
  onError: (msg: string) => void;
  /** 成功轻提示（中央气泡） */
  onNotify: (msg: string) => void;
  /** 本地文件多选（浏览窗口「添加文件」用；内嵌卡不提供） */
  onPickFiles: () => Promise<string[] | null>;
  /** 解压 / 编辑后刷新目标目录窗格 */
  onRefreshTarget: () => void;
  /** 解压目标目录（活动窗格当前目录） */
  targetDir: string;
}
