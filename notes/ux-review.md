# UX review: Skill Graph Studio for a general user (2026-12-01)

Source: the first real use on Windows (film, global and R test copies, then the real ai-film-lab-v2).
Every item below is something Jacek actually ran into. Ranked by how much it cost him. Nothing here is built yet;
each needs his OK first.

| # | Problem seen | Fix | Size |
|---|---|---|---|
| 1 | "Autosave" (inside the app) and "Save changes to disk" are two saves; he thought autosave wrote the files. | One status in the toolbar: "Not on disk: N changes" with a Save button; hide the in-app autosave wording. | S |
| 2 | "Add to my graph" kept stale copies and "Start a new graph from these" was not recognised as "replace". | Rename to "Add new skills, keep mine" / "Replace my graph with these", plus one line saying what each does. | S |
| 3 | Folders, scan and save are buried in the File menu; the first run needed step-by-step help. | First-run panel: pick the project folder → Find skills → Suggest links → Auto-layout → done. Remember the folder per graph. | M |
| 4 | "Convert to sections" rewrote a whole skill with one click. | Show the before/after diff and ask to confirm; offer Undo in the toast. | S |
| 5 | Jargon: REQUIRED / OPTIONAL / NEXT, router / meta / ref, Guided / Expert. | Plain labels ("always uses", "sometimes uses", "then goes to") with the technical word in a tooltip. | S |
| 6 | Cloud error "xlsx is too large" with no action. (Fixed in v8, but the pattern stands.) | Every error says what happened, whether anything was lost, and the one thing to do. | S |
| 7 | Small toolbar buttons hide on a narrow window (the ☰ menu was not found). | Keep Save, Suggest links and Auto-layout always visible; move rarer items to the menu. | S |
| 8 | Cards show only name + 2 lines; the flow is hard to read at fit-to-screen zoom. | Fit to the main group first; when zoomed out, show names in a larger font and hide descriptions. | M |

Suggested order: 1, 2, 4 (prevent surprises), then 3 (first run), then 5, 7, 8.
