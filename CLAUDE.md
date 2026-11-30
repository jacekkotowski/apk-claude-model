# Skill Graph Studio — instructions for Claude

Visual editor for the semantic model of Claude agents, skills, subskills, MCP connectors and
parallel threads. Arrows between cards compile into plain text in each SKILL.md (generated
blocks), so Claude knows the structure and triggers. Output = Claude Code plugin folder.

## Start of every session
1. Run `node --test test/*.test.mjs` (expect all pass, Node 22+) and `python build.py`
   (-> dist/index.html). Report results before changing anything.
2. Read as needed, in this order: README.md, INSTALL.md (topics, roots, prefixes), SPEC.md, SPEC-2.md, the decision comment block at
   the top of src/core.js, notes/workspace-ui.md, notes/desktop.d.ts.

## Architecture
Single offline HTML file, vanilla JS ES2020, no dependencies, UMD-lite globals, concatenated by build.py.
- src/core.js (SGCore): model, compiler, importer, lint, layout, sections, attachments/Resources
  block, library, contracts, dryRun. **Source of truth.**
- src/zip.js, src/store.js, src/cloud.js (claude.ai db sync + downloads), src/workspace.js
  (disk roots via the desktop API)
- src/ui.js + ui_p2.js + ui_ws.js (inlined at `/*@@P2@@*/` and `/*@@WS@@*/`), ui.css, sample.js,
  index.template.html (contains the `claude-artifacts-manifest` tag with full-access)

## Hard rules
- UI never reimplements core logic; call SGCore.
- compileProject → importFiles → compileProject must stay byte-identical (with and without
  skillgraph.json). Add a test for every core change.
- All tests green before every commit. Small commits, clear messages.
- The app runs as a claude.ai artifact in a sandboxed frame: no `<a download>`, no alert/confirm,
  localStorage per device. Host features only via
  `await window.claude.use("db" | "downloads" | "desktop" | "user")`, which can resolve null;
  everything must work without them (plain browser, file://).
  Declared capabilities: db (rules: read/write admin), user, downloads, desktop (full-access).
- Skill name rules: `^[a-z0-9]+(-[a-z0-9]+)*$`, ≤64 chars, no "claude"/"anthropic".
  Naming scheme: `<domain>-<area>-<task>[-router|-ref|-agent]`.
- Model routing: Opus for core.js logic, parsing and tricky debugging; Sonnet subagents for UI,
  styling, tests and mechanical edits.

## Backlog (priority order; confirm the plan with the user before starting)
1. Real test of Workspaces on Windows: install the artifact as a desktop app, add roots
   (C:\R_projects, the video/Android folder, %USERPROFILE%\.claude\skills), scan, edit, save with
   diff/backup. Fix issues.
2. First save after a scan marks every skill "changed" because `metadata: skillgraph-*` is added:
   add a project option "write tracking metadata" (default off for imported skills; keep ids in
   skillgraph.json instead).
3. Mobile: fit the graph to the screen on open; Outline as default view under 600px.
4. Dry-run matching is weak (TF-IDF): improve ranking; optionally use the `sample` capability
   (ask Claude) when available.
5. Satellite attachment cards follow their card while dragging; touch drag-and-drop from the Library.
6. Connectors written back to .mcp.json in Workspaces.
7. Multi-select bulk edit (domain, tier, status); hooks as a node type.

## Republishing the hosted app
Published at https://claude.ai/artifact/4uUhiYgVK787UvRFsJqkey
(slug 1f9f29fb-1399-4004-9650-d738419072f6). Only a session with the claude.ai artifact tools can
republish it. If this session has none: commit and push, then tell the user to ask a claude.ai
chat to "republish Skill Graph Studio from dist/index.html in jacekkotowski/apk-claude-model".
Adding a new host capability means declaring it first, then publishing the code that uses it.
