import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

execFileSync(process.execPath, ["scripts/test-worker.mjs"], { stdio: "inherit" });
const dir = mkdtempSync(join(tmpdir(), "trace-test-"));
try {
  const outfile = join(dir, "trace.test.cjs");
  await build({
    entryPoints: ["tests/music.test.ts"], bundle: true, platform: "node",
    format: "cjs", outfile, tsconfig: "tsconfig.app.json",
    define: { "import.meta.env.VITE_LOCAL_API": "undefined" },
  });
  execFileSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
