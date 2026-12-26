import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const bin = fileURLToPath(new URL("../bin/emisso.mjs", import.meta.url));
const ID = "6f1c2a1e-7d0b-4c55-9a3e-2f5b8c1d4e6a";
const DATOS = ["--nombre", "Ana Prueba", "--correo", "ana@example.com", "--carrera", "Informática", "--universidad", "U. de Prueba", "--anio", "4", "--desde", "2027-01-04", "--jornada", "completa"];
const con = (opcion, valor) => DATOS.map((item, i) => (DATOS[i - 1] === opcion ? valor : item));
const TOOLS = [
  { name: "quien_soy", inputSchema: { type: "object" } },
  { name: "mostrar_proyecto", inputSchema: { type: "object" } },
  { name: "responder", inputSchema: { type: "object", properties: { pregunta: { type: "string" } }, required: ["pregunta"] } },
];

async function servidor(t, handler) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = { url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
    requests.push(request);
    handler(request, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  return { origin: `http://127.0.0.1:${server.address().port}`, requests };
}

const mcp = (t, { tools = TOOLS, sse = false } = {}) => servidor(t, ({ body }, res) => {
  if (body.id === undefined) { res.statusCode = 202; res.end(); return; }
  const result = body.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: {} } : { tools };
  const mensaje = JSON.stringify({ jsonrpc: "2.0", id: body.id, result });
  res.setHeader("mcp-session-id", "sesion-1");
  if (!sse) { res.setHeader("content-type", "application/json"); res.end(mensaje); return; }
  // Deja el flujo abierto: el cliente no debe esperar a que cierre.
  res.setHeader("content-type", "text/event-stream");
  res.write(`event: message\ndata: ${mensaje}\n\n`);
});

function run(args, env = {}) {
  return new Promise((resolve, reject) => execFile(process.execPath, [bin, ...args], {
    env: { PATH: process.env.PATH, EMISSO_TIMEOUT_MS: "3000", EMISSO_CONNECT_API_KEY: "synthetic-unused-key", ...env }, timeout: 10000,
  }, (error, stdout, stderr) => {
    if (error && typeof error.code !== "number") return reject(error);
    resolve({ code: error?.code ?? 0, output: JSON.parse(stdout || stderr) });
  }));
}

for (const sse of [false, true]) {
  test(`con sólo la URL revisa el servidor y no envía nada a Emisso (${sse ? "SSE" : "JSON"})`, async (t) => {
    const candidato = await mcp(t, { sse });
    const emisso = await servidor(t, (_req, res) => res.end("{}"));
    const { code, output } = await run(["postular", `${candidato.origin}/mcp`], { EMISSO_POSTULACIONES_URL: emisso.origin });
    assert.equal(code, 0);
    assert.equal(output.data.enviado, false);
    assert.deepEqual(output.data.herramientas, ["quien_soy", "mostrar_proyecto", "responder"]);
    assert.deepEqual(output.data.problemas, ["El servidor es local. Publícalo con HTTPS para postular."]);
    assert.equal(emisso.requests.length, 0);
    assert.equal(candidato.requests.at(-1).headers["mcp-session-id"], "sesion-1");
    assert.ok(candidato.requests.every(({ headers }) => !headers.authorization && !headers.cookie));
  });
}

test("dice qué le falta al servidor", async (t) => {
  const candidato = await mcp(t, { tools: [
    { name: "quien_soy", inputSchema: { type: "object", properties: { idioma: {} }, required: ["idioma"] } },
    { name: "responder", inputSchema: { type: "object" } },
  ] });
  const { output } = await run(["postular", candidato.origin]);
  assert.equal(output.data.listo, false);
  assert.deepEqual(output.data.problemas.slice(0, 3), [
    "quien_soy exige argumentos que no se van a enviar: idioma.",
    "Falta la herramienta mostrar_proyecto.",
    "responder tiene que recibir el argumento pregunta.",
  ]);
});

test("un servidor que no está listo no se postula aunque vengan los datos", async (t) => {
  const candidato = await mcp(t);
  const emisso = await servidor(t, (_req, res) => res.end("{}"));
  const { code, output } = await run(["postular", candidato.origin, ...DATOS, "--enlace", "https://github.com/ana", "--enlace", "https://ana.dev"], { EMISSO_POSTULACIONES_URL: emisso.origin });
  assert.equal(code, 1);
  assert.equal(output.error.code, "mcp_not_ready");
  assert.equal(emisso.requests.length, 0);
});

test("confirmar envía el código sin espacios y conserva el error de Emisso", async (t) => {
  let ok = true;
  const emisso = await servidor(t, (_req, res) => {
    res.statusCode = ok ? 200 : 400;
    res.end(JSON.stringify(ok ? { data: { id: ID, estado: "entrevistando" } } : { error: { code: "codigo_invalido", message: "El código no es válido.", suggested_fix: "Revisa el correo." } }));
  });
  const env = { EMISSO_POSTULACIONES_URL: emisso.origin };
  const bien = await run(["postular", "confirmar", ID, "--codigo", "482 913"], env);
  assert.equal(bien.code, 0);
  assert.equal(bien.output.data.estado, "entrevistando");
  assert.equal(emisso.requests[0].url, "/api/postulaciones/confirmar");
  assert.deepEqual(emisso.requests[0].body, { id: ID, codigo: "482913" });
  ok = false;
  const mal = await run(["postular", "confirmar", ID, "--codigo", "000000"], env);
  assert.equal(mal.code, 1);
  assert.equal(mal.output.error.code, "codigo_invalido");
});

test("rechaza argumentos incompletos y direcciones inseguras antes de hacer red", async (t) => {
  const candidato = await mcp(t);
  for (const args of [
    ["postular"], ["postular", "tu-dominio"], ["postular", "http://example.com/mcp"], ["postular", "https://u:p@example.com/mcp"],
    ["postular", candidato.origin, "--nombre", "Ana", "--correo", "ana@example.com"], ["postular", candidato.origin, "--enlace", "https://ana.dev"],
    ["postular", candidato.origin, ...con("--anio", "9")], ["postular", candidato.origin, ...con("--desde", "2027-02-30")], ["postular", candidato.origin, ...con("--jornada", "media")],
    ["postular", candidato.origin, ...DATOS, "--enlace", "http://ana.dev"], ["postular", candidato.origin, ...DATOS, ...Array(4).fill(["--enlace", "https://ana.dev"]).flat()], ["postular", candidato.origin, "--connector", "sii"],
    ["postular", "confirmar", "no-es-un-id", "--codigo", "123456"], ["postular", "confirmar", ID], ["postular", "confirmar", ID, "--codigo", "12"],
  ]) assert.equal((await run(args)).code, 2, args.join(" "));
  assert.equal(candidato.requests.length, 0);
});
