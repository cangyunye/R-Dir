import { useT } from "@/lib/LanguageProvider";
import { STATUS_CLS, type GitRowStatus } from "@/lib/git-status";

/** 详情列表行内的 git 状态字母角标（M 琥珀 / A 绿 / D 红 / R 天蓝 / ? 灰），
 *  放在名字 cell 内 name span 之后；title 为 XY 组合文案（+ rename 原路径原文）。
 *  不用 font-mono：mono 字体（Consolas/Menlo）升部比例高于 UI 字体，等高行框里
 *  字母光学中心上浮 ~2px，与左侧文件名对不齐（dts feat-git_badge-align-altenter-maximize）；
 *  同族字体基线度量一致，天然对齐。 */
export function GitStatusBadge({ status }: { status: GitRowStatus }) {
  const t = useT();
  const tip = status.tipKeys.map((k) => t(k)).join(" · ");
  return (
    <span
      data-git-badge={status.letter}
      className={`w-4 shrink-0 text-center text-[11px] font-semibold ${STATUS_CLS[status.letter] ?? "text-muted-foreground"}`}
      title={status.old_path ? `${tip} · ${status.old_path}` : tip}
    >
      {status.letter}
    </span>
  );
}
