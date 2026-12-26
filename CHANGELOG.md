# Changelog

## 0.3.0

- `emisso postular <url>`: revisa el servidor MCP con el que una persona postula a trabajar
  en Emisso. Con sólo la URL no envía nada a Emisso.
- Con nombre, correo, estudios, fecha de inicio y jornada postula, con hasta tres enlaces
  opcionales, y `emisso postular confirmar` valida el
  código que llega al correo. Son los únicos comandos que envían datos.
- Los comandos de discovery no cambian: siguen siendo GET públicos, sin credenciales.

## 0.2.1

- Instalación documentada desde npm, con GitHub Releases como alternativa.
- Actualización de versión y documentación de distribución; sin cambios en el código
  de los comandos ni en el alcance público del CLI.
- Se conserva el release 0.2.0 de GitHub y su archivo original.

## 0.2.0

- CLI de discovery sin cuenta, API keys ni dependencias de runtime.
- Búsqueda conjunta de acciones y documentación pública de Emisso.
- Listado de conectores, fichas de acciones, contratos publicados e índice de guías.
- Lectura de documentación y ejemplos estructurados publicados, sin ejecutar acciones.
- Salida JSON, procedencia y errores explícitos para personas y agentes.
- Consulta del catálogo público en cada comando, sin snapshot ni caché persistente.
- Peticiones GET sin credenciales, con límites de tamaño y tiempo, sin redirecciones.
