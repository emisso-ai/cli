import { withContract } from "./contract.mjs";

export class CliError extends Error {
  constructor(code, message, suggestedFix, { exitCode = 2 } = {}) {
    super(message);
    this.exitCode = exitCode;
    this.envelope = withContract({ error: { code, message, suggested_fix: suggestedFix } }, "public");
  }
}
