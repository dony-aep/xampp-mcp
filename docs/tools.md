# Tools disponibles

13 tools. Todas declaran `outputSchema`, así que `structuredContent` es validable por el cliente.

Parámetros de conexión comunes (opcionales en todas las tools de MySQL): `host`, `port`, `user`, `password`. Si se omiten se usan los valores de entorno.

---

## Diagnóstico

### stack_status
Estado de rutas de XAMPP, procesos (`httpd.exe`, `mysqld.exe`), servicios Windows y puertos en escucha.

Input:
- `apachePort?: number` (default `80`)
- `mysqlPort?: number` (default `3306`)

Si detecta módulos apagados, devuelve `requiresUserAction: true` y recomendaciones para que el usuario los active manualmente en XAMPP Control Panel. **No debe iniciar módulos automáticamente por terminal.**

> Reemplaza a `preflight_check`, eliminada en 2.0.0: ambas compartían las mismas comprobaciones de rutas.

---

## Consultas SQL

### query_readonly
Ejecuta **una sola** consulta de lectura.

Input:
- `sql: string`
- `database?: string`

Rechaza, por diseño:
- Más de una sentencia (`SELECT 1; DROP ...`), porque el CLI de MySQL ejecuta todo lo que recibe por stdin.
- Cualquier cosa que no empiece por `SELECT` / `SHOW` / `DESCRIBE` / `EXPLAIN`.
- `INTO OUTFILE` / `INTO DUMPFILE`, que escriben archivos con la cuenta del servicio MySQL.
- `EXPLAIN ANALYZE` sobre algo que no sea `SELECT`, porque ejecuta la sentencia que analiza.

### query_execute
SQL general con capacidad de escritura (`INSERT`, `UPDATE`, `DELETE`, DDL). Acepta SQL arbitrario a propósito.

Input:
- `sql: string`
- `confirmed: boolean` (obligatorio)
- `database?: string`

---

## Bases de datos

### db_inspect
Estado de una base: metadatos de esquema, resumen y detalle de tablas.

Input:
- `database: string`

### db_create
Crea una base con `utf8mb4` / `utf8mb4_unicode_ci`.

Input:
- `database: string`
- `ifNotExists?: boolean` (default `true`)
- `confirmed: boolean`

---

## Usuarios y privilegios

### user_create
Crea un usuario MySQL.

Input:
- `username: string`
- `userPassword: string`
- `hostScope?: string` (default `%`)
- `ifNotExists?: boolean` (default `true`)
- `confirmed: boolean`

### grant_manage
Otorga privilegios a un usuario sobre una base.

Input:
- `database: string`
- `username: string`
- `privileges: string` — lista separada por coma, o `*` para `ALL PRIVILEGES`
- `hostScope?: string` (default `%`)
- `withGrantOption?: boolean`
- `confirmed: boolean`

Cada privilegio se valida contra una allowlist de privilegios estáticos de MySQL. Un token desconocido se rechaza en vez de interpolarse en el `GRANT`.

### grants_inspect
Read-only. Lista cuentas MySQL y sus privilegios (`SHOW GRANTS`). Es el complemento de auditoría de las dos anteriores.

Input:
- `username?: string` — omítelo para listar todas las cuentas
- `hostScope?: string`

Una cuenta ilegible no aborta el reporte: se devuelve con su `error`.

---

## Backup

### db_export
Exporta una base a un archivo SQL.

Input:
- `database: string`
- `outputPath?: string` — confinado a `XAMPP_MCP_DATA_DIR`
- `includeCreateDatabase?: boolean` (default `true`)
- `addDropTable?: boolean` (default `true`)
- `confirmed: boolean`

Sin `outputPath`, escribe en `<XAMPP_MCP_DATA_DIR>/<database>-<timestamp>.sql`. El directorio se crea si no existe.

**`includeCreateDatabase` decide si el dump es portable.** Con `true` (el default), mysqldump añade `CREATE DATABASE` y `USE <origen>`, así que el dump solo puede restaurarse sobre **su propia base**. Si vas a restaurar con otro nombre, exporta con `includeCreateDatabase: false`.

### db_import
Importa un archivo SQL a una base.

Input:
- `database: string`
- `inputPath: string` — confinado a `XAMPP_MCP_DATA_DIR`
- `confirmed: boolean`

Rechaza dumps que se redirigen solos: si el archivo trae `USE` o `CREATE DATABASE` apuntando a otra base, la importación se aborta. Sin esa comprobación, restaurar un backup "en una copia de pruebas" ejecutaría los `DROP TABLE` del dump **sobre la base original**, reportando éxito. El error te dice cómo re-exportar portable.

---

## PHP

### php_cli_run
Ejecuta un script PHP con el `php.exe` de XAMPP.

Input:
- `scriptPath: string` — debe estar dentro de `XAMPP_PHP_SCRIPTS_DIR` y terminar en `.php`
- `args?: string[]` — un elemento por argumento

Anotada `destructiveHint: true, openWorldHint: true`: ejecutar PHP arbitrario puede borrar archivos y abrir red. Sigue siendo ejecución de código arbitrario dentro de su raíz — ver [SECURITY.md](../SECURITY.md).

---

## Diagramas

### diagram_er
Genera Mermaid ER desde el esquema real (`information_schema`). No toca la red.

Input:
- `database: string`
- `tables?: string` — lista opcional separada por comas
- `show_columns?: boolean` (default `true`)
- `show_types?: boolean` (default `true`)

Salida:
- Bloque de texto Mermaid
- `structuredContent.mermaid`
- `structuredContent.previewRequest` para previsualizar con `renderMermaidDiagram`
- `structuredContent.renderRequest` con payload mínimo (`code`) para `diagram_render`

### diagram_render
Valida Mermaid y renderiza SVG.

Input:
- `code: string`
- `title?: string`
- `database?: string`
- `render_image?: boolean` (default `true`)
- `save_file?: boolean` (default `true`)
- `outputPath?: string` — confinado a `XAMPP_MCP_DATA_DIR`

**Requiere `XAMPP_MCP_REMOTE_RENDER=1`.** El render usa Kroki, un servicio remoto, así que el código del diagrama —incluidos los nombres reales de tus tablas y columnas— sale de la máquina. Sin la variable, la tool valida y devuelve solo el Mermaid en texto.

Tipos Mermaid soportados: `erDiagram`, `flowchart`, `graph`, `sequenceDiagram`, `classDiagram`, `stateDiagram-v2`, `stateDiagram`, `journey`, `gantt`, `pie`, `gitGraph`, `mindmap`, `timeline`, `quadrantChart`, `sankey-beta`, `xychart-beta`, `block-beta`.

---

## Políticas transversales

### Cuando MySQL está apagado
Las tools de base de datos devuelven `MYSQL_UNREACHABLE` con instrucciones guiadas:

1. Pedir al usuario que abra XAMPP Control Panel.
2. Pedir que inicie MySQL manualmente.
3. Esperar confirmación del usuario.
4. Reintentar.

No ejecutar `mysql_start.bat` automáticamente.

### Nombres de identificadores
`snake_case` (letras, números y `_`), empezando por letra o `_`. El guion `-` no se permite; el error sugiere el reemplazo.

Ejemplo válido: `mcp_test_2026`
Ejemplo inválido: `database-example-2026` → sugiere `database_example_2026`

### Codificación (UTF-8)
- Conexión, export e import usan `utf8mb4`.
- Antes de cada sentencia se fuerza `SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci`.
- No se "detecta idioma" para cambiar encoding: español e inglés usan la misma política.
- El contenido con tildes (`á`, `é`, `ñ`) se guarda tal cual.

### Confirmación
Toda tool con `destructiveHint: true` exige `confirmed: true`, excepto `php_cli_run`, que está limitada por su raíz de scripts. El test suite lo verifica.
