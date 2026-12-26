import { parseArgs } from "node:util";
import { CliError } from "./errors.mjs";
import { VERSION, withContract } from "./contract.mjs";
import { publicCatalog } from "./public-catalog.mjs";
import { searchPublic } from "./search.mjs";
import { confirmarPostulacion, DATOS, postular } from "./postular.mjs";

export const HELP = `Emisso CLI ${VERSION} — discovery público, sin cuenta

Uso:
  emisso search <texto> [--connector sii] [--limit 5]
  emisso connectors list [--query texto] [--limit 50]
  emisso actions list [--query texto] [--connector sii] [--limit 50]
  emisso actions describe <tool.id> [--example]
  emisso docs list [--limit 50]
  emisso docs search <texto> [--limit 5]
  emisso docs read <ruta>
  emisso postular <url-de-tu-mcp>
  emisso postular <url-de-tu-mcp> --nombre texto --correo texto --carrera texto
    --universidad texto --anio 4 --desde 2027-01-04 --jornada completa|parcial
    [--enlace https://...] [--rol slug]
  emisso postular confirmar <id> --codigo 123456
  emisso help [--json]
  emisso --version [--json]

tools es alias de actions. docs sin argumentos muestra el índice.
Fuentes oficiales: docs read legal/seguridad, legal/privacidad o legal/terminos.
search, docs search y docs aceptan texto con o sin comillas; --query es alternativo.
--public hace explícito el único modo disponible. --json mantiene JSON en los
comandos de consulta y permite recibir ayuda y versión como JSON.

postular es para trabajar en Emisso. Construye un servidor MCP que responda por ti,
con las herramientas quien_soy, mostrar_proyecto y responder(pregunta). Con sólo la
URL lo revisa desde tu equipo y no envía nada a Emisso. Con tus datos postula; el
código que llega al correo la confirma. --anio es el año que cursas, --desde la fecha en
que puedes empezar. La práctica es de jornada completa, tres meses en Santiago: usa
--jornada parcial sólo si no puedes a tiempo completo. --enlace es opcional, hasta tres: GitHub, tu web, un proyecto o LinkedIn.

Explora sin login ni API key. Salvo postular, el CLI sólo lee fuentes públicas con
GET; no conecta cuentas, sincroniza, ejecuta acciones ni contiene demos. Los ejemplos documentados
se leen con --example: no se ejecutan ni se fabrican si la fuente no los publica.

Busca con search, abre los contratos con actions describe y las guías con docs read
antes de responder. Una coincidencia no prueba disponibilidad; una búsqueda vacía
no prueba ausencia. El catálogo documentado no acredita acceso de una organización.
Cada sección conserva su fuente y metadata. meta.total y meta.truncated indican
resultados adicionales; --limit admite de 1 a 1000. --connector filtra acciones,
mientras las guías conservan su búsqueda textual.

Variables:
  EMISSO_API_URL     Origen de las fuentes públicas; https://connect.emisso.ai por defecto.
                    Sólo se usa el origen de la URL. HTTPS, o HTTP en loopback para pruebas.
                    Las tres fuentes legal/* usan siempre www.emisso.ai.
  EMISSO_POSTULACIONES_URL  Destino de postular; https://www.emisso.ai por defecto.
  EMISSO_TIMEOUT_MS  30000 por petición; entre 1 y 120000. El envío de postular espera 90000.

Salida: JSON en stdout; errores JSON en stderr. Exit 0: consulta completada,
incluida una búsqueda parcial señalada en meta.partial; 1: fuente/red; 2: uso/configuración.
next sugiere lecturas, nunca las ejecuta. No hay caché persistente ni respuestas
precargadas. Sin red la consulta falla explícitamente. Ayuda y versión no hacen red.
`;

function usage(message) {
  return new CliError("invalid_arguments", message, "Consulta emisso --help.");
}

function parse(args) {
  let parsed;
  try {
    parsed = parseArgs({ args, strict: true, allowPositionals: true, tokens: true,
      options: {
        ...Object.fromEntries(["query", "connector", "limit", "nombre", "correo", "carrera", "universidad", "anio", "desde", "jornada", "rol", "codigo"].map((name) => [name, { type: "string" }])),
        enlace: { type: "string", multiple: true },
        ...Object.fromEntries(["public", "help", "version", "example", "json"].map((name) => [name, { type: "boolean" }])),
      },
    });
  } catch { throw usage("Argumentos u opciones no válidos."); }
  const flags = parsed.tokens.filter((token) => token.kind === "option" && token.name !== "enlace");
  if (new Set(flags.map((token) => token.name)).size !== flags.length) throw usage("No repitas una opción.");
  if (Object.values(parsed.values).flat().some((value) => typeof value === "string" && !value.trim())) throw usage("Las opciones necesitan un valor no vacío.");
  return parsed;
}

function command(parsed, names, count) {
  const permitted = new Set([...names, "json", "public"]);
  if (parsed.positionals.length !== count || Object.keys(parsed.values).some((name) => !permitted.has(name))) {
    throw usage("Faltan argumentos, sobran argumentos o una opción no corresponde a este comando.");
  }
}

function readLimit(value, fallback = 50) {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 1000) throw usage("--limit debe ser un entero entre 1 y 1000.");
  return Number(value);
}

function toolId(value) {
  if (typeof value !== "string" || value.length > 200 || !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){2}$/.test(value) || value.includes("__")) {
    throw usage("El id de acción debe tener tres segmentos, por ejemplo sii.rcv.consultar.");
  }
  return value;
}

function queryOf(parts, explicit) {
  if (parts.length && explicit !== undefined) throw usage("Indica el texto o --query, sin duplicar la búsqueda.");
  const query = parts.join(" ") || explicit;
  if (!query?.trim()) throw usage("Indica texto para buscar en acciones y documentación.");
  return query;
}

export async function run(args, env = process.env) {
  if (!args.length) return { help: HELP };
  const parsed = parse(args);
  const { values, positionals } = parsed;
  const [rawGroup, action] = positionals;
  if (values.help || rawGroup === "help") {
    const publicGroup = ["search", "connectors", "actions", "tools", "docs", "postular"].includes(rawGroup);
    command(parsed, ["help"], rawGroup === "help" ? 1 : publicGroup ? positionals.length : 0);
    return values.json ? { envelope: withContract({ data: { version: VERSION, help: HELP } }, "public") } : { help: HELP };
  }
  if (values.version) {
    command(parsed, ["version"], 0);
    return values.json ? { envelope: withContract({ data: { version: VERSION } }, "public") } : { help: `${VERSION}\n` };
  }
  const group = rawGroup === "actions" ? "tools" : rawGroup;
  if (group === "search") {
    command(parsed, ["query", "connector", "limit"], positionals.length);
    const query = queryOf(positionals.slice(1), values.query);
    return { envelope: await searchPublic({ query, connector: values.connector, limit: readLimit(values.limit, 5), env }) };
  }
  if (group === "connectors" && action === "list") {
    command(parsed, ["query", "limit"], 2);
    return { envelope: await publicCatalog({ kind: "connectors", query: values.query, limit: readLimit(values.limit), env }) };
  }
  if (group === "tools" && action === "list") {
    command(parsed, ["query", "connector", "limit"], 2);
    return { envelope: await publicCatalog({ kind: "tools", query: values.query, connector: values.connector, limit: readLimit(values.limit), env }) };
  }
  if (group === "tools" && action === "describe") {
    command(parsed, ["example"], 3);
    return { envelope: await publicCatalog({ kind: "tool", id: toolId(positionals[2]), example: values.example, env }) };
  }
  if (group === "postular") {
    if (action === "confirmar") {
      command(parsed, ["codigo"], 3);
      return { envelope: await confirmarPostulacion({ id: positionals[2], codigo: values.codigo, env }) };
    }
    command(parsed, [...DATOS, "enlace", "rol"], 2);
    return { envelope: await postular({ url: action, datos: values, env }) };
  }
  if (group === "docs") {
    if (action === "read") {
      command(parsed, [], 3);
      return { envelope: await publicCatalog({ kind: "read-doc", path: positionals[2], env }) };
    }
    if (action === "list") {
      command(parsed, ["limit"], 2);
      return { envelope: await publicCatalog({ kind: "docs", limit: readLimit(values.limit), env }) };
    }
    command(parsed, ["query", "limit"], positionals.length);
    const isSearch = action === "search";
    const parts = positionals.slice(isSearch ? 2 : 1);
    const query = isSearch || parts.length || values.query !== undefined ? queryOf(parts, values.query) : undefined;
    return { envelope: await publicCatalog({ kind: "docs", query, limit: readLimit(values.limit, query ? 5 : 50), env }) };
  }
  throw usage("Comando desconocido. Este CLI permite discovery público y postular a Emisso.");
}
