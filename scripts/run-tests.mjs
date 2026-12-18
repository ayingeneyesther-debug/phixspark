// Runs every tests/*.test.ts file with Node's built-in test runner (no extra test framework needed).
// Lists the files itself so it behaves the same in PowerShell, cmd and bash.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const dir = "tests";
const files = readdirSync(dir)
  .filter((name) => name.endsWith(".test.ts"))
  .sort()
  .map((name) => join(dir, name));

if (files.length === 0) {
  console.error("No test files found in ./tests");
  process.exit(1);
}

const run = spawnSync(process.execPath, ["--import", "tsx", "--test", "--test-reporter=spec", ...files], { stdio: "inherit" });
process.exit(run.status ?? 1);
