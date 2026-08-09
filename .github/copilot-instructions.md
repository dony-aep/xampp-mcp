# Copilot instructions for diagram flow

When the user asks for database diagrams in this repository, follow this order by default:

1. Call `diagram_er` first to generate Mermaid from the real schema. This stays on the machine.
2. Immediately call `renderMermaidDiagram` using `structuredContent.previewRequest.args.markup` for quick preview in chat.
3. After preview, ask the user (in the current conversation language) whether they also want SVG output.
4. Only if the user says yes, call `diagram_render` with `structuredContent.renderRequest.args` (keep this minimal for compatibility).

Notes:
- Prefer fast visual preview first (`renderMermaidDiagram`).
- Treat SVG generation as an optional second step.
- If preview render fails, still show the Mermaid text block and continue.
- `diagram_render` uploads the diagram source to the remote Kroki service and is
  disabled unless `XAMPP_MCP_REMOTE_RENDER=1`. If it returns the "rendering is
  disabled" message, tell the user how to enable it and why it is off by
  default — do not treat it as a failure.
