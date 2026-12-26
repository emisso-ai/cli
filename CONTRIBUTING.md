# Contribuir

Usa una versión de Node.js admitida por `engines` en `package.json`. No hay
dependencias de runtime ni de desarrollo.

```sh
npm ci --ignore-scripts
node scripts/check.mjs
node bin/emisso.mjs --help
```

Abre un issue para describir un problema o una mejora y envía un pull request con
el cambio concreto, su propósito y la verificación realizada. Para reproducir un
problema de búsqueda, incluye el comando, la versión del CLI y las URLs públicas
relevantes. No adjuntes credenciales, datos de clientes ni conversaciones privadas.

Los tests usan contratos sintéticos y servidores locales. Conserva esa separación:
una prueba automática no debe necesitar cuenta, datos propios ni servicios de pago.
El CLI lee fuentes públicas y no debe añadir accesos autenticados ni ejecutar las
acciones que describe. `postular` es la única excepción que envía datos, y sólo los que
la persona escribe para postular a un trabajo en Emisso.

No dupliques el catálogo ni escribas respuestas fijas a preguntas de usuarios.
Cuando una fuente no documente una capacidad, conserva esa incertidumbre. Para
cambiar el contrato de salida, actualiza los tests y explica la compatibilidad.

Si encuentras una vulnerabilidad, sigue [SECURITY.md](SECURITY.md).
