import assert from "node:assert/strict";
import { test } from "node:test";
import { publicCatalog } from "../src/public-catalog.mjs";

const pages = [
  ["legal/seguridad", "seguridad"],
  ["legal/privacidad", "privacy"],
  ["legal/terminos", "terms"],
];

test("fuentes legales usan tres URLs oficiales exactas con GET sin credenciales ni redirects", async (t) => {
  const requests = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, options) => {
    requests.push({ url: url.href, options });
    return new Response("# Documento público\nContenido sintético.", { headers: { "content-type": "text/markdown" } });
  };
  for (const [path, remote] of pages) {
    const result = await publicCatalog({ kind: "read-doc", path, env: { EMISSO_API_URL: "http://localhost:1234", EMISSO_CONNECT_API_KEY: "synthetic-unused-key" } });
    assert.equal(result.meta.source, `https://www.emisso.ai/es/${remote}.md`);
    assert.equal(result.meta.origin, "https://www.emisso.ai");
    assert.equal(result.meta.canonical_origin, true);
    assert.equal(result.meta.canonical_url, `https://www.emisso.ai/es/${remote}`);
    assert.equal(result.data.path, path);
    assert.match(result.data.markdown, /Contenido sintético/);
  }
  assert.equal(requests.length, 3);
  for (const { options } of requests) {
    assert.equal(options.method, "GET");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.authorization, undefined);
    assert.equal(options.headers.cookie, undefined);
  }
  await assert.rejects(publicCatalog({ kind: "read-doc", path: "https://example.com/secret", env: {} }), (error) => error.envelope.error.code === "invalid_doc_path");
  assert.equal(requests.length, 3);
});

test("índice y búsqueda descubren las fuentes oficiales sin fingir que leyeron su contenido", async (t) => {
  const requests = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url) => {
    requests.push(url.href);
    return url.pathname === "/llms.txt"
      ? new Response("[Guía](/docs/guia)", { headers: { "content-type": "text/markdown" } })
      : new Response("[]", { headers: { "content-type": "application/json" } });
  };
  const index = await publicCatalog({ kind: "docs", env: {} });
  assert.deepEqual(index.data.slice(-3).map((entry) => entry.path), pages.map(([path]) => path));
  for (const [path, query] of [["legal/seguridad", "seguridad"], ["legal/privacidad", "privacidad"], ["legal/terminos", "términos"]]) {
    const result = await publicCatalog({ kind: "docs", query, env: {} });
    assert.equal(result.data[0].path, path);
    assert.equal(result.data[0].content_read, false);
    assert.equal(result.meta.additional_sources[0].content_read, false);
    assert.match(result.next[0].command, /emisso docs read 'legal\//);
  }
  const unrelated = await publicCatalog({ kind: "docs", query: "licitaciones", env: {} });
  assert.equal(unrelated.data.length, 0);
  assert.ok(requests.every((url) => url.startsWith("https://connect.emisso.ai/")));
});

test("lectura legal conserva errores de HTTP y rechaza HTML en lugar de Markdown", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => new Response("error privado sintético", { status: 302, headers: { location: "https://example.com" } });
  await assert.rejects(publicCatalog({ kind: "read-doc", path: "legal/seguridad", env: {} }), (error) => {
    assert.equal(error.envelope.error.code, "public_source_unavailable");
    assert.equal(error.envelope.meta.source, "https://www.emisso.ai/es/seguridad.md");
    assert.ok(!JSON.stringify(error.envelope).includes("privado sintético"));
    return true;
  });
  globalThis.fetch = async () => new Response("<!doctype html><html>sin guía</html>", { headers: { "content-type": "text/markdown" } });
  await assert.rejects(publicCatalog({ kind: "read-doc", path: "legal/privacidad", env: {} }), (error) => error.envelope.error.code === "invalid_response");
});
