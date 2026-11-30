# Skill Graph Studio — SPEC v2 additions (phase 2)

Extends SPEC.md. All v1 behaviour, APIs and tests must keep working. Project format stays
`skillgraph/1` with new optional fields (normalizeProject fills defaults; old projects load unchanged).

## A. Attachment kinds and the Resources block
File entry gains: `kind`, `whenToLoad`, `libraryId` (optional), `vars` (template variable docs: {name: description}).

| kind | default folder | generated line |
|---|---|---|
| script | `scripts/` | `**RUN:** \`scripts/x.R\`${cond(whenToLoad,'to')}.` (add " Execute it; do not read it into context unless it fails." once at the end of the block if any script exists) |
| pattern | `references/patterns/` | `**PATTERN:** Follow \`path\`${cond(w,'when')}.` |
| template | `assets/templates/` | `**TEMPLATE:** Fill \`path\`${cond(w,'to')}.` + if vars: ` Placeholders: \`{{a}}\` (desc), \`{{b}}\` (desc).` |
| reference | `references/` | `**READ:** \`path\`${cond(w,'when')}.` |
| example | `references/examples/` | `**EXAMPLE:** Match the input/output in \`path\`${cond(w,'when')}.` |
| asset | `assets/` | `**ASSET:** \`path\`${cond(w,'for')}.` |
| test | `evals/` | none (not loaded by Claude) |

Kind inference on import / when unset: by folder prefix above, else by extension (.R .py .sql .sh .ps1 → script; .md → reference; other → asset).
Second generated block, placed directly after the edge block (or where the edge block would go):
```
<!-- skillgraph:resources v1 | generated from attachments; edit them in the graph -->
## Resources
lines in table order above, then by path
<!-- skillgraph:resources-end -->
```
Removed when there are no non-test files. Import parses it back (whenToLoad, vars descriptions). Round-trip must be byte-identical (extend the 1008-case style check).
Node `evals: [{ prompt, shouldTrigger: bool, note }]` → compiled to `skills/<name>/evals/evals.json` as `{"skill_name": name, "evals":[{"query":prompt,"should_trigger":bool}]}` (only when non-empty); parsed back on import.

## B. Sections ("chapters")
`SECTION_SCHEMAS[type] = [{ key, title, required, generated?, hint, placeholder }]`:
- skill: purpose "Purpose"(req, the paragraph right after H1, no heading), when "When to use"(req), notwhen "When not to use", inputs "Inputs and preconditions"(req), procedure "Procedure"(req), output "Output and definition of done"(req), quality "Quality checks"(req), subskills "Sub-skills and handoffs"(generated), resources "Resources"(generated), pitfalls "Pitfalls".
- router: purpose(req), scope "Scope"(req), dispatch "Sub-skills and handoffs"(generated, req: at least one edge), fallback "Fallback"(req).
- meta: as skill.
- ref: purpose(req), conventions "Conventions"(req), examples "Examples"(req), anti "Anti-examples", resources(generated).
- agent: purpose "Role"(req), boundaries "Boundaries"(req), tools "Tools and permissions", workflow "Workflow"(req), returns "Return format"(req), stop "Stop conditions"(req), subskills(generated).
- parallel (fields, not body): per(req), split "How items are split"(req, new field `split`), resultSchema "Result schema"(req, new field), join(req), failure "Failure policy" (new field `failurePolicy`).
- connector (fields): server(req), tools(req), authNotes, limits.
Body layout = `# <name>` H1, purpose paragraph, then `## <title>` sections in schema order, generated blocks at their schema position (this replaces the v1 "after first paragraph" rule ONLY when the body is section-structured, i.e. has ≥1 schema heading; otherwise v1 placement). Unknown `##` sections are kept in place (after the last known section they followed).
API: `parseSections(body)` → [{key|null, title, content, start, end}], `getSection(body,key,type)`, `setSection(body,key,type,content)` (inserts in schema order, preserves everything else byte-for-byte), `sectionStatus(project,nodeId)` → {score 0..1, filled:[keys], missing:[keys], empty:[keys]} (generated sections count as filled when they have lines; parallel/connector use fields), `bodyFromSections(type, values, name)`, `skillFromAnswers({type,name,domain,purpose,whenToUse,whenNotToUse,inputs,steps:[...],output,quality:[...]})` → node (description auto-built: purpose first sentence + " Use when " + whenToUse, ≤1024).
Lint: `section-missing` W (required missing), `section-empty` W (heading present, no content), `section-order` I.

## C. Library (shared patterns/templates)
`project.library = [{ id, kind, name, path, content, whenToLoad, vars }]`. A node file with `libraryId` takes content (and default path/kind) from the library item at compile time; node-level `whenToLoad` overrides. Export copies content into each skill folder. `skillgraph.json` keeps libraryId. Import with skillgraph.json: if file content differs from library content → warning + keep library (report). API: `addToLibrary(project, nodeId, fileIndex)` (moves file content into library, leaves a linked file), `attachLibrary(project, nodeId, libraryId)`, `detachLibrary(project, nodeId, fileIndex)` (copy content back), `libraryUsage(project, libraryId)` → [nodeIds].

## D. Contracts for parallel threads
Parallel `resultSchema` (free text or JSON-ish) appended to the PARALLEL line: ` Each subagent returns: ${resultSchema}.` and failure policy: ` On failure: ${failurePolicy}.`
Each WORKER target gets an extra line in ITS edge block: `**RETURN FORMAT:** When run as a parallel worker of \`PARENTREF\`, return: ${resultSchema}.` (one per distinct parent).
Lint `contract-missing` W (parallel without resultSchema).

## E. Dry run (static trace)
`matchRequest(project, text)` → [{nodeId, score, terms}] top 5 among skill-like nodes: tokenize (lowercase, strip punctuation, drop stopwords EN+PL basic list), TF-IDF over name+description+whenToUse+section "When to use", cosine.
`dryRun(project, startNodeId, {includeOptional=true})` → { steps:[{ seq, depth, nodeId, viaEdgeId, viaKind, parallelGroup|null, optional:bool, condition, tokens:{metadata, body, resourcesListed}, cumulative, contextOwner: 'main'|'subagent:<agentName or worker#>' }], totals:{mainContext, maxSubagentContext, skillsLoaded}, warnings:[...] }.
Traversal: DFS from start following REQUIRED → PARALLEL(→WORKER targets as parallel group, separate subagent context each) → DELEGATE/FORK (new subagent context; agent PRELOAD skills counted in that context) → TOOL (step with 0 tokens, noted) → OPTIONAL (flagged) → NEXT (same context). Visited set per context to stop cycles (warning). Token estimate = ceil(chars/4). Metadata of ALL skill-like nodes counts once in main context (listing).

## F. File checks
Lint per file: `file-secret` E (regexes: `(?i)(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*['"][^'"]{6,}`, `AKIA[0-9A-Z]{16}`, `-----BEGIN [A-Z ]*PRIVATE KEY-----`), `file-hardcoded-path` W (`[A-Za-z]:\\\\`, `/home/`, `/Users/`), `file-long` W (>300 lines for script/pattern), `file-no-condition` I (non-test file with empty whenToLoad), `template-var-undoc` I (`{{var}}` without vars description), `library-drift` I.
`templateVars(content)` → [names] for `{{ name }}` placeholders.

## G. Tests
Extend test/core.test.mjs (or add core2.test.mjs) covering every API above, round trips with resources + evals + library + sections, and dry run on the sample-like graph.
