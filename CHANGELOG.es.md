# Changelog

[English](CHANGELOG.md) | **Español**

Todos los cambios relevantes de este proyecto se documentan en este fichero.

El formato se basa en Keep a Changelog,
y el proyecto sigue Semantic Versioning.

## [Unreleased]

## [2.0.0] - 2026-08-08

Release mayor: adopta la revisión `2026-07-28` del protocolo MCP y cierra un conjunto de
defectos de seguridad. El modelo resultante está en [SECURITY.md](SECURITY.md).

### Seguridad
- Corregido que `query_readonly` aceptara entrada con varias sentencias. Validaba sólo la
  palabra clave inicial, así que `SELECT 1; DROP DATABASE x;` pasaba mientras la tool
  estaba anotada como `readOnlyHint: true` — lo que permite a un cliente auto-aprobarla.
- Corregida una inyección SQL en `grant_manage.privileges`, que se interpolaba en la
  sentencia `GRANT` sin validación, permitiendo escalar privilegios a `*.*`. Ahora los
  privilegios se comprueban contra una allowlist.
- Corregido que `escapeSqlLiteral` no escapara backslashes. `user_create.userPassword` era
  el único valor que llegaba ahí sin allowlist por regex, así que una contraseña terminada
  en `\` escapaba la comilla de cierre y se salía del literal.
- Corregido el paso de contraseñas como `--password=` en `argv`, donde cualquier proceso
  local podía leerlas. Las credenciales van ahora por un fichero de opciones efímero
  `--defaults-extra-file`; los valores con salto de línea o NUL se rechazan.
- Corregido que `query_readonly` aceptara `INTO OUTFILE`/`INTO DUMPFILE` y
  `EXPLAIN ANALYZE` por encima de sentencias de escritura.
- Corregido que `php_cli_run` ejecutara cualquier `.php` del disco mientras declaraba
  `destructiveHint: false, openWorldHint: false`. Ahora está confinado a
  `XAMPP_PHP_SCRIPTS_DIR` y anotado con honestidad.
- Corregidas las rutas de fichero sin restricción en `db_export`, `db_import` y
  `diagram_render`, que podían leer o sobrescribir cualquier punto del disco. Todas las
  rutas están ahora confinadas a `XAMPP_MCP_DATA_DIR`.
- Cambiado `diagram_render` para exigir `XAMPP_MCP_REMOTE_RENDER=1` antes de subir el
  código del diagrama — incluidos los nombres reales de tablas y columnas — al servicio
  remoto Kroki. Antes estaba activo por defecto.
- Corregido que `db_export` declarara `destructiveHint: false` mientras sobrescribía
  ficheros.
- Corregido que `db_import` escribiera silenciosamente en la base equivocada. Un dump
  tomado con `includeCreateDatabase: true` lleva `USE <origen>`, así que importarlo «a»
  otra base redirigía cada sentencia de vuelta al origen — y el `DROP TABLE IF EXISTS` de
  mysqldump hacía que restaurar una copia de seguridad sobre una base de pruebas
  sobrescribiera la original, mientras la tool informaba de éxito. Un dump así se rechaza
  ahora con instrucciones para reexportarlo de forma portable.

### Añadido
- Añadida la confirmación multi-round-trip (MRTR): en lugar de fallar con «set
  confirmed: true» y esperar que el agente reintente, el servidor pregunta al usuario a
  través del cliente y continúa cuando acepta. `MYSQL_UNREACHABLE` se convierte en un
  prompt de «arranca MySQL y confirma» para todas las tools de base de datos a la vez. Los
  clientes que no soportan elicitation conservan el error anterior literal, y pasar
  `confirmed: true` sigue saltándose el prompt.
- Añadido `grants_inspect`: auditoría de sólo lectura de las cuentas MySQL y sus
  privilegios, cerrando el círculo que dejaban abierto `user_create` y `grant_manage`.
- Añadido `outputSchema` a las 13 tools, de modo que `structuredContent` queda declarado y
  validable por el cliente, como espera la revisión 2026-07-28.
- Añadido soporte de `server/discover` y de cache hints (`ttlMs`, `cacheScope`) en
  `tools/list`.
- Añadida una suite de tests (`npm test`, `node:test`, sin dependencias nuevas) que cubre
  los fixes de seguridad, el contrato del registro de tools y la identidad del servidor.
- Añadido `SECURITY.md`.
- Añadidas las contrapartes en español del README y del changelog
  (`README.es.md`, `CHANGELOG.es.md`), con el inglés como idioma principal.
  `README.es.md` viaja en el paquete junto a `README.md`.

### Cambiado
- **Breaking:** migrado de `@modelcontextprotocol/sdk` v1 a
  `@modelcontextprotocol/server` v2. El servidor habla ahora tanto la era legacy
  `initialize` como `2026-07-28`; los clientes existentes siguen funcionando sin cambios.
- **Breaking:** `preflight_check` fusionado en `stack_status`, que además informa del
  estado de los puertos vía `apachePort`/`mysqlPort` opcionales.
- **Breaking:** `php_cli_run.args` es ahora un array de strings en lugar de una cadena
  separada por espacios, así que los argumentos con espacios funcionan.
- Corregida la detección de puertos, que buscaba el puerto en cualquier parte de la salida
  de `netstat` y por eso informaba del puerto *remoto* de una conexión saliente como
  ocupado.
- Reducidos `db_inspect` y `stack_status` a una sola pasada sobre sus entradas.
- Cambiado `diagram_er` a `openWorldHint: false`; nunca sale de la máquina.
- Corregido que `db_export` fallara con un `ENOENT` crudo cuando el directorio de salida no
  existía; ahora lo crea, igual que `diagram_render`.
- Corregido que `grants_inspect` informara de la fila de cabecera «Grants for user@host»
  del CLI de MySQL como si fuera un grant.
- Corregido el parseo de resultados que partía la salida tabular del CLI de MySQL por
  tabuladores, lo que desalineaba columnas en silencio en cuanto un valor contenía un
  tabulador o un salto de línea, y no podía distinguir `NULL` de cadena vacía.
  `db_inspect`, `diagram_er` y `grants_inspect` piden ahora `JSON_OBJECT(...)` al servidor
  y parsean JSON de verdad. (`--raw` es imprescindible: sin él el CLI escapa los
  backslashes a la salida y corrompe las secuencias de escape propias de JSON.)
- Cambiado `db_inspect` para devolver salida genuinamente estructurada — `tableCount`,
  `totalSizeMb`, `estimatedRows` y un array `tables` tipado — en lugar de tres bloques de
  texto crudo del CLI.
- **Breaking:** `confirmed` ya no es un argumento obligatorio en las tools que lo aceptan.
  Mientras lo era, el agente siempre lo suministraba y el prompt de confirmación nunca
  podía llegar al usuario. Se sigue respetando, y los handlers siguen negándose a actuar
  sin él.
- **Breaking:** subida la versión mínima de Node de 20 a 22. Node 20 llegó a end-of-life el
  2026-03-24, y `npm test` no podía correr ahí en absoluto: el script pasa un glob a
  `node --test`, que Node 20 no expande. Eso bloqueaba también `prepublishOnly`, así que no
  se habría podido sacar un release desde Node 20.

### Eliminado
- **Breaking:** eliminado `preflight_check` (integrado en `stack_status`).
- **Breaking:** eliminado `XAMPP_DEFAULT_MODE`. Estaba documentado como opción de
  configuración pero su único consumidor era código muerto, así que nunca tuvo efecto.
- Eliminado código muerto: `runDetachedCommand`, `quoteForCmd`, `getEnum`, `getMode`,
  `ensurePathExists`, `runMysqlStatement`, y las rutas `.bat` que no se ejecutaban.

## [1.1.2] - 2026-02-19

### Corregido
- Corregida la versión de los metadatos del servidor MCP en `src/server.ts` para que
  coincida con la versión publicada del paquete.
- Corregida la documentación para aclarar que la vista previa de Mermaid vía
  `renderMermaidDiagram` es específica del chat de VS Code (introducida en VS Code 1.109).
- Corregida la documentación de las tools de diagramas con guía de fallback para clientes
  MCP que no exponen `renderMermaidDiagram`.

## [1.1.1] - 2026-02-19

### Corregido
- Corregida la guía de instalación priorizando los flujos npm global
  (`npm install -g xampp-mcp`) y local (`npm i xampp-mcp`).
- Corregidos los ejemplos de configuración MCP de VS Code para separar con claridad el uso
  del comando global de la ejecución local en proyecto.
- Corregida una ambigüedad de la documentación que podía hacer parecer un fallo de
  ejecución el comportamiento de `npx` cuando el servidor MCP está esperando en stdio.

## [1.1.0] - 2026-02-19

### Añadido
- Añadida la tool `diagram_er` para generar diagramas ER en Mermaid desde el esquema real
  de MySQL.
- Añadida la tool `diagram_render` para validar Mermaid y renderizar salida SVG.
- Añadidos metadatos de flujo preview-first (`previewRequest`) para el renderizado en el
  chat de VS Code.
- Añadidos defaults de exportación SVG bajo `diagrams/<database>.svg` con `outputPath`
  opcional para sobrescribirlos.
- Añadido soporte de pista de base de datos en Mermaid (`%% database: <db>`) para inferir el
  nombre de fichero cuando sólo se proporciona `code`.
- Añadidas instrucciones de Copilot a nivel de repositorio para orquestar el flujo de
  diagramas.
- Añadido este fichero `CHANGELOG.md`.

### Cambiado
- Cambiada la UX de diagramas a preview-first (`renderMermaidDiagram`), con el SVG como
  paso opcional posterior.
- Cambiado `diagram_er` para proporcionar `renderRequest.args` mínimos (`code`) por
  compatibilidad con clientes estrictos.
- Cambiada la guía del prompt de seguimiento del SVG para usar el idioma activo de la
  conversación.
- Actualizada la documentación de `README.md` y `docs/tools.md` para el flujo de diagramas
  actual y el comportamiento de persistencia del SVG.

### Eliminado
- Eliminada la tool `table_create` porque `query_execute` ya cubre los flujos de
  `CREATE TABLE`.

### Corregido
- Corregidos problemas de normalización de tipos en Mermaid ER que podían romper el
  renderizado visual.
- Corregido un comportamiento entre clientes donde la validación estricta de esquemas
  rechazaba propiedades de render opcionales.
- Corregido el nombrado de fallback para que los SVG generados eviten el genérico
  `diagram.svg` cuando hay contexto de base de datos disponible.

## [1.0.0] - 2026-02-15

### Añadido
- Primer release del servidor MCP para administración de XAMPP/MySQL en Windows vía
  transporte stdio.
- Conjunto principal de tools para diagnóstico, ejecución SQL, ciclo de vida de bases de
  datos, import/export, usuarios/grants y ejecución de PHP CLI.

### Cambiado
- Empaquetado y metadatos de release finalizados para distribución en npm.

---

[Unreleased]: https://github.com/dony-aep/xampp-mcp/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/dony-aep/xampp-mcp/compare/v1.1.2...v2.0.0
[1.1.2]: https://github.com/dony-aep/xampp-mcp/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/dony-aep/xampp-mcp/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/dony-aep/xampp-mcp/releases/tag/v1.1.0
[1.0.0]: https://github.com/dony-aep/xampp-mcp/releases/tag/v1.0.0
