# Skill Graph Studio — SPEC v1

A single-file, offline HTML app (no network dependencies, no CDN) for editing a semantic
model of Claude agent skills, subskills, agents, MCP connectors and parallel threads, and
compiling it into a Claude Code plugin folder of plain SKILL.md / agent .md files.
Runs in Chrome/Edge on Windows and Chrome on Android (touch). Vanilla JS (ES2020), no build
tooling except plain concatenation.

## 0. Files and module boundaries

```
src/core.js     -> global SGCore (also module.exports in Node). Pure logic, no DOM.   [Opus]
src/zip.js      -> global SGZip  (also module.exports in Node). Zip read/write.        [Sonnet]
src/store.js    -> global SGStore. localStorage autosave + import/export glue.        [Sonnet]
src/ui.css      -> styles                                                              [Sonnet]
src/ui.js       -> app UI, uses SGCore, SGZip, SGStore                                 [Sonnet]
src/sample.js   -> global SGSample = function () { return project } (sample project)  [Sonnet, UI agent]
src/index.template.html -> contains /*CSS*/ and /*JS*/ placeholders                    [Sonnet, UI agent]
build.sh        -> inlines css + js (order: core, zip, store, sample, ui) into dist/index.html
test/core.test.mjs  -> node tests for core (node --test)                               [Opus]
test/zip.test.mjs   -> node tests for zip round trip                                    [Sonnet]
```

Each JS file is wrapped as UMD-lite:
```js
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.SGCore = m;
})(typeof self !== 'undefined' ? self : this, function () { ... return { ... }; });
```

## 1. Data model (project JSON, `format: "skillgraph/1"`)

```jsonc
{
  "format": "skillgraph/1",
  "project": {
    "name": "Data pipelines",          // display name
    "pluginName": "dp",                // plugin folder + namespace, kebab-case
    "version": "0.1.0",
    "description": "",
    "namespaceRefs": false,            // true => references written as `dp:dp-qc-row-counts`
    "contextTokens": 200000,           // for the listing-budget estimate
    "defaultTarget": "portable"        // "portable" | "claude-code"
  },
  "nodes": [ Node ],
  "edges": [ Edge ]
}
```

### Node
Common fields (all types):
```jsonc
{
  "id": "n_xxxxxx",       // stable random id, never shown as text
  "type": "router" | "skill" | "ref" | "meta" | "agent" | "connector" | "parallel",
  "name": "dp-qc-row-counts",   // for parallel nodes: a free label, not a file name
  "description": "",
  "x": 0, "y": 0,
  "notes": ""             // editor-only notes, never compiled
}
```
"Skill-like" = router | skill | ref | meta. Extra fields for skill-like:
```jsonc
{
  "whenToUse": "",                 // Claude Code `when_to_use`; for portable target merged into description
  "domain": "dp",                  // naming prefix family
  "tier": 0,                       // 0 router/entry, 1 core, 2 sub, 3 leaf  (importance)
  "status": "draft" | "active" | "deprecated",
  "target": "portable" | "claude-code" | "",   // "" => project.defaultTarget
  "body": "markdown body",         // may contain a generated block; compiler owns it
  "files": [ { "path": "scripts/row_counts.R", "content": "..." } ],  // relative to skill folder
  "license": "",
  "cc": {                          // Claude Code-only options (ignored + linted on portable)
    "userInvocable": true,
    "disableModelInvocation": false,
    "model": "",
    "effort": "",
    "allowedTools": "",            // string as written in frontmatter
    "background": null             // null | true | false  (only meaningful with FORK)
  },
  "extraFrontmatter": {}           // unknown keys preserved from import: key -> raw YAML text value
}
```
Agent extra fields: `body`, `tools` (string, e.g. "Read, Grep, Bash"), `model` (string), `domain`, `status`, `extraFrontmatter`.
Connector extra fields: `server` (MCP server name, e.g. "sqlserver"), `tools` (array of tool names), `command` (string), `args` (array of strings), `url` (string, for http servers).
Parallel extra fields: `per` (e.g. "source table"), `maxConcurrent` (int, default 5), `join` ("all" | "first" | "none"), `joinAction` (e.g. "report failures in one table").

### Edge
```jsonc
{ "id": "e_xxxxxx", "from": "n_a", "to": "n_b", "kind": KIND, "condition": "", "tool": "", "order": 0 }
```
KIND and validity (src type → dst type). First kind listed is the default when drawing.

| src | dst | allowed kinds (default first) |
|---|---|---|
| router/skill/meta | skill | REQUIRED, OPTIONAL, NEXT |
| router/skill/meta | ref | OPTIONAL, REQUIRED |
| router/skill/meta | router | NEXT, OPTIONAL |
| router/skill/meta | agent | DELEGATE, FORK |
| router/skill/meta | parallel | PARALLEL |
| router/skill/meta/agent | connector | TOOL |
| parallel | skill/ref/meta | WORKER |
| parallel | agent | WORKER (worker agent type; max one) |
| agent | skill/ref/meta | PRELOAD |
| agent | agent | DELEGATE |
| meta | anything except parallel | CREATES is additionally allowed (editorial, not compiled into prose) |
| ref | anything | (none — refs are leaves; except TOOL is allowed) |

`order` sorts lines within a kind and the step order of WORKER edges. `tool` (TOOL edges): one tool name of the connector, or "" = all its tools.

## 2. Compiled output (plugin layout)

Zip root folder = `<pluginName>/`:
```
<pluginName>/.claude-plugin/plugin.json      {"name","version","description"}
<pluginName>/skills/<name>/SKILL.md          per skill-like node
<pluginName>/skills/<name>/<file.path>       its files
<pluginName>/agents/<name>.md                per agent node
<pluginName>/.mcp.json                       {"mcpServers":{ server: {command,args} | {type:"http",url} }} (connectors with command or url)
<pluginName>/skillgraph.json                 the full project model (source of truth for the editor)
<pluginName>/skillgraph.canvas               JSON Canvas 1.0 view (Obsidian-compatible)
```
`compileProject(project)` returns `{ "<relative path without the root folder>": "text" }`; zip layer adds the root.

### 2.1 SKILL.md frontmatter (key order fixed)
```
name
description            (portable + whenToUse set => description + " Use when: " + whenToUse)
when_to_use            (claude-code only, if set)
license                (if set)
user-invocable: false  (claude-code only, only if false)
disable-model-invocation: true (claude-code only, only if true)
context: fork + agent: <agentRef>   (claude-code only, if a FORK edge exists)
background: true|false (claude-code only, FORK present and background !== null)
model / effort / allowed-tools (claude-code only, if set)
<extraFrontmatter keys> (claude-code: all; portable: only keys in the portable set, others dropped + lint error)
metadata:
  skillgraph-type: "skill"
  skillgraph-tier: "1"
  skillgraph-status: "draft"
  skillgraph-id: "n_xxxxxx"
```
Portable key set = { name, description, license, compatibility, metadata, allowed-tools }.
Strings are emitted as plain scalars when safe, otherwise double-quoted JSON-style. Description
always double-quoted if it contains `:` `#` or starts with a YAML indicator. All metadata values are quoted strings.

### 2.2 Agent file `agents/<name>.md`
```
---
name: <name>
description: <description>
tools: <tools>                 (if set)
model: <model>                 (if set)
skills:                        (if PRELOAD edges; list of refs, max 32 -> lint)
  - dp-sql-style-ref
mcpServers:                    (if TOOL edges; list of server names)
  - sqlserver
<extraFrontmatter>
---
<body with generated block (DELEGATE / TOOL lines only)>
```

### 2.3 The generated block (the edge contract)
Exactly:
```
<!-- skillgraph:begin v1 | generated from the skill graph; edit edges there, not here -->
## Sub-skills and handoffs
<line>
<line>
<!-- skillgraph:end -->
```
Placement: if body has the markers, replace everything between and including them. Otherwise insert
after the first paragraph of the body: skip leading blank lines; if the first non-blank line is a heading
(`#...`), skip it and the following blank lines; then skip the following paragraph (consecutive non-blank
lines); insert block preceded and followed by one blank line. Empty body => block only.
No compiled lines => remove block + markers entirely (collapse resulting triple blank lines).

Reference text `REF(node)` = project.namespaceRefs ? `${pluginName}:${name}` : name, for skill-like and agent nodes.
Connector tool ref = `${server}:${tool}`.

Line order: REQUIRED, OPTIONAL, PARALLEL, DELEGATE, TOOL, NEXT; within a kind by `order`, then target name.
`cond(c, connective)`: trim c, strip trailing `.`; if empty => "" ; if c starts (case-insensitive) with one
of `when|if|before|after|for|to|while|once|unless|as|whenever|during|on` => " " + c ; else => " " + connective + " " + c.
Each line ends with a single `.`.

- REQUIRED:  `**REQUIRED SUB-SKILL:** Use \`REF\`${cond(c,'to')}.`          (empty c => "Use `REF` as part of this workflow.")
- OPTIONAL:  `**OPTIONAL SUB-SKILL:** Use \`REF\`${cond(c,'when')}.`        (empty c => "... when it is relevant.")
- DELEGATE:  `**DELEGATE:** Hand off to the \`REF\` subagent${cond(c,'to')}.`
- TOOL:      `**TOOL:** Use ${toolList}${cond(c,'to')}.` toolList = `` `srv:t1` `` or `` `srv:t1`, `srv:t2` `` ; no tools => ``the `srv` MCP server``
- NEXT:      `**NEXT:** When this skill is complete, continue with \`REF\`${c ? ' (' + c + ')' : ''}.`
- PARALLEL (one line per parallel node, from the skill→parallel edge `p` and the parallel node P):
  `**PARALLEL:** ${p.condition ? capitalize(cond-less p.condition) + ', f' : 'F'}or each ${P.per || 'item'}, launch one ${worker} (at most ${P.maxConcurrent} at a time; issue the Agent calls together in a single message). Each subagent applies ${steps}. ${joinText}.`
  worker = WORKER→agent exists ? `` `AGENTREF` subagent `` : `subagent`;
  steps = WORKER→skill targets sorted by order: `` `A` `` | `` `A`, then `B` `` ...; none => "the instructions above";
  joinText: all => `Wait for all subagents to finish` + (joinAction ? `, then ${joinAction}` : ''),
            first => `Use the first successful result and stop waiting for the rest` + (joinAction? ...),
            none => `Do not wait for the results` .
- FORK, PRELOAD, CREATES, WORKER produce no lines in the source node (FORK -> frontmatter; PRELOAD -> agent frontmatter).

### 2.4 Import (parse) rules
`importFiles({ path: text })` accepts any of: a plugin folder, `.claude/skills/*`, `skills/*`, single `SKILL.md`s.
- If a `skillgraph.json` is present: load it as the project, then for every SKILL.md / agent .md whose
  `metadata.skillgraph-id` or name matches a node, update that node's description/body/files/frontmatter from the file
  (text wins over JSON for node content; JSON wins for edges/positions). Report differences in `warnings`.
- Otherwise: build nodes from files. `*/SKILL.md` => skill-like (type from metadata.skillgraph-type, else name ending
  `-router` => router, `-ref` => ref, starting `meta-` => meta, else skill). Sibling files under that folder => files.
  `agents/*.md` => agent. `.mcp.json` => connectors. Edges from the generated blocks (regex per line, backticked names
  resolved by name with or without `plugin:` prefix), from agent `skills:` (PRELOAD) and `mcpServers:` (TOOL),
  from `context: fork` + `agent:` (FORK). PARALLEL lines create a parallel node + WORKER edges. Unresolvable names => warnings.
- Return `{ project, warnings: [string] }`. Positions: run autoLayout.
- Frontmatter parser: YAML subset — `key: value`, quoted strings ('..' and ".."), block scalars `|` `>` (with `-`/`+`),
  nested one-level maps (metadata), lists (`- item` and `[a, b]`), booleans, numbers, comments. Unknown keys are kept
  verbatim (raw text incl. nested lines) in extraFrontmatter.

## 3. Core API (SGCore)
```
newProject(opts?) -> project
newNode(type, props?) -> node            (fills defaults; id)
newEdge(from, to, kind?, props?) -> edge
uid(prefix) -> string
NODE_TYPES, EDGE_KINDS, KIND_STYLE (color/dash for UI), TYPE_STYLE (color/label/icon char)
allowedKinds(srcNode, dstNode) -> [kind]   (empty => cannot connect)
addEdge(project, fromId, toId, kind?) -> {edge}|{error}
parseFrontmatter(text) -> { data, raw: {key: rawText}, body, order:[keys] }
emitFrontmatter(entries:[[key, value]]) -> string
generateLines(project, nodeId) -> [string]
generateBlock(project, nodeId) -> string ('' when no lines)
applyBlock(body, block) -> string
stripBlock(body) -> string
compileNode(project, nodeId) -> { path, text } | null   (skill-like + agent)
compileProject(project) -> { path: text }
toJsonCanvas(project) -> object
importFiles(files) -> { project, warnings }
lint(project) -> [ Issue ]   Issue = { severity:'error'|'warn'|'info', code, message, nodeId?, edgeId?, fix?: {label, action} }
applyFix(project, issue) -> project   (mutates & returns)
budget(project) -> { listingChars, budgetChars, perNode:[{id,name,chars,truncated}], bodyTokens:{id:n} }
autoLayout(project, opts?) -> project  (layered left→right DAG, mutates x,y; opts.rootId for focus subtree)
descendants(project, nodeId) -> Set(ids)
renameNode(project, nodeId, newName) -> { replaced: n }  (rewrites references in other bodies outside blocks; files keep)
validateName(name) -> [msg]
```
All functions are pure w.r.t. inputs except those documented as mutating.

## 4. Lint rules (code: severity — rule)
- `name-format` E — skill-like/agent name must match `^[a-z0-9]+(-[a-z0-9]+)*$`, ≤64 chars.
- `name-reserved` E — contains `anthropic` or `claude`.
- `name-duplicate` E — two skill-like/agent nodes with same name.
- `name-prefix` W — skill-like name should start with `<domain>-`.
- `desc-missing` E; `desc-too-long` E (>1024 after portable merge); `desc-vague` I (<40 chars).
- `listing-too-long` W — claude-code: description + whenToUse > 1536.
- `body-too-long` W — >500 lines.
- `block-late` W — block starts after ~20000 chars (≈5000 tokens) of body.
- `portable-key` E — portable target but cc options set / non-portable extraFrontmatter keys / FORK edge.
- `invalid-edge` E — edge kind not in allowedKinds.
- `dead-edge` E — REQUIRED/OPTIONAL/NEXT/WORKER/PRELOAD to a node with cc.disableModelInvocation.
- `cycle` W — cycle through REQUIRED/NEXT/PARALLEL/WORKER edges.
- `untracked-ref` W — another node's name (or plugin:name) appears in body outside the block, no edge from this node to it; fix: add OPTIONAL (or DELEGATE for agents) edge.
- `optional-no-condition` W — OPTIONAL edge with empty condition.
- `parallel-no-worker` E — parallel node without WORKER→skill edges; `parallel-orphan` W — no incoming PARALLEL edge.
- `parallel-max` E — maxConcurrent > 20 or < 1.
- `nesting-depth` W — chains of DELEGATE/FORK/PARALLEL into agents/subagents deeper than 3.
- `fork-multiple` E — more than one FORK edge from a node.
- `preload-max` E — agent with > 32 PRELOAD edges.
- `connector-no-server` E — connector without server.
- `orphan` I — non-router skill-like node with no incoming edges.
- `budget` W — total listing chars > budget (1% of contextTokens × 4 chars/token).
- `deprecated-target` W — an edge points to a deprecated node.

## 5. UI requirements (ui.js / ui.css)
- Layout: top toolbar; main canvas; side panel right (≥ 900px wide) or bottom sheet (mobile, 60vh, draggable/closable).
- Toolbar: project name (click to edit project settings), [+ Add ▾ types], Auto-layout, Undo, Redo, Search box,
  view toggle Graph | Outline, Focus (when node selected) / Exit focus, Issues badge (count, colored), Budget meter,
  File menu: New, Load sample, Import (.zip/.json/.md, multiple), Export plugin .zip, Export skillgraph.json,
  Export selected skill .zip (claude.ai upload: `<name>/SKILL.md` + files, compiled with portable target), Export .canvas.
  On mobile the toolbar collapses into a ☰ menu + Add + Issues.
- Canvas: nodes are HTML cards (~210×76) in a CSS-transformed layer; edges in an SVG layer under the cards, cubic bezier
  left→right with arrowheads; style per KIND_STYLE; label at midpoint: kind short tag + truncated condition (≤28 chars).
  Card: colored left stripe/type tag (TYPE_STYLE), name (mono), 2-line description, badges: tier `T1`, status, `📎n` files,
  red/yellow dot when lint issues. draft = dashed border; deprecated = 50% opacity. Parallel nodes rendered as a distinct
  rounded "lane" card with ⇉ icon and `per … · max N · join`.
- Interactions (pointer events, mouse + touch): drag card = move (snap 10px); drag background = pan; wheel = zoom at cursor;
  two-finger pinch = zoom; output handle (right edge circle, ≥28px touch target) drag onto a card = new edge with default
  kind (invalid target => toast with reason); tap card = select + open panel; tap edge (16px invisible hit path) = select edge;
  Delete/Backspace (not in inputs) removes selection; "Connect…" button in node panel then tap target (mobile-friendly);
  Esc cancels. Highlight valid targets while connecting.
- Node panel tabs: **Meta** (fields for its type; name change goes through renameNode and reports replaced count),
  **Body** (textarea, monospace; above it a read-only preview of the generated block with explanation
  "Generated from arrows — edit the arrows, not this text"; "Insert template" button for empty bodies),
  **Files** (list; add with path + template choice: scripts/*.R, scripts/*.py, scripts/*.sql, references/*.md, assets/*;
  monospace editor with line numbers; rename/delete), **Output** (compiled file text, Copy, Download),
  **Issues** (this node's lint with Fix buttons). Agents: Meta, Body, Output, Issues. Connectors/parallel: Meta, Issues.
- Edge panel: from → to, kind select (allowedKinds), condition (with live preview of the generated line), tool select
  for TOOL, order, delete.
- Outline view: indented tree from routers (then other roots), following REQUIRED/OPTIONAL/NEXT/PARALLEL/WORKER/DELEGATE/PRELOAD/TOOL/FORK;
  each row shows kind tag, type tag, name; repeated nodes shown once fully then as "↺ shared"; tap row = select.
- Focus: shows only the selected node + descendants, auto-laid out as a left→right tree (mind-map style). Exit restores.
- Issues drawer: all lint issues grouped by severity, tap to select node/edge, Fix button.
- Budget meter: bar listingChars / budgetChars with tooltip.
- Undo/redo: whole-project JSON snapshots (max 100); push before every mutation; for text fields push once on focus.
- Autosave via SGStore (debounced 400 ms). First run: load sample.
- Theme: CSS variables, light + dark via prefers-color-scheme. System font stack; mono for names/code.
- No alerts/confirm dialogs: use an in-page modal and toasts.

## 6. SGStore
```
SGStore.load() -> project|null          (localStorage 'skillgraph:v1', try/catch)
SGStore.save(project)                   (try/catch, returns bool)
SGStore.downloadBlob(blob, filename)
SGStore.downloadText(text, filename, mime?)
SGStore.exportPluginZip(project) -> Promise<Blob>        (uses SGCore.compileProject + SGZip.writeZip, root = pluginName/)
SGStore.exportSkillZip(project, nodeId) -> Promise<Blob> (portable compile of one skill: `<name>/SKILL.md` + files)
SGStore.importFileList(fileList) -> Promise<{project, warnings}>  (.zip => SGZip.readZip, decode utf-8 text files, strip a
          common root folder; .json => project (validate format); .md => {name.md: text}; then SGCore.importFiles)
```

## 7. SGZip
```
SGZip.writeZip({ path: string|Uint8Array }) -> Promise<Blob>  (DEFLATE via CompressionStream('deflate-raw') when available,
          else STORE; correct CRC32, local headers, central directory, UTF-8 flag bit 11, DOS timestamps)
SGZip.readZip(ArrayBuffer|Uint8Array) -> Promise<{ path: Uint8Array }>  (STORE + DEFLATE via DecompressionStream('deflate-raw');
          reads central directory; skips directories; supports data descriptors)
SGZip.crc32(Uint8Array) -> number
```
