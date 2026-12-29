import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SettingsDialog } from "./SettingsDialog";
import type { OpenerItem } from "@/lib/openerApi";

const zed: OpenerItem = {
  id: "custom:1",
  name: "Zed",
  kind: "custom",
  detected: true,
  exec: "/Applications/Zed.app",
  cli: false,
  extensions: ["json", "yaml"],
};

function setup(over: Partial<Parameters<typeof SettingsDialog>[0]> = {}) {
  const onRemoveOpener = vi.fn();
  const onSetOpenerExtensions = vi.fn();
  const onAddOpener = vi.fn();
  const onThemeModeChange = vi.fn();
  render(
    <SettingsDialog
      open
      onClose={() => {}}
      themeMode="light"
      onThemeModeChange={onThemeModeChange}
      animLevel="elegant"
      onAnimLevelChange={() => {}}
      tagScheme="dots"
      onTagSchemeChange={() => {}}
      onBindingsChanged={() => {}}
      previewEnabled={false}
      onPreviewEnabledChange={() => {}}
      previewWidth={360}
      onPreviewWidthChange={() => {}}
      previewDisplayMode="side"
      onPreviewDisplayModeChange={() => {}}
      previewSheetSearchBudgetMb={50}
      onPreviewSheetSearchBudgetChange={() => {}}
      plugins={[]}
      onTogglePlugin={() => {}}
      uiFontSize={15}
      onUiFontChange={() => {}}
      uiFontFamily="system"
      onUiFontFamilyChange={() => {}}
      fontFamilies={[{ id: "system", label: "系统默认" }]}
      openers={[zed]}
      quickTools={[]}
      editorSuggestions={[]}
      onAddQuickTool={() => {}}
      onAddSuggestedTool={() => {}}
      onRemoveQuickTool={() => {}}
      onMoveQuickTool={() => {}}
      onAddOpener={onAddOpener}
      onRemoveOpener={onRemoveOpener}
      onSetOpenerExtensions={onSetOpenerExtensions}
      remoteTempDir=""
      onRemoteTempDirChange={() => {}}
      onCleanRemoteTemp={async () => {}}
      appName="R-Dir"
      appVersion="0.0.0-test"
      onOpenRepo={() => {}}
      onOpenDocs={() => {}}
      onCheckUpdate={() => {}}
      onOpenFavorites={() => {}}
      onOpenChangelog={() => {}}
      {...over}
    />,
  );
  if (over.active !== false) {
    fireEvent.click(screen.getByRole("button", { name: "打开方式" }));
  }
  return { onRemoveOpener, onSetOpenerExtensions, onAddOpener, onThemeModeChange };
}

describe("SettingsDialog 外观：颜色模式三态", () => {
  it("浅色/深色/跟随系统三段钮，当前模式高亮（aria-pressed）", () => {
    setup({ themeMode: "system" });
    fireEvent.click(screen.getByRole("button", { name: "外观" }));
    expect(screen.getByRole("button", { name: /浅色/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: /跟随系统/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("点「跟随系统」→ onThemeModeChange(\"system\")", () => {
    const { onThemeModeChange } = setup();
    fireEvent.click(screen.getByRole("button", { name: /跟随系统/ }));
    expect(onThemeModeChange).toHaveBeenCalledWith("system");
  });

  it("点「深色」→ onThemeModeChange(\"dark\")", () => {
    const { onThemeModeChange } = setup({ themeMode: "system" });
    fireEvent.click(screen.getByRole("button", { name: /深色/ }));
    expect(onThemeModeChange).toHaveBeenCalledWith("dark");
  });
});

describe("SettingsDialog 外观：表格预览配色（v0.64）", () => {
  it("经典/跟随调色盘两段钮，当前档位高亮（aria-pressed）", () => {
    setup({ sheetPalette: "theme", onSheetPaletteChange: () => {} });
    fireEvent.click(screen.getByRole("button", { name: "外观" }));
    expect(screen.getByTestId("sheet-palette-classic")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("sheet-palette-theme")).toHaveAttribute("aria-pressed", "true");
  });

  it("点「跟随调色盘」→ onSheetPaletteChange(\"theme\")", () => {
    const onSheetPaletteChange = vi.fn();
    setup({ sheetPalette: "classic", onSheetPaletteChange });
    fireEvent.click(screen.getByRole("button", { name: "外观" }));
    fireEvent.click(screen.getByTestId("sheet-palette-theme"));
    expect(onSheetPaletteChange).toHaveBeenCalledWith("theme");
  });

  it("不传 props（既有单测 / mock 的默认夹具）时不渲染该块", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "外观" }));
    expect(screen.queryByTestId("sheet-palette-theme")).toBeNull();
  });
});

describe("SettingsDialog 常用工具：启动参数（v0.31.1）", () => {
  const gitBash = {
    id: "qt:gb",
    name: "Git Bash",
    exec: "C:\\Program Files\\Git\\git-bash.exe",
    args: "",
    detected: true,
  };

  it("每个工具有启动参数输入框，显示已保存值", () => {
    setup({ quickTools: [{ ...gitBash, args: "--cd=$pwd" }] });
    const input = screen.getByTestId("quick-tool-args-qt:gb") as HTMLInputElement;
    expect(input.value).toBe("--cd=$pwd");
  });

  it("修改后回车 → onSetQuickToolArgs(id, 去首尾空白)", () => {
    const onSetQuickToolArgs = vi.fn();
    setup({ quickTools: [gitBash], onSetQuickToolArgs });
    const input = screen.getByTestId("quick-tool-args-qt:gb");
    fireEvent.change(input, { target: { value: "  --cd={dir}  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSetQuickToolArgs).toHaveBeenCalledWith("qt:gb", "--cd={dir}");
  });

  it("值未变化时失焦不提交；改动后失焦提交", () => {
    const onSetQuickToolArgs = vi.fn();
    setup({ quickTools: [{ ...gitBash, args: "-x" }], onSetQuickToolArgs });
    const input = screen.getByTestId("quick-tool-args-qt:gb") as HTMLInputElement;
    fireEvent.blur(input);
    expect(onSetQuickToolArgs).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "changed" } });
    fireEvent.blur(input);
    expect(onSetQuickToolArgs).toHaveBeenCalledWith("qt:gb", "changed");
  });

  it("说明文案列出占位符", () => {
    setup({ quickTools: [gitBash] });
    expect(screen.getByText("$pwd")).toBeInTheDocument();
    expect(screen.getByText("{path}")).toBeInTheDocument();
  });
});

describe("SettingsDialog 外观：主题包（v0.39）", () => {
  const autumn = {
    id: "autumn-gold",
    name: "金秋",
    base: "light" as const,
    tokens: { "--primary": "oklch(0.55 0.14 68)" },
  };

  it("列出已安装包，点击回传 id / 默认项回传 null", () => {
    const onSelectThemePack = vi.fn();
    setup({ themePacks: [autumn], activeThemeId: null, onSelectThemePack });
    fireEvent.click(screen.getByRole("button", { name: /金秋/ }));
    expect(onSelectThemePack).toHaveBeenCalledWith("autumn-gold");
    fireEvent.click(screen.getByText("跟随颜色模式").closest("button")!);
    expect(onSelectThemePack).toHaveBeenCalledWith(null);
  });

  it("选中包时颜色模式三个钮禁用", () => {
    setup({
      themePacks: [autumn],
      activeThemeId: "autumn-gold",
      onSelectThemePack: () => {},
    });
    expect(screen.getByRole("button", { name: "浅色" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "深色" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "跟随系统" })).toBeDisabled();
  });

  it("删除按钮回传包 id", () => {
    const onDeleteThemePack = vi.fn();
    setup({
      themePacks: [autumn],
      activeThemeId: null,
      onSelectThemePack: () => {},
      onDeleteThemePack,
    });
    fireEvent.click(screen.getByTitle("删除主题包"));
    expect(onDeleteThemePack).toHaveBeenCalledWith("autumn-gold");
  });

  it("坏包给出数量提示", () => {
    setup({
      themePacks: [],
      themeErrors: [{ file: "bad.json", message: "解析失败" }],
      onSelectThemePack: () => {},
    });
    expect(screen.getByText("1 个主题包无法读取")).toBeInTheDocument();
  });
});

describe("SettingsDialog 插件分区 NFS 三态（v0.40）", () => {
  const nfsExternal = (installed: boolean) => ({
    id: "nfs",
    name: "NFS 网络文件系统（插件）",
    description: "",
    version: "0.40.0",
    source: "external",
    protocols: ["nfs://"],
    operations: ["list", "read"],
    enabled: true,
    configurable: false,
    installed,
  });

  /** NFS 卡片容器（对话框内多处 role="switch"，必须在卡片内查询） */
  function nfsCard() {
    return screen.getByText("NFS 网络文件系统（插件）").closest("div.rounded-md")!;
  }

  it("external 未安装 → 展示在线获取 / 导入按钮，无启用开关", () => {
    setup({ plugins: [nfsExternal(false)] });
    expect(screen.getByText("在线获取")).toBeInTheDocument();
    expect(screen.getByText("导入 .rdplugin")).toBeInTheDocument();
    expect(screen.getByText("未安装")).toBeInTheDocument();
    expect(nfsCard().querySelector('[role="switch"]')).toBeNull();
  });

  it("external 已安装 → 展示启用开关与卸载入口", () => {
    setup({ plugins: [nfsExternal(true)] });
    expect(nfsCard().querySelector('[role="switch"]')).not.toBeNull();
    expect(screen.getByText("卸载")).toBeInTheDocument();
    expect(screen.queryByText("在线获取")).not.toBeInTheDocument();
  });

  it("点击在线获取 → onFetchNfsPlugin", () => {
    const onFetchNfsPlugin = vi.fn();
    setup({ plugins: [nfsExternal(false)], onFetchNfsPlugin });
    fireEvent.click(screen.getByText("在线获取"));
    expect(onFetchNfsPlugin).toHaveBeenCalledTimes(1);
  });

  it("点击卸载 → onUninstallNfsPlugin", () => {
    const onUninstallNfsPlugin = vi.fn();
    setup({ plugins: [nfsExternal(true)], onUninstallNfsPlugin });
    fireEvent.click(screen.getByText("卸载"));
    expect(onUninstallNfsPlugin).toHaveBeenCalledTimes(1);
  });
});

describe("SettingsDialog 预览展示位置（v0.54）", () => {
  /** 进预览分区再操作（setup 默认落在「打开方式」分区） */
  function setupPreview(over: Partial<Parameters<typeof SettingsDialog>[0]> = {}) {
    const onPreviewDisplayModeChange = vi.fn();
    setup({ onPreviewDisplayModeChange, ...over });
    fireEvent.click(screen.getByRole("button", { name: "预览" }));
    return { onPreviewDisplayModeChange };
  }

  it("侧边/居中两段钮，当前模式高亮（aria-pressed）", () => {
    setupPreview({ previewDisplayMode: "center" });
    expect(screen.getByTestId("preview-mode-side")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("preview-mode-center")).toHaveAttribute("aria-pressed", "true");
  });

  it("点「居中大窗」→ onPreviewDisplayModeChange(\"center\")", () => {
    const { onPreviewDisplayModeChange } = setupPreview();
    fireEvent.click(screen.getByTestId("preview-mode-center"));
    expect(onPreviewDisplayModeChange).toHaveBeenCalledWith("center");
  });

  it("居中模式时宽度滑杆行置灰（pointer-events-none）", () => {
    setupPreview({ previewDisplayMode: "center" });
    expect(screen.getByText("预览栏默认宽度").closest("div")!).toHaveClass("pointer-events-none");
  });

  it("侧边模式时宽度滑杆行可调（不置灰）", () => {
    setupPreview({ previewDisplayMode: "side" });
    expect(screen.getByText("预览栏默认宽度").closest("div")!).not.toHaveClass("pointer-events-none");
  });

  it("v0.63 表格搜索内存上限：输入回传数值并收敛到 0–4096", () => {
    const onPreviewSheetSearchBudgetChange = vi.fn();
    setupPreview({ previewSheetSearchBudgetMb: 50, onPreviewSheetSearchBudgetChange });
    const input = screen.getByTestId("sheet-search-budget") as HTMLInputElement;
    expect(input.value).toBe("50");
    fireEvent.change(input, { target: { value: "0" } });
    expect(onPreviewSheetSearchBudgetChange).toHaveBeenCalledWith(0);
    fireEvent.change(input, { target: { value: "99999" } });
    expect(onPreviewSheetSearchBudgetChange).toHaveBeenCalledWith(4096);
    fireEvent.change(input, { target: { value: "-5" } });
    expect(onPreviewSheetSearchBudgetChange).toHaveBeenCalledWith(0);
  });
});

describe("SettingsDialog 设置标签页与更新日志（v0.72）", () => {
  it("关于分区内嵌更新日志（内置最近版本）并可打开 GitHub CHANGELOG", () => {
    const onOpenChangelog = vi.fn();
    setup({ onOpenChangelog, appVersion: "0.72.0" });
    fireEvent.click(screen.getByRole("button", { name: "关于" }));
    expect(screen.getByText("更新日志")).toBeTruthy();
    expect(screen.getByText("v0.72.0")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /在 GitHub 查看/ }));
    expect(onOpenChangelog).toHaveBeenCalledTimes(1);
  });

  it("非激活状态保持挂载但以 hidden 隐藏（切标签回来状态不丢）", () => {
    setup({ active: false });
    const root = document.querySelector("[data-settings-view]") as HTMLElement;
    expect(root).toBeTruthy();
    expect(root.className).toContain("invisible");
    expect(root.getAttribute("aria-hidden")).toBe("true");
  });
});
