/**
 * i18n 核心：中文原文作 key 的极简翻译层（方案见 docs/archive/i18n-language-pack-plan.md）。
 * - t(key)：查当前语言包 strings，查不到回退 key 本身（即中文原文）——zh 无需语言包。
 * - t(key, params)：替换 {name} 占位符（如 "共 {n} 项"）。
 * - terr(msg)：错误串按 "CODE|中文详情" 格式识别，码查 errors 表，详情原样保留；
 *   无码（纯中文，过渡期）或 "CODE: 详情" 冒号格式（如 NEED_MASTER_KEY，前端按前缀
 *   拦截弹主密码框）原样透传。
 * 语言状态在 React 层（LanguageProvider）持有；非 React 调用方走 setPack 注入的
 * 模块级默认包。
 */

export type Language = "zh" | "zh-Hant" | "en" | "de" | "ja" | "pt" | "es";

/** 语言包（@rdir/l10n/packs/*.json 的形状，见 R-Dir-L10n/schema/pack.schema.json） */
export type Pack = {
  meta: { id: string; name?: string; version?: string; minAppVersion?: string };
  strings: Record<string, string>;
  errors: Record<string, string>;
};

export const LANG_STORAGE_KEY = "rfm.language";

let current: Pack | null = null; // null = 中文（key 即原文）

/** 注入模块级当前包；React 树外的 t/terr 调用走这里 */
export function setPack(pack: Pack | null) {
  current = pack;
}

export function getPack(): Pack | null {
  return current;
}

export function t(
  key: string,
  params?: Record<string, string | number>,
  pack: Pack | null = current,
): string {
  let s = pack?.strings[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      // split/join 等效 replaceAll（tsconfig target ES2020 无 String.replaceAll）
      s = s.split(`{${k}}`).join(String(v));
    }
  }
  return s;
}

/** "CODE|详情" / 纯 "CODE" 识别（"CODE: 详情" 冒号格式不匹配，透传） */
const CODE_RE = /^[A-Z][A-Z0-9_]*(\||$)/;

export function terr(msg: string, pack: Pack | null = current): string {
  if (!CODE_RE.test(msg)) return msg;
  const [code, ...rest] = msg.split("|");
  const translated = pack?.errors[code];
  if (translated) {
    return rest.length > 0 ? `${translated}：${rest.join("|")}` : translated;
  }
  // 无包（zh）或未知码：有详情时剥掉码前缀只留详情（zh 显示与码化前逐字一致），纯码原样透传
  return rest.length > 0 ? rest.join("|") : msg;
}

/** 取消错误码（Rust 各取消路径统一产出；前端据此把取消与真错误区分开） */
export const ERR_CANCELLED = "CANCELLED";

/** 判定错误串是否为取消（码或码|详情）——替代旧的 msg.includes("取消") 中文匹配 */
export function isCancelledError(msg: string): boolean {
  return msg === ERR_CANCELLED || msg.startsWith(`${ERR_CANCELLED}|`);
}

/** 已存在错误码（新建/改名撞名时 Rust 产出；前端据此自动顺延编号重试） */
export const ERR_EXISTS = "EXISTS";

/** 判定错误串是否为已存在（码或码|详情）——不用中文字符串匹配判定错误类型 */
export function isExistsError(msg: string): boolean {
  return msg === ERR_EXISTS || msg.startsWith(`${ERR_EXISTS}|`);
}

/** 疑似二进制错误码（按文本读取读到二进制内容时 Rust 产出；预览试探据此回退「疑似二进制」信息卡） */
export const ERR_NOT_TEXT = "NOT_TEXT";

/** 判定错误串是否为疑似二进制（码或码|详情）——不用中文字符串匹配判定错误类型 */
export function isNotTextError(msg: string): boolean {
  return msg === ERR_NOT_TEXT || msg.startsWith(`${ERR_NOT_TEXT}|`);
}

/** 路径不存在错误码（list_dir 统一导航接口产出：本地 ENOENT / SFTP
 *  SSH_FX_NO_SUCH_FILE / NFS NFS3ERR_NOENT 同码；跳转无效路径时前端据此
 *  回滚路径栏并报错，不再「只变更路径栏、列表空白无提示」） */
export const ERR_NO_SUCH_PATH = "NO_SUCH_PATH";

/** 判定错误串是否为路径不存在（码或码|详情）——不用中文字符串匹配判定错误类型 */
export function isNoSuchPathError(msg: string): boolean {
  return msg === ERR_NO_SUCH_PATH || msg.startsWith(`${ERR_NO_SUCH_PATH}|`);
}

/** 文件被占用错误码（删除/移动/改名撞到进程占用时 Rust 产出：Windows 共享冲突
 *  os error 32/33、Unix EBUSY、回收站「being used/占用」；前端据此弹占用详情
 *  对话框，经 probe_file_lock 列出占用进程） */
export const ERR_IN_USE = "IN_USE";

/** 判定错误串是否为文件被占用（码或码|详情）——不用中文字符串匹配判定错误类型 */
export function isInUseError(msg: string): boolean {
  return msg === ERR_IN_USE || msg.startsWith(`${ERR_IN_USE}|`);
}

/** 读取持久化语言（rfm.language），缺省/非法值回退 zh */
export function loadLanguage(): Language {
  try {
    const v = localStorage.getItem(LANG_STORAGE_KEY);
    if (v === "zh" || v === "zh-Hant" || v === "en" || v === "de" || v === "ja" || v === "pt" || v === "es") return v;
  } catch {
    /* localStorage 不可用（隐私模式等），用默认中文 */
  }
  return "zh";
}

/** 预留：未来"运行时下载语言包"在此异步加载注入；当前语言包均为构建期内置 */
export async function loadPack(_id: string): Promise<Pack | null> {
  return null;
}
