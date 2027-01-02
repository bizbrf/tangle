# Tangle

The one guide for anyone changing this repository, people and agents alike. Keep it true: when the code changes what a line says, change the line.

## What this is

Tangle shows the references within and between Excel workbooks as an interactive graph, and the flows between the tables and queries of Access databases. Users drop `.xlsx` or `.accdb`/`.mdb` files on the page. The browser parses them, builds the graph and lays it out, and nothing goes to a server. The same app ships as a Windows desktop app through Tauri.

Stack: React 19, TypeScript, Vite 8, React Flow (`@xyflow/react` 13), dagre, SheetJS (`xlsx` 0.20.3, installed from the SheetJS CDN tarball), mdb-reader (Access) and Tauri 2. Unit tests use Vitest; end-to-end tests use Playwright in Chromium, Firefox and WebKit.

## Commands

```bash
npm ci                      # install exactly what the lockfile says
npm run dev                 # http://localhost:5173
npm run lint                # ESLint with no warnings allowed (also runs on staged files before each commit)
npm run typecheck           # the app and the tests
npm test                    # unit tests, including the rule tests below
npm run build               # production build in dist/
npx playwright install --with-deps chromium   # once
npm run test:e2e -- --project=chromium        # starts the dev server itself
npm run tauri:build         # Windows installer; needs Rust
```

CI runs every one of these except `tauri:build`, with end-to-end tests in all three browsers, one job each; `build` passes when every job did. In a container without a UTF-8 locale, run the end-to-end tests with `LANG=C.UTF-8 LC_ALL=C.UTF-8`.

## Layout and layers

```
src/lib/              the core: plain TypeScript, no React
  parser.ts           workbook bytes → WorkbookFile (sheets, references, named ranges, tables)
  workbookParts.ts    reads the .xlsx parts SheetJS CE skips: tables, external links and their names, raw shared formulas
  objectReads.ts      what a sheet's charts, sparklines, PivotTables, text boxes, linked pictures, form controls, consolidated data, data validation and conditional formats read, from the .xlsx parts
  connections.ts      what the workbook's data connections read: Power Query, Access and Excel files by table or SQL, text files
  powerQuery.ts       what the workbook's Power Queries read, from their M code
  sql.ts              which tables an SQL statement reads or changes, for Access queries and connections
  xlsLinks.ts         names the linked file in an old .xls's formulas, which SheetJS drops
  xlsbLinks.ts        the same for .xlsb
  xlsbRecords.ts      walks the records of an .xlsb's binary parts
  accessParser.ts     Access bytes → WorkbookFile: tables, linked tables and queries as "sheets", query reads and writes as references
  fileKinds.ts        which files Tangle opens (extensions, lock files), without loading a reader
  formulaText.ts      masks the string literals in a formula
  shiftFormula.ts     moves a formula's relative references, as copying it does
  formulaGroups.ts    the formulas behind a link, copies of one formula as one entry
  cellLinks.ts        which formulas on other sheets read a cell, and what it reads from them
  ownFormulas.ts      a sheet's formulas that read the sheet itself, copies kept as one, for looking up a cell
  importFile.ts       picks the Excel or Access reader by extension; refuses bytes that aren't a workbook
  parseAsync.ts       parses imports in Web Workers (parseWorker.ts), a few at a time; on the page where workers can't run
  sheetOrder.ts       the order sheets are listed in: by workbook, then Excel's tab order
  names.ts            short names that tell apart sheets of the same name in different workbooks
  graph.ts            WorkbookFile[] → React Flow nodes and edges (`connectSheets`), and the Classic, Layered, force and Radial layouts
  islands.ts          the default layout: one island per workbook, sheets in flow order
  bundles.ts          the shared trunk of links between the same two workbooks' islands, beside the islands in its way, and the curve through it
  focus.ts            focus columns around one sheet, long ones in lanes, and the longest chain through it
  hubs.ts             sheets with so many links that a count chip stands for them
  matrix.ts           the who-reads-whom grid
  pathfinder.ts       paths between two nodes; sheet loops, and the groups of sheets they run through, in the built edges
  cellGraph.ts        cell-level dependencies of one workbook, built while parsing
  circular.ts         circular references (a cell that depends on itself), across loaded workbooks
  search.ts           finds sheets, workbooks, named ranges and tables by name, best match first, and cells (Inputs!B4)
  linksCsv.ts         the links on the graph as a CSV file, one row per formula
  problems.ts         the Problems list (circular refs, #REF!, files not loaded, INDIRECT, hidden sheets, unlinked files) and its CSV
  changes.ts          what differs between two versions of a workbook (sheets, links, formulas, names) and its CSV
  compareAsync.ts     compares big versions in a Web Worker (compareWorker.ts), small ones at once
  ownChanges.ts       the part of that for formulas that read their own sheet
  movedLines.ts       finds the rows and columns added or removed between the versions, and moves the old one's formulas along
  typedLines.ts       a fingerprint of what is typed on each row and column, which shows where a line went
  storage.ts          IndexedDB copies of imported files, keyed by id
src/components/
  useCompact.ts       whether the window is phone-sized: two-row header, panes as a bottom sheet; or as short as a phone on its side
  FilePanel/          upload, file list, hide, locate, remove; importUtils.ts names copies
  Graph/              GraphView (the canvas and its state) and its toolbar, panels, nodes and edges
    constants.ts      theme tokens `C`, node kinds and their accents
    detours.ts        the way a link takes around the sheets between its two
    edge-helpers.ts   EDGE_KINDS: every edge kind's label and color
    emphasis.ts       which nodes and edges stay bright
    urlState.ts       toolbar state kept in the URL
src/themes/           the Light and Dark glass themes, as CSS variables
src/types.ts          shared types
tests/unit/           Vitest; tests/e2e/ Playwright; tests/fixtures/ workbooks; tests/golden/ recorded graphs
docs/                 how-it-works.md (the code tour for newcomers) and the README's images
```

Dependencies point one way: components → lib → types. `src/lib` never imports React, components or themes, and imports React Flow only for types. `tests/unit/layers.test.ts` enforces this.

How an import becomes a graph: FilePanel reads each file, `parseFileAsync` runs `parseFileFromBuffer` in a Web Worker to parse it with SheetJS or mdb-reader, and `resolveImportedWorkbooks` gives it a unique name. App adds it to `workbooks` and saves the bytes with `saveFile`. GraphView connects the sheets with `connectSheets` in a `useMemo`, lays them out with `applyLayoutAlgorithm` (only the layout on show, since a layout is the slow part) and hands them to React Flow. `buildGraph` does both, with the layered layout; the tests and golden files use it.

## Decisions that constrain future work

- **Local data only.** Workbook bytes, formulas and filenames never go to a remote service. The bytes are saved in IndexedDB (`tangle-files`) so files come back after a reload. Removing a file or **Clear all** deletes them. Never describe them as kept in memory only. SECURITY.md has the details.
- **Identity.** `WorkbookFile.id` (a UUID) keys storage. `name` is unique among loaded files (two different files of one name added together are `File.xlsx` and `File (2).xlsx`; adding a loaded file again changes nothing, and a changed version of it replaces it, by `contentHash`); it keys node IDs (`<name>::<sheet>`) and hidden files. `originalName` is the name as uploaded, and formula references are matched against it: case-insensitively, after Unicode NFC normalization, with or without the extension.
- **Access is a workbook.** An Access database becomes a `WorkbookFile` with `format: 'access'`: each table, linked table and query is a sheet with `access` set. A query's references carry `flow`: `reads` (table → query, edge kind `query`) or `writes` (query → table, edge kind `writes`). Linked tables reference the file they link to, so Access and Excel files join up like linked workbooks. Access stores no SQL; `accessParser.ts` rebuilds it from `MSysQueries`.
- **The page starts without the readers.** SheetJS, mdb-reader and the parsers load in the parse worker, or by `import()` where no worker runs, so the page's first download is about half the size. Components and the rest of `src/lib` import file kinds from `fileKinds.ts` and `formulaText.ts`, never from `parser.ts`, `accessParser.ts` or `importFile.ts`; `first-load.test.ts` checks it.
- **No Node polyfills in the browser.** mdb-reader's decryption needs Node crypto polyfills that crash the page, so `vite.config.ts` aliases them to `mdbCryptoStub.ts`. Password-protected databases are refused with a message.
- **One graph.** Sheet loops, paths and statistics come from the edges `connectSheets` produced, so they always match the canvas. Circular references are the exception: they come from the cells (`WorkbookFile.cellCheck`), because sheets that read each other on different cells are not circular. A workbook with more than `MAX_CELL_LINKS` links between formula cells is not checked cell by cell.
- **Deterministic layout.** The same input gives the same positions. Inputs are sorted before dagre, and the randomized layouts take a seed.
- **One workflow file**, `.github/workflows/ci.yml`. Never add another. (`.github/dependabot.yml` is configuration, not a workflow.)
- **Stable installer names**, `Tangle-Setup.exe` and `Tangle-Setup.msi`. The README links to them under `releases/latest/download/`.
- **`VITE_PAGES=true` only for the Pages build.** Never key the base path on `GITHUB_ACTIONS`. Desktop builds use the normal base path.
- **`package.json` holds the version.** The lockfile and `src-tauri/tauri.conf.json` carry the same one; `tests/unit/version.test.ts` checks it.
- **Agents review and merge; the owner tags and publishes.** Tangle runs as an autonomous project: an agent squash-merges its own pull request once the `build` check is green, the Codex review of the latest commit has no unresolved findings, and it has reviewed the diff itself. Agents never push to `main` directly, create or move tags, or publish releases. When enough has landed for a new version, an agent writes a version proposal (see Release) instead of tagging.

## Conventions

- Each kind has one table. Edge kinds' labels and colors live in `EDGE_KINDS`; node kinds live in `nodeKind` and `NODE_ACCENTS`. Add a kind there, not in each component.
- `emphasisFor` alone decides what is dimmed. Its priority is path, then search, then cycle, then focus.
- Style with the `C` tokens and the themes' `--tg-*` CSS variables. Floating panels use `glassStyle` from `toolbarStyles.ts`.
- End-to-end tests find elements by `data-testid`; keep those attributes when markup changes.
- Delete code rather than keep it for later. Use the existing helper before adding an abstraction. Comments describe the code as it is now, not its history.
- Commits follow Conventional Commits (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`). Keep pull requests small and give each one a single purpose.
- `npm run lint`, `npm run typecheck` and `npm test` must pass before a pull request. Say which checks you ran and which you skipped.

## Tests

- Unit tests are `tests/unit/*.test.ts`; end-to-end tests are `tests/e2e/*.spec.ts`. The fixture workbooks come from `npm run fixtures:generate`.
- `tests/fixtures/models/` holds realistic multi-file models (reserving, life pricing, three-statement, budget, a 26-file consolidation, a large portfolio) from `npm run fixtures:models`; its README lists what each one exercises. `models.test.ts` checks them and records the result in `tests/golden/models.txt`. Re-record with `npx vitest run tests/unit/models.test.ts -u`. Known parser gaps there are `it.fails` tests; a fix that makes one pass turns it into a plain `it`.
- `tests/fixtures/access/` holds Access databases (a front end and back end, an `.mdb`, an ETL loader, a 300-query file) from `npm run fixtures:access`, which needs Java; its README lists what each one exercises. `access.test.ts` checks them and records the result in `tests/golden/access.txt`. Re-record with `npx vitest run tests/unit/access.test.ts -u`.
- `tests/fixtures/power-query/` holds a query workbook saved by Excel and a report built with queries; `power-query.test.ts` checks them.
- `tests/fixtures/real-world/` holds published actuarial models from lifelib (MIT, see its README), including a 453,600-formula file, and versions split into linked workbooks by `npm run fixtures:real-world`. `real-world.test.ts` checks them.
- Rule tests turn the decisions above into failures:
  - `layers.test.ts`: the dependency rule
  - `version.test.ts`: the versions agree
  - `graph.golden.test.ts`: the graph output
  - `first-load.test.ts`: the page loads no file reader up front
- **Refactors keep the graph identical.** `tests/golden/graph.txt` records every fixture set in every mode and direction. If a change is meant to alter the graph:
  1. Re-record with `npx vitest run tests/unit/graph.golden.test.ts -u`.
  2. Read the diff.
  3. Say why it changed in the commit.

  CI never re-records.
- To fix a bug, first write a test that fails because of it. Never skip, disable or loosen a test to get CI green.

## Release

An agent proposes a version when enough user-facing change has landed since the last tag to be worth installing, or when a change of look or behaviour needs the owner's eye. The proposal is a pull request adding `docs/proposals/vX.Y.Z.md`: what users get, with before and after screenshots of the new look; the technical changes and their risks; known gaps; and the version number by Semantic Versioning. Agents never merge a proposal. Once the owner says go:

1. In a pull request:
   - set the new version with `npm version X.Y.Z --no-git-tag-version`, which updates `package.json` and the lockfile;
   - copy the new version into `src-tauri/tauri.conf.json`;
   - date the CHANGELOG section.
2. After it merges, the owner tags that commit: `git tag vX.Y.Z` then `git push origin vX.Y.Z`.
3. The tag runs CI. It checks the tag matches `package.json` and runs every check. It builds the Windows installers and publishes the release with `Tangle-Setup.exe`, `Tangle-Setup.msi` and `SHA256SUMS.txt`.
4. To try the installers without publishing, run CI by hand (Actions → CI → Run workflow). The installers are uploaded as a build artifact.

A published tag never moves. Fix a bad release with a new version.

## Known gaps and roadmap

- An INDIRECT whose address is built when Excel calculates (`INDIRECT("'"&A1&"'!B4")`) cannot be followed; it is counted on the sheet instead. A fixed text address is followed.
- Charts, linked text boxes and linked pictures are read from .xlsx, .xlsm and .xlsb files, and PivotTables, sparklines, form controls, consolidated data, data validation and conditional formats from .xlsx and .xlsm only; none from .xls. One that reads only its own sheet makes no link and isn't listed.
- Power Query is followed from the M code of .xlsx and .xlsm files, for queries loaded to a table or PivotTable, where the code, or a cell of the workbook it looks up, spells out the file's name. A whole folder (`Folder.Files`) is a file node whose name ends in a slash (`isFolder`): only Excel knows what is in it. A path looked up by a function of the workbook's own, databases, and queries loaded only to the data model make no link. The older connections (`Data Source=...` in connections.xml) are followed to Access databases, workbooks and text files, not to servers or through .odc files.
- Access: forms, reports and macros are not read (Access stores them in binary blobs); hidden `~sq_` record-source queries are skipped.
- The desktop app has no Content Security Policy (`csp: null`); see SECURITY.md.
