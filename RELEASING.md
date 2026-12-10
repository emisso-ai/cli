# Publicar una versión

Este repositorio es la fuente del paquete `@emisso/cli`. Publicar el cliente no
despliega el servicio ni modifica su catálogo público.

## Configuración del mantenedor

En npm, configura un trusted publisher para la organización GitHub `emisso-ai`,
repositorio `cli`, workflow `publish.yml` y environment `npm`. Habilita publicación
directa si el publisher usa publicación en etapas por defecto. En GitHub, configura
las protecciones y revisores del environment `npm` para los mantenedores autorizados.
La creación del paquete y la configuración inicial requieren permisos de npm sobre
el scope; el workflow no los concede ni incluye tokens alternativos.

Consulta las instrucciones actuales de
[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) antes de configurar
el primer release. Usa runners hospedados por GitHub y npm 11.5.1 o posterior. El
workflow solicita identidad OIDC para publicar con provenance sin almacenar tokens.

## Preparación y verificación

1. Actualiza versión y changelog y regenera `package-lock.json` con
   `npm install --package-lock-only --ignore-scripts`.
2. Ejecuta `node scripts/check.mjs` y revisa `npm pack --dry-run --ignore-scripts`.
   Sólo deben empaquetarse runtime, README, licencia, changelog y metadata npm.
3. Revisa el diff, integra en `main` y confirma que pasan los checks en ambas ramas
   de Node admitidas. Elige el commit de release y crea el tag `v<versión>` allí.
4. Ejecuta manualmente `Publish npm` desde `main`, indicando ese tag. El workflow
   exige que coincida con la versión y que el commit pertenezca a `main`.
5. Verifica versión, integridad y provenance en el registro, e instala la versión
   publicada en un directorio limpio. Comprueba `--version`, `connectors list` y
   una búsqueda pública antes de anunciar el release o actualizar los enlaces.

La precisión de un agente que interpreta resultados se evalúa aparte. Los checks
del cliente no equivalen a una evaluación de respuestas ni a validación de acciones
autenticadas.
