/// <reference types="vite/client" />

/** Vite define：构建期注入的 package.json 版本（web 模式 getVersion 不可用时的兜底） */
declare const __APP_VERSION__: string;

/** v0.72 更新日志：构建期由 Vite 插件内置的最近 5 个 CHANGELOG.md 版本段落 */
declare module "virtual:recent-changelog" {
  const markdown: string;
  export default markdown;
}
