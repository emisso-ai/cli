import { CliError } from "./errors.mjs";
import { nextCommand, shellArg, withContract } from "./contract.mjs";

export const normalize = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const STOP_WORDS = new Set("a al algo ante con como cual cuales cuando de del desde donde el ella ellas ellos en es esta estas este esto estos hay la las lo los me mi mis o para por puedo puede pueden que quiero se si sin sobre su sus tengo tiene tienen un una unas unos usar ver y yo necesito emisso".split(" "));
export function queryTerms(query) {
  return [...new Set(normalize(query).split(/[^a-z0-9]+/).filter((term) => term && !STOP_WORDS.has(term)))];
}

// Morfología acotada y común al español, sin sinónimos por sistema. Conserva
// términos originales para explicar coincidencias; las raíces sólo ordenan.
function root(term) {
  let value = term;
  if (value.length > 7 && value.endsWith("mente")) value = value.slice(0, -5);
  if (value.length > 5 && value.endsWith("es")) value = value.slice(0, -2);
  else if (value.length > 4 && value.endsWith("s")) value = value.slice(0, -1);
  if (value.length > 6 && /(?:ando|iendo)$/.test(value)) value = value.replace(/(?:ando|iendo)$/, "");
  if (value.length > 5 && /(?:ado|ido)$/.test(value)) value = value.slice(0, -3);
  if (value.length > 4 && /(?:ar|er|ir)$/.test(value)) value = value.slice(0, -2);
  if (value.length > 4 && /[aeo]$/.test(value)) value = value.slice(0, -1);
  return value;
}

function hasTerm(words, term) {
  if (term.length <= 3) return words.includes(term);
  const stem = root(term);
  return words.some((word) => word.length > 3 && root(word).includes(stem));
}

function rankEntries(entries, query, fields, { keepUnmatched = false } = {}) {
  const terms = queryTerms(query);
  if (!terms.length) return keepUnmatched || !query?.trim() ? entries : [];
  const indexed = entries.map((entry, order) => {
    const { id, title, description } = fields(entry);
    return { entry, order, key: id,
      id: normalize(id).split(/[^a-z0-9]+/),
      primary: normalize(`${id} ${title}`).split(/[^a-z0-9]+/),
      description: normalize(description).split(/[^a-z0-9]+/),
    };
  });
  // Un término específico del corpus aporta más que un verbo frecuente.
  // Se calcula sobre los resultados recibidos, sin vocabulario editorial.
  const weights = new Map(terms.map((term) => [term, 1 + Math.log((indexed.length + 1) /
    (1 + indexed.filter(({ primary, description }) => hasTerm(primary, term) || hasTerm(description, term)).length))]));
  return indexed.map(({ entry, order, key, id, primary, description }) => {
    const matched = terms.filter((term) => hasTerm(primary, term) || hasTerm(description, term));
    return { order, key, value: { ...entry, match: {
      score: matched.reduce((score, term) => score + weights.get(term) *
        (id.includes(term) ? 8 : primary.includes(term) ? 6 : hasTerm(primary, term) ? 5 : description.includes(term) ? 2 : 1), 0),
      matched_terms: matched, unmatched_terms: terms.filter((term) => !matched.includes(term)),
    } } };
  }).filter(({ value }) => keepUnmatched || value.match.matched_terms.length)
    .sort((a, b) => b.value.match.score - a.value.match.score ||
      (keepUnmatched ? a.order - b.order : a.key.localeCompare(b.key)))
    .map(({ value }) => value);
}

export function rankActions(actions, query) {
  return rankEntries(actions, query, (action) => action);
}

// Fumadocs intercala cada página con sus fragmentos. Una página ocupa una sola
// posición; los fragmentos conservan sus anclas y no multiplican su puntuación.
export function rankDocs(entries, query) {
  const pages = new Map();
  for (const entry of entries) {
    let page = pages.get(entry.path);
    if (!page) {
      page = { ...entry, excerpts: [] };
      pages.set(entry.path, page);
    }
    if (entry.type === "page") {
      Object.assign(page, entry, { title: entry.content });
    } else if (!page.excerpts.some((excerpt) => excerpt.url === entry.url && excerpt.content === entry.content)) {
      page.excerpts.push({ content: entry.content, type: entry.type, url: entry.url });
    }
  }
  return rankEntries([...pages.values()], query, (page) => ({
    id: page.path, title: page.title ?? "",
    description: [page.content, ...page.excerpts.map((excerpt) => excerpt.content)].join(" "),
  }), { keepUnmatched: true });
}

function sourceResult(result) {
  if (result.status === "fulfilled") return { status: "ok", data: result.value.data, meta: result.value.meta };
  if (!(result.reason instanceof CliError)) throw result.reason;
  return { status: "error", error: result.reason.envelope.error, meta: result.reason.envelope.meta };
}

export async function searchPublic({ query, connector, limit, env }) {
  const { publicCatalog } = await import("./public-catalog.mjs");
  const read = () => Promise.allSettled([
    publicCatalog({ kind: "tools", query, connector, limit, env }),
    publicCatalog({ kind: "docs", query, limit, env }),
  ]);
  let [actions, docs] = (await read()).map(sourceResult);
  const differentRevisions = () => actions.status === "ok" && docs.status === "ok" &&
    ["publication_version", "catalog_version"].some((key) => actions.meta[key] && docs.meta[key] && actions.meta[key] !== docs.meta[key]);
  let retries = 0;
  if (differentRevisions()) {
    retries = 1;
    [actions, docs] = (await read()).map(sourceResult);
  }
  if (actions.status === "error" && docs.status === "error") {
    const failure = new CliError("search_sources_unavailable", "No se pudo consultar ninguna fuente pública.", "Revisa la conexión y vuelve a ejecutar la búsqueda. La documentación pública requiere acceso a la red.", { exitCode: 1 });
    failure.envelope.sources = { actions, docs };
    throw failure;
  }
  const both = actions.status === "ok" && docs.status === "ok";
  const known = both && actions.meta.publication_version && docs.meta.publication_version;
  const consistent = differentRevisions() ? false : known ? true : null;
  const partial = !both || consistent === false;
  const next = [];
  if (actions.status === "ok") for (const tool of actions.data.slice(0, 3)) next.push(nextCommand(`emisso actions describe ${shellArg(tool.id)}`, "Consultar schema, permisos y efecto de esta acción documentada."));
  if (docs.status === "ok") for (const doc of docs.data.slice(0, 3)) next.push(nextCommand(`emisso docs read ${shellArg(doc.path)}`, "Leer la evidencia y sus límites en la guía."));
  if (partial || consistent === null) next.push(nextCommand(`emisso search ${shellArg(query)}`, partial ? "Volver a verificar las fuentes; no combinar secciones como una revisión coherente." : "Volver a consultar; esta fuente no permite verificar coherencia entre revisiones."));
  return withContract({ data: { actions, docs }, meta: {
    mode: "public", query, partial, consistent, retries,
    catalog_version: actions.status === "ok" ? actions.meta.catalog_version : null,
    publication_version: consistent === true ? actions.meta.publication_version : null,
    queried_at: new Date().toISOString(), account_required: false,
    note: "Las secciones usan rankings distintos. Una búsqueda vacía no demuestra que una capacidad no exista; revisa las fuentes y sus límites.",
  } }, "public", next);
}
