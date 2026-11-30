# Install and organize

## 1. Install

### A. The app (what you use every day)
| Where | How | What works |
|---|---|---|
| Windows (recommended) | Install the **Claude desktop app** → open https://claude.ai/artifact/4uUhiYgVK787UvRFsJqkey in it → **File → Install as Windows app** → approve the **full-access** prompt | Everything, including **Folders** (scan disk, save back with diff + `.bak` backups) |
| Android / any browser | Open the same link in Chrome while signed in to claude.ai | Everything except disk folders; cloud sync keeps it identical to Windows |
| Offline | Open `dist/index.html` from this repo in Chrome/Edge | Editing, import/export zip; no cloud, no disk folders |

Full-access is asked once (and again when a newer version is published). Decline it and the app still
works — only the Folders button stays hidden.

### B. Developing the app (Claude Code)
```
winget install OpenJS.NodeJS.LTS Git.Git Python.Python.3.12
npm install -g @anthropic-ai/claude-code
git clone https://github.com/jacekkotowski/apk-claude-model C:\Projects\tools\apk-claude-model
cd C:\Projects\tools\apk-claude-model
claude          # then say: start
```
CLAUDE.md is read automatically.

## 2. Organize: one graph per topic, never mixed

**Rule 1 — one graph per topic.** Each graph is a separate project in the app
(File → New, then Project settings → plugin name). Switch between them with **File → Open cloud graph**.
Disk roots are stored per graph, so a scan of the film graph never sees radio skills.

**Rule 2 — one prefix per topic.** Every skill name starts with its topic prefix; lint flags names
that don't (`name-prefix`).

**Rule 3 — skills live in the repo they serve**, at `<repo>/.claude/skills/<prefix>-.../SKILL.md`.
Only truly cross-topic skills go to `%USERPROFILE%\.claude\skills` (global).

**Rule 4 — clone repos into topic folders**, so one root = one topic:
```
C:\Projects\
  data\     lake_medallions_template, RD_lake_medallions, RD_Quarto_example, R_projects, ...
  film\     ai-film-lab-v2, video presentations, Blender
  radio\    apk-codec2-recorder, apk-codec2flatraster, apk-pocket-psk, apk-cw-news
  stash\    <the personal Deepstash app repo>
  tools\    apk-claude-model
```
If you don't want to move folders, add each repo folder as its own root instead — same result, more roots.

### Proposed topics (confirm or edit)
| Graph (plugin name) | Prefix | Roots (repos / folders) |
|---|---|---|
| `dp` — data ingestion, medallions, reports | `dp-` | lake_medallions_template, RD_lake_medallions, RD_Quarto_example, R_projects (+ churn, R_tree_EDA, rd_oblique_trees if they hold skills) |
| `film` — movie making | `film-` | ai-film-lab-v2, video presentations folder, Blender folder |
| `radio` — ham radio APKs | `radio-` | apk-codec2-recorder, apk-codec2flatraster, apk-pocket-psk, apk-cw-news |
| `stash` — personal Deepstash APK | `stash-` | the Deepstash repo (not identified yet — fill in) |
| `android` — shared Android build/release skills | `android-` | `%USERPROFILE%\.claude\skills` (only the `android-*` skills) |
| `meta` — skills about skills | `meta-` | `%USERPROFILE%\.claude\skills` (skill-creator, linters) |

Not assigned yet — decide per repo: apk-prisoner-15, apk-news-reader, apk-heart-sounds, obsidian.

**Never add as a root:** `apk-signing-keys` (keys and secrets) or any folder with credentials.
The app's lint also flags secrets in skill files (`file-secret`).

## 3. First run, per topic (about 5 minutes each)
1. **File → New** → Project settings: name (e.g. "Ham radio APKs"), plugin name `radio`, default target
   `claude-code` (skills used in Claude Code) or `portable` (also uploaded to claude.ai).
2. **Folders → Add root** for each folder in the table (label it with the repo name).
3. **Scan.** Review the summary: duplicates and name collisions are flagged.
4. Fix in this order: names/prefixes (rename updates references everywhere) → **Issues** drawer →
   arrows between skills (the app suggests them from "untracked references") → missing sections
   (completeness ring).
5. **Save changes to disk** → review the diff → Apply. First save after a scan touches every skill
   (tracking metadata is added); that's expected.
6. Commit in each repo as usual.

Shared Android skills used by both `radio` and `stash`: keep them only in the `android` graph and
mention them by name in the topic skills' text; don't copy them into each topic graph.

## 4. Skills that live only on claude.ai
Uploaded skills (claude.ai → Settings → Skills) aren't on disk. To edit one: ask a claude.ai chat for a
zip of your account skills (or download it from Settings), **File → Import** into the right topic graph,
edit, then **Export selected skill .zip** and upload it again.
