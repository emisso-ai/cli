# Publicar una versión

Este repositorio es la fuente del paquete `@emisso/cli`. Publicar el cliente no
despliega el servicio ni modifica su catálogo público. La versión 0.2.0 se distribuyó
por GitHub Releases. Desde 0.2.1, prepara el mismo paquete para npm y GitHub Releases;
verifica ambos canales antes de anunciar la versión.

## Preparación y verificación

1. Actualiza versión, changelog y URLs de instalación del README. Regenera
   `package-lock.json` con `npm install --package-lock-only --ignore-scripts` si
   cambió la metadata del paquete.
2. Ejecuta `node scripts/check.mjs` y revisa `npm pack --dry-run --ignore-scripts`.
   Sólo deben empaquetarse runtime, README, licencia, changelog y metadata npm.
3. Revisa el diff, integra en `main` y confirma que pasan los checks en ambas ramas
   de Node admitidas. Fija el commit de release antes de generar el archivo final.
4. Genera el tarball con `npm pack --ignore-scripts --pack-destination <directorio>`.
   Conserva su inventario y SHA-256. No incluyas secretos, datos de cuentas ni
   evidencia privada de evaluaciones.

## GitHub Releases

1. Crea un borrador para el tag `v<versión>`, apuntando al commit revisado. Adjunta
   el tarball exacto del paso anterior; usa el nombre `emisso-cli-<versión>.tgz`.
   Publicar el borrador creará el tag si aún no existe. No crees un tag distinto
   que pueda cambiar el código asociado al archivo.
2. Las notas deben indicar el alcance discovery, las versiones de Node admitidas,
   el commit fuente, el inventario del paquete, su SHA-256 y los comandos de
   instalación por URL. La URL definitiva tiene esta forma:
   `https://github.com/emisso-ai/cli/releases/download/v<versión>/emisso-cli-<versión>.tgz`.
   El borrador y sus archivos todavía no son accesibles sin permisos de escritura.
3. Revisa las notas y compara el digest del asset subido con el SHA-256 local.
   Si cambia un archivo empaquetado, incluso el README, genera y verifica un
   tarball nuevo; reemplaza el asset y actualiza el digest antes de publicar.
4. Publica el borrador autorizado. Descarga el asset sin autenticación, verifica
   su SHA-256 e instala esa misma URL con configuración npm vacía y caché nueva.
   Comprueba `--version`, `connectors list` y una búsqueda pública antes de
   anunciar la versión o actualizar las landings.

No reemplaces silenciosamente el asset de una versión ya publicada. Una corrección
del contenido del paquete requiere una versión nueva.

## Publicación en npm

Los comandos por nombre, como `npx --package=@emisso/cli@<versión>`, sólo se anuncian
después de comprobar que la versión existe en el registro npm. El workflow manual
`Publish npm` está preparado para ese canal; no se activa al publicar un release.

Un mantenedor autorizado puede publicar el tarball ya revisado con
`npm publish <archivo.tgz> --access public` desde una sesión npm activa. No guardes
credenciales en el repositorio. Conserva el inventario y verifica versión e integridad
del archivo publicado; la instalación por nombre debe probarse sin autenticación,
con configuración vacía y caché nueva. No anuncies provenance si esa publicación no
lo generó. Para automatizar las siguientes versiones, configura el workflow OIDC.

En npm, configura un trusted publisher para la organización GitHub `emisso-ai`,
repositorio `cli`, workflow `publish.yml` y environment `npm`. Habilita publicación
directa si el publisher usa publicación en etapas por defecto. En GitHub, configura
las protecciones y revisores del environment `npm` para los mantenedores autorizados.
La creación del paquete y la configuración inicial requieren permisos de npm sobre
el scope; el workflow no los concede ni incluye tokens alternativos.

Consulta las instrucciones actuales de
[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) antes de configurar
el canal. Usa runners hospedados por GitHub y npm 11.5.1 o posterior. El
workflow solicita identidad OIDC para publicar con provenance sin almacenar tokens.

Ejecuta manualmente `Publish npm` desde `main`, indicando el tag revisado. El workflow
exige que coincida con la versión y que el commit pertenezca a `main`. Verifica versión,
integridad y provenance en el registro e instala la versión en un directorio limpio
antes de cambiar la documentación de instalación. Conserva los enlaces de versiones
anteriores distribuidas por GitHub Releases.

La precisión de un agente que interpreta resultados se evalúa aparte. Los checks
del cliente no equivalen a una evaluación de respuestas ni a validación de acciones
autenticadas.
