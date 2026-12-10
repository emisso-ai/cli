import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import packageInfo from "../package.json" with { type: "json" };
import { rankActions } from "../src/search.mjs";

const BIN = fileURLToPath(new URL("../bin/emisso.mjs", import.meta.url));
const SECRET = "connect_sk_synthetic_private_never_public";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const PUB_A = "a".repeat(40);
const PUB_B = "b".repeat(40);
const ID = "banco.movimientos.consultar";
const RETIRED = "banco.cartola.consultar";
const ADDED = "sii.boletas.consultar";

function operation(id, field = "periodo", scope = "banco:read") {
  return { summary: id === ID ? "Consultar movimientos bancarios" : "Consultar " + id.split(".")[1],
    description: "Permite consultar movimientos persistidos de una cuenta bancaria; revisa cobertura antes de calcular.",
    tags: [id.split(".")[0]], security: [{ oauth2: [scope] }],
    "x-emisso-hints": { readOnly: true, destructive: false, idempotent: true, openWorld: false },
    parameters: [{ in: "header", name: "X-Connect-Connection", required: true }],
    requestBody: { content: { "application/json": { schema: { properties: { input: {
      type: "object", properties: { [field]: { type: "string" } }, required: [field],
    } } } } } },
    responses: { 200: { content: { "application/json": { schema: { properties: { data: {
      type: "object", properties: { filas: { type: "array", items: { type: "object" } } },
    } } } } } } },
  };
}

function catalog(hash, entries) {
  return { openapi: "3.1.0", info: { "x-emisso-catalog": { version: hash, schema: 1 } },
    tags: [{ name: "banco", description: "Banco sintético" }, { name: "sii", description: "SII" }],
    paths: Object.fromEntries(entries.map(([id, op]) => ["/v1/tools/" + id + "/execute", { post: op }])),
  };
}

async function fixture(t, initialHandler) {
  let handler = initialHandler;
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    const request = { method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : undefined };
    requests.push(request);
    handler(request, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  const origin = "http://127.0.0.1:" + server.address().port;
  return { requests, origin, handle: (next) => { handler = next; },
    run(args, env = {}) {
      return new Promise((resolve, reject) => execFile(process.execPath, [BIN, ...args], {
        env: { PATH: process.env.PATH, EMISSO_API_URL: origin + "/api/v1", EMISSO_CONNECT_API_KEY: SECRET, ...env },
        timeout: 10000, maxBuffer: 12 * 1024 * 1024,
      }, (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") return reject(error);
        resolve({ code: error?.code ?? 0, stdout, stderr, output: stdout ? JSON.parse(stdout) : stderr ? JSON.parse(stderr) : null });
      }));
    },
  };
}

function send(res, body, { status = 200, hash = HASH_A, publication = PUB_A } = {}) {
  res.statusCode = status;
  res.setHeader("content-type", typeof body === "string" ? "text/markdown" : "application/json");
  if (hash) res.setHeader("x-emisso-catalog-version", hash);
  if (publication) res.setHeader("x-emisso-publication-version", publication);
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}
const docResults = [{ type: "text", content: "Movimientos disponibles según cobertura.", url: "/docs/sistemas/banco#cobertura" }];

test("el mismo bin observa alta, cambio, retiro, guía nueva y rollback A→B→A con un OpenAPI por comando", async (t) => {
  let revision = "A";
  const a = catalog(HASH_A, [[ID, operation(ID)], [RETIRED, operation(RETIRED)]]);
  const b = catalog(HASH_B, [[ID, operation(ID, "desde", "banco:movimientos:read")], [ADDED, operation(ADDED)]]);
  const f = await fixture(t, (req, res) => {
    const isA = revision === "A";
    const options = { hash: isA ? HASH_A : HASH_B, publication: isA ? PUB_A : PUB_B };
    if (req.url === "/docs/openapi.json") return send(res, isA ? a : b, options);
    if (req.url.startsWith("/api/search?")) return send(res, [{ ...docResults[0], content: "Guía " + revision }], options);
    return send(res, "# Guía " + revision, options);
  });
  for (const current of ["A", "B", "A"]) {
    revision = current;
    const isA = revision === "A";
    const before = f.requests.filter((req) => req.url === "/docs/openapi.json").length;
    const listed = await f.run(["actions", "list", "--json"]);
    assert.equal(listed.code, 0, listed.stderr);
    assert.deepEqual(listed.output.data.map((item) => item.id), isA ? [ID, RETIRED] : [ID, ADDED]);
    assert.equal(listed.output.meta.catalog_version, isA ? HASH_A : HASH_B);
    assert.equal(listed.output.meta.publication_version, isA ? PUB_A : PUB_B);
    assert.equal(listed.output.meta.cli_contract, 1);
    assert.equal(listed.output.meta.mode, "public");
    assert.equal(f.requests.filter((req) => req.url === "/docs/openapi.json").length - before, 1);

    const described = await f.run(["actions", "describe", ID]);
    assert.deepEqual(described.output.data.inputSchema.required, [isA ? "periodo" : "desde"]);
    assert.deepEqual(described.output.data.scopes, [isA ? "banco:read" : "banco:movimientos:read"]);
    assert.equal(described.output.data.requirements.connection_required, true);
    assert.equal(described.output.data.effect, "read");
    const retired = await f.run(["actions", "describe", RETIRED]);
    assert.equal(retired.code, isA ? 0 : 1);
    if (!isA) {
      assert.equal(retired.output.error.code, "tool_not_found");
      assert.equal(retired.output.meta.catalog_version, HASH_B);
      assert.equal(retired.output.meta.publication_version, PUB_B);
    }
    const searched = await f.run(["search", "movimientos"]);
    assert.equal(searched.output.data.docs.data[0].content, "Guía " + revision);
    assert.equal(searched.output.meta.consistent, true);
    assert.equal(searched.output.meta.retries, 0);
    const read = await f.run(["docs", "read", "sistemas/banco"]);
    assert.equal(read.output.data.markdown, "# Guía " + revision);
  }
  assert.ok(f.requests.every((req) => req.headers.authorization === undefined));
  assert.ok(f.requests.every((req) => req.headers["user-agent"] === "emisso-cli/" + packageInfo.version));
  assert.ok(f.requests.every((req) => req.headers["cache-control"] === "no-cache"));
});

test("cambiar sólo guías cambia publicación; legacy y unknown no fingen coherencia; campos nuevos se toleran", async (t) => {
  const modern = catalog(HASH_A, [[ID, operation(ID)]]);
  modern.info["x-emisso-catalog"].future_field = { additive: true };
  let doc = modern;
  let pub = PUB_A;
  let hash = HASH_A;
  const f = await fixture(t, (req, res) => send(res, req.url === "/docs/openapi.json" ? doc : docResults, { hash, publication: pub }));
  const first = await f.run(["search", "movimientos"]);
  pub = PUB_B;
  const changed = await f.run(["search", "movimientos"]);
  assert.equal(first.output.meta.catalog_version, changed.output.meta.catalog_version);
  assert.notEqual(first.output.meta.publication_version, changed.output.meta.publication_version);
  assert.equal(changed.output.meta.consistent, true);
  doc = structuredClone(modern);
  delete doc.info;
  hash = null;
  pub = "unknown";
  const legacy = await f.run(["search", "movimientos"]);
  assert.equal(legacy.code, 0);
  assert.equal(legacy.output.meta.catalog_version, null);
  assert.equal(legacy.output.meta.publication_version, null);
  assert.equal(legacy.output.meta.consistent, null);
  assert.equal(legacy.output.meta.retries, 0);
  assert.ok(legacy.output.next.length);
  doc = structuredClone(modern);
  doc.info["x-emisso-catalog"].schema = 2;
  const incompatible = await f.run(["actions", "list"]);
  assert.equal(incompatible.code, 1);
  assert.equal(incompatible.stdout, "");
  assert.equal(incompatible.output.error.code, "catalog_schema_unsupported");
});

test("ranking parcial ignora acentos/palabras vacías, limita y conserva términos sin coincidencia", async (t) => {
  const doc = catalog(HASH_A, [[ID, operation(ID)], [RETIRED, operation(RETIRED)]]);
  const f = await fixture(t, (_req, res) => send(res, doc));
  const result = await f.run(["actions", "list", "--query", "¿Puedo consultar los MOVIMIENTOS bancários inexistente?", "--connector", "banco", "--limit", "1"]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.output.data.length, 1);
  assert.equal(result.output.data[0].id, ID);
  assert.ok(result.output.data[0].match.matched_terms.includes("movimientos"));
  assert.ok(result.output.data[0].match.matched_terms.includes("bancarios"));
  assert.deepEqual(result.output.data[0].match.unmatched_terms, ["inexistente"]);
  assert.equal(result.output.meta.total, 2);
  assert.equal(result.output.meta.truncated, true);
  const empty = await f.run(["actions", "list", "--query", "xyzsincoincidencia"]);
  assert.deepEqual(empty.output.data, []);
  assert.match(empty.output.meta.note, /no prueba/);
  assert.equal((await f.run(["actions", "list", "--limit", "0"])).code, 2);
});

test("los términos cortos exigen palabras completas y ver no recupera verificar", () => {
  const actions = [
    { id: "sii.boletas.consultar", title: "Boletas SII", description: "Resumen diario" },
    { id: "otro.conexion.verificar", title: "Verificar", description: "Revisión" },
    { id: "otro.valor.consultar", title: "Casiimposible", description: "Sin relación" },
  ];
  assert.deepEqual(rankActions(actions, "ver sii").map((item) => item.id), ["sii.boletas.consultar"]);
  assert.deepEqual(rankActions([{ id: "banco_estado.movimientos.consultar", title: "Movimientos" }], "banco_estado").map((item) => item.id), ["banco_estado.movimientos.consultar"]);
});

test("search conserva una fuente sana y falla si ambas caen, sin retornar datos anteriores", async (t) => {
  const doc = catalog(HASH_A, [[ID, operation(ID)]]);
  let failed = "docs";
  const f = await fixture(t, (req, res) => {
    const source = req.url === "/docs/openapi.json" ? "actions" : "docs";
    return send(res, source === "actions" ? doc : docResults, { status: failed === source || failed === "both" ? 503 : 200 });
  });
  for (const unhealthy of ["docs", "actions"]) {
    failed = unhealthy;
    const result = await f.run(["search", "movimientos"]);
    assert.equal(result.code, 0);
    assert.equal(result.output.meta.partial, true);
    assert.equal(result.output.data[unhealthy].status, "error");
    assert.equal(result.output.data[unhealthy].data, undefined);
    assert.ok(result.output.data[unhealthy].meta.source.startsWith(f.origin));
    assert.equal(result.output.data[unhealthy === "docs" ? "actions" : "docs"].status, "ok");
  }
  failed = "both";
  const result = await f.run(["search", "movimientos"]);
  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.output.error.code, "search_sources_unavailable");
  assert.equal(result.output.sources.actions.status, "error");
  assert.equal(result.output.sources.docs.status, "error");
});

test("CLI informa fuente malformada en stderr y search conserva sólo la fuente válida", async (t) => {
  const doc = catalog(HASH_A, [[ID, operation(ID)]]);
  const f = await fixture(t, (req, res) => send(res, req.url === "/docs/openapi.json" ? doc : [null]));
  const docs = await f.run(["docs", "search", "movimientos"]);
  assert.equal(docs.code, 1);
  assert.equal(docs.stdout, "");
  assert.equal(docs.output.error.code, "invalid_response");
  assert.equal(docs.output.meta.source, f.origin + "/api/search?query=movimientos");
  const search = await f.run(["search", "movimientos"]);
  assert.equal(search.code, 0);
  assert.equal(search.output.meta.partial, true);
  assert.equal(search.output.data.actions.status, "ok");
  assert.equal(search.output.data.docs.status, "error");
  assert.equal(search.output.data.docs.error.code, "invalid_response");
  assert.equal(search.output.data.docs.data, undefined);
  assert.ok(f.requests.every((req) => req.headers.authorization === undefined));
  assert.ok(!JSON.stringify([docs, search]).includes(SECRET));
});

test("search reconsulta una vez por publicaciones incoherentes, informa persistencia y nunca envía Authorization", async (t) => {
  const doc = catalog(HASH_A, [[ID, operation(ID)]]);
  let docsCalls = 0;
  let settles = true;
  const f = await fixture(t, (req, res) => {
    if (req.url === "/docs/openapi.json") return send(res, doc);
    docsCalls++;
    return send(res, docResults, { publication: settles && docsCalls > 1 ? PUB_A : PUB_B });
  });
  const repaired = await f.run(["search", "movimientos"]);
  assert.equal(repaired.output.meta.consistent, true);
  assert.equal(repaired.output.meta.partial, false);
  assert.equal(repaired.output.meta.retries, 1);
  assert.equal(f.requests.length, 4);
  assert.equal(f.requests.filter((req) => req.url === "/docs/openapi.json").length, 2);
  settles = false;
  const separate = await f.run(["search", "movimientos"]);
  assert.equal(separate.output.meta.consistent, false);
  assert.equal(separate.output.meta.partial, true);
  assert.equal(separate.output.meta.publication_version, null);
  assert.equal(separate.output.data.actions.meta.publication_version, PUB_A);
  assert.equal(separate.output.data.docs.meta.publication_version, PUB_B);
  assert.equal(f.requests.length, 8);
  assert.ok(f.requests.every((req) => req.headers.authorization === undefined));
});

test("example expone sólo la proyección estructurada; describe público nunca concede ejecución", async (t) => {
  const op = operation(ID);
  op["x-emisso-example"] = { input: { periodo: "2026-09" }, output: { filas: [] }, note: "Ejemplo documentado" };
  const doc = catalog(HASH_A, [[ID, op]]);
  const f = await fixture(t, (req, res) => {
    if (req.url === "/docs/openapi.json") return send(res, doc);
    return send(res, { data: { id: ID, annotations: { readOnly: false } } });
  });
  const result = await f.run(["actions", "describe", ID, "--example"]);
  assert.deepEqual(result.output.data.example, op["x-emisso-example"]);
  assert.equal(result.output.meta.example, "documented");
  assert.equal(result.output.meta.executed, false);
  const blocked = await f.run(["execute", ID, "--input", "{}"]);
  assert.equal(blocked.output.error.code, "invalid_arguments");
  assert.ok(f.requests.every((req) => req.method === "GET"));
  assert.equal(f.requests.length, 1, "Un comando operativo no hace ninguna petición");
  delete op["x-emisso-example"];
  const missing = await f.run(["actions", "describe", ID, "--example"]);
  assert.equal(missing.output.error.code, "example_not_available");
  assert.equal(missing.stdout, "");
});

test("docs search usa el buscador existente, --json mantiene JSON y --version proviene del paquete", async (t) => {
  const f = await fixture(t, (_req, res) => send(res, docResults));
  const result = await f.run(["docs", "search", "F30-1 & nómina", "--json"]);
  assert.equal(result.code, 0);
  assert.equal(f.requests[0].url, "/api/search?query=f30%201%20nomina");
  assert.equal(result.output.meta.query, "F30-1 & nómina");
  assert.equal(result.output.meta.search_query, "f30 1 nomina");
  assert.equal(result.output.meta.mode, "public");
  assert.equal(result.output.next[0].command, "emisso docs read 'sistemas/banco'");
  const info = await f.run(["--version", "--json"]);
  assert.equal(info.output.data.version, packageInfo.version);
  assert.equal(f.requests.length, 1);
});

test("search y docs search aceptan varias palabras posicionales sin comillas", async (t) => {
  const doc = catalog(HASH_A, [[ID, operation(ID)]]);
  const f = await fixture(t, (req, res) => send(res, req.url === "/docs/openapi.json" ? doc : docResults));
  const searched = await f.run(["search", "movimientos", "banco"]);
  assert.equal(searched.code, 0, searched.stderr);
  assert.equal(searched.output.meta.query, "movimientos banco");
  const docs = await f.run(["docs", "search", "boletas", "sii"]);
  assert.equal(docs.code, 0);
  assert.equal(docs.output.meta.query, "boletas sii");
  assert.equal(f.requests.at(-1).url, "/api/search?query=boletas%20sii");
});
