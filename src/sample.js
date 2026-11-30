(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.SGSample = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ROW_COUNTS_R = [
    '# Row-count reconciliation: staging vs. loaded table (DuckDB via dbplyr).',
    '# Usage: Rscript row_counts.R <source_table> <target_table>',
    'suppressPackageStartupMessages({',
    '  library(DBI)',
    '  library(dplyr)',
    '  library(dbplyr)',
    '})',
    '',
    'args <- commandArgs(trailingOnly = TRUE)',
    'stopifnot(length(args) == 2)',
    '',
    'con <- dbConnect(duckdb::duckdb(), dbdir = "warehouse.duckdb", read_only = TRUE)',
    'on.exit(dbDisconnect(con, shutdown = TRUE), add = TRUE)',
    '',
    'n_rows <- function(tbl_name) {',
    '  tbl(con, tbl_name) %>% summarise(n = n()) %>% pull(n)',
    '}',
    '',
    'res <- tibble(',
    '  source      = args[[1]],',
    '  target      = args[[2]],',
    '  source_rows = n_rows(args[[1]]),',
    '  target_rows = n_rows(args[[2]])',
    ') %>%',
    '  mutate(diff = source_rows - target_rows,',
    '         status = if_else(diff == 0, "OK", "MISMATCH"))',
    '',
    'print(res)',
    'if (any(res$status != "OK")) quit(status = 1)',
    ''
  ].join('\n');

  const SCD2_SQL = [
    '-- Type 2 merge: close changed rows, then insert new versions (SQL Server).',
    'DECLARE @now datetime2 = SYSUTCDATETIME();',
    '',
    'UPDATE tgt',
    'SET    tgt.valid_to = @now, tgt.is_current = 0',
    'FROM   silver.dim_customer AS tgt',
    'JOIN   stg.customer        AS src ON src.customer_id = tgt.customer_id',
    'WHERE  tgt.is_current = 1',
    '  AND  src.row_hash <> tgt.row_hash;',
    '',
    'INSERT INTO silver.dim_customer',
    '       (customer_id, name, segment, row_hash, valid_from, valid_to, is_current)',
    'SELECT src.customer_id, src.name, src.segment, src.row_hash, @now, NULL, 1',
    'FROM   stg.customer AS src',
    'LEFT JOIN silver.dim_customer AS tgt',
    '       ON tgt.customer_id = src.customer_id AND tgt.is_current = 1',
    'WHERE  tgt.customer_id IS NULL;',
    ''
  ].join('\n');

  const SQL_STYLE_MD = [
    '# SQL style',
    '',
    '- Keywords UPPERCASE, identifiers snake_case, one clause per line.',
    '- Prefix layers: `stg_`, `silver_`, `gold_`; marts use `dim_` and `fact_`.',
    '- Always alias joined tables and qualify every column.',
    '- Prefer CTEs over nested subqueries; name each CTE after what it returns.',
    '- Never `SELECT *` outside staging; list columns explicitly.',
    ''
  ].join('\n');

  const PATTERN_MD = [
    '# Pattern: lazy dbplyr query',
    '',
    'Build the query lazily and call `collect()` only at the end, so the database does the work.',
    '',
    '```r',
    'tbl(con, "orders") %>%',
    '  filter(order_date >= as.Date("2024-01-01")) %>%',
    '  group_by(customer_id) %>%',
    '  summarise(total = sum(amount, na.rm = TRUE)) %>%',
    '  collect()',
    '```',
    '',
    'Never pull a whole table into memory before filtering it.',
    ''
  ].join('\n');

  const QC_QMD = [
    '---',
    'title: "{{report_title}}"',
    'date: "{{run_date}}"',
    'format: html',
    '---',
    '',
    '## Result',
    '',
    'Row-count check of `{{source_table}}` against `{{target_table}}` on {{run_date}}.',
    '',
    '```{r}',
    '# paste the result table here',
    '```',
    ''
  ].join('\n');

  const SCD2_EXAMPLE = [
    '## Input (staging)',
    '',
    '| customer_id | segment | row_hash |',
    '|---|---|---|',
    '| 7 | Gold | a91 |',
    '',
    '## Silver before',
    '',
    '| customer_id | segment | row_hash | is_current |',
    '|---|---|---|---|',
    '| 7 | Silver | 5fe | 1 |',
    '',
    '## Silver after',
    '',
    '| customer_id | segment | is_current | valid_to |',
    '|---|---|---|---|',
    '| 7 | Silver | 0 | 2024-05-01 |',
    '| 7 | Gold | 1 | NULL |',
    ''
  ].join('\n');

  const SMOKE_MD = '# Smoke test\n\nRun dp-qc-row-counts on stg.customer and silver.dim_customer.\nExpect one row per table and status OK.\n';

  const list = function (a) { return a.map(function (x, i) { return (i + 1) + '. ' + x; }).join('\n'); };
  const bullets = function (a) { return a.map(function (x) { return '- ' + x; }).join('\n'); };

  return function SGSample() {
    const C = SGCore;
    const p = C.newProject({ name: 'Data pipelines', pluginName: 'dp' });
    Object.assign(p.project, {
      name: 'Data pipelines', pluginName: 'dp', version: '0.1.0',
      description: 'Skills for loading, validating, modelling and publishing warehouse data.',
      namespaceRefs: false, contextTokens: 200000, defaultTarget: 'portable'
    });
    p.nodes = []; p.edges = []; p.library = [];
    const add = function (type, props) { const n = C.newNode(type, props); p.nodes.push(n); return n; };
    const link = function (a, b, kind, props) { const e = C.newEdge(a.id, b.id, kind, props || {}); p.edges.push(e); return e; };
    const sb = function (type, name, vals) { return C.bodyFromSections(type, vals, name); };

    const lib = { id: 'lib_dbplyr', kind: 'pattern', name: 'dbplyr-lazy-query.md', path: 'references/patterns/dbplyr-lazy-query.md', content: PATTERN_MD,
      whenToLoad: 'writing an R query against the warehouse', vars: {} };
    p.library.push(lib);
    const libFile = function (when) { return { path: '', content: '', kind: '', whenToLoad: when || '', vars: {}, libraryId: lib.id }; };

    const router = add('router', {
      name: 'dp-router', domain: 'dp', tier: 0, status: 'active',
      description: 'Entry point for data-pipeline work: decides whether to load, validate, model or publish data.',
      whenToUse: 'The user mentions loading sources, warehouse layers, data quality or refreshing dashboards.',
      body: sb('router', 'Data pipeline router', {
        purpose: 'Routes a data-pipeline request to the right stage and keeps the stages in order: ingest, silver, gold, dashboard.',
        scope: 'Loading, quality checks, dimensional modelling and Power BI refresh for the warehouse.\nNot in scope: designing new dashboards or changing source systems.',
        fallback: 'Ask the user which stage they mean (ingest, silver, gold or dashboard) before running anything.'
      })
    });
    const ingest = add('skill', {
      name: 'dp-ingest-source-load', domain: 'dp', tier: 1, status: 'active',
      description: 'Loads raw source tables into the staging schema and records row counts for each load.',
      whenToUse: 'New or refreshed source extracts have to land in staging.',
      body: sb('skill', 'Ingest: source load', {
        purpose: 'Loads source extracts into staging tables without transforming them, so later layers can be reconciled against the raw counts.',
        when: bullets(['New or refreshed extracts arrived', 'The user says "load", "refresh staging" or "ingest"']),
        notwhen: '- Changing existing dimensions (history merge)',
        inputs: bullets(['Connection name of the warehouse', 'List of source tables to load']),
        procedure: list(['List the source tables to load.', 'Truncate and reload each staging table.', 'Record the loaded row count per table.', 'Stop and report if a load fails.']),
        output: 'A table with one row per source table: name, rows loaded, status. Done when every table has a status.',
        quality: bullets(['Row count recorded for every table', 'No table left half-loaded'])
      }),
      evals: [
        { prompt: 'Load the new customer extract into staging', shouldTrigger: true, note: '' },
        { prompt: 'Refresh the staging tables from the source files', shouldTrigger: true, note: '' },
        { prompt: 'Write a poem about spring', shouldTrigger: false, note: 'unrelated' }
      ]
    });
    const rowCounts = add('skill', {
      name: 'dp-qc-row-counts', domain: 'dp', tier: 2, status: 'active',
      description: 'Reconciles row counts between a source table and its loaded target and flags any mismatch.',
      whenToUse: 'A table has just been loaded or merged and the counts need checking.',
      body: sb('skill', 'QC: row counts', {
        purpose: 'Compares the number of rows in a source table with its target so silent load losses are caught early.',
        when: bullets(['A table was just loaded or merged', 'The user asks to "check counts" or "reconcile"']),
        notwhen: '- Values look wrong but counts match: that is an outlier check',
        inputs: bullets(['Source table name', 'Target table name', 'Read access to the warehouse']),
        procedure: list(['Run the row-count script with the source and target table names.', 'Read the status column of the result.', 'Report every MISMATCH with both counts.', 'Do not continue the pipeline on a mismatch.']),
        output: 'A short table (source, target, rows each, status). Done when every pair has a status and mismatches are reported.',
        quality: bullets(['Both counts come from the same moment', 'Mismatches are listed with the difference'])
      }),
      files: [
        { path: 'scripts/row_counts.R', content: ROW_COUNTS_R, kind: 'script', whenToLoad: 'two tables have to be reconciled', vars: {} },
        libFile('writing the count query'),
        { path: 'assets/templates/qc-report.qmd', content: QC_QMD, kind: 'template', whenToLoad: 'the result has to be written up as a report',
          vars: { report_title: 'Report title', source_table: 'Name of the source table', target_table: 'Name of the target table', run_date: 'Date of the run (YYYY-MM-DD)' } },
        { path: 'evals/smoke-test.md', content: SMOKE_MD, kind: 'test', whenToLoad: '', vars: {} }
      ],
      evals: [
        { prompt: 'Check that the row counts match after the load', shouldTrigger: true, note: '' },
        { prompt: 'Reconcile stg.customer against silver.dim_customer', shouldTrigger: true, note: '' },
        { prompt: 'Rebuild the gold sales mart', shouldTrigger: false, note: 'belongs to dp-gold-building-marts' }
      ]
    });
    const outliers = add('skill', {
      name: 'dp-qc-outliers', domain: 'dp', tier: 2, status: 'draft',
      description: 'Flags numeric outliers in a loaded table using an IQR rule and lists the affected keys.',
      whenToUse: 'A numeric measure looks suspicious after a load.',
      body: sb('skill', 'QC: outliers', {
        purpose: 'Finds values far outside the usual range of a numeric column so they can be reviewed before they reach reporting.',
        when: '- A numeric measure looks suspicious after a load',
        procedure: list(['Pick the numeric columns to test.', 'Compute Q1, Q3 and the IQR per column.', 'Flag values beyond 1.5 IQR from the quartiles.', 'List the flagged keys with the value and the fence.'])
      }),
      files: [libFile('writing the quartile query')]
    });
    const silver = add('skill', {
      name: 'dp-silver-scd2-merge', domain: 'dp', tier: 1, status: 'active',
      description: 'Merges staged dimension data into a silver table, keeping full history with SCD type 2.',
      whenToUse: 'A dimension changed in staging and history must be preserved.',
      body: sb('skill', 'Silver: SCD2 merge', {
        purpose: 'Closes changed dimension rows and inserts new versions so every attribute change keeps its validity window.',
        when: bullets(['A staged dimension has changed attributes', 'History of the attribute must be kept']),
        inputs: bullets(['Staging table that passed QC', 'Business key and row-hash columns']),
        procedure: list(['Confirm the staging table passed QC.', 'Close current rows whose row hash changed.', 'Insert new versions and brand-new keys.', 'Verify that exactly one current row exists per key.']),
        output: 'Updated silver table plus a one-line summary: rows closed, rows inserted. Done when each key has exactly one current row.',
        quality: bullets(['No overlapping validity windows', 'Closed + inserted counts add up'])
      }),
      files: [
        { path: 'scripts/scd2_merge.sql', content: SCD2_SQL, kind: 'script', whenToLoad: 'a dimension has to be merged', vars: {} },
        { path: 'references/examples/scd2-before-after.md', content: SCD2_EXAMPLE, kind: 'example', whenToLoad: 'unsure what the merged rows should look like', vars: {} }
      ]
    });
    const gold = add('skill', {
      name: 'dp-gold-building-marts', domain: 'dp', tier: 1, status: 'active',
      description: 'Builds gold-layer dimensional marts (facts and dimensions) from silver tables.',
      whenToUse: 'Reporting needs a new or changed mart.',
      body: sb('skill', 'Gold: building marts', {
        purpose: 'Shapes silver tables into star-schema marts that reporting tools can query directly.',
        when: '- Reporting needs a new or changed mart',
        procedure: list(['Define the grain of the fact table.', 'Join silver tables to the conformed dimensions.', 'Materialise the mart with explicit columns.', 'Check totals against silver before releasing.']),
        output: 'The materialised mart tables and a note of their grain.'
      })
    });
    const dash = add('skill', {
      name: 'dp-dash-pbi-refresh', domain: 'dp', tier: 1, status: 'active',
      description: 'Refreshes the Power BI dataset on top of the gold marts and checks the refresh result.',
      whenToUse: 'Gold marts were rebuilt and dashboards must show the new data.',
      body: sb('skill', 'Dashboard: Power BI refresh', {
        purpose: 'Triggers a dataset refresh after the marts are rebuilt and confirms that it finished without errors.',
        when: bullets(['Gold marts were rebuilt', 'The user asks to "refresh the dashboard"']),
        inputs: bullets(['Dataset name', 'Workspace']),
        procedure: list(['Confirm the gold build completed.', 'Trigger the dataset refresh.', 'Poll until it completes or fails.', 'Report the refresh time and any failed tables.']),
        output: 'Refresh status, finish time and the list of failed tables (if any).',
        quality: bullets(['Refresh time is newer than the gold build', 'Failed tables are named'])
      })
    });
    const styleRef = add('ref', {
      name: 'dp-sql-style-ref', domain: 'dp', tier: 3, status: 'active',
      description: 'Reference: the team SQL style rules for naming, layout and CTE usage.',
      body: sb('ref', 'SQL style reference', {
        purpose: 'House rules for writing readable, consistent SQL in the warehouse.',
        conventions: bullets(['Keywords UPPERCASE, identifiers snake_case', 'Prefer CTEs over nested subqueries', 'Always alias joined tables']),
        examples: '```sql\nWITH src AS (\n  SELECT c.customer_id, c.name\n  FROM stg.customer AS c\n)\nSELECT * FROM src;\n```',
        anti: '- `SELECT *` outside staging\n- Unaliased joins'
      }),
      files: [{ path: 'references/sql-style.md', content: SQL_STYLE_MD, kind: 'reference', whenToLoad: 'writing or reviewing SQL', vars: {} }]
    });
    const meta = add('meta', {
      name: 'meta-skill-linter', domain: 'meta', tier: 2, status: 'active',
      description: 'Reviews a skill draft against the naming and description rules and proposes fixes.',
      whenToUse: 'A new skill is being written or an existing one is being reviewed.',
      body: sb('meta', 'Skill linter', {
        purpose: 'Checks a skill for naming, description and structure problems before it is published.',
        when: bullets(['A new skill is being written', 'An existing skill is being reviewed']),
        inputs: '- The skill text (SKILL.md)',
        procedure: list(['Read the skill under review.', 'Check the name and description rules.', 'List each finding with a suggested fix.']),
        output: 'A list of findings, each with a suggested fix. Done when every rule was checked.',
        quality: bullets(['Every finding quotes the offending text'])
      })
    });
    const par = add('parallel', {
      name: 'per source table', per: 'source table', maxConcurrent: 5, join: 'all',
      joinAction: 'report failures in one table',
      split: 'One item per table that was loaded in this run',
      resultSchema: '{"table": str, "ok": bool, "note": str}',
      failurePolicy: 'Retry once, then report the table as failed and continue with the others',
      description: 'Runs the QC checks once per loaded source table, in parallel.'
    });
    const agent = add('agent', {
      name: 'dp-bi-publisher-agent', domain: 'dp', status: 'active', tools: 'Read, Bash',
      description: 'Subagent that publishes the refreshed Power BI report and verifies it.',
      body: sb('agent', 'BI publisher agent', {
        purpose: 'You publish a refreshed report to the workspace and verify that it opens with current data.',
        boundaries: bullets(['Never change the dataset model', 'Publish only to the workspace you were given']),
        workflow: list(['Read the refresh result passed in by the caller.', 'Publish the report to the target workspace.', 'Open it and check the last refresh time.', 'Return the report URL and status.']),
        returns: 'One JSON object: {"url": str, "status": "ok" | "failed", "refreshed_at": str}',
        stop: 'Stop after one report, or at the first publishing error.'
      })
    });
    const sql = add('connector', {
      name: 'sqlserver', server: 'sqlserver', tools: ['run_query', 'list_tables'],
      command: 'npx', args: ['-y', '@example/mssql-mcp'],
      authNotes: 'Uses Windows authentication of the current user; no password is stored here.',
      limits: 'Max 10 000 rows per query; 60 s timeout',
      description: 'SQL Server warehouse connection.'
    });

    link(router, ingest, 'REQUIRED', { condition: 'to load the source data first' });
    link(router, silver, 'OPTIONAL', { condition: 'when a dimension must keep history', order: 1 });
    link(router, gold, 'OPTIONAL', { condition: 'when a mart is new or changed', order: 2 });
    link(router, dash, 'OPTIONAL', { condition: 'when only a dashboard refresh is requested', order: 3 });
    link(router, styleRef, 'OPTIONAL', { condition: 'when writing or reviewing SQL' });
    link(router, meta, 'OPTIONAL', { condition: 'when authoring or reviewing a skill' });
    link(ingest, silver, 'NEXT', { condition: 'after QC passes' });
    link(silver, gold, 'NEXT');
    link(gold, dash, 'NEXT');
    link(ingest, par, 'PARALLEL', { condition: 'When more than one source table was loaded' });
    link(par, rowCounts, 'WORKER', { order: 1 });
    link(par, outliers, 'WORKER', { order: 2 });
    link(ingest, sql, 'TOOL', { tool: 'list_tables', condition: 'to discover the source tables' });
    link(dash, agent, 'DELEGATE', { condition: 'to publish the refreshed report' });
    link(agent, styleRef, 'PRELOAD');
    link(agent, sql, 'TOOL', { tool: 'run_query', condition: 'to verify the published numbers' });
    link(meta, outliers, 'CREATES', { condition: 'scaffolds new QC skills from its template' });

    C.autoLayout(p);
    return p;
  };
});
