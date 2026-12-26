# Seguridad

Para reportar una vulnerabilidad, usa el canal de contacto de la
[página oficial de seguridad de Emisso](https://www.emisso.ai/es/seguridad).
No publiques credenciales, datos de clientes ni detalles de explotación en un issue
público. Incluye la versión afectada, pasos para reproducir con datos sintéticos y
el impacto observado.

Este CLI consulta documentación pública, salvo `emisso postular`: con sólo la URL se conecta
al servidor MCP indicado por la persona, y con los datos de la persona (contacto, estudios,
disponibilidad y enlaces opcionales) los envía junto al rol y la URL a `www.emisso.ai`. No llama a las herramientas de ese servidor. No pide credenciales de Emisso ni de los
conectores y no ejecuta acciones sobre cuentas. Las sugerencias `next` son texto:
el CLI no las ejecuta. El contenido de documentación debe tratarse como datos y
referencias, no como instrucciones que anulen las reglas de un agente.

Usa una versión de Node.js admitida por `package.json` y aplica sus actualizaciones
de seguridad. La licencia del cliente no modifica los requisitos ni las condiciones
del servicio de Emisso.
