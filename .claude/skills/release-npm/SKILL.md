---
name: release-npm
description: Publica una release de xampp-mcp en npm y GitHub — bump de versión en lockstep (package.json + src/version.ts), los dos CHANGELOG, verificaciones, tag y release siguiendo las convenciones del propio repo. Nombrada `release-npm` y no `release` a propósito: existe una skill global `release` para apps Android/Gradle (APK firmado, gradlew) que no aplica a este paquete npm, y el nombre corto la invocaba a ella.
disable-model-invocation: true
---

Genera la release $ARGUMENTS de `xampp-mcp` (si no se indica versión, proponer el bump semver según los cambios en `Unreleased` del CHANGELOG y confirmar con el usuario antes de seguir).

## Paso 0 — Detectar las convenciones del repo (no asumir)

- `gh release list --limit 3` y `gh release view <última> --json tagName,name,body` para derivar formato del tag, título y estilo del cuerpo. Imitar lo detectado.
- `git log --oneline -10` para imitar el estilo de los mensajes de commit de release.
- Convención actual detectada en el repo: tag `vX.Y.Z`, CHANGELOG en formato Keep a Changelog con secciones `Added/Changed/Fixed/Removed` y links de compare al final.

## Paso 1 — Versión en lockstep

**La versión vive en dos sitios y deben subir juntos:**

1. `package.json` → campo `version`
2. `src/version.ts` → constante `SERVER_VERSION`

Si solo se sube uno, el servidor se anuncia a los clientes MCP con la versión anterior. Esto ya pasó una vez: es lo que motivó la release 1.1.2. `tests/contract.test.ts` lo verifica, así que el paso 3 lo atrapa — pero corrígelo aquí, no ahí.

## Paso 2 — CHANGELOG

El changelog está en **dos idiomas y ambos son obligatorios**: `CHANGELOG.md` (inglés, el principal) y `CHANGELOG.es.md`. Aplicar cada punto de abajo a los dos ficheros, con el mismo contenido. Si solo se actualiza uno, quedan desincronizados y el lector del otro idioma ve una release incompleta.

- Mover lo que esté en `## [Unreleased]` a una sección nueva `## [X.Y.Z] - YYYY-MM-DD`.
- Actualizar los links del final: el de `[Unreleased]` pasa a comparar contra el tag nuevo, y se añade la línea `[X.Y.Z]: .../compare/v<anterior>...vX.Y.Z`.
- Si la release incluye cambios de seguridad, usar una sección `### Security` y describir **qué era explotable**, no solo qué se cambió.
- Si hay breaking changes, añadir el bloque `BREAKING CHANGE:` y verificar que el bump sea major.

## Paso 3 — Verificaciones (todas en verde antes de seguir)

```powershell
git status --short
npm whoami
npm run lint      # typecheck de src y de tests
npm test          # 46+ tests; incluye el de sincronía de versión
npm run build
npm pack --dry-run
```

`npm pack --dry-run` debe listar `dist/`, `README.md`, `README.es.md`, `LICENSE`, `docs/` y `package.json` — y **no** debe listar `tests/` ni `src/`.

## Paso 4 — Documentación que suele quedarse atrás

Antes de commitear, revisar si la release las toca:

- `README.md` **y `README.es.md`** — tabla de variables de entorno, requisitos, flujo de diagramas. Los dos, siempre en paralelo
- `docs/tools.md` — inputs/outputs si cambió alguna tool
- `SECURITY.md` — si cambió cualquier límite (rutas, credenciales, egress de red)
- `CLAUDE.md` — si cambió la arquitectura o algún invariante de seguridad
- `.env.example` y `.vscode/mcp.json` — si hay variables nuevas
- `.github/copilot-instructions.md` — si cambió el flujo de diagramas

## Paso 5 — Commit y push

UN solo commit por versión. Incluir explícitamente los dos archivos de versión:

```powershell
git add package.json src/version.ts CHANGELOG.md CHANGELOG.es.md
git add README.md README.es.md docs/tools.md SECURITY.md CLAUDE.md .env.example  # los que apliquen
git commit -m "chore: release vX.Y.Z" -m "<resumen de los cambios clave>"
git push origin main
```

## Paso 6 — Publicar en npm

```powershell
npm run clean
npm publish
npm view xampp-mcp version
```

`npm view` debe devolver la versión nueva. `prepublishOnly` vuelve a correr lint + test + build, así que un fallo aquí significa que algo se rompió después del paso 3.

## Paso 7 — Tag y release en GitHub

```powershell
git tag -a vX.Y.Z -m "Release vX.Y.Z"
git push origin vX.Y.Z
gh release create vX.Y.Z --title "vX.Y.Z" --generate-notes
```

Para notas personalizadas, escribir el cuerpo a un archivo temporal y usar `gh release edit vX.Y.Z --notes-file <archivo>`.

## Paso 8 — Validación final

```powershell
git status --short                                    # repo limpio
npm view xampp-mcp version                            # versión esperada
gh release view vX.Y.Z --json url,tagName,name        # release visible
```

Y una comprobación que las anteriores no cubren — que el paquete publicado se anuncia bien por el protocolo:

```powershell
npx -y xampp-mcp@X.Y.Z --help 2>$null; echo "(el server espera en stdio; Ctrl+C para salir)"
```
