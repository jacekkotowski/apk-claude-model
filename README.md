# Skill Graph Studio

A visual editor for the semantic model of Claude **agents, skills, subskills, MCP connectors and parallel threads**.
Arrows between cards are compiled into plain text inside each `SKILL.md`, so Claude knows the structure and what triggers what.
Output is a Claude Code plugin folder (`skills/<name>/SKILL.md`, `agents/*.md`, `.mcp.json`, `plugin.json`).

One offline HTML file, no dependencies. Runs in Chrome/Edge on Windows and Chrome on Android (touch).
Published as a claude.ai artifact with cloud sync between devices; installable as a Windows app from the Claude desktop app for direct disk access.

## Try it in one minute
- **Open in the browser:** https://jacekkotowski.github.io/apk-claude-model/ (no install, no Claude account)
- **A ready example:** [data pipeline (R, SQL Server, Power BI)](https://jacekkotowski.github.io/apk-claude-model/?example=dp)
  · [film production](https://jacekkotowski.github.io/apk-claude-model/?example=film), or File → Open example
- **Walkthrough:** [docs/DEMO.md](docs/DEMO.md), map a messy reporting estate in five minutes
- **Offline:** download [`dist/index.html`](dist/index.html), double-click it, File → Import a `skillgraph.json`
- **Save:** File → Export skillgraph.json (notes and layout included). Scanning and saving skill folders on disk
  needs the Claude desktop app.

**Install and organize your skill repos by topic: see [INSTALL.md](INSTALL.md).**

## Features
- Node types: router, skill, reference, meta-skill, agent, connector (MCP), parallel thread (fan-out / join), hook (a command on a Claude Code event, compiled to `hooks/hooks.json`)
- 10 edge kinds: REQUIRED, OPTIONAL, NEXT, DELEGATE, FORK, PRELOAD, TOOL, WORKER, PARALLEL, CREATES — each writes a fixed line into the parent's generated block (`<!-- skillgraph:begin v1 -->`) or frontmatter
- Sections ("chapters") per node type with a completeness ring; Guided (plain language, wizard) and Expert modes
- Attachments by kind (script, pattern, template, reference, example, asset, test) with a generated **Resources** block, syntax-highlighted editor, template `{{variables}}`
- Shared library of patterns/templates, evals per skill (`evals/evals.json`), parallel-thread result contracts
- Health card (starting points, unlinked skills, look-alike descriptions, links named but not drawn), "How Claude sees it" per skill, Suggest links, Auto-layout, bulk edit (Shift/Ctrl-click, Shift-drag)
- Lint (naming, portability, dead edges, cycles, untracked references, context budget, secrets in files…) with one-click fixes
- Dry run: which skills a request would load, in what order, with token estimates
- Import/export plugin zip, single-skill zip for claude.ai upload, `skillgraph.json`, Obsidian JSON Canvas
- Workspaces (Windows desktop app): scan several disk roots for skills, track origins, save back with diff + backups

## Layout
```
src/core.js        logic: model, compiler, importer, lint, layout, sections, dry run (SGCore)
src/zip.js         zip read/write (SGZip)
src/store.js       local storage, import/export glue (SGStore)
src/cloud.js       claude.ai db sync + downloads (SGCloud)
src/workspace.js   disk roots scan / plan / apply via desktop API (SGWorkspace)
src/ui*.js, ui.css UI; sample.js demo project
SPEC.md, SPEC-2.md contracts; notes/ integration notes
test/              node:test suites
dist/index.html    built single file
```

## Build and test
```
python3 build.py              # -> dist/index.html
node --test test/*.test.mjs   # Node 22+
```
Open `dist/index.html` in a browser to use it locally (localStorage only, downloads via the browser).
