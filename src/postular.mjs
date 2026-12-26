import { CliError } from "./errors.mjs";
import { CLIENT_NAME, nextCommand, shellArg, withContract } from "./contract.mjs";

// El único comando que envía datos. La revisión del servidor ocurre desde este equipo, sin pasar por
// Emisso; se envía algo sólo cuando la persona entrega todos sus datos.
//
// El sitio (repo emisso-web, src/features/postulaciones/contrato.ts) revisa lo mismo al recibir.

const HERRAMIENTAS = { quien_soy: [], mostrar_proyecto: [], responder: ["pregunta"] };
const LIMITE = 256 * 1024;
const PROTOCOLO = "2025-06-18";
const objeto = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const enLoopback = (url) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

function direccion(texto) {
  let url;
  try { url = new URL(texto); } catch {
    throw new CliError("invalid_mcp_url", "La dirección del servidor MCP no es válida.", "Usa una URL completa, por ejemplo https://tu-dominio.dev/mcp.");
  }
  if (!(url.protocol === "https:" || (url.protocol === "http:" && enLoopback(url))) || url.username || url.password || url.hash) {
    throw new CliError("invalid_mcp_url", "El servidor MCP requiere HTTPS; HTTP sólo en loopback para probarlo.", "Usa una URL sin credenciales ni fragmento.");
  }
  return url;
}

function espera(env, minimo = 0) {
  const timeout = Number(env.EMISSO_TIMEOUT_MS ?? 30000);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 120000) throw new CliError("invalid_timeout", "Tiempo de espera inválido.", "Usa EMISSO_TIMEOUT_MS entre 1 y 120000.");
  return env.EMISSO_TIMEOUT_MS === undefined ? Math.max(timeout, minimo) : timeout;
}

const fallaMcp = (message) => new CliError("mcp_unavailable", message, "Revisa que tu servidor use MCP sobre Streamable HTTP y no pida autenticación.", { exitCode: 1 });

function mensajeCon(id, texto) {
  let json;
  try { json = JSON.parse(texto); } catch { return undefined; }
  return (Array.isArray(json) ? json : [json]).find((item) => objeto(item) && item.id === id);
}
const datosDe = (evento) => evento.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");

async function leerMensaje(id, response) {
  const sse = (response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/event-stream");
  const decoder = new TextDecoder();
  let texto = "";
  let bytes = 0;
  if (response.body) for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > LIMITE) throw fallaMcp("Tu servidor MCP respondió más de 256 KB.");
    texto += decoder.decode(chunk, { stream: true });
    if (!sse) continue;
    // Un servidor puede dejar abierto el flujo después de contestar.
    const eventos = texto.split(/\r?\n\r?\n/);
    texto = eventos.pop();
    for (const evento of eventos) {
      const mensaje = mensajeCon(id, datosDe(evento));
      if (mensaje) return mensaje;
    }
  }
  return mensajeCon(id, sse ? datosDe(texto) : texto);
}

async function listarHerramientas(url, timeout) {
  let siguiente = 1;
  let sesion;
  let version;
  async function enviar(method, params, notificacion = false) {
    const id = siguiente++;
    const signal = AbortSignal.timeout(timeout);
    try {
      const response = await fetch(url, { method: "POST", credentials: "omit", redirect: "manual", signal, headers: {
        "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": CLIENT_NAME,
        ...(sesion ? { "mcp-session-id": sesion } : {}), ...(version ? { "mcp-protocol-version": version } : {}),
      }, body: JSON.stringify({ jsonrpc: "2.0", ...(notificacion ? {} : { id }), method, ...(params ? { params } : {}) }) });
      if (!response.ok) {
        await response.body?.cancel();
        throw fallaMcp(`Tu servidor MCP respondió HTTP ${response.status} a ${method}.`);
      }
      sesion = response.headers.get("mcp-session-id") ?? sesion;
      if (notificacion) { await response.body?.cancel(); return {}; }
      const mensaje = await leerMensaje(id, response);
      if (!objeto(mensaje?.result)) throw fallaMcp(`Tu servidor MCP no contestó ${method} con un resultado válido.`);
      return mensaje.result;
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw fallaMcp(signal.aborted ? `Tu servidor MCP no respondió ${method} a tiempo.` : "No se pudo conectar con tu servidor MCP.");
    }
  }
  const inicio = await enviar("initialize", { protocolVersion: PROTOCOLO, capabilities: {}, clientInfo: { name: "emisso-cli", version: CLIENT_NAME.split("/")[1] } });
  version = typeof inicio.protocolVersion === "string" ? inicio.protocolVersion : PROTOCOLO;
  await enviar("notifications/initialized", undefined, true);
  const herramientas = [];
  let cursor;
  for (let pagina = 0; pagina < 5; pagina++) {
    const lista = await enviar("tools/list", typeof cursor === "string" ? { cursor } : {});
    if (!Array.isArray(lista.tools)) throw fallaMcp("Tu servidor MCP no devolvió una lista de herramientas.");
    herramientas.push(...lista.tools.filter((tool) => objeto(tool) && typeof tool.name === "string"));
    cursor = lista.nextCursor;
    if (typeof cursor !== "string") break;
  }
  return herramientas;
}

function problemasDe(publicadas) {
  const problemas = [];
  for (const [nombre, argumentos] of Object.entries(HERRAMIENTAS)) {
    const tool = publicadas.find((item) => item.name === nombre);
    if (!tool) { problemas.push(`Falta la herramienta ${nombre}.`); continue; }
    const propiedades = objeto(tool.inputSchema?.properties) ? tool.inputSchema.properties : {};
    for (const arg of argumentos) if (!Object.hasOwn(propiedades, arg)) problemas.push(`${nombre} tiene que recibir el argumento ${arg}.`);
    const requeridos = Array.isArray(tool.inputSchema?.required) ? tool.inputSchema.required : [];
    const extra = requeridos.filter((r) => !argumentos.includes(r));
    if (extra.length) problemas.push(`${nombre} exige argumentos que no se van a enviar: ${extra.join(", ")}.`);
  }
  return problemas;
}

async function enviarASitio(ruta, cuerpo, env) {
  let base;
  try { base = new URL(env.EMISSO_POSTULACIONES_URL ?? "https://www.emisso.ai"); } catch { base = undefined; }
  if (!base || !(base.protocol === "https:" || (base.protocol === "http:" && enLoopback(base))) || base.username || base.password) {
    throw new CliError("invalid_api_url", "EMISSO_POSTULACIONES_URL no es válida.", "Usa una URL HTTPS; HTTP sólo en loopback.");
  }
  const signal = AbortSignal.timeout(espera(env, 90000));
  let response;
  let json;
  try {
    response = await fetch(new URL(ruta, base.origin), { method: "POST", credentials: "omit", redirect: "manual", signal,
      headers: { "content-type": "application/json", accept: "application/json", "user-agent": CLIENT_NAME }, body: JSON.stringify(cuerpo) });
    json = await response.json();
  } catch {
    throw new CliError(signal.aborted ? "request_timeout" : "network_error", "No se pudo completar la postulación.", "Revisa la conexión y vuelve a intentarlo.", { exitCode: 1 });
  }
  if (response.ok && objeto(json?.data)) return json.data;
  const error = objeto(json?.error) ? json.error : {};
  const texto = (value, otro) => typeof value === "string" ? value.slice(0, 500) : otro;
  throw new CliError(texto(error.code, "application_rejected"), texto(error.message, `Emisso respondió HTTP ${response.status}.`), texto(error.suggested_fix, "Vuelve a intentarlo en unos minutos."), { exitCode: 1 });
}

export const DATOS = ["nombre", "correo", "carrera", "universidad", "anio", "desde", "jornada"];

function enlaceValido(texto) {
  let url;
  try { url = new URL(texto); } catch { return false; }
  return url.protocol === "https:" && !url.username && !url.password && texto.length <= 300;
}

function fechaValida(texto) {
  const fecha = new Date(`${texto}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(texto) && !Number.isNaN(fecha.getTime()) && fecha.toISOString().startsWith(texto);
}

function perfilDe({ carrera, universidad, anio, desde, jornada, enlace = [] }) {
  const falla = (message, fix) => new CliError("invalid_arguments", message, fix);
  if (!/^[1-8]$/.test(anio)) throw falla("El año de carrera no es válido.", "Usa --anio con un número entre 1 y 8.");
  if (!fechaValida(desde)) throw falla("La fecha de inicio no es válida.", "Usa --desde con el formato AAAA-MM-DD.");
  if (!["completa", "parcial"].includes(jornada)) throw falla("La jornada no es válida.", "Usa --jornada completa o --jornada parcial.");
  if (enlace.length > 3 || !enlace.every(enlaceValido)) throw falla("Los enlaces no son válidos.", "Usa hasta tres --enlace con https://, o postula sin enlaces.");
  return { carrera, universidad, anio: Number(anio), desde, jornada, enlaces: enlace };
}

const sobre = (data, next) => withContract({ data }, "application", next);

export async function postular({ url: texto, datos, env }) {
  const url = direccion(texto);
  const { nombre, correo, rol } = datos;
  const faltan = DATOS.filter((name) => datos[name] === undefined);
  const soloRevisar = faltan.length === DATOS.length && datos.enlace === undefined && rol === undefined;
  if (faltan.length && !soloRevisar) throw new CliError("invalid_arguments", "Para postular faltan datos.", `Agrega ${faltan.map((name) => `--${name}`).join(", ")}, o deja sólo la URL para revisar tu servidor.`);
  const perfil = soloRevisar ? undefined : perfilDe(datos);
  const herramientas = await listarHerramientas(url, espera(env));
  const problemas = problemasDe(herramientas);
  // Emisso se conecta desde internet: un servidor local se puede revisar, pero no postular.
  if (enLoopback(url)) problemas.push("El servidor es local. Publícalo con HTTPS para postular.");
  const revision = { servidor: url.href, herramientas: herramientas.map((tool) => tool.name), listo: problemas.length === 0, problemas };

  if (soloRevisar) {
    const comando = `npx @emisso/cli postular ${shellArg(url.href)} --nombre '<nombre>' --correo '<correo>' --carrera '<carrera>' --universidad '<universidad>' --anio '<1 a 8>' --desde '<AAAA-MM-DD>' --jornada '<completa o parcial>'`;
    return sobre({ ...revision, enviado: false,
      se_enviara: ["nombre", "correo", "carrera", "universidad", "año que cursas", "fecha de inicio", "jornada", "rol", "dirección de tu servidor MCP", "enlaces, si los agregas"],
      opcional: "--enlace https://..., hasta tres veces: GitHub, web, un proyecto o LinkedIn. No tener enlaces no descarta a nadie.",
      jornada: "La práctica es de jornada completa, tres meses en Santiago. parcial avisa que no puedes a tiempo completo; no hay cupos parciales.",
      despues: "Llega un código a tu correo. Al confirmarlo, el agente de Emisso entrevista tu servidor y se guardan tus datos y sus respuestas para evaluar tu postulación.",
    }, problemas.length ? [] : [nextCommand(comando, "Postular. Pide antes a la persona sus datos y su aprobación. No los inventes ni los supongas.")]);
  }
  if (problemas.length) throw new CliError("mcp_not_ready", problemas.join(" "), "Corrige tu servidor y vuelve a revisarlo con emisso postular <url>.", { exitCode: 1 });
  const data = await enviarASitio("/api/postulaciones", { mcp_url: url.href, nombre, correo, perfil, ...(rol ? { rol } : {}) }, env);
  return sobre({ ...revision, enviado: true, id: data.id, correo: data.correo, rol: data.rol, estado: "por_confirmar" },
    [nextCommand(`npx @emisso/cli postular confirmar ${shellArg(data.id)} --codigo '<código>'`, "Confirmar con el código de 6 dígitos que llegó al correo de la persona.")]);
}

export async function confirmarPostulacion({ id, codigo, env }) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new CliError("invalid_arguments", "El identificador de la postulación no es válido.", "Usa el id que devolvió emisso postular.");
  const limpio = (codigo ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(limpio)) throw new CliError("invalid_arguments", "El código tiene 6 dígitos.", "Agrega --codigo con el código que llegó al correo.");
  const data = await enviarASitio("/api/postulaciones/confirmar", { id, codigo: limpio }, env);
  const mensajes = {
    entrevistando: "Recibida. El agente de Emisso está entrevistando tu servidor: déjalo en línea. El resultado llega por correo.",
    entrevistada: "La entrevista ya terminó. Una persona del equipo va a leerla.",
    ya_postulaste: "Ya tenemos una postulación tuya para este rol.",
  };
  return sobre({ id: data.id, estado: data.estado, mensaje: mensajes[data.estado] ?? "Recibida." });
}
