/**
 * 把本地音源服务打成单文件 exe（Node SEA）。
 *
 * 为什么要这一步：桌面端要起一个本地服务做签名、绕 CORS、走系统代理。
 * 如果只给 .cjs，用户机器上必须装了 Node 才能跑 —— 普通用户不会装。
 * 打成 exe 后随安装包发布，双击即用。
 *
 * 流程（Node 20+ 的 SEA 标准步骤）：
 *   1. esbuild 把 server/index.ts 打成单个 cjs
 *   2. node --experimental-sea-config 生成 blob
 *   3. 复制一份 node.exe 当宿主
 *   4. postject 把 blob 注入宿主并标记为 SEA
 *
 * 产出：dist-server/trace-server.exe
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const distDir = path.join(root, "dist-server");
const cjs = path.join(distDir, "trace-server.cjs");
const blob = path.join(distDir, "sea-prep.blob");
const exe = path.join(distDir, "trace-server.exe");
const seaConfig = path.join(root, "sea-config.json");

function run(cmd, args, opts = {}) {
  execFileSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32", ...opts });
}

console.log("[1/4] 打包 server 源码 → cjs");
run("npx", [
  "esbuild",
  "server/index.ts",
  "--bundle",
  "--platform=node",
  "--format=cjs",
  `--outfile=${cjs}`,
  "--external:node:*",
]);

console.log("[2/4] 生成 SEA blob");
run(process.execPath, ["--experimental-sea-config", seaConfig]);

console.log("[3/4] 复制 node 宿主");
fs.copyFileSync(process.execPath, exe);

console.log("[4/4] 注入 blob");
// postject 的注入参数：Windows 上段名是 .text，资源名是 NODE_SEA_BLOB
run("npx", [
  "postject",
  exe,
  "NODE_SEA_BLOB",
  blob,
  "--sentinel-fuse",
  "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
  ...(process.platform === "win32" ? ["--macho-segment-name", "NODE_SEA"] : []),
].filter((x) => x !== "--macho-segment-name" || process.platform !== "win32"));

const size = fs.statSync(exe).size;
console.log(`完成：${exe} (${(size / 1024 / 1024).toFixed(1)} MB)`);
