# xampp-mcp

[English](README.md) | **Español**

MCP server para administrar XAMPP y MySQL en Windows desde clientes MCP por `stdio`
(VS Code, Copilot agents, Claude Code, etc.).

Habla la revisión **`2026-07-28`** del protocolo MCP y también la era legacy
(`initialize`), así que los clientes actuales siguen conectando sin cambios.

## Requisitos

- Windows
- Node.js 22+
- XAMPP instalado (por defecto en `C:\xampp`)

## Instalación

Paquete npm:
- https://www.npmjs.com/package/xampp-mcp

Instalación global:

```powershell
npm install -g xampp-mcp
```

Instalación local en proyecto:

```powershell
npm i xampp-mcp
```

## Configuración del cliente MCP

Hay dos ubicaciones posibles y **no son equivalentes**, porque cambia hasta la clave raíz:

| Fichero | Lo lee | Clave raíz |
| --- | --- | --- |
| `.vscode/mcp.json` | VS Code | `servers` |
| `.mcp.json` en la raíz del proyecto | Claude Code y el Agent Host de Copilot | `mcpServers` |

Ninguna está deprecada. Pero la documentación de VS Code advierte que «when Agent Host is
enabled, the Agent Host doesn't read `.vscode/mcp.json` directly», y recomienda el de la
raíz «for MCP configuration that is portable across the Agent Host and other Copilot
tools». Si usas ambos clientes necesitas los dos ficheros: el esquema difiere, así que no
se pueden unificar.

### VS Code — `.vscode/mcp.json`

Ejemplo recomendado:

```jsonc
{
  "servers": {
    "xamppMcp": {
      "type": "stdio",
      "command": "xampp-mcp",
      "args": [],
      "env": {
        "XAMPP_DIR": "C:\\xampp",
        "XAMPP_MCP_DATA_DIR": "${workspaceFolder}/mcp-data"
      }
    }
  }
}
```

Si instalaste el paquete localmente (`npm i xampp-mcp`), puedes usar:

```jsonc
{
  "servers": {
    "xamppMcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/node_modules/xampp-mcp/dist/server.js"],
      "env": {
        "XAMPP_DIR": "C:\\xampp",
        "XAMPP_MCP_DATA_DIR": "${workspaceFolder}/mcp-data"
      }
    }
  }
}
```

### Claude Code y Agent Host — `.mcp.json` en la raíz

```jsonc
{
  "mcpServers": {
    "xampp": {
      "command": "npx",
      "args": ["-y", "xampp-mcp"],
      "env": {
        "XAMPP_DIR": "C:\\xampp",
        "XAMPP_MCP_DATA_DIR": "${XAMPP_MCP_DATA_DIR:-./mcp-data}"
      }
    }
  }
}
```

Claude Code expande `${VAR}` y `${VAR:-default}` en `command`, `args` y `env`, lo que
permite commitear este fichero y dejar que cada máquina sobrescriba la ruta con su propia
variable de entorno.

Aquí **no** sirve `${CLAUDE_PROJECT_DIR}`, aunque exista: Claude Code lo define en el
entorno del *servidor lanzado*, no en el suyo propio, así que al expandir el `.mcp.json`
todavía no tiene valor y hay que escribirlo como `${CLAUDE_PROJECT_DIR:-.}` — que en la
práctica cae al `.`. Un servidor que quiera la raíz del proyecto de verdad debe leer
`process.env.CLAUDE_PROJECT_DIR` en tiempo de ejecución.

## Variables de entorno

| Variable | Default | Para qué sirve |
| --- | --- | --- |
| `XAMPP_DIR` | `C:\xampp` | Instalación de XAMPP |
| `XAMPP_APACHE_SERVICE` | `Apache2.4` | Nombre del servicio Windows de Apache |
| `XAMPP_MYSQL_SERVICE` | `mysql` | Nombre del servicio Windows de MySQL |
| `MYSQL_HOST` | `127.0.0.1` | Host MySQL por defecto |
| `MYSQL_PORT` | `3306` | Puerto MySQL por defecto |
| `MYSQL_USER` | `root` | Usuario MySQL por defecto |
| `MYSQL_PASSWORD` | *(vacío)* | Contraseña MySQL por defecto |
| `XAMPP_MCP_DATA_DIR` | directorio de trabajo | **Raíz a la que se confina toda ruta de archivo** (export, import, diagramas) |
| `XAMPP_PHP_SCRIPTS_DIR` | `<XAMPP_DIR>\htdocs` | **Raíz desde la que `php_cli_run` puede ejecutar scripts** |
| `XAMPP_MCP_REMOTE_RENDER` | *(desactivado)* | Pon `1` para permitir que `diagram_render` suba el diagrama al renderizador remoto |

Las tres últimas son límites de seguridad. Léelas en [SECURITY.md](SECURITY.md) antes de
ampliarlas.

## Confirmación de operaciones destructivas

Las tools que escriben (`db_create`, `query_execute`, `db_import`, `user_create`,
`grant_manage`, `db_export`) no actúan sin confirmación.

Si tu cliente MCP soporta *elicitation*, **te pregunta a ti**: «¿Crear la base "ventas"?».
Aceptas y continúa; rechazas y no se toca nada. Si tu cliente no lo soporta, la tool
devuelve un error pidiendo que se reenvíe con `confirmed: true`, como antes.

Puedes seguir enviando `confirmed: true` explícitamente para saltarte la pregunta — útil en
scripts.

## Notas de uso importantes

- Si Apache/MySQL están apagados, primero debes iniciarlos manualmente desde XAMPP Control
  Panel. El MCP nunca los arranca solo: te lo pide y espera tu confirmación.
- Para nombres de base/tabla usa `snake_case` (`_`) y evita `-`.
- El MCP usa UTF-8 (`utf8mb4`) para preservar tildes y caracteres especiales.

## Diagramas ER (flujo recomendado)

Cuando pidas un diagrama de base de datos en VS Code chat:

1. Ejecutar `diagram_er` para obtener Mermaid desde el esquema real. **No sale de la
   máquina.**
2. Previsualizar en chat con `renderMermaidDiagram` usando
   `structuredContent.previewRequest.args.markup`.
3. Si el usuario confirma SVG, ejecutar `diagram_render` con
   `structuredContent.renderRequest.args`.

El paso 3 requiere `XAMPP_MCP_REMOTE_RENDER=1`: renderiza vía Kroki, un servicio remoto,
así que los nombres reales de tus tablas y columnas salen de la máquina. Sin esa variable
la tool valida el Mermaid y devuelve solo el bloque de texto.

Nota de compatibilidad:
- `renderMermaidDiagram` es una capacidad del chat de VS Code, no de este MCP: su nombre y
  disponibilidad los controla VS Code. Se introdujo en 1.109 (January 2026) y desde 1.121
  vive en la extensión integrada `Mermaid Markdown Features`.
- **Usa VS Code 1.131 o superior**: entre 1.129.1 y 1.130.x una regresión impedía registrar
  el tool y la llamada falla con `Tool "renderMermaidDiagram" was not contributed`.
- El paso de preview es opcional: si el tool no existe en tu cliente, el Mermaid ya viene en
  la salida de texto de `diagram_er`. Para SVG, usar `diagram_render`.

## Desarrollo

```powershell
npm install
npm run lint    # typecheck de src y tests
npm test        # node:test, sin dependencias extra
npm run build
```

## Documentación

- Lista completa de tools: [docs/tools.md](docs/tools.md)
- Modelo de seguridad: [SECURITY.md](SECURITY.md)
- Historial de cambios: [CHANGELOG.es.md](CHANGELOG.es.md)

## Licencia

Este proyecto está bajo licencia MIT. Consulta [LICENSE](LICENSE).
