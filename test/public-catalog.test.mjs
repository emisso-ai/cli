import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { publicCatalog } from "../src/public-catalog.mjs";

// Contrato mínimo inventado para probar el lector, no un snapshot de proveedores.
const openapi = { openapi: "3.1.0", info: { title: "Fixture público", version: "1" },
  tags: [{ name: "ejemplo", description: "Sistema de prueba" }],
  paths: { "/v1/tools/ejemplo.filas.consultar/execute": { post: {
    summary: "Consultar filas de prueba", tags: ["ejemplo"],
    requestBody: { content: { "application/json": { schema: { properties: { input: { $ref: "#/components/schemas/Input" } } } } } },
    responses: { "200": { content: { "application/json": { schema: { properties: { data: { $ref: "#/components/schemas/Output" } } } } } } },
  } } },
  components: { schemas: {
    Input: { type: "object", properties: { limite: { type: "integer", maximum: 20 } } },
    Output: { type: "object", properties: { filas: { type: "array", items: { type: "object", properties: { id: { type: "string" }, detalle: { anyOf: [{ type: "string" }, { type: "null" }] } } } } } },
  } },
};

async function source(t, handler, contentType) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, authorization: req.headers.authorization });
    const value = handler(new URL(req.url, "http://localhost"));
    res.setHeader("content-type", contentType ?? (typeof value === "string" ? "text/markdown" : "application/json"));
    res.end(typeof value === "string" ? value : JSON.stringify(value));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const env = { EMISSO_API_URL: `${origin}/api/v1`, EMISSO_CONNECT_API_KEY: "synthetic-key-must-not-leave-process" };
  return { origin, requests, catalog: (options) => publicCatalog({ ...options, env }) };
}

test("búsqueda de docs conserva coincidencias del contenido, anclas y una ruta legible sin enviar credencial", async (t) => {
  const query = "F30-1 & nómina";
  const f = await source(t, (url) => {
    if (url.pathname === "/api/search") {
      assert.equal(url.searchParams.get("query"), "f30 1 nomina");
      return [
        { type: "text", content: "El archivo de nómina sirve para solicitar F30-1.", url: "/docs/sistemas/previred#certificados", breadcrumbs: ["Sistemas", "Previred"] },
        { type: "page", content: "Fuente de otro sitio", url: "https://outside.invalid/docs/sistemas/previred" },
        { type: "page", content: "Ruta que no es documentación", url: "/api/v1/connections" },
      ];
    }
    assert.equal(url.pathname, "/llms.mdx/sistemas/previred");
    return "# Previred\nEl archivo permite solicitar F30-1; no entrega el certificado final.";
  });
  const result = await f.catalog({ kind: "docs", query });
  assert.equal(result.data.length, 1);
  const entry = result.data[0];
  assert.equal(entry.content, "El archivo de nómina sirve para solicitar F30-1.");
  assert.deepEqual(entry.breadcrumbs, ["Sistemas", "Previred"]);
  assert.equal(entry.url, `${f.origin}/docs/sistemas/previred#certificados`);
  assert.equal(entry.markdown_url, `${f.origin}/llms.mdx/sistemas/previred`);
  const read = await f.catalog({ kind: "read-doc", path: entry.path });
  assert.match(read.data.markdown, /no entrega el certificado final/);
  assert.equal(result.meta.account_required, false);
  assert.ok(f.requests.every((request) => request.authorization === undefined));
});

test("fuentes públicas aceptan JSON compatible con extensiones y una búsqueda vacía válida", async (t) => {
  let entries = [{ type: "future-result", content: "Guía", url: "/docs/sistemas/sii", new_field: true }];
  const f = await source(t, () => entries, "Application/vnd.emisso+json; charset=utf-8");
  assert.equal((await f.catalog({ kind: "docs", query: "sii" })).data[0].content, "Guía");
  entries = [];
  assert.deepEqual((await f.catalog({ kind: "docs", query: "sin-coincidencias" })).data, []);
  const catalog = await source(t, () => openapi, "application/json; charset=UTF-8");
  assert.ok((await catalog.catalog({ kind: "tools" })).data.length > 0);
});

test("búsqueda malformada falla aunque también contenga un resultado válido", async (t) => {
  let entries;
  const f = await source(t, () => entries);
  const valid = { type: "page", content: "SII", url: "/docs/sistemas/sii" };
  for (const malformed of [null, 1, [], {}, { ...valid, content: null }, { ...valid, url: 4 }, { ...valid, breadcrumbs: "Sistemas" }, { ...valid, url: "http://[broken" }]) {
    entries = [valid, malformed];
    await assert.rejects(f.catalog({ kind: "docs", query: "sii" }), (error) => error.exitCode === 1 && error.envelope.error.code === "invalid_response");
  }
});

test("Markdown real e índice canónico funcionan en ambos tipos de texto y en un origen local", async (t) => {
  for (const contentType of ["text/plain; charset=utf-8", "text/markdown; charset=utf-8"]) {
    const f = await source(t, (url) => url.pathname === "/llms.txt"
      ? "# Emisso\n- [SII](https://connect.emisso.ai/docs/sistemas/sii): Documentación.\n- [Externo](https://outside.invalid/docs/sistemas/otro)"
      : "# SII\n<details><summary>Ejemplo</summary>Markdown con HTML permitido.</details>", contentType);
    const index = await f.catalog({ kind: "docs" });
    assert.equal(index.data.length, 4);
    assert.equal(index.data[0].url, f.origin + "/docs/sistemas/sii");
    const page = await f.catalog({ kind: "read-doc", path: index.data[0].path });
    assert.match(page.data.markdown, /Markdown con HTML permitido/);
  }
});

test("HTML, Markdown vacío e índice sin enlaces no se presentan como documentación válida", async (t) => {
  for (const [contentType, body] of [
    ["text/html", "<html><body>Inicia sesión</body></html>"],
    ["text/plain", "<!-- proxy -->\n<!DOCTYPE html><html><body>Inicia sesión</body></html>"],
    ["text/markdown", "<html><body>Inicia sesión</body></html>"],
    ["text/markdown", "  \n"],
  ]) {
    const f = await source(t, () => body, contentType);
    for (const options of [{ kind: "docs" }, { kind: "read-doc", path: "sistemas/sii" }]) {
      await assert.rejects(f.catalog(options), (error) => error.exitCode === 1 && error.envelope.error.code === "invalid_response" && error.envelope.meta.mode === "public");
    }
  }
  const f = await source(t, () => "# Documentación\nRespuesta incompleta.");
  await assert.rejects(f.catalog({ kind: "docs" }), (error) => error.envelope.error.code === "invalid_response");
});

test("JSON con tipo incorrecto y catálogo con estructura inválida fallan explícitamente", async (t) => {
  const html = await source(t, () => openapi, "text/html; charset=utf-8");
  await assert.rejects(html.catalog({ kind: "tools" }), (error) => error.envelope.error.code === "invalid_catalog");
  const search = await source(t, () => [], "text/plain");
  await assert.rejects(search.catalog({ kind: "docs", query: "sii" }), (error) => error.envelope.error.code === "invalid_response");
  let document;
  const f = await source(t, () => document);
  for (const malformed of [{ paths: [], tags: [] }, { paths: {}, tags: [null] }, { paths: { "/v1/example": null }, tags: [] }]) {
    document = malformed;
    await assert.rejects(f.catalog({ kind: "tools" }), (error) => error.envelope.error.code === "invalid_catalog");
  }
});

test("catálogo sin metadata ni hints sigue siendo legible; schemas se resuelven y el efecto es desconocido", async (t) => {
  const f = await source(t, () => openapi);
  const result = await f.catalog({ kind: "tool", id: "ejemplo.filas.consultar" });
  assert.equal(result.meta.catalog_version, null);
  assert.equal(result.meta.publication_version, null);
  assert.equal(result.meta.catalog_schema, null);
  assert.equal(result.data.effect, "unknown");
  assert.equal(result.data.annotations, null);
  assert.equal(result.data.inputSchema.properties.limite.maximum, 20);
  assert.equal(result.data.outputSchema.properties.filas.items.properties.id.type, "string");
  assert.deepEqual(result.data.outputSchema.properties.filas.items.properties.detalle.anyOf, [{ type: "string" }, { type: "null" }]);
  assert.ok(!JSON.stringify([result.data.inputSchema, result.data.outputSchema]).includes('"$ref"'));
  assert.ok(result.next.every(({ command }) => command.startsWith("emisso docs read ")));
  assert.equal(result.data.demo, undefined);
  await assert.rejects(f.catalog({ kind: "tool", id: "ejemplo.filas.consultar", example: true }),
    (error) => error.envelope.error.code === "example_not_available");
});

test("un schema local referenciado ausente falla en vez de inventar el contrato", async (t) => {
  const broken = structuredClone(openapi);
  delete broken.components.schemas.Input;
  const f = await source(t, () => broken);
  await assert.rejects(f.catalog({ kind: "tool", id: "ejemplo.filas.consultar" }),
    (error) => error.envelope.error.code === "invalid_catalog");
});
