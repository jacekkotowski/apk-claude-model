# Demo: map a messy reporting estate in five minutes

A worked example of Skill Graph Studio. No install, no Claude account, nothing leaves your computer.

**Open it:** https://jacekkotowski.github.io/apk-claude-model/?example=dp
(or download [`dist/index.html`](../dist/index.html) and double-click it, see "Offline" below).

## The story
A team has dozens of Power BI reports. Each one reads raw SQL tables and Excel/CSV uploads and cleans
them its own way in Power Query, so the numbers disagree. Before fixing anything we want **one picture**:
which steps exist, how they depend on each other, where the gaps are. Skill Graph Studio draws that picture
from Claude *skills* (written know-how, one folder per task) and keeps it as one file that both people and
Claude read.

The example graph is a real one: 26 skills used for R, SQL Server and Power BI work, with 31 arrows drawn
in pipeline order.

## Five steps
1. **Look at the flow.** Three entry points meet at the Power BI model and its report pages:
   - *a case from files*: scaffold → data intake → quality tests → star model → analyses → report and deck;
   - *a data lake*: template → ingest → silver → gold → models → analyses → presentation;
   - *existing reports*: `powerbi-report-audit` → `sqlserver-medallion-layers` → `r-to-powerbi-mcp` →
     `powerbi-report-pages-r`.
   Drag the canvas, scroll to zoom, ⤢ to fit. **Outline** shows the same graph as an indented list.
2. **Open a skill.** Click a card: its description (what Claude reads to decide when to use it), its arrows
   (*REQUIRED*, *OPTIONAL*, *NEXT*, with conditions such as "if the brief asks for SQL or Power BI"), its
   sections and attached files.
3. **Comment.** In the side panel, write in **Notes / comments**, e.g. "Owner: finance BI. Check with Anna
   whether the targets table is still used." Notes are kept in the graph file and are never written into
   the skill itself.
4. **Check the health.** **Issues** lists what needs attention: skills nothing points to, descriptions too
   long for Claude's skill list, broken or circular links, each with a one-click fix where possible.
   **Dry run** answers "if I ask Claude *audit this Power BI report*, which skills load, in what order?".
5. **Save it on this computer.** File → **Export skillgraph.json** downloads the graph, notes included.
   File → **Import** opens it again on any computer. Your work is also kept in this browser between visits.

Change anything (move cards, add a skill with **+ Add**, draw an arrow by dragging from a card's right
handle), then **Auto-layout**, then export again.

## Why it matters (for a manager)
- **One map of the know-how**, instead of steps hidden in people's heads and in each report's Power Query.
- **Gaps are visible**: steps nobody owns, duplicated work, missing quality checks.
- **The same file drives Claude**: export a plugin (.zip) and Claude follows the same flow, in the same order,
  with the same checks.
- **Safe to try**: it reads files only; saving back into skill folders happens only in the Claude desktop app,
  with a diff and a backup of every file.

## Other examples
- Film production: https://jacekkotowski.github.io/apk-claude-model/?example=film
- Your own graph from a link: `…/apk-claude-model/?graph=https://raw.githubusercontent.com/<you>/<repo>/main/skillgraph.json`

## Offline (company computer, no internet after download)
1. Download `dist/index.html` from this repo (or get it on a USB stick / by e-mail), plus the example file
   [`examples/dp-pipeline/dp-pipeline.skillgraph.json`](../examples/dp-pipeline/dp-pipeline.skillgraph.json).
2. Double-click `index.html` (Edge or Chrome).
3. File → Import → pick the `.json`. Everything above works the same; File → Open example needs internet.

## What needs the Claude desktop app
Scanning skill folders on disk and saving edits back into them (Your folders → Find skills / Save changes to
disk). Everything else runs in any browser.
