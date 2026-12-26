# Emisso CLI — discovery sin cuenta

Consulta el catálogo de conectores, acciones y documentación pública de Emisso desde
la terminal. Para personas y agentes como Claude Code, Codex o Cursor que necesitan
entender qué datos pueden consultar desde su software o asistente de IA.

No necesitas una cuenta ni API keys. Salvo `postular`, el CLI sólo lee fuentes públicas: no conecta
cuentas, sincroniza datos ni ejecuta acciones. Está escrito en JavaScript y no tiene
dependencias de runtime ni scripts de instalación.

## Instalación

Requiere Node.js 22.23.4 o posterior de la rama 22, o 24.22.1 o posterior de la rama 24.
La instalación y el uso de las fuentes públicas no requieren una cuenta de Emisso,
npm ni GitHub.

Para ejecutar una vez, sin instalación global:

```sh
npx --yes --package=@emisso/cli@0.3.0 emisso search "puedo conectar Claude con SII"
```

Para usar el comando `emisso`:

```sh
npm install --global @emisso/cli@0.3.0
emisso --version
emisso --help
```

También puedes instalar el archivo de la versión desde
[GitHub Releases](https://github.com/emisso-ai/cli/releases/tag/v0.3.0):

```sh
npx --yes --package=https://github.com/emisso-ai/cli/releases/download/v0.3.0/emisso-cli-0.3.0.tgz emisso --version
npm install --global https://github.com/emisso-ai/cli/releases/download/v0.3.0/emisso-cli-0.3.0.tgz
```

Las notas de cada release incluyen el SHA-256 del archivo para comprobar su integridad.

## Recorrido de discovery

### Skill para agentes

Instala la [skill oficial de discovery](skills/emisso-discovery/SKILL.md) en tu proyecto:

```sh
npx skills add emisso-ai/cli --skill emisso-discovery
```

El instalador permite elegir un agente compatible. La skill enseña a buscar con el
CLI, leer las fuentes completas y comprobar requisitos y límites antes de responder.
Consulta información pública sin cuenta; no conecta tus sistemas ni ejecuta acciones.
Si el agente no tiene terminal, las instrucciones incluyen el recorrido por la
documentación Markdown. El catálogo se consulta en producción, no se copia a la skill.

Por ejemplo, después de instalarla: «Usa emisso-discovery para investigar si puedo
conectar mi software con Previred y qué documentos están disponibles».

La skill se distribuye desde este repositorio, con la misma licencia MIT. La instalación
con `skills` y el uso del CLI son pasos distintos. La presencia en buscadores o
directorios no implica que un agente la tenga instalada.

### Comandos públicos

```sh
emisso search "puedo conectar Claude con SII"
emisso connectors list
emisso actions list --connector sii
emisso actions describe sii.boletas.consultar
emisso docs search "frecuencia sincronización"
emisso docs read sistemas/previred
emisso docs read legal/seguridad
emisso docs read legal/privacidad
emisso docs read legal/terminos
emisso docs list
```

`tools` es alias de `actions`. `docs` sin argumentos muestra el índice. `search`,
`docs search` y `docs <texto>` aceptan palabras con o sin comillas; `--query` es una
alternativa. `--public` hace explícito el único modo disponible.

El agente interpreta la pregunta y lee las fuentes recuperadas. El CLI no incluye
un modelo ni respuestas precargadas a una lista de preguntas. `search` devuelve
acciones y guías por separado; sus coincidencias no prueban disponibilidad. Abre
la ficha con `actions describe` y la página con `docs read` para comprobar requisitos,
frecuencia, cobertura y límites antes de responder. Una búsqueda vacía no demuestra
que una capacidad no exista.

Las búsquedas muestran cinco resultados por sección y los listados cincuenta.
`--limit` admite de 1 a 1000. `meta.total` y `meta.truncated` pertenecen a cada sección.
Las guías agrupan fragmentos por página y conservan las anclas en `excerpts`.
`--connector` filtra acciones; no cambia la búsqueda textual de guías.

## Postular a Emisso

Para trabajar en Emisso, construye un servidor MCP que responda por ti y postúlalo desde
tu agente. Las posiciones están en [Trabaja con nosotros](https://www.emisso.ai/trabaja-con-nosotros).

Tu servidor usa Streamable HTTP, sin autenticación, y tiene tres herramientas:

| Herramienta | Recibe | Devuelve |
| --- | --- | --- |
| `quien_soy` | Nada | Quién eres |
| `mostrar_proyecto` | Nada | Un proyecto tuyo |
| `responder` | `pregunta`, texto | Tu respuesta |

```sh
# Revisa el servidor desde tu equipo. No envía nada a Emisso y acepta http://localhost.
npx @emisso/cli postular https://tu-dominio.dev/mcp
# Postula. Llega un código a tu correo.
npx @emisso/cli postular https://tu-dominio.dev/mcp --nombre "Tu nombre" --correo tu@correo.cl \
  --carrera "Ingeniería Civil en Computación" --universidad "Tu universidad" --anio 4 \
  --desde 2027-01-04 --jornada completa --enlace https://github.com/tu-usuario
# Confirma. Nuestro agente entrevista tu servidor.
npx @emisso/cli postular confirmar <id> --codigo 123456
```

`--anio` es el año que cursas y `--desde`, la fecha en que puedes empezar. La práctica es
de jornada completa, tres meses en Santiago: usa `--jornada parcial` sólo si no puedes a tiempo completo.
`--enlace` es opcional y se repite hasta tres veces: GitHub, tu web, un proyecto o LinkedIn.
No tener enlaces no descarta a nadie.

Se envían esos datos, el rol y la dirección de tu servidor. Al confirmar, se
guardan también las respuestas de la entrevista para evaluar tu postulación.

## Contratos públicos y ejemplos

Las fichas muestran los schemas de entrada y salida publicados, permisos declarados,
necesidad de conexión y efecto cuando la fuente lo informa. Que una acción figure
en la documentación no acredita acceso para una organización ni disponibilidad de
una beta.

```sh
emisso actions describe sii.rcv.consultar --example
```

`--example` sólo muestra un ejemplo estructurado de la fuente, sin ejecutarlo. Si no
está publicado, responde `example_not_available` e indica la guía que puedes leer.
La ausencia de ese ejemplo no impide consultar la ficha o la documentación.

El CLI no admite `login`, `connections`, `execute`, `sync`, `demo`, `--account` ni
flags de credenciales. No contiene un cliente autenticado ni datos de demostración.
Las integraciones y operaciones con datos propios se realizan por las superficies
documentadas de REST o MCP; este paquete sirve para conocerlas.

Las rutas `legal/seguridad`, `legal/privacidad` y `legal/terminos` leen las páginas
Markdown oficiales de `www.emisso.ai`. Aparecen en el índice y en búsquedas por su
título, y conservan la URL original para citar. El índice sólo anuncia estos enlaces:
abre la página para comprobar su contenido. Estas tres fuentes usan URLs fijas y no
cambian con `EMISSO_API_URL`; no se admite leer URLs externas arbitrarias.

## Catálogo que sigue a la documentación pública

Cada comando consulta el origen configurado. El catálogo viene de `/docs/openapi.json`,
la búsqueda de guías de `/api/search`, el índice de `/llms.txt` y el Markdown de
`/llms.mdx/<ruta>`. Altas, cambios compatibles y retiros documentados se observan
sin reinstalar el CLI. No hay catálogo de conectores duplicado ni caché persistente.

Cada respuesta conserva URL fuente, origen y momento de consulta. Si la fuente
publica identidad de catálogo o despliegue, se conserva; cuando no existe, los campos
son `null` y la coherencia entre fuentes es desconocida. Un contrato sin hints informa
`effect: "unknown"`. Estos campos opcionales no bloquean el discovery actual.
Un formato de catálogo explícitamente incompatible sí pide actualizar el CLI.

`search` conserva una fuente sana cuando la otra falla e informa `partial: true`.
Si ambas fallan, el comando falla. Si dos revisiones conocidas discrepan, reconsulta
una vez; si siguen distintas, devuelve `consistent: false`. Una falta de red nunca
se convierte en una lista vacía o una respuesta inventada.

## Salida y seguridad HTTP

- Consultas: envelope JSON en stdout; errores JSON en stderr, con stdout vacío.
- Ayuda y versión: texto por defecto, JSON con `--help --json` o `--version --json`.
- Exit 0: consulta completada, incluida una búsqueda parcial identificada en metadata.
  Exit 1: error de fuente o red. Exit 2: uso o configuración inválida.
- `next` contiene sugerencias de lectura; nunca se ejecutan automáticamente.
- Salvo `postular`, sólo se envían GET a las fuentes públicas, sin Authorization ni cookies. Una variable
  de API key heredada del entorno no se lee ni se utiliza.
- No se siguen redirecciones. HTTP sólo se admite en loopback para pruebas; URLs con
  credenciales, query o fragmento se rechazan. Respuestas limitadas a 16 MiB durante
  la lectura. No se imprimen excepciones ni cuerpos de error crudos del servidor.

| Variable | Uso |
| --- | --- |
| `EMISSO_API_URL` | Origen público; por defecto `https://connect.emisso.ai`. Se usa sólo el origen, aunque la URL incluya una ruta. |
| `EMISSO_POSTULACIONES_URL` | Destino de `postular`; por defecto `https://www.emisso.ai`. |
| `EMISSO_TIMEOUT_MS` | Tiempo por petición, 30000 ms por defecto; de 1 a 120000. El envío de `postular` espera 90000 si no se define. |

## Verificación autónoma

```sh
node scripts/check.mjs
```

El check ejecuta sintaxis y tests con el mismo Node, sin instalar dependencias.
Los tests usan contratos mínimos inventados y servidores loopback: búsqueda,
lectura, cambios A→B→A del catálogo, fuentes parciales, ausencia de metadata, límites,
redirecciones, timeouts y rechazo de comandos operativos antes de hacer red.
No necesitan cuentas ni servicios externos. Esta suite comprueba el cliente; la
precisión de las respuestas del agente debe evaluarse por separado.

## Licencia y contribuciones

Código bajo [licencia MIT](LICENSE). Consulta [cómo contribuir](CONTRIBUTING.md) y
[seguridad](SECURITY.md). Las condiciones de acceso al servicio de Emisso están en
sus [términos de servicio](https://www.emisso.ai/es/terms); la licencia de este cliente
no concede acceso a datos de cuentas ni cambia esos requisitos.
