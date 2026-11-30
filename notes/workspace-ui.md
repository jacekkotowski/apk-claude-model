# Workspaces: integrator notes (src/workspace.js, global SGWorkspace; loaded after cloud.js)

## Manifest and capability
- Page HTML (index.template.html): `<script type="application/json" id="claude-artifacts-manifest">{"permissions":["full-access"]}</script>`
- `declare_capabilities` with the page's whole declaration, adding `desktop: {}` (declare BEFORE publishing the version that uses it).
- `full-access` is refused for artifacts with outside authors / outside-org viewers: the feature must stay hidden or disabled then.
- Boot: `await SGWorkspace.init()` (no args) -> `{available, reason: 'no-desktop'|'no-fs'|'permission-denied'|..., permission, platform, canInstall}`.
  Hide every Workspaces control when `available` is false; if `canInstall`, show "Install as app" calling `SGWorkspace.install()` from a click.
  First fs call must come from a click: call `SGWorkspace.requestAccess()` in the toolbar click handler, never on load. When `permission==='denied'` offer `manageAccess()`.

## API summary (all async except roots/merge)
getRoots(project) / addRoot(project,{label,path}) / renameRoot(project,id,label) / removeRoot(project,id) (these write localStorage AND
project.project.workspace.roots; call the app's normal "mark dirty / save / cloud notify" afterwards).
scan(roots,{onProgress,signal}) -> {files,origins,items,flags,stats,cancelled}; mergeIntoProject(project,scan,{overwrite}) -> {added,updated,originSet,kept,edges,warnings}.
plan(project,{assign:{nodeId:rootId}}) -> items; apply(items,{backup:true, only:[ids], recreateDeleted, project}) -> {written,skipped,errors,backups,originUpdates}.
pendingFromCloud(cloudProject, changedRemotely) -> {count,items,plan}. diffLines(a,b,label) is exported for the diff view.

## UI hooks
1. Toolbar "Workspaces" button (only when available): opens the roots dialog.
2. Roots dialog: list roots (label, path, `fromProject` badge "from cloud, not set on this device"), rename, remove, "Add folder" (text input; Windows paths, `~/` and `%USERPROFILE%` ok; no native folder picker exists), buttons "Scan" and "Save to disk...".
3. Scan: `scan(roots,{onProgress,signal:ctrl.signal})` -> progress line `{root,dirs,skills,agents,mcp,current}` plus Cancel (AbortController). Then show flags (duplicate, collision renamed `name-2`, skipped-file, depth-limit, mcp-conflict, root-error) and a checklist; "Import" runs `mergeIntoProject` then the app's autoLayout/render/save. Overwrite-from-disk is a separate explicit toggle.
4. Origin badge on cards/inspector: `node.origin` = `{rootId, dir, kind, file?}`; show root label + dir, or "no disk location" -> "Assign root..." (feeds `assign`). Origin is a plain node field: it syncs via cloud with the node.
5. "Save to disk" diff dialog: `plan(project)`; list per node with status chips (new/changed/unchanged/deleted-on-disk/needs-root), expandable unified diff (`item.diff`, or per `item.files[i].diff`), `orphans` shown as "on disk, not in graph (kept)", backup checkbox (default on), explicit "Write N files" button (the page must show what it overwrites and wait for this click). After apply: show report, apply `originUpdates` to nodes (`node.origin = origin`), list `skipped` reasons (changed-since-plan = file edited after the preview; re-plan).
6. Cloud pending banner: in the SGCloud remote-change handler call `pendingFromCloud(newProject, true)`; if `count>0` show "N skills changed on another device -> review and apply to disk" opening the diff dialog with `result.plan`. Never auto-write.

## Behaviour to know
- Roots are per device (localStorage wins by id); roots only in the cloud project are listed as `fromProject` and used as-is (path may not exist here -> 'needs-root'/root-unreachable).
- Origins from the cloud are untrusted; plan rejects unsafe dirs (`reason:'unsafe-origin'`), apply re-checks lexically and via realpath.
- Renaming a node keeps writing to its original disk folder/file (only the frontmatter name changes).
- Connectors (.mcp.json) are imported but not written back. Parallel nodes are not on disk at all. Notes/positions never leave the graph.

## Desktop API cannot do
No folder picker (paths are typed/pasted); no file watching (rescan/plan on demand); `readFile` has a size cap (EFBIG; scan skips >1 MB anyway); no atomic write/transaction (backup + re-check hash before overwrite is the safeguard); `writeFile` overwrites silently; `shell.trashItem` can fail on network drives; permission re-asked after each newly published version; `window.confirm` does nothing in artifacts (use in-page dialog); nothing works in browser/phone/panel (only `install`).
