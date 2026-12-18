import { loadConfig } from "../config/load.js";
import { formatReport, runDoctor, summarize } from "../env-check/doctor.js";
import { EngineError } from "../util/errors.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const results = await runDoctor(config);
  console.log(formatReport(results));
  process.exitCode = summarize(results).ok ? 0 : 1;
}

main().catch((error: unknown) => {
  if (error instanceof EngineError) console.error(error.message);
  else console.error("Unexpected error:", error);
  process.exitCode = 1;
});
