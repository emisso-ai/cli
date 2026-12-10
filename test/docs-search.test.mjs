import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { rankDocs } from "../src/search.mjs";

const exec = promisify(execFile);
const bin = fileURLToPath(new URL("../bin/emisso.mjs", import.meta.url));
const entry = (path, content, type = "page", anchor = "") => ({
  path, content, type, url: `https://docs.example/docs/${path}${anchor}`,
  markdown_url: `https://docs.example/llms.mdx/${path}`,
});

test("búsquedas empiezan con cinco resultados, listados con cincuenta y --limit permite ampliar o acotar", async (t) => {
  const rows = Array.from({ length: 52 }, (_, index) => ({
    type: "page", content: `Movimientos del sistema ${index}`, url: `/docs/sistemas/sistema_${index}`,
  }));
  const openapi = {
    tags: rows.map((_, index) => ({ name: `sistema_${index}` })),
    paths: Object.fromEntries(rows.map((_, index) => [`/v1/tools/sistema_${index}.movimientos.consultar/execute`, {
      post: { summary: "Consultar movimientos", tags: [`sistema_${index}`] },
    }])),
  };
  const server = createServer((req, res) => {
    if (req.url === "/llms.txt") {
      res.setHeader("content-type", "text/markdown");
      return res.end(rows.map((row) => `[${row.content}](${row.url})`).join("\n"));
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.url === "/docs/openapi.json" ? openapi : rows));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  const env = { PATH: process.env.PATH, EMISSO_API_URL: `http://127.0.0.1:${server.address().port}/api/v1` };
  async function run(args) {
    return JSON.parse((await exec(process.execPath, [bin, ...args], { env })).stdout);
  }
  for (const args of [["search", "movimientos"], ["docs", "search", "movimientos"], ["docs", "movimientos"], ["docs", "--query", "movimientos"]]) {
    const result = await run(args);
    const sections = args[0] === "search" ? [result.data.actions, result.data.docs] : [result];
    for (const section of sections) {
      assert.equal(section.data.length, 5);
      assert.equal(section.meta.total, 52);
      assert.equal(section.meta.truncated, true);
    }
  }
  for (const args of [["actions", "list"], ["connectors", "list"], ["docs"]]) {
    const result = await run(args);
    assert.equal(result.data.length, 50);
    assert.equal(result.meta.total, args[0] === "docs" ? 55 : 52);
    assert.equal(result.meta.truncated, true);
  }
  const smallest = await run(["search", "movimientos", "--limit", "1"]);
  assert.equal(smallest.data.actions.data.length, 1);
  assert.equal(smallest.data.docs.data.length, 1);
  const expanded = await run(["search", "movimientos", "--limit", "7"]);
  assert.equal(expanded.data.actions.data.length, 7);
  assert.equal(expanded.data.docs.data.length, 7);
  const all = await run(["docs", "search", "movimientos", "--limit", "1000"]);
  assert.equal(all.data.length, 52);
  assert.equal(all.meta.truncated, false);
});

test("docs agrupa antes del límite, explica la consulta efectiva y conserva anclas sin enviar secretos", async (t) => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, authorization: req.headers.authorization });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify([
      { type: "page", content: "Instagram", url: "/docs/sistemas/instagram" },
      ...Array.from({ length: 8 }, () => ({ type: "text", content: "Puedes ver el estado de mi publicación.", url: "/docs/sistemas/instagram#estado" })),
      { type: "page", content: "Movimientos del banco", url: "/docs/sistemas/banco" },
      { type: "text", content: "Los movimientos de la cuenta requieren una conexión autorizada.", url: "/docs/sistemas/banco#movimientos" },
    ]));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const query = "¿Puedo ver movimientos de mi cuenta de banco?";
  const { stdout, stderr } = await exec(process.execPath, [bin, "docs", "search", query, "--limit", "1"], {
    env: { PATH: process.env.PATH, EMISSO_API_URL: `${origin}/api/v1`, EMISSO_CONNECT_API_KEY: "synthetic-private-key" },
  });
  assert.equal(stderr, "");
  const result = JSON.parse(stdout);
  assert.equal(result.meta.query, query);
  assert.equal(result.meta.search_query, "movimientos cuenta banco");
  assert.equal(new URL(requests[0].url, origin).searchParams.get("query"), result.meta.search_query);
  assert.equal(requests[0].authorization, undefined);
  assert.equal(result.meta.total, 2);
  assert.equal(result.meta.truncated, true);
  assert.deepEqual(result.data.map((page) => page.path), ["sistemas/banco"]);
  assert.deepEqual(result.data[0].match.matched_terms, ["movimientos", "cuenta", "banco"]);
  assert.equal(result.data[0].excerpts[0].url, `${origin}/docs/sistemas/banco#movimientos`);
  assert.equal(result.next.length, 1);
  assert.match(result.next[0].command, /sistemas\/banco/);
  assert.ok(!stdout.includes("synthetic-private-key"));
});

test("fragmentos repetidos no ocupan posiciones ni multiplican la puntuación de una página", () => {
  const base = [
    entry("sistemas/a", "Banco A"),
    entry("sistemas/a", "Movimientos disponibles", "text", "#movimientos"),
    entry("sistemas/b", "Banco B"),
    entry("sistemas/b", "Movimientos disponibles", "text", "#movimientos"),
  ];
  const repeated = [...base, ...Array.from({ length: 20 }, () => base[1])];
  assert.deepEqual(rankDocs(repeated, "movimientos"), rankDocs(base, "movimientos"));
  const ranked = rankDocs(repeated, "movimientos");
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].excerpts.length, 1);
  assert.equal(ranked[0].url, "https://docs.example/docs/sistemas/a");
});

test("docs comparte morfología y términos cortos completos, conservando el contenido original y coincidencias parciales", () => {
  const docs = [
    entry("sistemas/otro", "Casiimposible: verificar conexión"),
    entry("sistemas/sii", "SII: facturas", "text", "#facturas"),
    entry("sistemas/resto", "Resultado especializado del buscador"),
  ];
  const found = rankDocs(docs, "¿Puedo facturar con SII inexistente?");
  assert.equal(found[0].path, "sistemas/sii");
  assert.equal(found[0].content, docs[1].content);
  assert.equal(found[0].url, docs[1].url);
  assert.deepEqual(found[0].match.matched_terms, ["facturar", "sii"]);
  assert.deepEqual(found[0].match.unmatched_terms, ["inexistente"]);
  assert.ok(!found[1].match.matched_terms.includes("sii"));
  assert.equal(found.length, docs.length, "No elimina evidencia que el buscador pudo recuperar por otros criterios");
});
