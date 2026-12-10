import { CliError } from "./errors.mjs";
import { CLIENT_NAME, nextCommand, shellArg, withContract } from "./contract.mjs";
import { normalize, queryTerms, rankActions, rankDocs } from "./search.mjs";

const LIMIT = 16 * 1024 * 1024;
const matches = (value, query) => !query || queryTerms(query).some((word) => normalize(value).includes(word));
const version = (value) => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value) ? value : null;
const publication = (value) => typeof value === "string" && /^[a-f0-9]{40}$/i.test(value) ? value : null;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value) => typeof value === "string" && value.trim().length > 0;

// Sólo un índice de fuentes oficiales, nunca copias ni respuestas sobre su contenido.
const officialPages = [
  { path: "legal/seguridad", title: "Seguridad en Emisso", url: "https://www.emisso.ai/es/seguridad" },
  { path: "legal/privacidad", title: "Política de privacidad", url: "https://www.emisso.ai/es/privacy" },
  { path: "legal/terminos", title: "Términos de servicio", url: "https://www.emisso.ai/es/terms" },
].map((page) => ({ ...page, markdown_url: page.url + ".md", content_read: false }));

function officialLinks(query) {
  if (!query) return officialPages;
  return rankDocs(officialPages.map((page) => ({ ...page, type: "page", content: page.title })), query)
    .filter((page) => page.match.matched_terms.length);
}

function requireFormat(result, format, code = "invalid_response") {
  const compatible = format === "json"
    ? /^application\/(?:[a-z0-9!#$&^_.+-]+\+)?json$/.test(result.content_type)
    : ["text/markdown", "text/plain"].includes(result.content_type);
  if (!compatible) throw new CliError(code, "La fuente pública respondió con un formato inesperado.", "Verifica la publicación de la fuente y vuelve a consultar.", { exitCode: 1 });
  if (format !== "json") {
    // Markdown puede incluir HTML; una página HTML completa o un cuerpo vacío no es una guía.
    const start = result.text.replace(/^(?:\s|<!--[\s\S]*?-->)+/, "");
    if (!nonempty(start) || /^(?:<!doctype\s+html\b|<(?:html|head|body)(?:\s|>))/i.test(start)) {
      throw new CliError(code, "La fuente pública no contiene documentación Markdown válida.", "Verifica la publicación de la fuente y vuelve a consultar.", { exitCode: 1 });
    }
  }
}

function configuration(env) {
  let base;
  try { base = new URL(env.EMISSO_API_URL ?? "https://connect.emisso.ai/api/v1"); } catch {
    throw new CliError("invalid_api_url", "EMISSO_API_URL no es válida.", "Usa una URL HTTPS.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if ((base.protocol !== "https:" && !(base.protocol === "http:" && local)) || base.username || base.password || base.search || base.hash) {
    throw new CliError("invalid_api_url", "El catálogo requiere HTTPS; HTTP solo en loopback.", "Usa una URL sin credenciales, query ni fragmento.");
  }
  const timeout = Number(env.EMISSO_TIMEOUT_MS ?? 30000);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 120000) throw new CliError("invalid_timeout", "Tiempo de espera inválido.", "Usa EMISSO_TIMEOUT_MS entre 1 y 120000.");
  return { origin: base.origin, timeout };
}

async function readPublic(path, env) {
  const config = configuration(env);
  const { timeout } = config;
  const url = new URL(path, config.origin);
  if (url.origin !== config.origin && !officialPages.some((page) => page.markdown_url === url.href)) {
    throw new CliError("invalid_public_source", "La fuente externa no está permitida.", "Usa una ruta de documentación publicada.");
  }
  const origin = url.origin;
  const signal = AbortSignal.timeout(timeout);
  try {
    // Nunca adjuntar credenciales ni reutilizar un snapshot como catálogo vigente.
    const response = await fetch(url, { method: "GET", credentials: "omit", redirect: "manual", signal, cache: "no-cache", headers: {
      accept: "application/json, text/markdown, text/plain", "user-agent": CLIENT_NAME, "cache-control": "no-cache",
    } });
    if (!response.ok) {
      await response.body?.cancel();
      throw new CliError("public_source_unavailable", "La fuente pública respondió HTTP " + response.status + ".", "Revisa la conexión o consulta https://connect.emisso.ai/docs.", { exitCode: 1 });
    }
    if (Number(response.headers.get("content-length")) > LIMIT) {
      await response.body?.cancel();
      throw new CliError("response_too_large", "La fuente pública excede 16 MiB.", "Consulta una página específica.", { exitCode: 1 });
    }
    let bytes = 0;
    const chunks = [];
    if (response.body) for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > LIMIT) throw new CliError("response_too_large", "La fuente pública excede 16 MiB.", "Consulta una página específica.", { exitCode: 1 });
      chunks.push(chunk);
    }
    return { text: Buffer.concat(chunks).toString("utf8"), source: url.href, origin,
      content_type: (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase(),
      catalog_version: version(response.headers.get("x-emisso-catalog-version")),
      publication_version: publication(response.headers.get("x-emisso-publication-version")), queried_at: new Date().toISOString() };
  } catch (error) {
    const failure = error instanceof CliError ? error : new CliError(signal.aborted ? "request_timeout" : "network_error", "No se pudo leer la documentación pública.", "Revisa la conexión y EMISSO_API_URL. La documentación pública requiere acceso a la red.", { exitCode: 1 });
    failure.envelope = withContract({ ...failure.envelope, meta: { ...failure.envelope.meta,
      ...metadata({ source: url.href, origin, catalog_version: null, publication_version: null, queried_at: new Date().toISOString() }),
    } }, "public");
    throw failure;
  }
}

export function dereference(value, document, seen = new Set()) {
  if (!value || typeof value !== "object") return value;
  if (value.$ref) {
    const ref = value.$ref;
    if (!ref.startsWith("#/") || seen.has(ref)) return value;
    const target = ref.slice(2).split("/").reduce((node, part) => node?.[part.replace(/~1/g, "/").replace(/~0/g, "~")], document);
    if (!target) throw new CliError("invalid_catalog", "El catálogo tiene una referencia de schema sin resolver.", "Revisa la fuente OpenAPI.", { exitCode: 1 });
    const { $ref, ...siblings } = value;
    return { ...dereference(target, document, new Set([...seen, ref])), ...dereference(siblings, document, seen) };
  }
  if (Array.isArray(value)) return value.map((item) => dereference(item, document, seen));
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, dereference(child, document, seen)]));
}

function metadata(result) {
  return { mode: "public", source: result.source, origin: result.origin,
    canonical_origin: ["https://connect.emisso.ai", "https://www.emisso.ai"].includes(result.origin), account_required: false,
    catalog_version: result.catalog_version, publication_version: result.publication_version, queried_at: result.queried_at };
}

function list(data, meta, limit, next) {
  return withContract({ data: data.slice(0, limit), meta: { ...meta, total: data.length, truncated: data.length > limit } }, "public", next(data.slice(0, Math.min(limit, 3))));
}
const actionSteps = (items) => items.map((item) => nextCommand("emisso actions describe " + shellArg(item.id), "Consultar contrato, permisos y efecto de la acción."));
const docSteps = (items) => items.map((item) => nextCommand("emisso docs read " + shellArg(item.path), "Leer la documentación y sus límites."));

async function readCatalog({ kind, query, connector, id, path, example = false, limit = 50, env = process.env }, read) {
  if (kind === "read-doc") {
    const slug = String(path ?? "").replace(/^\/?docs\//, "").replace(/^\//, "");
    if (!slug || !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(slug)) throw new CliError("invalid_doc_path", "Usa una ruta de documentación, no una URL.", "Ejemplo: emisso docs read sistemas/sii");
    const official = officialPages.find((page) => page.path === slug);
    const result = await read(official?.markdown_url ?? "/llms.mdx/" + slug, env);
    requireFormat(result, "markdown");
    return withContract({ data: { path: slug, markdown: result.text, ...(official ? { url: official.url } : {}) },
      meta: { ...metadata(result), ...(official ? { canonical_url: official.url } : {}) } }, "public");
  }
  if (kind === "docs") {
    if (query) {
      const searchQuery = queryTerms(query).join(" ") || query;
      const result = await read("/api/search?query=" + encodeURIComponent(searchQuery), env);
      requireFormat(result, "json");
      let entries;
      try { entries = JSON.parse(result.text); } catch { throw new CliError("invalid_response", "El buscador no devolvió JSON válido.", "Consulta emisso docs sin query para ver el índice.", { exitCode: 1 }); }
      if (!Array.isArray(entries)) throw new CliError("invalid_response", "El buscador no devolvió una lista.", "Consulta emisso docs sin query para ver el índice.", { exitCode: 1 });
      const data = [];
      for (const entry of entries) {
        if (!object(entry) || !nonempty(entry.type) || typeof entry.content !== "string" || !nonempty(entry.url)
          || (entry.breadcrumbs !== undefined && (!Array.isArray(entry.breadcrumbs) || !entry.breadcrumbs.every((part) => typeof part === "string")))) {
          throw new CliError("invalid_response", "El buscador devolvió un resultado malformado.", "Consulta emisso docs sin query para ver el índice.", { exitCode: 1 });
        }
        let url;
        try { url = new URL(entry.url, result.origin); } catch {
          throw new CliError("invalid_response", "El buscador devolvió una URL inválida.", "Consulta emisso docs sin query para ver el índice.", { exitCode: 1 });
        }
        if (url.origin !== result.origin || !/^\/docs\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(url.pathname)) continue;
        const slug = url.pathname.slice("/docs/".length).replace(/\/$/, "");
        data.push({ content: entry.content, type: entry.type, path: slug, url: url.href, markdown_url: result.origin + "/llms.mdx/" + slug, ...(entry.breadcrumbs ? { breadcrumbs: entry.breadcrumbs } : {}) });
      }
      const official = officialLinks(query);
      return list(rankDocs([...data, ...official], query), { ...metadata(result), query, search_query: searchQuery,
        ...(official.length ? { additional_sources: official.map(({ url, markdown_url }) => ({ url, markdown_url, index: "official_links", content_read: false })) } : {}),
        note: "Páginas ordenadas por coincidencia textual; excerpts conserva los fragmentos del buscador. Un resultado vacío no prueba ausencia de capacidad. Consulta el índice o usa otros términos." }, limit, docSteps);
    }
    const result = await read("/llms.txt", env);
    requireFormat(result, "markdown");
    const links = new Map();
    for (const match of result.text.matchAll(/\[([^\]\n]+)\]\(([^\s)]+)\)/g)) {
      let url;
      try { url = new URL(match[2], result.origin); } catch { continue; }
      // El índice publicado usa enlaces canónicos también en previews y copias locales.
      if (url.origin === "https://connect.emisso.ai") url = new URL(url.pathname + url.search + url.hash, result.origin);
      if (url.origin !== result.origin || !/^\/docs\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(url.pathname)) continue;
      const slug = url.pathname.slice("/docs/".length).replace(/\/$/, "");
      links.set(url.href, { title: match[1], path: slug, url: url.href, markdown_url: result.origin + "/llms.mdx/" + slug });
    }
    if (!links.size) throw new CliError("invalid_response", "El índice público no contiene enlaces de documentación válidos.", "Verifica /llms.txt o consulta emisso docs search con otros términos.", { exitCode: 1 });
    return list([...links.values(), ...officialLinks()], { ...metadata(result),
      additional_sources: officialPages.map(({ url, markdown_url }) => ({ url, markdown_url, index: "official_links", content_read: false })),
    }, limit, docSteps);
  }
  const result = await read("/docs/openapi.json", env);
  requireFormat(result, "json", "invalid_catalog");
  let document;
  try { document = JSON.parse(result.text); } catch { throw new CliError("invalid_catalog", "El catálogo público no es JSON válido.", "Revisa /docs/openapi.json.", { exitCode: 1 }); }
  if (!object(document) || !object(document.paths) || !Array.isArray(document.tags)
    || !document.tags.every((tag) => object(tag) && nonempty(tag.name))
    || !Object.values(document.paths).every((methods) => object(methods) && (methods.post === undefined || object(methods.post)))) {
    throw new CliError("invalid_catalog", "La fuente no contiene un catálogo OpenAPI válido.", "Revisa /docs/openapi.json.", { exitCode: 1 });
  }
  const catalog = document.info?.["x-emisso-catalog"];
  if (catalog?.schema !== undefined && catalog.schema !== 1) throw new CliError("catalog_schema_unsupported", "El formato del catálogo requiere una versión más reciente del CLI.", "Actualiza @emisso/cli y consulta https://connect.emisso.ai/docs mientras tanto.", { exitCode: 1 });
  if (catalog && (!version(catalog.version) || catalog.schema !== 1)) throw new CliError("invalid_catalog", "La metadata del catálogo no es válida.", "Verifica la publicación de /docs/openapi.json.", { exitCode: 1 });
  if (catalog && result.catalog_version && result.catalog_version !== catalog.version) throw new CliError("catalog_version_mismatch", "El cuerpo y la cabecera del catálogo corresponden a revisiones distintas.", "Vuelve a verificar la fuente pública.", { exitCode: 1 });
  result.catalog_version = catalog?.version ?? result.catalog_version;
  const tools = [];
  const operations = new Map();
  for (const [route, methods] of Object.entries(document.paths)) {
    const match = route.match(/^\/v1\/tools\/([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){2})\/execute$/);
    const op = methods?.post;
    if (!match || !op) continue;
    const toolId = match[1];
    const system = op.tags?.[0] ?? toolId.split(".")[0];
    const annotations = op["x-emisso-hints"] ?? null;
    operations.set(toolId, op);
    tools.push({ id: toolId, title: op.summary, description: op.description, connector: system,
      scopes: [...new Set((op.security ?? []).flatMap((entry) => entry.oauth2 ?? []))],
      requiresConnection: (op.parameters ?? []).some((param) => param.name?.toLowerCase() === "x-connect-connection" && param.required),
      annotations, effect: annotations?.readOnly === true ? "read" : annotations?.readOnly === false ? "write" : "unknown",
      docs: result.origin + "/docs/referencia/" + system + "/" + toolId.split(".").slice(1).join("-"),
    });
  }
  const meta = { ...metadata(result), catalog_schema: catalog?.schema ?? null, catalog: "documented",
    note: "Catálogo documentado de Emisso. Incluye capacidades que requieren habilitación y permisos; consulta su documentación. No representa las conexiones de una cuenta. Una búsqueda vacía no prueba ausencia de capacidad." };
  if (kind === "connectors") {
    const data = document.tags.map((tag) => ({ code: tag.name, description: tag.description,
      actions: tools.filter((tool) => tool.connector === tag.name).length,
      docs: result.origin + "/docs/referencia/" + tag.name,
    })).filter((tag) => tag.actions && matches(tag.code + " " + tag.description, query));
    return list(data, meta, limit, (items) => items.map((item) => nextCommand("emisso actions list --connector " + shellArg(item.code), "Descubrir acciones documentadas de este conector.")));
  }
  if (kind === "tool") {
    const tool = tools.find((entry) => entry.id === id);
    if (!tool) throw new CliError("tool_not_found", "No se encontró esa acción en el catálogo público.", "Busca con emisso actions list --query texto.", { exitCode: 1 });
    const op = operations.get(id);
    const data = { ...tool,
      inputSchema: dereference(op.requestBody?.content?.["application/json"]?.schema?.properties?.input, document),
      outputSchema: dereference(op.responses?.["200"]?.content?.["application/json"]?.schema?.properties?.data, document),
      parameters: op.parameters, responses: op.responses,
      requirements: { scopes: tool.scopes, connection_required: tool.requiresConnection, account_authorization: "not_verified" },
    };
    if (example) {
      if (!op["x-emisso-example"]) throw new CliError("example_not_available", "Esta acción no tiene un ejemplo estructurado publicado.", "Consulta emisso docs read referencia/" + tool.connector + "/" + id.split(".").slice(1).join("-") + ".", { exitCode: 1 });
      if (typeof op["x-emisso-example"] !== "object" || !Object.hasOwn(op["x-emisso-example"], "input") || !Object.hasOwn(op["x-emisso-example"], "output")) throw new CliError("invalid_catalog", "El ejemplo publicado no tiene input y output estructurados.", "Consulta la ficha de documentación y verifica la proyección pública.", { exitCode: 1 });
      data.example = op["x-emisso-example"];
      meta.example = "documented";
      meta.executed = false;
    }
    const next = [nextCommand("emisso docs read " + shellArg("referencia/" + tool.connector + "/" + id.split(".").slice(1).join("-")), "Leer requisitos y límites de esta acción.")];
    return withContract({ data, meta }, "public", next);
  }
  if (kind !== "tools") throw new CliError("invalid_arguments", "Consulta de catálogo desconocida.", "Consulta emisso --help.");
  return list(rankActions(tools.filter((tool) => !connector || tool.connector === connector), query), { ...meta, ...(query ? { query, terms: queryTerms(query) } : {}) }, limit, actionSteps);
}

export async function publicCatalog(options) {
  let source;
  try {
    return await readCatalog(options, async (path, env) => {
      source = await readPublic(path, env);
      return source;
    });
  } catch (error) {
    if (source && error instanceof CliError) error.envelope = withContract({ ...error.envelope,
      meta: { ...metadata(source), ...error.envelope.meta },
    }, "public");
    throw error;
  }
}
