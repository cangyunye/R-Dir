import type { Page } from "@playwright/test";

/**
 * 在浏览器里装一个 Tauri IPC 桩。
 *
 * 等价于 `@tauri-apps/api/mocks` 的 `mockIPC`，但用 `addInitScript` 同步安装，
 * 不依赖动态 import，避免和页面模块图抢加载时序。
 *
 * 没有这个桩，`invoke()` 在浏览器里全部 reject，App 只剩空壳，
 * e2e 就只能断言 "body 可见" —— 那是恒过的假测试。
 *
 * 这里提供一个固定的虚拟文件系统，让用例能断言真实的列表内容与交互结果。
 */
export async function installTauriMock(page: Page): Promise<void> {
  // v0.49.1 起「雅」不受系统 reduce 影响,行为门禁的「素」由这里预置承担：
  // 默认种 rfm.anim-level-v2=plain（与其他 initScript 的注册顺序在先,后注册者
  // 可覆盖——anim-level/挤开套件显式种自己的值）;RDIR_E2E_ANIM=elegant 让默认雅。
  // （mac runner 上雅动画曾致菜单点击稳定性风暴,行为用例不跑真动画。）
  const e2eAnim = process.env.RDIR_E2E_ANIM === "elegant" ? "elegant" : "plain";
  await page.addInitScript((anim) => {
    try {
      // sessionStorage 旗标 = 用例要测「无持久化」的真实默认路径（如「默认雅」），
      // 本种子跳过
      if (sessionStorage.getItem("rdir-e2e-anim-unseeded") === "1") return;
      localStorage.setItem("rfm.anim-level-v2", anim);
    } catch {
      /* ignore */
    }
  }, e2eAnim);
  await page.addInitScript(() => {
    const HOME = "/mock/home";
    // 1x1 透明 PNG（preview_data 桩用）
    const PREVIEW_PNG =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    // 文本预览内容（read_text_file 桩用）
    const TEXTS: Record<string, string> = {
      [`${HOME}/Notes.txt`]: "R-Dir 预览文本第一行\n第二行",
      [`${HOME}/Documents/readme.md`]: "# readme",
      // v0.30 简单文本格式全覆盖夹具
      [`${HOME}/Documents/configs/app.ini`]: "[app]\nname=R-Dir\n",
      [`${HOME}/Documents/configs/settings.json`]: '{\n  "name": "r-dir",\n  "server": {\n    "users": [\n      { "name": "guest" },\n      { "name": "deploy" }\n    ]\n  }\n}\n',
      [`${HOME}/Documents/configs/.gitignore`]: "node_modules\ndist\n",
      [`${HOME}/Documents/configs/Makefile`]: "all:\n\techo built\n",
      [`${HOME}/Documents/configs/.env.local`]: "RDIR_MODE=test\n",
      // v0.57 XML 树形预览夹具（独立 /mock/xml，避开家目录/配置目录的既有计数断言）
      ["/mock/xml/AndroidManifest.xml"]:
        '<?xml version="1.0" encoding="utf-8"?>\n<manifest package="com.example.mewmew">\n  <uses-permission android:name="android.permission.INTERNET" />\n  <application android:name=".App">\n    <activity android:name=".MainActivity" />\n  </application>\n</manifest>',
      ["/mock/xml/broken.xml"]: '<manifest>\n  <application>\n    <activity android:name=".Broken"',
      // 源码态搜索夹具：62 行，needle 在末尾附近——用于验证「源码搜索高亮 + 滚动定位」
      ["/mock/xml/long.xml"]: [
        "<root>",
        ...Array.from({ length: 60 }, (_, i) => `  <item id="i${i + 1}"/>`),
        "  <needle/>",
        "</root>",
      ].join("\n"),
      // v0.42 未知类型试探夹具：无扩展名文本（有内容；注意夹具目录是 /mock/probe，不在家目录下）
      ["/mock/probe/payload"]: "payload probe line\n第二行\n",
      // v0.61 YAML / TOML 树形预览夹具（独立目录，避开家目录/配置目录既有计数断言）
      ["/mock/config/app.yaml"]:
        "app:\n  name: r-dir\n  server:\n    port: 8080\n    users:\n      - name: guest\n      - name: deploy\n",
      ["/mock/config/Cargo.toml"]:
        'title = "r-dir"\n[server]\nport = 8080\n\n[[users]]\nname = "guest"\n[[users]]\nname = "deploy"\n',
    };

    type Fake = { name: string; dir?: boolean; size?: number; symlink?: boolean };

    const FS: Record<string, Fake[]> = {
      "/mock": [{ name: "home", dir: true }],
      // v0.32 解压夹具：zip/tgz/7z 可解压，裸 xz 例外（后端不支持 → 菜单不出现）。
      // 独立顶层目录，不动家目录（smoke 用例固定断言家目录 6 项）
      "/mock/archives": [
        { name: "sample.zip", size: 8192 },
        { name: "big.zip", size: 20 * 1024 * 1024 },
        { name: "backup.tar.gz", size: 4096 },
        { name: "legacy.7z", size: 2048 },
        { name: "bare.xz", size: 1024 },
      ],
      // v0.57 XML 树形预览夹具（独立顶层目录，避免影响家目录/配置目录既有断言）
      "/mock/xml": [
        { name: "AndroidManifest.xml", size: 512 },
        { name: "broken.xml", size: 256 },
        { name: "long.xml", size: 4096 },
      ],
      // v0.61 YAML / TOML 树形预览夹具（独立顶层目录）
      "/mock/config": [
        { name: "app.yaml", size: 108 },
        { name: "Cargo.toml", size: 96 },
      ],
      // v0.42 未知类型试探夹具：无扩展名文本 / 无扩展名二进制 / 嗅探图片 / 超大（独立顶层目录，家目录保持 6 项）
      "/mock/probe": [
        { name: "payload", size: 64 },
        { name: "blob", size: 2048 },
        { name: "photo", size: 4096 },
        { name: "big", size: 12 * 1024 * 1024 },
      ],
      [HOME]: [
        { name: "Documents", dir: true },
        { name: "Projects", dir: true },
        { name: "Pictures", dir: true },
        { name: "Notes.txt", size: 1234 },
        { name: "photo.png", size: 204800 },
        // 真实后端 DirEntry.metadata 不穿透链接：指向目录的 symlink is_dir=false
        //（仅斜体标记），双击打开靠 openEntry 的 statPath 探测分流跳转
        { name: "link-to-docs", symlink: true },
      ],
      // v0.28 预览/图文浏览模式夹具：多图 + 文档混排
      [`${HOME}/Pictures`]: [
        { name: "a.png", size: 100 },
        { name: "b.png", size: 200 },
        { name: "c.jpg", size: 300 },
        { name: "doc.pdf", size: 4096 },
        { name: "skip.zip", size: 500 },
      ],
      [`${HOME}/Documents`]: [
        { name: "readme.md", size: 42 },
        // v0.18 同步比对夹具：syncA/syncB 结构对齐，B 侧少 missing/onlyA.txt
        { name: "syncA", dir: true },
        { name: "syncB", dir: true },
        { name: "configs", dir: true },
      ],
      [`${HOME}/Documents/syncA`]: [
        { name: "common", dir: true },
        { name: "missing", dir: true },
        { name: "onlyA.txt", size: 11 },
      ],
      [`${HOME}/Documents/syncA/common`]: [
        { name: "same.txt", size: 5 },
        { name: "a-only.txt", size: 7 },
      ],
      [`${HOME}/Documents/syncA/missing`]: [{ name: "x.txt", size: 1 }],
      [`${HOME}/Documents/syncB`]: [{ name: "common", dir: true }],
      [`${HOME}/Documents/syncB/common`]: [{ name: "same.txt", size: 5 }],
      // v0.30 简单文本格式夹具：ini 同族 / json / 点文件 / Makefile + 二进制对照
      [`${HOME}/Documents/configs`]: [
        { name: "app.ini", size: 18 },
        { name: "settings.json", size: 112 },
        { name: ".gitignore", size: 18 },
        { name: "Makefile", size: 20 },
        { name: ".env.local", size: 14 },
        { name: "build.bin", size: 77 },
      ],
      // v0.30 code 类（.ts）已可文本预览：「无可预览条目」夹具换 exe
      [`${HOME}/Projects`]: [{ name: "app.exe", size: 900 }],
      // v0.52.1 名称展示夹具（独立目录，家目录项数被 smoke 固定断言）：中等长名
      // 超出详情名称列但装得进行宽（重命名扩宽后应完整可见）；ASCII 长名用于
      // 大图标重命名框向右重叠邻格文件名的层级断言
      "/mock/longnames": [
        { name: "超长文件名悬停与重命名完整展示测试".repeat(4) + ".txt", size: 123 },
        { name: "A".repeat(96) + ".txt", size: 456 },
        // 树形列表悬停夹具：宽度超过整行（无大小/时间列可盖，重命名也放不下全名）
        { name: "B".repeat(130) + ".txt", size: 789 },
        { name: "notes.txt", size: 100 },
        { name: "photo.png", size: 204800 },
      ],
      // v0.55 表格预览 + 原生图标夹具（独立顶层目录，家目录保持 6 项）
      "/mock/sheets": [
        { name: "销售数据.xlsx", size: 20480 },
        { name: "汇总.xlsx", size: 10240 },
        { name: "文档.docx", size: 30720 },
        { name: "员工.csv", size: 1024 },
        // v0.63 全量搜索预算超限态（mock sheet_search 对带预算请求直接返回超限）
        { name: "大表.xlsx", size: 20 * 1024 * 1024 },
      ],
      // v0.63 提权右键夹具（独立顶层目录）
      "/mock/tools": [
        { name: "app.exe", size: 4096 },
        { name: "notes.txt", size: 32 },
      ],
      // v0.64 多语言断言夹具：空目录（详情列表「此目录为空」提示）
      "/mock/empty": [],
      "sftp://u@127.0.0.1:22/remote": [
        { name: "deploy.sh", size: 512 },
        { name: "logs", dir: true },
        { name: "src", dir: true },
        { name: "dst", dir: true },
      ],
      // v0.44.0 SFTP↔SFTP 中转用例：可进入的空子目录（粘贴落点）
      "sftp://u@127.0.0.1:22/remote/logs": [],
      // v0.48 目录行冲突用例：src/tree 与 dst/tree 同名（子文件同名不同大小）
      "sftp://u@127.0.0.1:22/remote/src": [{ name: "tree", dir: true }],
      "sftp://u@127.0.0.1:22/remote/src/tree": [{ name: "inner.txt", size: 10 }],
      "sftp://u@127.0.0.1:22/remote/dst": [{ name: "tree", dir: true }],
      "sftp://u@127.0.0.1:22/remote/dst/tree": [{ name: "inner.txt", size: 12 }],
      // v0.53 建连可取消：「测试机」经连接框连通后的默认目录（取消→重开→再连接的落点）
      "sftp://tester@10.0.0.9:22/home/tester": [{ name: "readme.txt", size: 12 }],
    };
    // v0.52 批量改名分页夹具：独立顶层目录（>20 条触发翻页；不动家目录 6 项）
    FS["/mock/bulk"] = Array.from({ length: 25 }, (_, i) => ({
      name: `bulk${String(i + 1).padStart(2, "0")}.txt`,
      size: 10,
    }));
    // v0.52 快速连钻复现夹具：每层 400 文件 + 1 子目录 × 3 层（大列表渲染压力）
    FS["/mock/deep"] = [{ name: "L1", dir: true }];
    FS["/mock/deep/L1"] = [
      ...Array.from({ length: 400 }, (_, i) => ({ name: `f1_${String(i + 1).padStart(3, "0")}.txt`, size: 10 })),
      { name: "L2", dir: true },
    ];
    FS["/mock/deep/L1/L2"] = [
      ...Array.from({ length: 400 }, (_, i) => ({ name: `f2_${String(i + 1).padStart(3, "0")}.txt`, size: 10 })),
      { name: "L3", dir: true },
    ];
    FS["/mock/deep/L1/L2/L3"] = Array.from({ length: 400 }, (_, i) => ({
      name: `f3_${String(i + 1).padStart(3, "0")}.txt`,
      size: 10,
    }));
    // 链接目标键：经 link-to-docs 的 list_dir 与真实 read_dir 一样跟随目录链接
    FS[`${HOME}/link-to-docs`] = FS[`${HOME}/Documents`];

    const NOW = 1_700_000_000_000;
    // 目录 mtime 建模（fix/treeview）：子项增删改名 bump 父目录；entry() 从这里取
    // modified——树形图缓存失效键（路径+mtime）依赖它在 e2e 里可变化
    const dirMtimes = new Map<string, number>();

    /**
     * 侧边栏 SFTP：一台有已保存密码（一键重连），一台需手输。
     * 注意 id 必须等于后端 `server_id(user, host, port)` = "user@host:port"，
     * 因为 navigate() 用 parseSftpAuthority(path).id 去 sftpConnectedRef 里查。
     */
    const SFTP_SERVERS = [
      {
        id: "u@127.0.0.1:22",
        name: "生产机",
        host: "127.0.0.1",
        port: 22,
        user: "u",
        root: null,
        defaultRemote: "/remote",
        group: "",
        auth: "password",
        hasSecret: true,
        connected: false,
      },
      {
        id: "tester@10.0.0.9:22",
        name: "测试机",
        host: "10.0.0.9",
        port: 22,
        user: "tester",
        root: null,
        defaultRemote: "/home/tester",
        group: "",
        auth: "password",
        hasSecret: false,
        connected: false,
      },
    ];
    // 扩展名规则对齐后端 Path::extension()：小写、不带点；点文件（.gitignore）与无点文件名为空串
    const extOf = (name: string) => {
      const dot = name.lastIndexOf(".");
      return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
    };
    const entry = (dir: string, f: Fake) => ({
      name: f.name,
      path: `${dir}/${f.name}`,
      is_dir: !!f.dir,
      is_symlink: !!f.symlink,
      size: f.dir ? 0 : (f.size ?? 0),
      // 目录项用自己的 mtime（子项改名 bump 到 dirMtimes[该目录]），文件项恒 NOW——
      // 目录自身 mtime 才是树形图缓存失效键需要的信号（子目录内改名 → 该目录 mtime 变）
      modified: f.dir ? (dirMtimes.get(`${dir}/${f.name}`) ?? NOW) : NOW,
      created: NOW,
      permissions: f.dir ? "drwxr-xr-x" : "-rw-r--r--",
      extension: f.dir ? "" : extOf(f.name),
    });

    const parentOf = (p: string) => {
      const i = p.lastIndexOf("/");
      return i <= 0 ? "/" : p.slice(0, i);
    };

    /** 虚拟 FS 内移动：从源目录摘下条目追加到 dest，子树清单跟随改键；返回 [from, to] 对 */
    const moveInFs = (paths: string[], dest: string): [string, string][] => {
      const d = FS[dest];
      if (!d) throw new Error(`ENOENT: ${dest}`);
      const pairs: [string, string][] = [];
      for (const p of paths) {
        const parent = parentOf(p);
        const src = FS[parent];
        const idx = src?.findIndex((x) => `${parent}/${x.name}` === p) ?? -1;
        if (!src || idx < 0) continue;
        const [f] = src.splice(idx, 1);
        d.push(f);
        const to = `${dest}/${f.name}`;
        if (FS[p]) {
          FS[to] = FS[p];
          delete FS[p];
        }
        pairs.push([p, to]);
      }
      return pairs;
    };

    /** 进度帧桥（v0.65）：按 sessionStorage 旗标开关，避免影响其他不关心任务面板的用例 */
    const flagOn = (key: string) => {
      try {
        return sessionStorage.getItem(key) === "1";
      } catch {
        return false;
      }
    };
    const emitProgressFrames = (
      phase: string,
      label: string,
      total: number,
      doneLabel: string,
    ) => {
      const bridge = (window as unknown as Record<string, unknown>).__RDIR_E2E_EMIT__ as
        | ((event: string, payload: unknown) => void)
        | undefined;
      if (!bridge) return;
      bridge("transfer-progress", {
        phase,
        label,
        doneFiles: 0,
        totalFiles: total,
        fileDone: 0,
        fileTotal: 0,
        done: false,
        id: null,
      });
      bridge("transfer-progress", {
        phase,
        label: doneLabel,
        doneFiles: total,
        totalFiles: total,
        fileDone: 0,
        fileTotal: 0,
        done: true,
        id: null,
      });
    };
    /** 可选进度帧模拟：rdir-e2e-transfer-progress=1 时复制/移动粘贴桩发 start + done 帧
     *  （验证成功态由任务面板承担、不再另弹「已粘贴」气泡） */
    const maybeEmitTransferProgress = (phase: "copy" | "move", label: string, total: number) => {
      if (!flagOn("rdir-e2e-transfer-progress")) return;
      emitProgressFrames(phase, label, total, phase === "copy" ? "复制完成" : "移动完成");
    };
    /** 可选进度帧模拟：rdir-e2e-extract-progress=1 时解压桩发 extract start + done 帧
     *  （验证解压成功态由任务面板承担、不再另弹「已解压到 …」气泡） */
    const maybeEmitExtractProgress = (label: string, total: number) => {
      if (!flagOn("rdir-e2e-extract-progress")) return;
      emitProgressFrames("extract", label, total, "解压完成");
    };

    const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
      get_home_dir: () => HOME,
      get_volumes: () => [{ name: "Macintosh HD", path: "/", kind: "disk" }],
      get_quick_access: () => [
        { key: "home", path: HOME },
        { key: "downloads", path: `${HOME}/Documents` },
      ],
      session_load: () => null,
      // v0.23 退出确认放行（真实后端置位守卫；浏览器环境无操作）
      allow_exit: () => null,
      // 目录内容监视集合上报（v0.26.1）：真实后端轮询后回推 fs://changed；浏览器 e2e 无后端
      fs_watch_set: () => null,
      // v0.27 图标自由摆放位置表 + 画廊缩略图（e2e 环境无应用数据目录/图像解码）
      icon_positions_load: () => ({}),
      icon_positions_save: () => null,
      // v0.39 主题包：e2e 环境不读配置目录，按未安装处理
      themes_list: () => ({ packs: [], errors: [] }),
      thumb_get: () => null,
      // v0.28 预览原图：回 1x1 PNG（e2e 只断言预览区出现 <img>，不校验像素）
      preview_data: (a) => {
        const p = String(a.path ?? "");
        // v0.42 嗅探兜底：无扩展名图片（与真实后端 sniff_image_format 对齐，仅夹具路径）
        if (p === "/mock/probe/photo") return PREVIEW_PNG;
        if (!p.startsWith("/mock/") || !/\.(png|jpg|jpeg|gif|webp|bmp|tiff|svg)$/i.test(p)) {
          return null;
        }
        return PREVIEW_PNG;
      },
      // v0.42 未知类型组合探测（text-probe 路由）：图片 magic / 文本 / 二进制 / 超大四态
      probe_local_file: (a) => {
        const p = String(a.path ?? "");
        if (p === "/mock/probe/photo") return { kind: "image", format: "png" };
        if (p === "/mock/probe/big") return { kind: "oversized" };
        if (p === "/mock/probe/blob" || p.endsWith(".bin")) return { kind: "binary" };
        const text = TEXTS[p] ?? "";
        return { kind: "text", path: p, localPath: p, isTemp: false, lossy: false, text, encoding: "UTF-8" };
      },
      // v0.55 表格预览桩：sheet_info 摘要（表名/隐藏）+ sheet_read 行窗（类型化单元格）。
      // 销售数据.xlsx：Sheet1(表头+2 行,含浮点/日期/日期时间/布尔/错误) + 汇总 + 隐藏废稿
      sheet_info: (a) => {
        const p = String(a.path ?? "");
        // v0.56 分隔文本：伪工作表名 = 文件 stem，并附带实际解码（前端状态栏展示）
        if (p === "/mock/sheets/员工.csv") {
          return {
            format: "csv",
            sheets: [{ name: "员工", hidden: false }],
            encoding: "GBK",
          };
        }
        if (!p.endsWith(".xlsx")) return null;
        if (p === "/mock/sheets/汇总.xlsx") {
          return { format: "xlsx", sheets: [{ name: "合计", hidden: false }] };
        }
        return {
          format: "xlsx",
          sheets: [
            { name: "Sheet1", hidden: false },
            { name: "汇总", hidden: false },
            { name: "废稿", hidden: true },
          ],
        };
      },
      sheet_read: (a) => {
        const p = String(a.path ?? "");
        const sheet = String(a.sheet ?? "");
        const rowStart = Number(a.rowStart ?? 0);
        const rowEnd = Number(a.rowEnd ?? 499);
        const S = (v) => ({ t: "s", v });
        const F = (v) => ({ t: "f", v });
        // v0.56 CSV：全字符串（真实后端保留原始文本，不推断类型）
        if (p === "/mock/sheets/员工.csv") {
          const rows = [
            [S("姓名"), S("部门")],
            [S("张三"), S("研发")],
            [S("李四"), S("财务")],
          ];
          return {
            startRow: 0,
            startCol: 0,
            totalRows: rows.length,
            totalCols: rows[0].length,
            cells: rows.slice(rowStart, rowEnd + 1),
            truncated: false,
          };
        }
        if (!p.endsWith(".xlsx")) return null;
        const all =
          p === "/mock/sheets/汇总.xlsx"
            ? [[S("区域"), S("合计金额")], [S("华东"), F(9876.5)]]
            : sheet === "汇总"
              ? [[S("区域"), S("合计金额")], [S("华东"), F(9876.5)]]
              : [
                  [S("订单号"), S("金额"), S("下单日期"), S("已付")],
                  [S("SO-001"), F(1234.5), { t: "d", v: "2026-12-01" }, { t: "b", v: true }],
                  [S("SO-002"), F(980), { t: "dt", v: "2026-12-03T09:30:00" }, { t: "err", v: "#REF!" }],
                ];
        return {
          startRow: 0,
          startCol: 0,
          totalRows: all.length,
          totalCols: all[0].length,
          cells: all.slice(rowStart, rowEnd + 1),
          truncated: false,
        };
      },
      // v0.63 全量搜索桩：null 路径/未知 → 空结果；「大表.xlsx」带预算 → 预算超限态
      sheet_search: (a) => {
        const p = String(a.path ?? "");
        const q = String(a.query ?? "").toLowerCase();
        const scope = String(a.scope ?? "current");
        const sheet = a.sheet ? String(a.sheet) : null;
        const budget = Number(a.budgetBytes ?? 0);
        const maxHits = Number(a.maxHits ?? 500);
        const empty = (extra = {}) => ({
          hits: [],
          totalHits: 0,
          truncated: false,
          budgetExceeded: false,
          estimatedBytes: 0,
          columnTruncated: false,
          ...extra,
        });
        if (!q) return empty();
        if (p.endsWith("大表.xlsx") && budget > 0) {
          return empty({ budgetExceeded: true, estimatedBytes: 200 * 1024 * 1024 });
        }
        if (!p.endsWith(".csv") && !p.endsWith(".xlsx")) return null;
        const hits: Array<Record<string, unknown>> = [];
        const add = (sheetName: string, hidden: boolean, row: number, col: number, value: string) => {
          if (value.toLowerCase().includes(q)) hits.push({ sheet: sheetName, hidden, row, col, value });
        };
        if (p === "/mock/sheets/员工.csv") {
          add("员工", false, 0, 0, "姓名");
          add("员工", false, 1, 0, "张三");
          add("员工", false, 1, 1, "研发");
          add("员工", false, 2, 0, "李四");
          add("员工", false, 2, 1, "财务");
        } else {
          const current = sheet ?? "Sheet1";
          if (scope === "all" || current === "Sheet1") {
            add("Sheet1", false, 0, 0, "订单号");
            add("Sheet1", false, 0, 1, "金额");
            add("Sheet1", false, 1, 0, "SO-001");
            add("Sheet1", false, 1, 1, "1234.5");
            add("Sheet1", false, 2, 0, "SO-002");
          }
          if (scope === "all") {
            add("汇总", false, 0, 0, "区域");
            add("汇总", false, 1, 0, "华东");
            add("汇总", false, 1, 1, "9876.5");
            add("废稿", true, 0, 0, "作废 SO-001");
          }
        }
        return {
          hits: hits.slice(0, maxHits),
          totalHits: hits.length,
          truncated: hits.length > maxHits,
          budgetExceeded: false,
          estimatedBytes: 4096,
          columnTruncated: false,
        };
      },
      // v0.63 提权状态：默认未提权；用例经 localStorage 标记模拟管理员启动
      app_is_elevated: () => {
        try {
          return localStorage.getItem("rdir-e2e-elevated") === "1";
        } catch {
          return false;
        }
      },
      open_as_admin: () => null,
      // v0.57 XML 树形预览桩：返回一份固定的 manifest 树 / broken 部分树 + issue
      xml_outline: (a) => {
        const p = String(a.path ?? "");
        if (p === "/mock/xml/broken.xml") {
          return {
            root: {
              tag: "manifest",
              attrs: [],
              text: "",
              line: 1,
              children: [
                {
                  tag: "application",
                  attrs: [],
                  text: "",
                  line: 2,
                  children: [],
                  truncated: true,
                },
              ],
            },
            nodeCount: 2,
            truncated: false,
            encoding: "GBK",
            lossy: false,
            issue: { kind: "parse", line: 3, message: "XML 提前结束（缺少闭合标签）" },
          };
        }
        if (p === "/mock/xml/long.xml") {
          const items = Array.from({ length: 60 }, (_, i) => ({
            tag: "item",
            attrs: [{ name: "id", value: `i${i + 1}` }],
            text: "",
            line: i + 2,
            children: [],
          }));
          return {
            root: {
              tag: "root",
              attrs: [],
              text: "",
              line: 1,
              children: [
                ...items,
                { tag: "needle", attrs: [], text: "", line: 62, children: [] },
              ],
            },
            nodeCount: 62,
            truncated: false,
            encoding: "UTF-8",
            lossy: false,
          };
        }
        if (p !== "/mock/xml/AndroidManifest.xml") return null;
        return {
          root: {
            tag: "manifest",
            attrs: [{ name: "package", value: "com.example.mewmew" }],
            text: "",
            line: 2,
            children: [
              {
                tag: "uses-permission",
                attrs: [{ name: "android:name", value: "android.permission.INTERNET" }],
                text: "",
                line: 3,
                children: [],
              },
              {
                tag: "application",
                attrs: [{ name: "android:name", value: ".App" }],
                text: "",
                line: 4,
                children: [
                  {
                    tag: "activity",
                    attrs: [{ name: "android:name", value: ".MainActivity" }],
                    text: "",
                    line: 5,
                    children: [],
                  },
                ],
              },
            ],
          },
          nodeCount: 4,
          truncated: false,
          encoding: "UTF-8",
          lossy: false,
        };
      },
      // v0.55 原生图标桩：仅 docx 回 1x1 PNG data URL（前端展示系统原生图标形态），
      // 其余扩展名 null → 前端回退内置图标（与真实后端「无关联」行为一致）
      native_icon_get: (a) => (String(a.ext ?? "") === "docx" ? PREVIEW_PNG : null),
      // v0.28 文本预览：虚拟 FS 内置内容（只覆盖夹具文件，其余回空串）
      read_text_file: (a) => {
        const p = String(a.path ?? "");
        // v0.42 试探门控：按真实后端契约产出 NOT_TEXT 码（reject 裸串，对齐 Tauri Err(String)
        // 的 reject 形态；throw Error 会被 String(e) 加 "Error: " 前缀导致码匹配失效）
        if (p === "/mock/probe/blob" || p.endsWith(".bin"))
          return Promise.reject("NOT_TEXT|疑似二进制文件，不支持按文本读取");
        return { path: p, localPath: p, isTemp: false, lossy: false, text: TEXTS[p] ?? "", encoding: "UTF-8" };
      },
      // 未知路径按码报错（v0.52 与真实后端 list_dir 契约一致）：本地与 sftp 的
      // 不存在路径产出 NO_SUCH_PATH|详情（前端 isNoSuchPathError 判定后回滚路径栏
      // +报错）；smb/nfs/http 的不可达 ≠ 不存在，保持连接型错误（不触发回滚）。
      // 同步浏览的镜像探测依赖"列目录失败 = 对侧无此目录"
      list_dir: (a) => {
        const p = String(a.path);
        listDirCalls.push(p);
        const items = FS[p];
        if (!items) {
          // 码化错误 reject 裸串（对齐 Tauri Err(String) 的 reject 形态；throw Error
          // 会被 String(e) 加 "Error: " 前导致前端按码判定失效）
          if (/^(smb|nfs|https?):\/\//.test(p)) return Promise.reject(`连接失败：${p}`);
          return Promise.reject(`NO_SUCH_PATH|路径不存在：${p}`);
        }
        return items.map((f) => entry(p, f));
      },
      parent_dir: (a) => parentOf(String(a.path)),
      // v0.41.2 双击/回车打开本地文件改走 open_local_file 命令（exe 以父目录为 cwd）：
      // 与 plugin:opener|open_path 同样记入 opened 供 S3/31D 等用例断言
      open_local_file: (a) => {
        opened.push(String(a.path));
        return null;
      },
      // 行内重命名：直接改虚拟 FS（右键重命名焦点回归用）；父目录 mtime +1
      //（子项增删改名必动目录 mtime——fix/treeview 树形图改名刷新以此作缓存失效键）
      rename_entry: (a) => {
        const p = String(a.path);
        const newName = String(a.newName).trim();
        const parent = parentOf(p);
        const dir = FS[parent];
        if (!dir) throw new Error(`ENOENT: ${parent}`);
        if (newName === "" || dir.some((x) => x.name === newName)) {
          throw new Error(`EEXIST: ${newName}`);
        }
        const idx = dir.findIndex((x) => `${parent}/${x.name}` === p);
        if (idx < 0) throw new Error(`ENOENT: ${p}`);
        dir[idx] = { ...dir[idx], name: newName };
        dirMtimes.set(parent, (dirMtimes.get(parent) ?? NOW) + 1);
        return `${parent}/${newName}`;
      },
      // 按裁决表复制（粘贴用）：虚拟 FS 内追加条目，返回创建路径（rename 裁决改用新名）
      copy_entries_plan: (a) => {
        const paths = (a.paths as string[]) ?? [];
        const dest = String(a.dest);
        const resolutions = (a.resolutions as Record<string, { action: string; name?: string }>) ?? {};
        copyPlans.push({ paths, dest, resolutions });
        const d = FS[dest];
        if (!d) throw new Error(`ENOENT: ${dest}`);
        const created: string[] = [];
        for (const p of paths) {
          const parent = parentOf(p);
          const f = FS[parent]?.find((x) => `${parent}/${x.name}` === p);
          if (!f) continue;
          const resolution = resolutions[`${dest}/${f.name}`];
          if (resolution?.action === "overwrite" && d.some((x) => x.name === f.name)) {
            // 覆盖 = 合并/替换语义：目标已有同名条目时保留原条目（内容替换只发生在真实后端），不追加重复
            created.push(`${dest}/${f.name}`);
            continue;
          }
          const name =
            resolution?.action === "rename" && resolution.name ? resolution.name : f.name;
          d.push({ ...f, name });
          created.push(`${dest}/${name}`);
        }
        maybeEmitTransferProgress(
          "copy",
          (paths[0] ?? "").split("/").pop() ?? "复制中…",
          paths.length,
        );
        return created;
      },
      // v0.34.1 Alt=移动 跨窗格 / 撤销移动 回归：源目录移除、目标目录追加，返回 [from, to] 对
      move_entries_plan: (a) => {
        const paths = (a.paths as string[]) ?? [];
        const dest = String(a.dest);
        movePlans.push({ paths, dest });
        const pairs = moveInFs(paths, dest);
        maybeEmitTransferProgress(
          "move",
          (paths[0] ?? "").split("/").pop() ?? "移动中…",
          paths.length,
        );
        return pairs;
      },
      move_entries: (a) => moveInFs((a.paths as string[]) ?? [], String(a.dest)),
      // v0.64.1 系统剪贴板（与资源管理器 / Finder 互操作的粘贴来源裁决）：桩内维护一份
      // 「系统剪贴板」，clipboard_write_files 写入、clipboard_read_files 读出。用例直接改写
      // __RDIR_E2E_MOCK__.sysClipboard，模拟在外部应用里复制（cut=false）/ 剪切（cut=true）；
      // cut=null 模拟 macOS（系统剪贴板不表达剪切语义）
      clipboard_read_files: () => ({ paths: [...sysClipboard.paths], cut: sysClipboard.cut }),
      clipboard_write_files: (a) => {
        sysClipboard.paths = [...((a.paths as string[]) ?? [])];
        sysClipboard.cut = Boolean(a.cut);
      },
      clipboard_clear_files: () => {
        sysClipboard.paths = [];
        sysClipboard.cut = null;
        clipboardClears.push(null);
      },
      // v0.34.1 压缩回归：目标目录追加 <首项去扩展名>.<zip|tar|tar.gz> 归档条目，返回归档路径
      compress_items: (a) => {
        const paths = (a.paths as string[]) ?? [];
        const targetDir = String(a.targetDir);
        const format = String(a.format);
        compressCalls.push({ paths, targetDir, format });
        const d = FS[targetDir];
        if (!d) throw new Error(`ENOENT: ${targetDir}`);
        const base = (paths[0] ?? "archive").split("/").pop() ?? "archive";
        const stem = base.replace(/\.[^.]+$/, "");
        const ext = format === "tgz" ? "tar.gz" : format;
        const name = `${stem}.${ext}`;
        if (!d.some((x) => x.name === name)) d.push({ name, size: 1024 });
        return `${targetDir}/${name}`;
      },
      // 无同名冲突（夹具固定不冲突）；用例可经 __rdirConflicts 注入
      scan_conflicts: (a) => {
        const w = (
          window as unknown as {
            __rdirConflicts?: (a: { paths: string[]; dest: string }) => unknown[];
          }
        );
        return w.__rdirConflicts?.(a as { paths: string[]; dest: string }) ?? [];
      },
      // v0.28 顶层同名目录重复检测：默认无重复；用例经 __rdirDirDups 注入
      scan_dir_duplicates: (a) => {
        const paths = (a.paths as string[]) ?? [];
        const dest = String(a.dest);
        const w = (window as unknown as { __rdirDirDups?: (p: string[], d: string) => { src: string; suggest: string }[] });
        return w.__rdirDirDups?.(paths, dest) ?? [];
      },
      // v0.32 解压：记录调用并返回固定统计；用例经 __rdirExtract 注入脚本化行为
      // （返回 string = 抛该错误，如「需要密码」；返回 undefined = 走默认成功）
      extract_archive: (a) => {
        const call = {
          path: String(a.path ?? ""),
          targetDir: String(a.targetDir ?? ""),
          mode: a.mode == null ? undefined : String(a.mode),
          password: (a.password as string | null) ?? null,
          only: (a.only as string[] | null) ?? null,
        };
        extractCalls.push(call);
        const w = (
          window as unknown as {
            __rdirExtract?: (c: typeof call) => string | undefined;
          }
        );
        const scripted = w.__rdirExtract?.(call);
        // 真实 Tauri 的 invoke 拒绝时透传原始错误串（不是 Error 对象），这里保持一致
        if (typeof scripted === "string") throw scripted;
        const stem = call.path.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "out";
        maybeEmitExtractProgress(call.path.split("/").pop() ?? "archive", 3);
        return { dest: `${call.targetDir}/${stem}`, files: 3, skipped: 1, bytes: 12345 };
      },
      // v0.54 压缩包查看插件：zip 不落地浏览（JS 虚拟清单，真实解码由 Rust 单测覆盖）
      zip_list: (a) => {
        const dir = String(a.dir ?? "");
        const isTar = String(a.path ?? "").endsWith("backup.tar.gz");
        if (dir === "docs") {
          return {
            kind: isTar ? "tar" : "zip",
            entries: [{ name: "readme.txt", isDir: false, size: 7, files: 0, modified: null, index: 2, encrypted: false }],
            totalFiles: 3,
            totalBytes: 100,
            encrypted: false,
          };
        }
        return {
          kind: isTar ? "tar" : "zip",
          entries: [
            { name: "docs", isDir: true, size: 100, files: 2, modified: null, index: 0, encrypted: false },
            { name: "a.txt", isDir: false, size: 9, files: 0, modified: null, index: 1, encrypted: false },
          ],
          totalFiles: 3,
          totalBytes: 100,
          encrypted: false,
        };
      },
      zip_read_file: () => ({
        base64: "aGVsbG8gemlw", // "hello zip"
        size: 9,
        truncated: false,
      }),
      zip_delete_entries: (a) => {
        const names = (a.names as string[]) ?? [];
        zipEdits.push({ op: "delete", path: String(a.path ?? ""), names });
        return { removed: names.length };
      },
      zip_add_files: (a) => {
        const paths = (a.paths as string[]) ?? [];
        zipEdits.push({
          op: "add",
          path: String(a.path ?? ""),
          destDir: String(a.destDir ?? ""),
          names: paths,
          overwrite: (a.overwrite as boolean) ?? false,
        });
        return { added: paths.length, conflicts: [] };
      },
      // 回收站删除：直接从虚拟 FS 移除（删除确认弹窗回归用）
      delete_entries: (a) => {
        const paths = (a.paths as string[]) ?? [];
        for (const p of paths) {
          const parent = parentOf(p);
          const dir = FS[parent];
          if (dir) {
            const idx = dir.findIndex((x) => `${parent}/${x.name}` === p);
            if (idx >= 0) dir.splice(idx, 1);
          }
          delete FS[p]; // 目录连带移除其子树清单
        }
      },
      // fd 递归检索：对虚拟 FS 做子串匹配（搜索面板内联重命名回归用）；
      // isDir/exts 类型过滤（feat/search-filetype）：与 Rust 端同语义——目录性要求 +
      // 扩展名白名单（小写无点），白名单只匹配非目录（名字带点的目录不命中）
      find_files: (a) => {
        const q = String(a.pattern).toLowerCase();
        const root = String(a.dir);
        const exts: string[] | null = a.exts ? a.exts.map((e: unknown) => String(e).toLowerCase()) : null;
        const extOf = (name: string) => {
          const i = name.lastIndexOf(".");
          return i <= 0 || i + 1 === name.length ? "" : name.slice(i + 1).toLowerCase();
        };
        const out: { path: string; rel_path: string; is_dir: boolean; size: number; mtime: number }[] = [];
        const minSize = a.minSize == null ? null : Number(a.minSize);
        const maxSize = a.maxSize == null ? null : Number(a.maxSize);
        const afterMs = a.afterMs == null ? null : Number(a.afterMs);
        const beforeMs = a.beforeMs == null ? null : Number(a.beforeMs);
        const walk = (dir: string) => {
          for (const f of FS[dir] ?? []) {
            const p = `${dir}/${f.name}`;
            if (f.name.toLowerCase().includes(q)) {
              const isDir = !!f.dir;
              let ok = a.isDir == null || isDir === !!a.isDir;
              if (ok && exts) ok = !isDir && exts.includes(extOf(f.name));
              // v0.59 结果行元数据：与 Rust FindEntry 同形（目录 size=0，mtime 固定夹具时间）
              const size = isDir ? 0 : (f.size ?? 0);
              const mtime = NOW;
              // v0.59 大小/时间筛选（与 Rust find_files_filtered 同语义）
              if (ok && (minSize != null || maxSize != null)) {
                if (isDir) ok = false;
                else if (minSize != null && size < minSize) ok = false;
                else if (maxSize != null && size >= maxSize) ok = false;
              }
              if (ok && (afterMs != null || beforeMs != null)) {
                if (mtime <= 0) ok = false;
                else if (afterMs != null && mtime < afterMs) ok = false;
                else if (beforeMs != null && mtime >= beforeMs) ok = false;
              }
              if (ok) {
                out.push({
                  path: p,
                  rel_path: p.slice(root.length + 1),
                  is_dir: isDir,
                  size,
                  mtime,
                });
              }
            }
            if (f.dir && out.length < 500) walk(p);
          }
        };
        walk(root);
        return out.slice(0, 500);
      },
      // 全盘索引（v0.45）：mock 为即时就绪 + 虚拟 FS 全盘子串匹配
      index_status: () => ({
        phase: "ready",
        entries: Object.keys(FS).reduce((n, d) => n + (FS[d]?.length ?? 0), 0),
        lastScanMs: Date.now(),
        lastDurationMs: 1,
        errors: 0,
        roots: ["/"],
        exclusions: [],
        watchEnabled: true,
        watch: true,
        rescanIntervalSecs: 600,
      }),
      index_search: (a) => {
        const q = String(a.query).toLowerCase();
        const showHidden = !!a.showHidden;
        // isDir/exts 类型过滤：与 Rust 端同语义（feat/search-filetype）
        const exts: string[] | null = a.exts ? a.exts.map((e: unknown) => String(e).toLowerCase()) : null;
        const extOf = (name: string) => {
          const i = name.lastIndexOf(".");
          return i <= 0 || i + 1 === name.length ? "" : name.slice(i + 1).toLowerCase();
        };
        const out: { path: string; name: string; is_dir: boolean; size: number; mtime: number }[] = [];
        const minSize = a.minSize == null ? null : Number(a.minSize);
        const maxSize = a.maxSize == null ? null : Number(a.maxSize);
        const afterMs = a.afterMs == null ? null : Number(a.afterMs);
        const beforeMs = a.beforeMs == null ? null : Number(a.beforeMs);
        for (const dir of Object.keys(FS)) {
          for (const f of FS[dir] ?? []) {
            if (!showHidden && f.name.startsWith(".")) continue;
            if (f.name.toLowerCase().includes(q)) {
              const isDir = !!f.dir;
              let ok = a.isDir == null || isDir === !!a.isDir;
              if (ok && exts) ok = !isDir && exts.includes(extOf(f.name));
              // v0.59 元数据 + 大小/时间筛选（与 Rust 索引出口过滤同语义）
              const size = isDir ? 0 : (f.size ?? 0);
              const mtime = NOW;
              if (ok && (minSize != null || maxSize != null)) {
                if (isDir) ok = false;
                else if (minSize != null && size < minSize) ok = false;
                else if (maxSize != null && size >= maxSize) ok = false;
              }
              if (ok && (afterMs != null || beforeMs != null)) {
                if (mtime <= 0) ok = false;
                else if (afterMs != null && mtime < afterMs) ok = false;
                else if (beforeMs != null && mtime >= beforeMs) ok = false;
              }
              if (ok) {
                out.push({ path: `${dir}/${f.name}`, name: f.name, is_dir: isDir, size, mtime });
                if (out.length >= 500) return out;
              }
            }
          }
        }
        return out;
      },
      index_rebuild: () => undefined,
      // 与后端 IndexConfigFile（camelCase）字段对齐：缺字段会让设置页读 undefined 崩溃
      index_get_config: () => ({
        roots: ["/"],
        exclusions: [],
        nameExclusions: [],
        indexHidden: true,
        fileMode: "all",
        excludeExts: [],
        includeExts: [],
        rescanIntervalSecs: 600,
        watchEnabled: true,
      }),
      index_set_config: () => undefined,
      // 返回数组（真实后端为补全列表；空数组 = 不弹补全下拉）
      complete_path: () => [],
      stat_path: (a) => {
        const p = String(a.path);
        for (const dir of Object.keys(FS)) {
          if (dir === p) return "dir";
          if (FS[dir].some((f) => `${dir}/${f.name}` === p)) {
            const f = FS[dir].find((x) => `${dir}/${x.name}` === p)!;
            // 真实后端用 metadata（跟随链接）：链接目标存在 = 目录 "dir"、
            // 断链 = 抛错；mock 以「同名 FS 键存在」表示目标存在
            if (f.symlink) {
              if (FS[p]) return "dir";
              throw new Error(`ENOENT: ${p}`);
            }
            return f.dir ? "dir" : "file";
          }
        }
        // 与真实后端一致：不存在即抛错（地址栏校验依赖该语义）
        throw new Error(`ENOENT: ${p}`);
      },
      stat_paths: (a) => {
        const paths = (a.paths as string[]) ?? [];
        return paths.map((p) => {
          for (const dir of Object.keys(FS)) {
            if (dir === p) return "dir";
            if (FS[dir].some((f) => `${dir}/${f.name}` === p)) {
              const f = FS[dir].find((x) => `${dir}/${x.name}` === p)!;
              // 同 stat_path：跟随链接（目标存在 = "dir"，断链 = "missing"）
              if (f.symlink) return FS[p] ? "dir" : "missing";
              return f.dir ? "dir" : "file";
            }
          }
          return "missing";
        });
      },
      // v0.37 覆盖确认弹窗文件指纹：按虚拟 FS 返回大小 + 确定性伪 MD5（32 hex，
      // 由路径派生；mock 无真实内容，同路径恒同值即可满足展示断言）
      file_fingerprints: (a) => {
        const paths = (a.paths as string[]) ?? [];
        return paths.map((p) => {
          for (const dir of Object.keys(FS)) {
            const f = FS[dir].find((x) => `${dir}/${x.name}` === p);
            if (!f) continue;
            let h = 2166136261;
            const seed = `${p}:${f.size ?? 0}`;
            for (let i = 0; i < seed.length; i++) {
              h ^= seed.charCodeAt(i);
              h = Math.imul(h, 16777619);
            }
            const hex = (h >>> 0).toString(16).padStart(8, "0");
            return {
              path: p,
              size: f.dir ? null : (f.size ?? 0),
              md5: f.dir ? null : hex.repeat(4),
            };
          }
          return { path: p, size: null, md5: null };
        });
      },
      // ---- 目录大小统计（v0.16 右键「属性」）：按虚拟 FS 递归统计 ----
      compute_size: (a) => {
        const paths = (a.paths as string[]) ?? [];
        const roots = new Set(paths);
        let bytes = 0;
        let files = 0;
        let dirs = 0;
        const entryAt = (p: string): Fake | undefined => {
          for (const dir of Object.keys(FS)) {
            const f = FS[dir].find((x) => `${dir}/${x.name}` === p);
            if (f) return f;
          }
          return undefined;
        };
        const stack: string[] = [...paths];
        while (stack.length) {
          const p = stack.pop()!;
          if (FS[p]) {
            if (!roots.has(p)) dirs += 1;
            for (const f of FS[p]) stack.push(`${p}/${f.name}`);
          } else {
            const f = entryAt(p);
            if (f?.dir) {
              if (!roots.has(p)) dirs += 1;
              for (const c of FS[p] ?? []) stack.push(`${p}/${c.name}`);
            } else {
              files += 1;
              bytes += f?.size ?? 0;
            }
          }
        }
        return { bytes, files, dirs };
      },
      cancel_size: () => null,
      // ---- 目录差异比对（v0.17/v0.18）：按虚拟 FS 顶层比对（一层/二层） ----
      diff_dirs: (a) => {
        const level = Number(a.level ?? 1);
        const left = String(a.left ?? "");
        const right = String(a.right ?? "");
        const l = FS[left] ?? [];
        const r = FS[right] ?? [];
        const names = [...new Set([...l.map((f) => f.name), ...r.map((f) => f.name)])];
        const sideOf = (dir: string, f?: Fake) =>
          f
            ? { path: `${dir}/${f.name}`, size: f.dir ? 0 : (f.size ?? 0), modified: NOW, is_dir: !!f.dir }
            : null;
        const entries = names.map((name) => {
          const le = l.find((f) => f.name === name);
          const re = r.find((f) => f.name === name);
          if (le && !re) return { name, is_dir: !!le.dir, left: sideOf(left, le), right: null, status: "left-only" };
          if (!le && re) return { name, is_dir: !!re.dir, left: null, right: sideOf(right, re), status: "right-only" };
          const isDir = !!le?.dir && !!re?.dir;
          const typeConflict = !!le && !!re && !!le.dir !== !!re.dir;
          const sizeDiff = !isDir && !typeConflict && level >= 2 && (le?.size ?? 0) !== (re?.size ?? 0);
          return {
            name,
            is_dir: isDir,
            left: sideOf(left, le),
            right: sideOf(right, re),
            status: typeConflict || sizeDiff ? "different" : "same",
            ...(typeConflict ? { reason: "type" } : sizeDiff ? { reason: "size" } : {}),
          };
        });
        return { entries, cancelled: false };
      },
      cancel_diff: () => null,
      // ---- v0.18 同步浏览「在对侧新建并进入」：本地 / SFTP 新建目录（写虚拟 FS） ----
      // 撞名与真实后端同契约：抛 EXISTS|详情（前端自动顺延编号重试的回归依据）
      create_dir: (a) => {
        const parent = String(a.parent);
        const name = String(a.name);
        FS[parent] = FS[parent] ?? [];
        if (FS[parent].some((f) => f.name === name)) {
          throw new Error(`EXISTS|同名条目已存在：${name}`);
        }
        FS[parent].push({ name, dir: true });
        const created = `${parent}/${name}`;
        FS[created] = FS[created] ?? [];
        return created;
      },
      sftp_mkdir: (a) => {
        const dir = String(a.dir);
        const name = String(a.name);
        FS[dir] = FS[dir] ?? [];
        if (FS[dir].some((f) => f.name === name)) {
          throw new Error(`EXISTS|同名条目已存在：${name}`);
        }
        FS[dir].push({ name, dir: true });
        const created = `${dir}/${name}`;
        FS[created] = FS[created] ?? [];
        return created;
      },
      // ---- 单路径元信息（v0.17 空白处「属性（当前目录）」） ----
      create_file: (a) => {
        const parent = String(a.parent);
        const name = String(a.name);
        FS[parent] = FS[parent] ?? [];
        if (FS[parent].some((f) => f.name === name)) {
          throw new Error(`EXISTS|同名文件已存在：${name}`);
        }
        FS[parent].push({ name, size: 0 });
        return `${parent}/${name}`;
      },
      // ---- v0.46 快捷方式创建：记录调用 + 落盘到虚拟 FS（同级 / HOME/Desktop） ----
      create_shortcuts: (a) => {
        const paths = (a.paths as string[]) ?? [];
        const toDesktop = !!a.toDesktop;
        const calls = (window as unknown as { __RDIR_E2E_MOCK__?: { shortcutCalls: unknown[] } }).__RDIR_E2E_MOCK__
          ?.shortcutCalls;
        const created: string[] = [];
        for (const p of paths) {
          const target = p.split("/").filter(Boolean).pop() ?? p;
          const dir = toDesktop ? `${HOME}/Desktop` : p.slice(0, p.lastIndexOf("/")) || "/";
          FS[dir] = FS[dir] ?? [];
          const base = target.replace(/\.[^.]+$/, "");
          let name = toDesktop ? `${base}.lnk` : `${target} 链接`;
          let n = 2;
          while (FS[dir].some((f) => f.name === name)) name = toDesktop ? `${base} (${n}).lnk` : `${target} 链接 ${n++}`;
          FS[dir].push({ name, size: 0 });
          created.push(`${dir}/${name}`);
        }
        calls?.push({ paths, toDesktop });
        return { created };
      },
      // ---- v0.46 系统集成（注册表右键）：可变 mock 状态，验证开关交互 ----
      shell_integration_status: () =>
        (window as unknown as { __RDIR_SHELL_STATUS__?: unknown }).__RDIR_SHELL_STATUS__ ?? {
          supported: true,
          directory: false,
          background: false,
          files: false,
        },
      shell_integration_register: () => {
        (window as unknown as { __RDIR_SHELL_STATUS__?: unknown }).__RDIR_SHELL_STATUS__ = {
          supported: true,
          directory: true,
          background: true,
          files: true,
        };
        return null;
      },
      shell_integration_unregister: () => {
        (window as unknown as { __RDIR_SHELL_STATUS__?: unknown }).__RDIR_SHELL_STATUS__ = {
          supported: true,
          directory: false,
          background: false,
          files: false,
        };
        return null;
      },
      // ---- v0.46 冷启动路径（桌面端才有值；mock 可经 __RDIR_LAUNCH_PATHS__ 注入） ----
      launch_paths_take: () =>
        (window as unknown as { __RDIR_LAUNCH_PATHS__?: unknown[] }).__RDIR_LAUNCH_PATHS__ ?? [],
      stat_entry: (a) => {
        const p = String(a.path);
        const name = p.split("/").filter(Boolean).pop() ?? p;
        const isDir = !!FS[p];
        let size = 0;
        let ext = "";
        if (!isDir) {
          for (const dir of Object.keys(FS)) {
            const f = FS[dir].find((x) => `${dir}/${x.name}` === p);
            if (f) {
              size = f.size ?? 0;
              ext = f.name.split(".").pop() ?? "";
              break;
            }
          }
        }
        return {
          name,
          path: p,
          is_dir: isDir,
          is_symlink: false,
          size,
          modified: NOW,
          created: NOW,
          permissions: isDir ? "drwxr-xr-x" : "-rw-r--r--",
          extension: isDir ? "" : ext,
        };
      },
      // ---- 偏好持久化（v0.14）：默认空，测试可用 window.__RDIR_PREFS__ 注入 ----
      prefs_load: () =>
        (window as unknown as { __RDIR_PREFS__?: unknown }).__RDIR_PREFS__ ?? {},
      prefs_save: () => null,
      list_plugins: () => {
        // v0.48 按测试注入插件开关：addInitScript 设 __RDIR_MOCK_PLUGINS__.{id}=bool
        // （未注入的插件维持启用；index-search 默认关，与真实后端默认一致）
        const flags = (
          window as unknown as { __RDIR_MOCK_PLUGINS__?: Record<string, boolean> }
        ).__RDIR_MOCK_PLUGINS__;
        return [
          { id: "sftp", name: "SFTP 远程文件", description: "", protocols: ["sftp"], operations: ["list", "read"] },
          { id: "http", name: "HTTP 索引", description: "", protocols: ["http", "https"], operations: ["list"] },
          { id: "share", name: "窗口分享", description: "", protocols: ["share"], operations: ["serve"] },
          { id: "opener", name: "打开方式", description: "", protocols: [], operations: ["open_with"] },
          { id: "terminal", name: "终端", description: "", protocols: [], operations: ["open_terminal"] },
          { id: "cmdrun", name: "地址栏命令", description: "", protocols: [], operations: ["run"] },
          { id: "git", name: "Git 集成", description: "", protocols: [], operations: ["status", "branch"] },
          { id: "archive", name: "压缩包查看", description: "", protocols: [], operations: ["list", "read", "extract", "edit"] },
          { id: "index-search", name: "全盘索引搜索", description: "", protocols: [], operations: ["search"] },
        ].map((p) => ({
          ...p,
          version: "0.12.0",
          source: "builtin",
          enabled: flags?.[p.id] ?? p.id !== "index-search",
          configurable: false,
          installed: true,
        }));
      },
      // Git 集成命令：mock 路径默认非仓库 → 无芯片无 Git 组（checkout 记录调用供断言）。
      // __RDIR_MOCK_GIT_REPO__ 注入「git 仓库」预设（v0.54 面板回归）：main 领先 1 +
      // 脏 3 处 + 3 提交夹具 + 变更/diff；写命令全部记录进 gitOps（__RDIR_E2E_MOCK__ 断言）。
      git_status_brief: () =>
        (window as unknown as { __RDIR_MOCK_GIT_REPO__?: boolean }).__RDIR_MOCK_GIT_REPO__
          ? { repo_root: HOME, branch: "main", upstream: "origin/main", ahead: 1, behind: 0, dirty: 3 }
          : null,
      git_branch_list: () =>
        (window as unknown as { __RDIR_MOCK_GIT_REPO__?: boolean }).__RDIR_MOCK_GIT_REPO__
          ? [
              { name: "main", current: true },
              { name: "feature/x", current: false },
            ]
          : [],
      git_checkout_branch: (a: Record<string, unknown>) => {
        gitCheckouts.push({ dir: String(a.dir), branch: String(a.branch) });
        return null;
      },
      // 提交历史（新→旧）；file 模式仅触及该文件的提交（c3 未触及）
      git_log: (a: Record<string, unknown>) => {
        const all = [
          { hash: "ccc3333ccc3333ccc3333ccc3333ccc3333ccc33", short: "ccc3333", author: "Mock", date_iso: "2026-12-03T12:00:00+08:00", subject: "c3: 领先上游一个提交", is_head: true, parents: "bbb2222bbb2222bbb2222bbb2222bbb2222bbb22" },
          { hash: "bbb2222bbb2222bbb2222bbb2222bbb2222bbb22", short: "bbb2222", author: "Mock", date_iso: "2026-12-02T11:00:00+08:00", subject: "c2: 重命名 app.txt→main.txt 并追加一行", is_head: false, parents: "aaa1111aaa1111aaa1111aaa1111aaa1111aaa11" },
          { hash: "aaa1111aaa1111aaa1111aaa1111aaa1111aaa11", short: "aaa1111", author: "Mock", date_iso: "2026-12-01T10:00:00+08:00", subject: "c1: 初始提交", is_head: false, parents: "" },
        ];
        const list = a.file ? all.filter((c) => c.short !== "ccc3333") : all;
        const skip = Number(a.skip ?? 0);
        return list.slice(skip, skip + Number(a.limit ?? 200));
      },
      // 变更列表：againstWorktree = 提交⇄工作区（夹具脏 docs.md）；否则提交⇄父提交
      git_commit_changes: (a: Record<string, unknown>) => {
        const commit = String(a.commit);
        if (a.againstWorktree) {
          return commit.startsWith("aaa")
            ? [
                { status: "A", path: "docs.md", old_path: null },
                { status: "M", path: "src/main.txt", old_path: null },
              ]
            : [{ status: "M", path: "docs.md", old_path: null }];
        }
        if (commit.startsWith("ccc")) return [{ status: "A", path: "src/new.txt", old_path: null }];
        if (commit.startsWith("bbb"))
          return [
            { status: "R", path: "src/main.txt", old_path: "src/app.txt" },
            { status: "A", path: "docs.md", old_path: null },
          ];
        return [
          { status: "A", path: "README.md", old_path: null },
          { status: "A", path: "src/app.txt", old_path: null },
        ];
      },
      // unified diff 夹具（面板点变更行 → TextDiffDialog 渲染）
      git_file_diff: () =>
        [
          "diff --git a/docs.md b/docs.md",
          "--- a/docs.md",
          "+++ b/docs.md",
          "@@ -1 +1,2 @@",
          " docs v1",
          "+modified but unstaged",
        ].join("\n"),
      // 提交面板 / v0.66 Git 视图更改页数据源：已暂存 1 + 未暂存 1 + 未跟踪 1；
      // addInitScript 设 __RDIR_MOCK_GIT_STATUS_EXTRA__（porcelain 条目数组）可追加条目
      git_status_full: () => [
        { index_status: "A", worktree_status: " ", path: "src/staged.txt", old_path: null },
        { index_status: " ", worktree_status: "M", path: "docs.md", old_path: null },
        { index_status: "?", worktree_status: "?", path: "untracked.txt", old_path: null },
        ...((window as unknown as { __RDIR_MOCK_GIT_STATUS_EXTRA__?: unknown[] })
          .__RDIR_MOCK_GIT_STATUS_EXTRA__ ?? []),
      ],
      // 目录级状态（详情列表角标）：HOME 直接子项 Notes.txt 未暂存修改 + Documents 子目录聚合（未跟踪）。
      // 非仓库 reject GIT_NOT_REPO（裸串，对齐 Tauri Err(String) 形态）——hook 据此归 null
      // 不渲染行首状态列；空数组 = 仓库但干净 = 状态列仍渲染（空列），两者语义必须区分
      git_status_dir: () =>
        (window as unknown as { __RDIR_MOCK_GIT_REPO__?: boolean }).__RDIR_MOCK_GIT_REPO__
          ? [
              { index_status: " ", worktree_status: "M", path: "Notes.txt", old_path: null },
              { index_status: "?", worktree_status: "?", path: "Documents/pending.txt", old_path: null },
            ]
          : Promise.reject("GIT_NOT_REPO|不是 git 仓库"),
      git_pull: (a: Record<string, unknown>) => {
        gitOps.push({ cmd: "git_pull", args: a });
        return "Already up to date.";
      },
      git_push: (a: Record<string, unknown>) => {
        gitOps.push({ cmd: "git_push", args: a });
        return "Everything up-to-date";
      },
      git_file_fetch_restore: (a: Record<string, unknown>) => {
        gitOps.push({ cmd: "git_file_fetch_restore", args: a });
        return null;
      },
      git_restore_head: (a: Record<string, unknown>) => {
        gitOps.push({ cmd: "git_restore_head", args: a });
        return null;
      },
      git_stage: (a: Record<string, unknown>) => {
        gitOps.push({ cmd: "git_stage", args: a });
        return null;
      },
      git_commit: (a: Record<string, unknown>) => {
        gitOps.push({ cmd: "git_commit", args: a });
        return { short: "ddd4444" };
      },
      // v0.66 Git 视图（git:// 窗格）：仓库概览（分支 / 标签 / 上游 / 待推送）、
      // 行数、未跟踪文件整文件 diff、fetch、新建分支。非仓库概览返回 null（视图转整页错误态）。
      git_repo_info: () =>
        (window as unknown as { __RDIR_MOCK_GIT_REPO__?: boolean }).__RDIR_MOCK_GIT_REPO__
          ? {
              repo_root: HOME,
              branch: "main",
              upstream: "origin/main",
              upstream_short: "bbb2222",
              ahead: 1,
              behind: 0,
              dirty: 3,
              remote_name: "origin",
              remote_url: "git@github.com:cangyunye/R-Dir.git",
              last_fetch_ms: null,
              branches: [
                {
                  name: "main",
                  current: true,
                  upstream: "origin/main",
                  ahead: 1,
                  behind: 0,
                  gone: false,
                  last_hash: "ccc3333",
                  last_subject: "c3: 领先上游一个提交",
                },
                {
                  name: "feature/x",
                  current: false,
                  upstream: null,
                  ahead: 0,
                  behind: 0,
                  gone: false,
                  last_hash: "bbb2222",
                  last_subject: "c2: 重命名 app.txt→main.txt 并追加一行",
                },
              ],
              tags: [{ name: "v1.0", short: "aaa1111" }],
              pending: [
                {
                  hash: "ccc3333ccc3333ccc3333ccc3333ccc3333ccc33",
                  short: "ccc3333",
                  author: "Mock",
                  date_iso: "2026-12-03T12:00:00+08:00",
                  subject: "c3: 领先上游一个提交",
                  is_head: true,
                  parents: "bbb2222bbb2222bbb2222bbb2222bbb2222bbb22",
                },
              ],
            }
          : null,
      // 行数：commit 模式（提交⇄父）给 bbb 的重命名 + 追加；工作区模式给未暂存 docs.md +1
      git_numstat: (a: Record<string, unknown>) =>
        a.commit
          ? [
              { path: "src/main.txt", additions: 1, deletions: 0 },
              { path: "docs.md", additions: 0, deletions: 0 },
            ]
          : [{ path: "docs.md", additions: 1, deletions: 0 }],
      // 未跟踪文件：--no-index /dev/null 整文件新增
      git_untracked_diff: () =>
        [
          "diff --git a/untracked.txt b/untracked.txt",
          "new file mode 100644",
          "index 0000000..e69de29",
          "--- /dev/null",
          "+++ b/untracked.txt",
          "@@ -0,0 +1 @@",
          "+hello",
        ].join("\n"),
      git_fetch: (a: Record<string, unknown>) => {
        gitOps.push({ cmd: "git_fetch", args: a });
        return "";
      },
      git_create_branch: (a: Record<string, unknown>) => {
        gitOps.push({ cmd: "git_create_branch", args: a });
        return null;
      },
      // v0.65 应用自更新：默认无更新 + 非绿色版（更新链路用单元测试覆盖）
      is_portable_mode: () => false,
      "plugin:updater|check": () => null,
      // 插件更新检查：默认返回「已安装且无更新」，addInitScript 设 __RDIR_MOCK_PLUGIN_UPDATES__
      // 可注入 { hasUpdate: true, latest, hostOk, note } 等场景（更新徽标/一键更新回归）
      plugins_check_updates: () => {
        const flags = (
          window as unknown as { __RDIR_MOCK_PLUGIN_UPDATES__?: Record<string, unknown> }
        ).__RDIR_MOCK_PLUGIN_UPDATES__;
        return [
          {
            id: "nfs",
            name: "NFS 网络磁盘",
            description: "",
            kind: "nfs",
            installed: true,
            current: "0.40.0",
            latest: "0.40.0",
            hasUpdate: false,
            hostOk: true,
            note: null,
            ...(flags ?? {}),
          },
        ];
      },
      // v0.40 NFS 伴生进程插件安装链路（默认未安装态；面板三态回归用）
      nfs_plugin_status: () => ({
        source: "external",
        installed: false,
        version: null,
        protocolMatch: false,
        enabled: true,
        error: null,
      }),
      nfs_plugin_import: () => ({
        source: "external",
        installed: true,
        version: "0.40.0",
        protocolMatch: true,
        enabled: true,
        error: null,
      }),
      nfs_plugin_install_online: () => ({
        source: "external",
        installed: true,
        version: "0.40.0",
        protocolMatch: true,
        enabled: true,
        error: null,
      }),
      nfs_plugin_uninstall: () => ({
        source: "external",
        installed: false,
        version: null,
        protocolMatch: false,
        enabled: true,
        error: null,
      }),
      list_openers: () => [],
      list_shells: () => [],
      // ---- 文本比较（v0.29.1 双栏同屏回归用）：超长行 + 正常行混合 ----
      diff_text_files: () => ({
        left: { path: "/mock/home/Notes.txt", localPath: "", isTemp: false, lossy: false, bytes: 100, lines: 6, eol: "lf" },
        right: { path: "/mock/home/Notes.txt", localPath: "", isTemp: false, lossy: false, bytes: 120, lines: 6, eol: "lf" },
        segments: [
          { kind: "eq", leftStart: 1, rightStart: 1, lines: ['const config = {', "  name: 'rdir',"] },
          {
            kind: "del",
            leftStart: 3,
            rightStart: null,
            lines: [
              '  url: "https://example.com/api/v2/endpoint?with=a&very=long&query=string&that=overflows&any=column&width=constraint"',
            ],
          },
          {
            kind: "add",
            leftStart: null,
            rightStart: 3,
            lines: [
              '  url: "https://example.com/api/v3/endpoint?with=a&very=long&query=string&that=overflows&any=column&width=constraint&v=3"',
            ],
          },
          { kind: "eq", leftStart: 4, rightStart: 4, lines: ["}"] },
        ],
        additions: 1,
        deletions: 1,
        same: false,
        coarse: false,
      }),
      // v0.34 文本比较编辑保存（mock 环境不落盘）
      write_text_file: () => {},
      // ---- v0.29.0 右键 VSCode / Git 打开（mock 环境一律未安装，仅验证菜单渲染） ----
      vscode_detected: () => false,
      open_vscode: () => {},
      // 默认空；用例可经 __rdirGitTools 注入（如 Git Bash 空白终端组回归）
      list_git_tools: () => {
        const w = (window as unknown as { __rdirGitTools?: () => unknown[] });
        return w.__rdirGitTools?.() ?? [];
      },
      open_git_tool: () => {},
      // ---- v0.29.0 常用工具条：固定两项（VSCode 借稳定 slug 验证固定行去重） ----
      list_quick_tools: () => [
        { id: "vscode", name: "Visual Studio Code", exec: "/mock/Applications/Visual Studio Code.app", args: "", detected: true },
        { id: "zed", name: "Zed", exec: "/mock/Applications/Zed.app", args: "", detected: true },
      ],
      open_quick_tool: (a) => {
        opened.push(String(a.path));
      },
      add_quick_tool: () => [],
      remove_quick_tool: () => [],
      move_quick_tool: () => [],
      set_quick_tool_args: () => [],
      detect_editors: () => [],
      // ---- 地址栏命令（v0.22.0）：PATH 补全桩 + 执行记录（供用例断言） ----
      complete_commands: (a) => {
        const prefix = String(a.prefix ?? "").toLowerCase();
        return CMDS.filter((c) => c.name.toLowerCase().startsWith(prefix));
      },
      run_command: (a) => {
        const input = String(a.input ?? "");
        const head = input.trim().split(/\s+/)[0] ?? "";
        if (!CMDS.some((c) => c.name === head)) {
          // 与真实后端一致（i18n 码化）：首 token 不在 PATH → CMD_NOT_FOUND|详情
          // （前端剥码显示「未找到命令：…」，notFoundPrefix 场景合并为「也不是 PATH 中的命令」）
          // 注意真实 Tauri invoke 拒绝透传原始错误串（非 Error 对象），mock 必须一致
          throw `CMD_NOT_FOUND|未找到命令：${head}（不在 PATH 中）`;
        }
        runCmds.push({ input, cwd: String(a.cwd ?? "") });
        return null;
      },
      // ---- 原生拖出（fix/search-drag OLE 失败回落指针链的 e2e 取证）----
      // 默认不桩化（invoke 抛「未桩化的命令」→ 探测失败 → 与真机不可用同构，HTML5/指针链
      // 照旧）；预置 sessionStorage rdir.e2e.ole-probe=1 才启用：空列表=探测成功（0），
      // rdir.e2e.ole-fail=1 时带路径调用抛错 → SearchPanel OLE 分支走 catch 回落指针链
      drag_out_files: (a) => {
        let ole = false;
        try {
          ole = sessionStorage.getItem("rdir.e2e.ole-probe") === "1";
        } catch {
          /* ignore */
        }
        if (!ole) throw "[e2e mock] 未启用原生拖出（rdir.e2e.ole-probe）";
        const paths = (a?.paths ?? []) as unknown[];
        if (paths.length === 0) return 0;
        let fail = false;
        try {
          fail = sessionStorage.getItem("rdir.e2e.ole-fail") === "1";
        } catch {
          /* ignore */
        }
        if (fail) throw "OLE_FAIL_FOR_E2E";
        return 1;
      },
      // ---- SFTP：一台"已保存密码"的服务器 + 一台需要手输的服务器 ----
      sftp_list_servers: () => SFTP_SERVERS.map((s) => ({ ...s })),
      sftp_connect: (a) => {
        const cfg = a.server as Record<string, unknown> | undefined;
        const id = cfg?.id ? String(cfg.id) : `${cfg?.user}@${cfg?.host}:${cfg?.port}`;
        sftpConnects.push(id);
        const requestId = a.requestId == null ? null : String(a.requestId);
        sftpConnectRequests.push({ id, requestId });
        // 挂起模式（rdir.e2e.sftp-connect-hang=1）：握手卡住不落定，直到 sftp_cancel_connect
        // 以同 requestId 掐断（模拟不可达/半死主机；真实后端另有 30 秒整体时限兜底）
        if (requestId && sessionStorage.getItem("rdir.e2e.sftp-connect-hang") === "1") {
          return new Promise((_resolve, reject) => {
            sftpConnectPending.set(requestId, reject);
          });
        }
        const s = SFTP_SERVERS.find((x) => x.id === id);
        if (s) s.connected = true;
        return { ...(s ?? SFTP_SERVERS[0]), connected: true };
      },
      // 掐断在途建连：挂起模式下的连接以 CANCELLED 落定；连接已结束/未知 id = 空操作
      sftp_cancel_connect: (a) => {
        const requestId = String(a.requestId ?? "");
        sftpConnectCancels.push(requestId);
        const reject = sftpConnectPending.get(requestId);
        if (reject) {
          sftpConnectPending.delete(requestId);
          reject("CANCELLED");
        }
        return null;
      },
      // 仅保存/连接成功都会走这里：按 id 更新可编辑字段（名称/分组/根目录），
      // connected 状态与真实后端一致取自会话池（mock 里即条目自身），不因保存而连接
      sftp_save_server: (a) => {
        const cfg = a.server as Record<string, unknown> | undefined;
        const id = cfg?.id ? String(cfg.id) : `${cfg?.user}@${cfg?.host}:${cfg?.port}`;
        const s = SFTP_SERVERS.find((x) => x.id === id);
        if (s) {
          if (cfg?.name != null) s.name = String(cfg.name);
          if (cfg?.group != null) s.group = String(cfg.group);
          if (cfg?.root !== undefined) s.root = (cfg.root as string | null) ?? null;
        }
        return SFTP_SERVERS.map((x) => ({ ...x }));
      },
      // ---- SFTP 上传（v0.22.2 拖拽上传回归）：写虚拟 FS 并记录供用例断言 ----
      sftp_upload: (a) => {
        const dest = String(a.dest ?? "");
        const name = String(a.name ?? "");
        uploads.push({ local: String(a.local ?? ""), dest, name });
        FS[dest] = FS[dest] ?? [];
        if (!FS[dest].some((f) => f.name === name)) FS[dest].push({ name, size: 42 });
        return `${dest}/${name}`;
      },
      // ---- SFTP 下载（v0.22.0 拖拽对称覆盖回归）：overwrite=false 时同名自动 " (n)"；
      // 粘贴冲突裁决可传 name（改名落点，撞名不再追加序号）----
      sftp_download_to: (a) => {
        const localDir = String(a.localDir ?? "");
        const path = String(a.path ?? "");
        const overwrite = !!a.overwrite;
        const custom = a.name == null ? null : String(a.name);
        downloads.push({ path, localDir, overwrite, name: custom });
        const name = custom ?? path.split("/").filter(Boolean).pop() ?? "download";
        FS[localDir] = FS[localDir] ?? [];
        let finalName = name;
        if (!overwrite && custom == null) {
          let n = 1;
          while (FS[localDir].some((f) => f.name === finalName)) {
            finalName = `${name} (${n})`;
            n += 1;
          }
        } else if (overwrite) {
          const idx = FS[localDir].findIndex((f) => f.name === name);
          if (idx >= 0) FS[localDir].splice(idx, 1);
        }
        FS[localDir].push({ name: finalName, size: 42 });
        return `${localDir}/${finalName}`;
      },
      sftp_remove_server: () => [],
      sftp_disconnect: (a) => {
        const s = SFTP_SERVERS.find((x) => x.id === String(a.id));
        if (s) s.connected = false;
        return null;
      },
      // ---- v0.31 服务器分组整理：拖拽换组 / 分组重命名（改夹具并记录调用） ----
      sftp_set_server_group: (a) => {
        const ids = (a.ids as string[]) ?? [];
        const group = String(a.group);
        for (const s of SFTP_SERVERS) {
          if (ids.includes(s.id)) s.group = group;
        }
        sftpSetGroup.push({ ids: [...ids], group });
        return SFTP_SERVERS.map((s) => ({ ...s }));
      },
      sftp_master_key_status: () => ({ configured: false, active: false }),
      // ---- v0.31 服务器清单导出/导入（浏览器环境无真实凭据，返回固定摘要并记录调用） ----
      sftp_export_servers: (a) => {
        // v0.31.1 用例经 __rdirExportNeedsKey 模拟「清单含明文密码且主密钥未解锁」：
        // 未给主密码 → NEED_MASTER_KEY；密码固定 mk1（其余 = 主密码不正确）
        const w = window as unknown as { __rdirExportNeedsKey?: boolean };
        if (w.__rdirExportNeedsKey && a.masterKey == null) {
          throw new Error("NEED_MASTER_KEY: 存在以明文保存的服务器密码，导出前需用主密码加密");
        }
        if (a.masterKey != null && String(a.masterKey) !== "mk1") {
          throw new Error("主密码不正确");
        }
        sftpExport.push({ target: String(a.target), hasKey: a.masterKey != null });
        return { exported: 3, encrypted: a.masterKey != null };
      },
      sftp_import_servers: (a) => {
        // 用例经 __rdirImportNeedsKey 模拟「文件含密文」：未给主密码 → NEED_MASTER_KEY；
        // 密码固定 mk1（其余 = 主密码不正确），覆盖导入主密码框的完整交互
        const w = window as unknown as { __rdirImportNeedsKey?: boolean };
        if (w.__rdirImportNeedsKey && a.masterKey == null) {
          throw new Error("NEED_MASTER_KEY: 导入文件包含加密密码，需要输入导出时使用的主密码");
        }
        if (a.masterKey != null && String(a.masterKey) !== "mk1") {
          throw new Error("主密码不正确");
        }
        sftpImport.push({ filePath: String(a.filePath), hasKey: a.masterKey != null });
        return { imported: 2, skipped: 1 };
      },
      // ---- v0.37 远程打开临时目录（虚拟占用：2 个文件 3MB；localDir = 设置里配置的目录） ----
      remote_temp_info: (a) => ({
        path: a.localDir ? String(a.localDir) : "/tmp/r-dir-remote",
        files: 2,
        bytes: 3 * 1024 * 1024,
      }),
      remote_temp_clear: () => 3 * 1024 * 1024,
      // ---- v0.31 双击打开远程文件：记录下载并回确定性临时路径（断言 open_path 落点） ----
      // v0.44.0 按服务器分类：<临时根>/sftp/<host>/<文件名>（对齐后端 sftp_host_dir）
      sftp_download: (a) => {
        const p = String(a.path);
        const name = p.split("/").filter(Boolean).pop() ?? "download";
        const host = (p.replace(/^sftp:\/\//, "").split("/")[0].split("@").pop() ?? "")
          .replace(/:\d+$/, "");
        sftpDownloads.push(p);
        return `${a.localDir ? String(a.localDir) : "/tmp/r-dir-remote"}/sftp/${host}/${name}`;
      },
      // ---- v0.44.0 SFTP↔SFTP 中转：写目标虚拟 FS（顶层同名覆盖，同 sftp_upload）并记录 ----
      sftp_relay: (a) => {
        const src = String(a.src ?? "");
        const destDir = String(a.destDir ?? "");
        const name = String(a.name ?? "");
        relays.push({ src, destDir, name, localDir: a.localDir == null ? null : String(a.localDir) });
        const dir = destDir.replace(/\/+$/, "") || destDir;
        FS[dir] = FS[dir] ?? [];
        if (!FS[dir].some((f) => f.name === name)) FS[dir].push({ name, size: 42 });
        return `${dir}/${name}`;
      },
      // ---- v0.48 粘贴到远程前的同名冲突扫描：按虚拟 FS 判同名；同名目录报一条
      // 目录行（「覆盖」= 递归合并）并递归下钻报文件级冲突（语义对齐后端
      // sftp::scan_conflicts；源可为 sftp:// 或本地路径）----
      sftp_scan_conflicts: (a) => {
        const dest = String(a.dest ?? "").replace(/\/+$/, "");
        const findIn = (dir: string, name: string) =>
          (FS[dir] ?? []).find((f) => f.name === name);
        const kindOf = (path: string): "dir" | "file" => {
          const name = path.split("/").filter(Boolean).pop() ?? "";
          const e = findIn(parentOf(path), name);
          return e?.dir ? "dir" : "file";
        };
        const out: {
          src: string;
          dest: string;
          srcKind: "dir" | "file";
          destKind: "dir" | "file";
          suggest: string;
        }[] = [];
        // 建议名 `name_1.ext`（扩展名前插序号，对齐后端 ops::split_ext 契约）
        const suggestOf = (n: string) => {
          const dot = n.lastIndexOf(".");
          const stem = dot > 0 ? n.slice(0, dot) : n;
          const ext = dot > 0 ? n.slice(dot) : "";
          return `${stem}_1${ext}`;
        };
        const scan = (src: string, destDir: string) => {
          const name = src.split("/").filter(Boolean).pop() ?? "";
          const e = findIn(destDir, name);
          if (!e) return;
          const srcIsDir = kindOf(src) === "dir";
          if (srcIsDir && e.dir) {
            // 同名目录：目录行本身也报（「覆盖」= 递归合并），再递归下钻找文件级冲突
            out.push({ src, dest: `${destDir}/${name}`, srcKind: "dir", destKind: "dir", suggest: suggestOf(name) });
            for (const child of FS[src] ?? []) scan(`${src}/${child.name}`, `${destDir}/${name}`);
            return;
          }
          out.push({
            src,
            dest: `${destDir}/${name}`,
            srcKind: srcIsDir ? "dir" : "file",
            destKind: e.dir ? "dir" : "file",
            suggest: suggestOf(name),
          });
        };
        for (const s of (a.paths as string[]) ?? []) scan(String(s), dest);
        return out;
      },
      share_list: () => [],
      plugin: () => null,
      // 文件对话框：用例可经 __rdirDialogOpen / __rdirDialogSave 注入返回路径（缺省取消）
      "plugin:dialog|open": () =>
        (window as unknown as { __rdirDialogOpen?: string | null }).__rdirDialogOpen ?? null,
      "plugin:dialog|save": () =>
        (window as unknown as { __rdirDialogSave?: string | null }).__rdirDialogSave ?? null,
      // plugin-dialog 的 confirm() 底层复用 message 命令，返回值按点击的按钮判定：
      // (await messageCommand(...)) === 'Ok' → 这里恒返回 'Ok'（确认类对话框全部确认）
      "plugin:dialog|message": () => "Ok",
      "plugin:dialog|confirm": () => true,
      "plugin:dialog|ask": () => false,
      "plugin:app|name": () => "R-Dir",
      "plugin:app|version": () => "0.11.0",
      "plugin:app|identifier": () => "com.rfm.app",
      "plugin:opener|open_path": (a) => {
        opened.push(String(a.path));
        return null;
      },
      "plugin:opener|open_url": () => null,
      "plugin:opener|reveal_item_in_dir": () => null,
      "plugin:process|exit": () => null,
      // ---- 无边框窗口自绘控制（feat-titlebar）：记录命令供用例断言 ----
      "plugin:window|minimize": () => {
        winCmds.push("minimize");
        return null;
      },
      "plugin:window|toggle_maximize": () => {
        winCmds.push("toggle_maximize");
        return null;
      },
      // v0.52 mac 即时缩放命令（window-commands.ts 分发）：记录为同一窗口命令，
      // titlebar 用例的接线断言不受平台分发影响
      window_toggle_maximize: () => {
        winCmds.push("toggle_maximize");
        return null;
      },
      "plugin:window|close": () => {
        winCmds.push("close");
        return null;
      },
      "plugin:window|start_dragging": () => null,
      "plugin:window|is_maximized": () => false,
    };

    // 「远程 → 本地」粘贴冲突扫描：与远程扫描共用虚拟 FS 判定（dest 为本地
    // 目录时同样适用），命令名不同、语义一致。
    handlers.sftp_scan_download_conflicts = handlers.sftp_scan_conflicts;

    const callbacks = new Map<number, (data: unknown) => unknown>();
    let nextId = 1;
    /** 记录 opener 打开过的路径，供用例断言"双击用关联程序打开" */
    const opened: string[] = [];
    /** 记录自绘窗口控制发出的窗口命令（minimize / toggle_maximize / close） */
    const winCmds: string[] = [];
    /** PATH 可执行桩：前缀过滤语义与真实后端一致 */
    const CMDS = [
      { name: "git", path: "/usr/bin/git" },
      { name: "gitui", path: "/opt/homebrew/bin/gitui" },
      { name: "grep", path: "/usr/bin/grep" },
    ];
    /** 地址栏执行的命令记录（input + cwd），供用例断言 */
    const runCmds: { input: string; cwd: string }[] = [];
    /** list_dir 调用记录（v0.22.1 标签切换零重读回归用） */
    const listDirCalls: string[] = [];
    /** sftp_upload 记录（v0.22.2 拖拽上传回归用） */
    const uploads: { local: string; dest: string; name: string }[] = [];
    /** sftp_download_to 记录（v0.22.0 拖拽覆盖对称回归用） */
    const downloads: {
      path: string;
      localDir: string;
      overwrite: boolean;
      name: string | null;
    }[] = [];
    /** v0.31 服务器导出/导入调用记录 */
    const sftpExport: { target: string; hasKey: boolean }[] = [];
    const sftpImport: { filePath: string; hasKey: boolean }[] = [];
    /** v0.31 双击打开远程文件的下载记录 */
    const sftpDownloads: string[] = [];
    /** v0.44.0 SFTP↔SFTP 中转调用记录 */
    const relays: { src: string; destDir: string; name: string; localDir: string | null }[] = [];
    /** v0.31 服务器分组整理与连接调用记录（断言「保存」不连接） */
    const sftpSetGroup: { ids: string[]; group: string }[] = [];
    /** git_checkout_branch 调用记录（分支切换 e2e 断言用） */
    const gitCheckouts: { dir: string; branch: string }[] = [];
    /** v0.54 Git 写操作记录（pull/push/stage/commit/restore_head/file_fetch_restore） */
    const gitOps: { cmd: string; args: Record<string, unknown> }[] = [];
    const sftpConnects: string[] = [];
    /** v0.53 建连可取消回归：每次 sftp_connect 的 (服务器 id, requestId) 与取消调用记录 */
    const sftpConnectRequests: { id: string; requestId: string | null }[] = [];
    const sftpConnectCancels: string[] = [];
    /** 挂起模式下的在途连接：requestId → reject（sftp_cancel_connect 命中即以 CANCELLED 落定） */
    const sftpConnectPending = new Map<string, (reason: unknown) => void>();
    /** v0.64.1 系统剪贴板桩：见 handlers.clipboard_read_files。用例改写它 = 模拟外部应用复制/剪切 */
    const sysClipboard: { paths: string[]; cut: boolean | null } = { paths: [], cut: false };
    /** clipboard_clear_files 调用记录（剪切粘贴完成后清空系统剪贴板的回归用） */
    const clipboardClears: unknown[] = [];
    /** copy_entries_plan 调用记录（v0.32 同名目录「覆盖」裁决回归用） */
    const copyPlans: {
      paths: string[];
      dest: string;
      resolutions: Record<string, { action: string; name?: string }>;
    }[] = [];
    /** v0.34.1 move_entries_plan / compress_items 调用记录（Alt=移动、压缩回归用） */
    const movePlans: { paths: string[]; dest: string }[] = [];
    const compressCalls: { paths: string[]; targetDir: string; format: string }[] = [];
    /** v0.54 zip 编辑命令调用记录（压缩包查看回归用） */
    const zipEdits: { op: string; path: string; names: string[]; destDir?: string; overwrite?: boolean }[] = [];
    /** extract_archive 调用记录（v0.32 解压回归用） */
    const extractCalls: {
      path: string;
      only?: string[] | null;
      targetDir: string;
      mode?: string;
      password: string | null;
    }[] = [];
    /** v0.46 create_shortcuts 调用记录（快捷链接组回归用） */
    const shortcutCalls: { paths: string[]; toDesktop: boolean }[] = [];

    /** v0.54 事件注册表：事件名 → handler id 集（真实 Tauri 按名过滤，桥按名投递） */
    const eventHandlers = new Map<string, Set<number>>();
    const internals = {
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        if (cmd === "plugin:event|listen") {
          // v0.54：不再把 transformCallback 已存好的真 handler 覆盖成 noop——
          // 保留原回调，测试可经 __RDIR_E2E_EMIT__ 按事件名向前端投递后端事件
          const id = Number(args.handler);
          const name = String(args.event);
          const set = eventHandlers.get(name) ?? new Set<number>();
          set.add(id);
          eventHandlers.set(name, set);
          return id;
        }
        if (cmd === "plugin:event|unlisten") {
          const ids = eventHandlers.get(String(args.event));
          if (ids) ids.delete(Number(args.eventId));
          return null;
        }
        if (cmd === "plugin:event|emit") return null;
        const h = handlers[cmd];
        if (!h) throw new Error(`[e2e mock] 未桩化的命令：${cmd}`);
        // 可注入 IPC 延迟（模拟真实 Tauri 往返耗时）：数字 = 全部命令统一延迟，
        // Record = 按命令名延迟。长列表下 list_dir 要几百毫秒，新建→重命名的
        // 乐观插入/焦点竞态回归用例靠它复现（默认 0 = 原即时语义）。
        const delayCfg = (window as unknown as { __RDIR_IPC_DELAY__?: number | Record<string, number> })
          .__RDIR_IPC_DELAY__;
        const delay =
          typeof delayCfg === "number" ? delayCfg : delayCfg ? (delayCfg[cmd] ?? 0) : 0;
        if (!delay) return h(args);
        return await new Promise((resolve, reject) => {
          window.setTimeout(() => {
            try {
              resolve(h(args));
            } catch (e) {
              reject(e);
            }
          }, delay);
        });
      },
      transformCallback: (cb: (data: unknown) => unknown) => {
        const id = nextId++;
        callbacks.set(id, cb);
        return id;
      },
      unregisterCallback: (id: number) => {
        callbacks.delete(id);
      },
      convertFileSrc: (p: string) => p,
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main", windowLabel: "main" },
      },
    };

    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = internals;
    (window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: () => undefined,
    };
    // v0.54 事件投递桥：用例可直接模拟后端事件（transfer-progress 等）。
    // 只投递该事件名下注册的 handler，形参即 @tauri-apps/api 的 EventObject 信封
    (window as unknown as Record<string, unknown>).__RDIR_E2E_EMIT__ = (
      event: string,
      payload: unknown,
    ) => {
      for (const id of eventHandlers.get(event) ?? []) {
        callbacks.get(id)?.({ event, id: 0, payload });
      }
    };
    // 更新检测（启动静默检查）不走真实网络：GitHub API 一律返回 404，测试保持离线确定
    const origFetch = window.fetch?.bind(window);
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes("api.github.com")) {
        return Promise.resolve(
          new Response(JSON.stringify({ message: "mock" }), { status: 404 }),
        );
      }
      return origFetch ? origFetch(input, init) : Promise.reject(new Error("fetch unavailable"));
    }) as typeof window.fetch;
    (window as unknown as Record<string, unknown>).__RDIR_E2E_MOCK__ = { HOME, FS, opened, winCmds, runCmds, listDirCalls, uploads, downloads, sftpExport, sftpImport, sftpDownloads, relays, sftpSetGroup, sftpConnects, sftpConnectRequests, sftpConnectCancels, copyPlans, movePlans, compressCalls, extractCalls, shortcutCalls, gitCheckouts, gitOps, zipEdits, sysClipboard, clipboardClears, servers: SFTP_SERVERS };
  });
}

/**
 * v0.41 预览栏默认开启：右侧覆盖式拉门（360px，内容区右缘全高）会盖住右窗格头、
 * 分屏右窗格与网格右缘条目——与预览无关、需要完整内容区交互的用例（分屏/拖拽/
 * 网格/右键溢出等）在 beforeEach 里调用本函数恢复 v0.41 前的「默认关闭」世界。
 * 必须在 goto 之前调用（addInitScript 在应用脚本运行前写 localStorage）。
 */
export async function disablePreview(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem(
      "rfm.preview",
      JSON.stringify({ enabled: false, expanded: true, width: 360 }),
    );
  });
}
