import { spawn } from "node:child_process";

import { withPinnedNodePath } from "./mise-toolchain-env.mjs";

const [requestedCommand, ...args] = process.argv.slice(2);
if (!requestedCommand) {
  console.error("Usage: node scripts/mise-run.mjs <command> [...args]");
  process.exit(1);
}

// 修复原因：Windows 上 pnpm 可能是 mise 提供的独立 pnpm.exe，也可能是 npm 全局安装的 pnpm.cmd；
// 写死 `pnpm.cmd` 会在只有 pnpm.exe 的环境找不到命令。统一用裸 `pnpm` 交给 shell 解析，
// 与 packages/desktop/scripts/ensure-local-runtime-assets.mjs 的约定一致。
const child = spawn(requestedCommand, args, {
  cwd: process.cwd(),
  env: withPinnedNodePath(process.env, process.execPath),
  // Windows 上解析 PATH 中的 .exe/.cmd 入口需要 shell。
  shell: process.platform === "win32",
  stdio: "inherit",
});

child.on("error", (error) => {
  console.error(`[mise-run] failed to start ${requestedCommand}: ${error.message}`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
