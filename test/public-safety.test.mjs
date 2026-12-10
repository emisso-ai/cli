import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const bin = fileURLToPath(new URL("../bin/emisso.mjs", import.meta.url));
async function fixture(t, handler) {
  const requests = [];
  const server = createServer((req, res) => { requests.push({ url: req.url, method: req.method, headers: req.headers }); handler(req, res); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  function run(args, env = {}) {
    return new Promise((resolve, reject) => execFile(process.execPath, [bin, ...args], {
      env: { PATH: process.env.PATH, EMISSO_API_URL: origin, EMISSO_CONNECT_API_KEY: "synthetic-unused-key", ...env },
      timeout: 10000, maxBuffer: 20 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") return reject(error);
      resolve({ code: error?.code ?? 0, stdout, stderr, output: (stdout || stderr) ? JSON.parse(stdout || stderr) : null });
    }));
  }
  return { run, origin, requests };
}

test("login, cuenta, ejecución, sync, demos y flags retirados se rechazan antes de hacer red", async (t) => {
  const f = await fixture(t, (_req, res) => { res.end("unexpected"); });
  for (const args of [
    ["login"], ["logout"], ["connections", "list"], ["connections", "link"],
    ["sync", "request"], ["sync", "get", "sjb_test"], ["execute", "sii.rcv.consultar"],
    ["demo", "list"], ["actions", "list", "--account"], ["actions", "list", "--demo"],
    ["search", "sii", "--input", "{}"], ["search", "sii", "--connection", "conn_test"],
    ["actions", "list", "--api-key", "synthetic-unused-key"],
  ]) {
    const result = await f.run(args);
    assert.equal(result.code, 2, args.join(" "));
    assert.equal(result.output.error.code, "invalid_arguments");
    assert.equal(result.stdout, "");
    assert.ok(!result.stderr.includes("synthetic-unused-key"));
  }
  assert.equal(f.requests.length, 0);
});

test("ayuda y versión JSON funcionan sin red ni configuración válida", async (t) => {
  const f = await fixture(t, (_req, res) => res.end());
  for (const args of [["help", "--json"], ["--help", "--json"], ["actions", "--help", "--json"], ["docs", "read", "--help", "--json"], ["--version", "--json"]]) {
    const result = await f.run(args, { EMISSO_API_URL: "invalid-url", EMISSO_TIMEOUT_MS: "bad" });
    assert.equal(result.code, 0);
    assert.equal(typeof result.output.data.version, "string");
    assert.equal(result.output.meta.mode, "public");
    if (!args.includes("--version")) assert.equal(typeof result.output.data.help, "string");
  }
  assert.equal(f.requests.length, 0);
});

test("rutas inyectadas, límites inválidos y opciones ambiguas fallan antes de leer fuentes", async (t) => {
  const f = await fixture(t, (_req, res) => res.end());
  for (const args of [
    ["actions", "describe", "../../secret"], ["docs", "read", "../secret"],
    ["docs", "read", "https://example.com"], ["docs", "read", "sistemas/sii?x=1"],
    ["docs", "list", "extra"], ["search"], ["docs", "search"],
    ["search", "sii", "--query", "banco"], ["search", "sii", "--limit", "0"],
    ["search", "sii", "--limit", "1001"], ["search", "sii", "--limit", "1.5"],
    ["actions", "list", "--limit", "2", "--limit", "3"],
    ["actions", "list", "--connector", " "], ["--help", "--version", "--json"],
  ]) {
    const result = await f.run(args);
    assert.equal(result.code, 2, args.join(" "));
    assert.equal(result.stdout, "");
  }
  assert.equal(f.requests.length, 0);
});

test("orígenes inseguros, credenciales en URL y timeout inválido no hacen peticiones", async (t) => {
  const f = await fixture(t, (_req, res) => res.end());
  for (const url of ["http://example.com", "https://user:synthetic@example.com", f.origin + "?secret=synthetic", f.origin + "#fragment", "file:///tmp/docs", "invalid-url"]) {
    const result = await f.run(["connectors", "list"], { EMISSO_API_URL: url });
    assert.equal(result.code, 2);
    assert.equal(result.output.error.code, "invalid_api_url");
    assert.ok(!result.stderr.includes("synthetic"));
  }
  const result = await f.run(["docs", "list"], { EMISSO_TIMEOUT_MS: "0" });
  assert.equal(result.output.error.code, "invalid_timeout");
  assert.equal(f.requests.length, 0);
});

test("docs list y docs son el mismo índice; público sólo envía GET sin credenciales", async (t) => {
  const f = await fixture(t, (_req, res) => { res.setHeader("content-type", "text/markdown"); res.end("# Docs\n[Sistema](/docs/sistemas/ejemplo)"); });
  for (const args of [["docs", "list"], ["docs", "--public"]]) {
    const result = await f.run(args);
    assert.equal(result.code, 0);
    assert.equal(result.output.data[0].path, "sistemas/ejemplo");
  }
  assert.ok(f.requests.every(({ method, headers }) => method === "GET" && !headers.authorization && !headers.cookie));
  assert.ok(f.requests.every(({ url }) => url === "/llms.txt"));
});

test("no sigue redirecciones ni reintenta rechazos HTTP", async (t) => {
  let status = 302;
  const f = await fixture(t, (_req, res) => { res.statusCode = status; res.setHeader("location", "/should-not-be-read"); res.end("raw-secret-server-error"); });
  for (const next of [302, 429, 503]) {
    status = next;
    const before = f.requests.length;
    const result = await f.run(["actions", "list"]);
    assert.equal(result.code, 1);
    assert.equal(result.output.error.code, "public_source_unavailable");
    assert.ok(!result.stderr.includes("raw-secret-server-error"));
    assert.equal(f.requests.length - before, 1);
  }
});

test("el timeout aborta la lectura sin reintentar", async (t) => {
  const f = await fixture(t, (_req, _res) => {});
  const result = await f.run(["actions", "list"], { EMISSO_TIMEOUT_MS: "200" });
  assert.equal(result.code, 1);
  assert.equal(result.output.error.code, "request_timeout");
  assert.equal(f.requests.length, 1);
});

test("rechaza cuerpos mayores a 16 MiB con y sin Content-Length", async (t) => {
  let declared = true;
  const f = await fixture(t, (_req, res) => {
    res.setHeader("content-type", "application/json");
    if (declared) { res.setHeader("content-length", String(17 * 1024 * 1024)); res.flushHeaders(); return; }
    res.setHeader("transfer-encoding", "chunked");
    res.end(Buffer.alloc(17 * 1024 * 1024, 32));
  });
  for (const value of [true, false]) {
    declared = value;
    const result = await f.run(["actions", "list"]);
    assert.equal(result.code, 1);
    assert.equal(result.output.error.code, "response_too_large");
    assert.equal(result.stdout, "");
  }
});
