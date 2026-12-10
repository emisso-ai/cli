#!/usr/bin/env node
import { run } from "../src/cli.mjs";
import { CliError } from "../src/errors.mjs";

try {
  const result = await run(process.argv.slice(2));
  process.stdout.write(result.help ?? `${JSON.stringify(result.envelope)}\n`);
} catch (error) {
  const failure = error instanceof CliError ? error : new CliError("internal_error", "No se pudo completar el comando.", "Revisa la configuración y el uso con emisso --help.", { exitCode: 1 });
  process.stderr.write(`${JSON.stringify(failure.envelope)}\n`);
  process.exitCode = failure.exitCode;
}
