# Copilot instructions for diagram flow

When the user asks for database diagrams in this repository, follow this order by default:

1. Call `diagram_er` first to generate Mermaid from the real schema. This stays on the machine.
2. Preview it in chat with `renderMermaidDiagram`, passing `structuredContent.previewRequest.args.markup`.
3. After preview, ask the user (in the current conversation language) whether they also want SVG output.
4. Only if the user says yes, call `diagram_render` with `structuredContent.renderRequest.args` (keep this minimal for compatibility).

## `renderMermaidDiagram` availability

Step 2 is best-effort. The preview tool belongs to VS Code, not to this MCP
server, so its name and availability can change without anything changing here:

- Introduced in **VS Code 1.109** (January 2026).
- **Broken in 1.129.1–1.130.x**: a regression stopped it from being registered,
  so the call fails with `Tool "renderMermaidDiagram" was not contributed`.
  Fixed in **1.131.0**.
- Since **1.121** Mermaid rendering ships in the built-in `Mermaid Markdown
  Features` extension. No rename was documented, and the name above was still in
  use as of 1.131 — but treat it as VS Code's to change, not as a guarantee.
- Absent entirely in MCP clients other than VS Code chat.

**If the preview tool is missing, fails, or is not registered under this name:
do not retry it, do not hunt for a replacement, and do not treat it as a failure
of `diagram_er`.** The Mermaid source is already in `diagram_er`'s text output —
show that, say inline preview is unavailable in this client, and continue with
step 3. The diagram flow must never depend on step 2 succeeding.

## Notes

- Prefer fast visual preview first; treat SVG generation as an optional second step.
- `diagram_render` uploads the diagram source to the remote Kroki service and is
  disabled unless `XAMPP_MCP_REMOTE_RENDER=1`. If it returns the "rendering is
  disabled" message, explain the env var and why it is off by default — that is
  the configured behavior, not an error.
