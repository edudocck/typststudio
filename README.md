# EduScriptStudio 0.5.2

Self-hosted Typst editor and REST API. Native Node.js service, local Typst compiler, Monaco editor. No Docker or database required. The source is intentionally separated from user data.

## Layout

- `backend/`: HTTP API, access control, fonts, update requests, ZIP handling
- `frontend/`: editor, administration and UI; Monaco 0.52.2 is supplied by the existing installation
- `tests/`: API regression tests (real Typst on server)
- `deployment/deploy-update.py`: privileged deployment helper, installed manually by the 0.2.4 bootstrap; it is not downloaded/executed as root by the GUI updater.
- `VERSION`: release version, must match the backend `VERSION` constant and frontend version strings.

## Releases and updates

The administration page checks the `main` branch of `https://github.com/edudocck/typststudio`. Only a numerically newer version can be requested, and the request pins the exact commit. The root-owned helper fetches a fixed allowlist of source files over HTTPS, validates syntax, backs up the current program files, restarts Typst Studio and checks the API. On failure it restores the prior program version. It does not execute remotely supplied installers as root. The helper, systemd units, dependencies, engine upgrades and changes to the deployment file list require a manual reviewed installation. GitHub repository writers are trusted to provide executable application code (runs as the restricted service account). Protect the main branch and use strong account authentication.

The 0.2.4 installer upgrades existing version 0.2.3. It does not enable public access or change Apache. Use the SSH tunnel for the first test. When Apache forwards `/typst/` with `X-Forwarded-Prefix: /typst`, only the existing main administrator key is accepted. A URL subpath shares the origin with OpenClaw and is NOT an isolation boundary. Do not expose it to untrusted users; use a separate HTTPS origin for multiuser access. A proper browser and deployment test is needed before external use.

Never commit credentials (`server.env`, API key hashes, tokens, private keys), workspaces, project files, backups, user fonts or generated PDFs. No user data is included in this repository package. Monaco and Typst are third-party dependencies distributed separately.

## 0.2.4.1

Administrator: clearly labeled download-and-install button and installed version/status shown on opening Administration. Install 0.2.4 once using the bootstrap script, then apply 0.2.4.1 via the GUI. No privileged helper or system changes in this patch.

## 0.2.4.2 – cleanup race fix

Font previews and ZIP exports now finish removing temporary files before sending the HTTP response, preventing a subsequent sequential request from failing with HTTP 409 while the operation lock is held. The 0.2.4 bootstrap installer contains the same fix; a server still on 0.2.3 can run it and then update through the administrator UI. The real compiler regression tests remain mandatory during bootstrap.

## 0.2.5

Monaco: client-side Typst completions, contextual parameters and selected values, German hover help, project paths, workspace fonts and snippets. Ctrl+Space invokes suggestions. Structured compiler diagnostics list with file/line/column navigation, German rule-based explanation and suggested checks, original Typst output and per-file markers. No new runtime dependencies. The completion scanner and suggestions are heuristic, not a full language server or AI. Tests: node tests/editor.test.cjs.

## 0.2.6 – Editor tools

Optional semantic markup toolbar, central layout rules, current-file heading outline, local #let completion and definition navigation, heading folding, Monaco search/replace, bounded read-only project search, conservative indentation for simple multiline calls, independent opt-in autosave, editor settings and searchable command reference. No new runtime dependencies or updater changes. Local navigation is heuristic and not a semantic language server. Layout rules are inserted after the initial contiguous #set/#import preamble in the main file and may be overridden by later rules. Full custom logical styles remain planned for 0.3.5. Run `node tests/editor026.test.cjs` and `node tests/editor.test.cjs`.

## 0.3.0 – Project media and Markdown

Project-only media manager, SHA-256 duplicate detection on media upload, storage usage, static reference audit, file selection and copy from projects in the same workspace, HTTPS URL import with IPv4 DNS pinning and per-redirect validation, local file/clipboard/drop upload. Project ZIP includes media. Markdown editor, safe DOM preview, common Markdown-to-Typst conversion and optional include, original retained. No image editing or new runtime services. Static references are advisory; renames warn but do not rewrite source. Thumbnail downloads limited to 16 small images per view. Markdown is a supported subset, not CommonMark-complete. HTTPS importer rejects IPv6-only hosts and private IPv4 addresses. API: GET/POST /api/projects/{id}/media, POST accepts path plus base64, url, or fromProject/fromPath. Duplicate response saved:false, paths. Existing generic file API remains unchanged for source writes. Tests: node tests/media030.test.cjs.

URL imports are serialized and capped at 16 MiB/25 seconds (plus bounded DNS resolution); thumbnail and Markdown preview fetches are bounded. Reference and duplicate detail lists are capped, with duplicate counts supplied separately. API regression coverage includes content deduplication, explicit duplicate override, workspace isolation, project copies and private URL rejection. Run the server tests only against an isolated installation, not production user data.

## 0.3.5 – Didactic styles

40 project-local styles in five groups, style gallery, real cached Typst PNG previews, editable style properties, favorites, group renaming, JSON import/export, optional task numbering/points and teacher-only blocks. Project styles are generated into stile.typ and stile.json; manual edits are not overwritten. Use #studio-gesamtpunkte() for the final points total. Teacher/student compilation via --input studio-mode=lehrkraft or schueler. The source remains confidential; student mode is not an access-control boundary. Existing projects are unchanged until style installation. Custom specialized styles currently share the generic block renderer.

## 0.3.6 – Accounts and SMTP

Administrator-only invitations, email/password login, scrypt hashes, Secure HttpOnly SameSite Strict cookies, one-use invitation/reset links, session revocation, per-account workspaces and API keys. Existing bootstrap token remains a recovery/admin path; bootstrap account creation links the existing private workspace. SMTP configuration uses Python stdlib TLS SMTP; secrets stored in access/accounts.json (0600), not returned by API. Set the dedicated public HTTPS domain before inviting users. Existing /typst/ shared origin remains admin-only. Account deletion currently means access suspension after explicit confirmation; files are retained for recovery and the account can be re-enabled by admin. No shared projects or self-registration. No email address change UI in this version. API and browser integration need live testing. Configure SMTP then send a test message before issuing invitations.

## 0.3.6.1 – HTTPS subpath access

All account roles can sign in and use their workspace through the HTTPS /typst/ reverse proxy as well as a dedicated HTTPS domain. Configure SMTP public base URL to the actual HTTPS address, including /typst/ if applicable. Session cookie path, HTTPS requirement, role and workspace checks remain. A shared origin with another application is not a security boundary: scripts on that origin may make authenticated requests to either application. A dedicated origin remains recommended for untrusted users. An explicit invalid Authorization header no longer falls back to cookie authentication.

## 0.3.7 – Project styles, SVG icons and PDF inspector

New projects receive stile.typ, stile.json and an initial import; existing and imported projects get missing managed styles without overwriting custom source. The root stile.json is hidden in the editor tree and media gallery but remains in the project archive and API. Embedded original SVG line icons are available in outline, color and monochrome variants, plus text symbols and no icon. Legacy style source is preserved unless explicitly changed. Editor model edits use undo-aware model APIs; ordinary typing is enabled during save/compile and changes mark PDF stale. Interactive PDF inspection uses Poppler pdfinfo, pdftohtml and pdftoppm, without an external viewer dependency; the native PDF viewer remains available. Page-level text matching is heuristic, not compiler source mapping. Unique literal text matches can jump to source, forward search is limited to 30 pages, and font replacement is limited to explicit matching text/font or managed style rules after confirmation. Recompile before inspecting source mappings. Dynamic content, repeated text, font fallback and complex styling may not map. No cross-project file reads. Poppler binaries must be available. Browser and actual Typst integration require server testing.

## 0.3.8 – EduScriptStudio

New display name, approved logo and favicon, public About dialog with upstream license links and detected component versions. The existing repository, systemd service, API paths and HTTPS proxy/subdomain remain unchanged. The logo and favicon are delivered from embedded WebP assets in the existing backend, avoiding changes to the deployment allowlist. Managed style libraries migrate their title rows to inline icon boxes, preserving manually modified libraries. See THIRD-PARTY-NOTICES.md. Own project license is not yet selected. External software and font licenses remain version-specific.

## 0.4.0 – Dokumentvorlagen und Designsysteme

Seven built-in templates (empty, worksheet, info, exam, book, letter, report) and four independent designs (sachlich, modern, kopiervorlage, natuerlich). New projects contain `main.typ`, `stile.typ`, `stile.json`, `layout.typ`, `variablen.typ`, `design.json` and optionally `design-logo.png` and chapter files. Internal JSON is hidden from the tree and media view. Generated documents remain portable with Typst. Design changes check generated files before replacing them, preserve handwritten main content, and optionally adapt managed styles. Legacy projects are not automatically redesigned; existing explicit set rules may override the new layout. Personal and global libraries are stored in quota-counted hidden workspace directories; only administrators modify global items. Snapshot templates are ZIP copies (including content and assets), not live linked projects. A template can be edited by making a project from it and replacing the saved snapshot. Personal defaults include an independently saved corporate design and document variables. A PNG logo up to 256 KiB can be stored with a design. The preview compiles with real Typst and Poppler on demand, caches up to 48 PNGs for 24 hours, and offers a representative design page or first template page. Existing user-uploaded fonts are used, not copied into templates. No extra runtime dependencies or updater changes.

### REST API 0.4.0

All paths relative to the existing API base. Bearer API key or existing authenticated cookie. `GET /api/library` returns `designs`, `templates`, `preferences` including built-in IDs and scoped personal/global references. `PUT /api/library/preferences` accepts `{defaultDesign,defaultTemplate,variables}`. `POST /api/library/designs` accepts `{name,description,scope,design}`, where `scope` defaults to personal; `PUT /api/library/designs/{ref}` updates, `DELETE` removes. `POST /api/library/templates` accepts `{name,description,scope,project}` to snapshot the named project, `{source}` to duplicate, or `{zip}` (base64) to import. `GET /api/library/templates/{ref}/zip` exports; `PUT` can replace from project, source or ZIP; `PATCH` renames; `DELETE` removes. Global writes require administrator privileges. `POST /api/library/preview` accepts `{templateId,designId,design,variables,representative}` and returns image/png; `{templateId,snapshot:true}` previews a saved template. `POST /api/projects` accepts `{id,templateId,designId,design,variables,applyStyles}` in addition to the prior ZIP path. Saved templates are copied as-is unless explicit design/variables are supplied. `GET /api/projects/{id}/design` returns `{configuration}` (null for legacy projects); `PUT` accepts `{designId,design,variables,applyStyles}`. `applyStyles:false` preserves style configuration. Set custom variable values via `dokument.at("key")` in Typst and `{key}` in header/footer. The application version remains subject to live Typst/compiler and browser integration testing.

The selected document type/design automatically generates its representative preview after an 850 ms debounce; other cards remain lightweight schematic thumbnails. Manual preview buttons allow rendering the current edited settings or the actual first page. Existing raw ZIP imports may still be media-only projects; saved templates require a Typst main file. A variables-only project design PUT preserves managed logical styles by default.

### 0.4.0.1 – Hotfix
Corrected nested select-option arrays in the design editor so every default value can be selected. Client and server now identify the field when a design choice, numeric value, font, color, text or heading setting is invalid. No change to stored design schema or deployment paths.

### 0.4.0.2 – PDF export
The PDF button is available before the first compilation. It saves edited files and compiles the selected output mode, checks that the returned blob starts with `%PDF-`, then presents an editable filename and a separate explicit save action. Uses the native save picker where supported; otherwise triggers an ordinary browser download. The Firefox download location prompt is controlled by Firefox settings. No stale preview is exported after a compile failure.

## 0.4.1 – Typography, Undo/Redo and Typst updates

Text undo/redo uses Monaco's model history for open tabs; the fallback text editor has a bounded local history. Separate project undo/redo handles successful managed design/variable/style and typography operations, with exact byte snapshots, conflict checking, up to 20 operations per project and an 8 MiB server-wide memory budget. History is session/runtime only; changed source tabs are reloaded, unchanged tabs keep their editor history. It is not a permanent backup and does not undo arbitrary file deletions, uploads, template edits or account operations. New projects use four configurable heading levels; old six-level settings remain readable and legacy generated layout source is preserved. The reusable font browser displays cached, real Typst/Poppler PNGs on demand, with categories (heuristic + admin override), search, browser-local favorites and recent families. All new font uploads are global, with SHA-256 deduplication and optional license/source metadata. Only admins delete fonts; old personal fonts may be copied via the admin migration button, leaving originals intact. Review redistribution rights before migration. Managed typography can independently set body/heading fonts and optionally replace statically identifiable literal font arguments in project Typst files while preserving weight, size and other arguments. Dynamic or uncertain cases are reported; this is not a full Typst AST parser. The PDF font replacement now uses the same atomic project transaction. Limits: up to 100 source files / 4 MiB for global rewrites, 240 cached font PNGs, 256 MiB global uploaded fonts.

### New API endpoints

Authenticated: `GET /api/font-catalog`, `GET /api/font-thumbnail?font=...`, `PUT /api/projects/{id}/typography` with `{bodyFont,headingFont,size,force,boxes}` or `{replaceFrom,replaceTo,boxes}`, `GET /api/projects/{id}/history`, `POST /api/projects/{id}/history` with `{direction:"undo"|"redo"}`. Admin only: `PUT /api/font-category` with `{name,category:"serif"|"sans"|"other"|"auto"}`, `POST /api/font-migrate`, `GET /api/admin/compiler/check`, `GET /api/admin/compiler/status`, `POST /api/admin/compiler` with `{version}`.

### Optional compiler-update helper (one-time privileged setup)

The release check works immediately after the normal application update. The service never receives write permission on `bin/typst`. To enable the optional install button, review the three files under `deployment/` and install the pinned revision as root, following the commands below. Replace COMMIT with the reviewed 0.4.1 commit hash. The existing app updater's fixed allowlist intentionally does not deploy root-owned helpers. No automatic compiler update is performed. The helper independently verifies the official stable GitHub release and asset SHA-256, extracts only the compiler binary, tests it as the unprivileged typst user, backs up the old binary, restarts the service, checks the API, and rolls back on a failed restart. If a release lacks an official asset digest, the GUI refuses automatic installation. The existing application and compiler update queues are checked separately; do not run the root helpers concurrently manually.

```bash
# Run as root; pin to a reviewed commit.
COMMIT=REPLACE_WITH_REVIEWED_COMMIT
TMP=$(mktemp -d)
for file in compiler-update.py typst-compiler-update.service typst-compiler-update.path; do
  curl -fsS --proto '=https' "https://raw.githubusercontent.com/edudocck/typststudio/$COMMIT/deployment/$file" -o "$TMP/$file" || exit 1
done
python3 -m py_compile "$TMP/compiler-update.py" || exit 1
install -o root -g root -m 0755 "$TMP/compiler-update.py" /usr/local/lib/typst-studio/compiler-update.py
install -o root -g root -m 0644 "$TMP/typst-compiler-update.service" "$TMP/typst-compiler-update.path" /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now typst-compiler-update.path && install -o root -g root -m 0644 /dev/null /mnt/HC_Volume_107558752/typst/update/compiler-enabled
rm -rf "$TMP"
```

The root helper is optional and not yet tested on the live host. Existing subdomain, service, storage paths and application updater remain unchanged. Unit/isolated generator checks are not a full browser or real Typst integration test.


## 0.5.0 – Headless document production (ESS Agent API)

No OpenClaw dependency, chat integration or language-model credentials on the ESS server. A client with a normal scoped ESS Bearer API key discovers current templates, writes Typst content, compiles and receives actual binary PDFs. The web editor and all existing projects, accounts, keys, deployment paths and update mechanisms remain supported. New account creation in the existing admin dialog selects either email/password (invitation) or API key (agent). Agent-only users have no email/password and no administrator role; they are represented by their existing access-key records. Assign a new private workspace or intentionally share an existing workspace. The admin dialog also supports one-time key display, copy, key-specific connectivity test, revocation/rotation and a configuration snippet without the secret. Existing keys appear in the unified overview; the advanced key manager remains available. A shared workspace implies full access to the projects and personal library in that workspace.

### Agent endpoints

All calls require `Authorization: Bearer <ESS_API_KEY>` and are relative to the configured ESS deployment root (e.g. `https://claw.tm-restaurants.de/typst`). No public PDF URLs. The new `/api/agent/*` endpoints require Bearer authentication even for browser users. Existing session-based editor APIs are unchanged.

- `GET /api/agent/context`: compact current catalogue, personal defaults, built-in styles, variables, compiler version and endpoint links.
- `GET /api/agent/templates`, `GET /api/agent/templates/{id}`: catalogue and actual selected template structure, bounded source preview, exact main path, variables and styles; saved archive available through the existing library ZIP endpoint.
- `GET /api/agent/designs`, `GET /api/agent/styles?templateId=...`: current designs and signatures. Full design data remains accessible through `GET /api/library`.
- `GET /api/agent/instructions`, `GET /api/agent/openapi.json`, `GET /api/agent/skill`: versioned workflow guidance, OpenAPI 3.0.3 and downloadable OpenClaw-compatible SKILL.md. The same skill is available in `skills/eduscriptstudio/SKILL.md`.
- `POST /api/agent/render`: new unique id, optional template/design/variables, one of content/source/files, mode (schueler or lehrkraft). content is available only for built-ins and adds managed imports/preamble. source is complete main file; files are optional project files with path and source or base64. Existing projects are never silently overwritten. A successful response is application/pdf with Content-Disposition and X-ESS-Project/Mode/Duration-Ms/Warnings headers. A compile failure returns JSON with retained:true, id, diagnostics and retry request. A failed initial creation does not leave a partially created project.
- `POST /api/agent/render` with `{"id":"my-project","existing":true,"mode":"lehrkraft"}` recompiles an existing project. Edit sources or variables with the existing project APIs first. Both output modes persist separately; any source/design change invalidates both. Explicit mode downloads never fall back to an old unspecified-mode PDF.
- `GET /api/agent/projects/{id}/pdf?mode=...`, `.../source`, `.../zip`: authenticated binary downloads. The old compiler API still returns JSON plus a mode-specific PDF path; unspecified-mode legacy PDF routes remain compatible.

### Limits and compatibility

Maximum 100 files per combined request, 16 MiB decoded request contents, 2 MiB per text file, existing 64 MiB per-project / workspace quota and disk reserve rules. Source preview in custom template details is limited to 128 KiB per included text file and 512 KiB total; omitted files can be retrieved via the authorized archive. Managed file paths are protected in the combined creation endpoint. Arbitrary Typst code is still generated and reviewed by the client: student/teacher logic applies only to properly marked content, not to an automatic confidentiality analysis. The global compile lock remains in place. If a render returns HTTP 422 with retained:true, fix the project and recompile rather than create duplicate projects. On the shared /typst origin, do not expose the application to untrusted browser users; a dedicated origin is preferable for public multiuser deployments.

### Tests

`node tests/agent050.test.cjs` checks request validation, OpenAPI and mode selection. `python3 tests/agent050.integration.py /path/to/isolated/ESS` starts a test-only server with a newly generated admin key and checks actual agent creation, catalogue, private/global templates, direct PDFs, mode isolation, edits, failed compilation, key revocation, rotation and restart persistence. The directory must be a dedicated test installation containing no production data, with real Typst, fontconfig and Poppler. Create a `.ess-test-installation` marker there to opt in. Do not point the test at production. Browser/real Typst/server installation tests must be completed on the host. Normal application update requires no new root helper, dependencies or changes to the deployment allowlist. The optional 0.4.1 compiler updater is unchanged.


## 0.5.1 – Design validation and file tree

The backend publishes one numeric schema in GET /api/library (numericSchema.fields, numericSchema.headings). All fractional values accepted by the server are accepted in the design form (step="any"); outlineDepth remains integer-only. In particular, the print preset's 0.65 pt frame is preserved, rather than rounded to fit a browser step grid. Invalid fields open their containing section and are visibly marked. Existing valid saved design values are unchanged. Out-of-range numeric values in saved personal/global library designs are clamped to the supported interval, nonnumeric values use the corresponding default, and integer-only values are rounded; repairs are reported as metadata and only persisted when explicitly saved. Other malformed designs are reported and excluded from selection; their original stored data is retained. Existing project snapshots and their generated layout files are not silently migrated. Save a corrected library design explicitly to persist it.

The file tree supports right-click, Shift+F10 / context-menu key, F2 rename, Delete with confirmation, and a visible Weitere button. Rename takes a basename; move and duplicate take a project-relative path. Existing tabs are saved before operations. Managed root layout/style/variable files are protected against rename, move and delete in the file-tree UI (the existing general file API remains compatible); copying is allowed. The backend preserves MAIN across rename/move, with rollback if metadata update fails. A reference-only audit (GET /api/projects/{id}/references?path=...) reports static incoming and outgoing references, without hashing media. Imports and dynamic references are NOT automatically rewritten. The user receives a warning and can adjust affected files. Logische Stile and Medienbibliothek are now directly below the file tree.

Regression tests: node tests/editor051.test.cjs checks all 28 built-in template/design combinations, frontend/backend numeric constraints, valid fractional values, saved-design repair and file path logic. Real compiler testing: use the isolated test install and run python3 tests/editor051.integration.py /path/to/isolated/ESS (requires .ess-test-installation marker, actual Typst, fontconfig and Poppler). Browser interaction and the real host installation must still be verified. No changes to the deployment helper or dependencies.


## 0.5.2 – Single document title

All seven built-in templates and the agent content renderer share one conditional preamble. Without a cover it outputs only requested name field and table of contents, not a document title or subtitle. The title belongs to the content (the built-in sample uses the title variable; a business letter uses its subject). With a cover, the existing cover and its subtitle remain intact. Agents supply the heading once and replace sample content rather than append to it. Existing project and custom snapshot sources are not automatically rewritten. The generated layout function remains byte-compatible with earlier versions, so existing design checks are unaffected. The current agent instructions and downloadable skill describe the title rule.
