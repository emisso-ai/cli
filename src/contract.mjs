import packageInfo from "../package.json" with { type: "json" };

export const VERSION = packageInfo.version;
export const CLIENT_NAME = `emisso-cli/${VERSION}`;
export const CLI_CONTRACT = 1;

export function withContract(envelope, mode, next) {
  return {
    ...envelope,
    meta: { ...envelope.meta, ...(mode ? { mode } : {}), cli_contract: CLI_CONTRACT },
    next: next ?? envelope.next ?? [],
  };
}

// Comandos informativos: nunca se ejecutan ni interpolan en una shell por el CLI.
export const nextCommand = (command, purpose) => ({ command, purpose });
export const shellArg = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;
