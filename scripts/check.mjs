import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const tests = readdirSync(new URL("../test/", import.meta.url)).filter((name) => name.endsWith(".test.mjs")).map((name) => `test/${name}`);
for (const args of [["scripts/check-syntax.mjs"], ["--test", ...tests]]) {
  const result = spawnSync(process.execPath, args, { cwd, stdio: "inherit" });
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
