# One trusted data layer for reporting: proposal

*Draft for discussion · 2026-12 · before the existing reports have been reviewed*

## The problem (expected, to be confirmed in week 1)
Reporting data arrives two ways:
- **MS SQL Server** tables loaded as-is from source systems: raw, inconsistent types and codes, duplicates.
- **Excel and CSV uploads** that people drop into OneDrive / SharePoint folders, partly moved there by Power Automate.

Each Power BI report connects to these raw (bronze) sources and does its own cleaning in Power Query.
The result: the same source is cleaned several times in slightly different ways, reports disagree, fixes
have to be made in every report, and nobody can say quickly where a number comes from.

## The proposal in one sentence
Clean each source **once**, in a shared **silver** layer on SQL Server with automatic data-quality checks,
build agreed **gold** tables for KPIs, and point every Power BI report at gold/silver, so that reports agree
by construction and a number can be traced back to the source row.

## Target picture
```mermaid
flowchart LR
  subgraph Sources
    SQL[(MS SQL raw tables)]
    UP[Excel / CSV uploads<br/>OneDrive · SharePoint<br/>Power Automate]
  end
  subgraph "Bronze (as received, never edited)"
    B1[(bronze.* tables<br/>+ load date, file, row)]
  end
  subgraph "Silver (clean, one row per business event)"
    S1[(silver.* tables / views<br/>typed, deduplicated, keyed)]
    DQ{{Data-quality checks<br/>issue log}}
  end
  subgraph "Gold (agreed KPIs)"
    G1[(gold.* star schema<br/>facts + dimensions + calendar)]
  end
  PBI[Power BI reports<br/>Overview · By region · Detail · Data Quality]
  SQL --> B1
  UP -->|landing folder → load| B1
  B1 --> S1 --> G1 --> PBI
  S1 --- DQ
  DQ -->|DQ page| PBI
```

- **Bronze**: data exactly as received, plus where it came from (file name, sheet, row, load time). Uploads
  land in one agreed folder; a scheduled load copies them into `bronze` tables. Nothing is edited here.
- **Silver**: one table per business entity or event, typed, trimmed, deduplicated, with keys. Every fix is a
  named rule with a test, not a hidden Power Query step.
- **Gold**: the star schema the reports use: facts, dimensions, a calendar, and the KPI definitions agreed
  with the business, each tested against an independent calculation.
- **Power BI**: reads gold (silver for detail pages). Measures stay simple; each report has a Data Quality page.

## How we get there: four steps, each useful on its own
| Step | What happens | Result for the business | Time |
|---|---|---|---|
| **1. Map what exists** | Open every current Power BI report as a project file and audit it automatically: sources, cleaning steps, model, measures, pages. Mark each table bronze-fed / silver-fed / gold. | An inventory: which reports use which sources, where the same data is cleaned differently, which measures nobody uses. | 1–2 weeks |
| **2. First silver table** | Pick the source used by most reports. Profile it, write its cleaning rules and checks, build `silver.<source>` on SQL Server. | One source cleaned once, with a daily data-quality result instead of surprises. | 2–3 weeks |
| **3. First gold model + one report moved** | Build the star schema for one subject; repoint one important report to it; prove the numbers match (or explain why they differ). | One report that reconciles to the source, row for row, with a Data Quality page. | 2–3 weeks |
| **4. Roll out** | Source by source, report by report, in the order the inventory shows (most reuse first). Upload folders get a fixed format and a check at landing. | Fewer reports doing their own ETL; changes made once. | ongoing |

## Why this way
- **Proven pattern, not an experiment.** The same steps were used end to end on an Invoice-to-Cash case:
  raw Excel → checked and cleaned in R → star schema → Power BI built through its modelling interface, with
  all 30 measure tests passing on the first run and a validation page proving no row was lost.
- **Small first step.** Step 1 changes nothing in production; it only reads report files.
- **Traceable numbers.** Every silver row keeps its source file / table and row; every fix is listed.
- **Tools already in the company:** SQL Server, Power BI, Power Automate, OneDrive/SharePoint. R is used
  for profiling, data-quality tests and reconciliation; production transforms can run as SQL views or
  procedures.

## Risks and how they are handled
| Risk | Handling |
|---|---|
| Reports change numbers when moved to silver | Reconcile old vs new before switching; differences are explained and signed off, not hidden. |
| Uploads keep arriving in random formats | One landing folder per feed, a template, and a check that rejects a file with a clear message. |
| Silver becomes a second mess | One table per entity, naming rules, tests in a repository, a data-quality page per report. |
| Time | Step 1 is read-only and short; each later step delivers one working piece. |

## What I need
1. Read access to the SQL Server databases and the upload folders, and a list of the Power BI reports in scope.
2. A schema (or database) on SQL Server for `bronze`, `silver`, `gold` in a development environment.
3. 30 minutes with the owner of the most-used report to agree its KPI definitions.
4. Agreement to start with step 1 (inventory) and review together after two weeks.
