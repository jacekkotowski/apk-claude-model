# What we already have: skills per step (internal, not for the boss)

Every step of the proposal maps to skills in `~/.claude/skills`, already used on real cases.
"Proven in" names the project where it worked end to end.

| Step | Skill | What it gives | Proven in |
|---|---|---|---|
| 1 Map what exists | `powerbi-report-audit` | audit.md per report: sources, Power Query cleaning steps, model, measures, pages, layer verdict per table | RD_ITC (5 bronze-fed tables found) |
| 1 Map what exists | `r-to-powerbi-mcp` (export part) | a .pbix opened in Desktop exported to TMDL through the Power BI connector | RD_ITC |
| 2 Bronze landing | `medallion-ingest-quality` | source interface (files / database), bronze tables with lineage, YAML contracts as a gate, daily soft checks | RD_lake_medallions |
| 2 Bronze landing | `data-intake-report-r` | "what arrived" report: rows per file, ranges, missing values, a funnel of dropped rows | case_kit cases |
| 2 Bronze landing | `excel-to-star-r` | messy multi-sheet Excel read with full traceability (sheet, row) | RD_ITC |
| 2 Silver | `dq-test-suite-r` | catalogue of data-quality tests, missing-data summary, issue log | RD_ITC |
| 2 Silver | `medallion-silver` | silver "entity × day" as plain dplyr stages run in DuckDB, generated SQL shown, golden tests | RD_lake_medallions |
| 2 Silver | `case-sql-powerbi` | the silver layer as SQL next to the R version, proven identical | case_kit |
| 3 Gold | `star-model-calendar-r` | star schema, built calendar, signed facts, study flags | case_kit cases |
| 3 Gold | `medallion-gold-features` | gold features per entity × snapshot, no-leakage joins, labels | RD_lake_medallions |
| 3 Power BI model | `r-to-powerbi-mcp` | semantic model built through the connector, every measure tested against R golden values | RD_ITC (30/30) |
| 3 Power BI pages | `powerbi-report-pages-r` | Overview / By region / Detail / Data Quality pages generated from R, field check | RD_ITC (identical rebuild) |
| 3 Reconcile | `simulation-test-r` | proof the pipeline rewrites its conclusions when data changes | case_kit |
| Explain | `quarto-decision-report`, `findings-from-data-r` | pages for mixed audiences, sentences computed from the numbers | RD_ITC, case_kit |
| Present | `exec-deck-quarto-pl` | short deck + one-page memo for management | case_kit |
| Whole lake | `medallion-template`, `medallion-scaffold` | the end-to-end lake project layout to start from | RD_lake_medallions |

## Gaps (to build when real data is there)
- **SQL Server as the home of silver/gold.** Our silver skills run in DuckDB / R. For production at work,
  silver should be SQL views or procedures on SQL Server: `case-sql-powerbi` already writes the SQL next to
  dplyr; a small skill for "deploy silver as SQL Server views + tests" is the missing piece.
- **Upload landing.** A check for files arriving in OneDrive/SharePoint (template, required columns, reject
  message), run from Power Automate or a scheduled R job.
- **Comparing many reports.** `powerbi-report-audit` audits one report; the cross-report comparison
  (same source cleaned differently) is to be scripted on the first 2–3 real reports.
