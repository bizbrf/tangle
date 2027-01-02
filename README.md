<p align="center">
  <img src="src-tauri/icons/icon.png" alt="Tangle" width="96" />
</p>

<h1 align="center">Tangle</h1>

<p align="center">
  See how your Excel files reference each other.
</p>

<p align="center">
  <strong><a href="https://bizbrf.github.io/tangle/">Open Tangle in your browser</a></strong>
  · <a href="https://github.com/bizbrf/tangle/releases/latest/download/Tangle-Setup.exe">Download for Windows</a>
</p>

<p align="center">
  <a href="https://github.com/bizbrf/tangle/actions/workflows/ci.yml"><img src="https://github.com/bizbrf/tangle/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/bizbrf/tangle/releases/latest"><img src="https://img.shields.io/github/v/release/bizbrf/tangle" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/bizbrf/tangle" alt="MIT license" /></a>
</p>

![A four-file financial model in Tangle, with the Income Statement selected](docs/images/selected.png)

Spreadsheet models grow into webs of links: one sheet reads another, which reads a third workbook, which reads back. Excel only shows you one formula at a time. Tangle reads your files and draws the whole web, so you can see where every number comes from and where it goes.

- **Private.** Your files are read in your browser. Nothing is uploaded, and there is no account.
- **Free and open source** under the MIT license.
- **Excel and Access.** `.xlsx`, `.xlsm`, `.xlsb`, `.xls`, templates (`.xltx`, `.xltm`, `.xlt`) and add-ins (`.xlam`, `.xla`), plus Access databases (`.accdb`, `.mdb`).

## Get started

1. Open **[bizbrf.github.io/tangle](https://bizbrf.github.io/tangle/)**.
2. Drag one or more files anywhere onto the window. Drop a whole model at once so Tangle can join the links between files.
3. Every sheet becomes a box, grouped by workbook. Every link between sheets becomes a line.
4. Click a sheet to see what it reads from and what it feeds. Click a line, or the count beside a linked sheet, to see the formulas behind it.

Prefer a desktop app? Download **[Tangle-Setup.exe](https://github.com/bizbrf/tangle/releases/latest/download/Tangle-Setup.exe)** (or the [.msi](https://github.com/bizbrf/tangle/releases/latest/download/Tangle-Setup.msi)) for Windows. It is the same app and needs no internet.

## Reading the graph

**Colors** tell you what kind of link it is:

| Color | Link |
| --- | --- |
| Red | Between sheets in the same workbook |
| Indigo | Between two workbooks you loaded |
| Amber | To a file you didn't load (an external link) |
| Green | Through a named range |
| Violet | Through an Excel table |
| Cyan / pink | An Access query reads / writes a table |

A thicker line, or a number on it, means more formulas use that link. A sheet also links to what its charts, sparklines, PivotTables, linked text boxes and pictures, form controls, dropdown lists, conditional formats, data added up with Consolidate, Power Query tables and tables filled from Access or another workbook read. The filter chips at the top hide or show each kind.

**Focus** on a sheet to line up everything that feeds it on the left and everything that reads it on the right. Pick how far to follow the links, and use the chain at the bottom to walk from the first input to the last output.

![Focus on the Income Statement: its inputs on the left, its readers on the right](docs/images/focus.png)

**Matrix** (press `G`) shows the same links as a grid: one row and one column per sheet, with a filled cell where the row reads from the column. Good for large models where lines get crowded. Dashed rings mark sheets that read each other in a loop.

![The Matrix tab: who reads whom](docs/images/matrix.png)

### Other things you can do

- **Search** sheets, workbooks, named ranges and tables (`/` or `Ctrl+F`). Pick a result with the arrows and `Enter`, or click it, to jump to its sheet.
- **Statistics** (the right-hand pane when nothing is selected): busiest sheets, external files, named ranges and circular references.
- **Trace paths** between two sheets, and step through circular references with the warning button. A circular reference is a cell that depends on itself, which Excel warns about. Sheets that only read each other on different cells are listed separately: each group of sheets that read each other, with every sheet in it, then the loops through them.
- **Hide** a workbook to declutter, or **locate** it on the canvas, from the sidebar. Click a sheet there to go to it.
- **Layouts**: Islands (the default), plus Classic, Layered, force-directed and Radial under **View options**. Export the graph or the matrix as a PNG there too, or the links it shows as a CSV file with one row per formula.
- **Problems**: the flag button in the header lists what needs a look: circular references, `#REF!` errors, links to files that aren't loaded (with the path Excel stored), INDIRECT that can't be followed, sheets hidden in Excel and files linked to nothing. Click a row to open its sheet, with the formulas that read that cell, or export the list as a CSV file.
- **Look up a cell**: search for `Inputs!B4`, or type a cell in a sheet's details, to list every formula that reads it, on its own sheet, on other sheets and in other loaded files.
- **Changes**: drop a newer version of a loaded workbook and see which sheets, links, formulas and names differ from the version it replaced, with the old and new formula. The changed sheets are marked on the graph, and so are the links that are new or changed. Formulas that only moved with an added or removed row or column are left out. Export the list as a CSV file. When both versions are loaded under different names, open the newer one in the file list and pick the older one under **Compare versions**.
- **Light and Dark** themes follow your system. Switch with the moon button or `Ctrl+\`.

| Key | Does |
| --- | --- |
| `G` | Switch between Graph and Matrix |
| `L` | Switch left-to-right and top-to-bottom |
| `F` | Turn auto-fit on or off |
| `/` or `Ctrl+F` | Search |
| `Esc` | Close the card, leave focus |

## Your data

Tangle never sends your files anywhere. It does keep a copy in your browser's storage so they come back after a refresh. Remove a file, or use **Clear all**, to delete that copy. [SECURITY.md](SECURITY.md) has the details.

## Known limits

- A named range defined through another named range links to the sheets its own formula names.
- Charts, linked text boxes and linked pictures are read from `.xlsx`, `.xlsm` and `.xlsb` files; PivotTables, sparklines, form controls, consolidated data, dropdown lists and conditional formats only from `.xlsx` and `.xlsm`. None are read from `.xls`.
- Power Query and data connections are followed in `.xlsx` and `.xlsm` files, when they fill a table or PivotTable. A path can come from a cell or a settings table, also through a function of your own such as `fnGetParameter`. A whole folder of files (`Folder.Files`) is drawn as a folder, since only Excel knows what is in it. Queries loaded only to the data model, and servers, make no link.
- Access forms, reports and macros are not read; tables, linked tables and saved queries are.

Found something else? [Open an issue](https://github.com/bizbrf/tangle/issues/new/choose).

## For developers

```bash
git clone https://github.com/bizbrf/tangle.git
cd tangle
npm ci
npm run dev     # http://localhost:5173
```

You need Node.js 22.22.1 or later. To build the Windows app you also need [Rust](https://rustup.rs/); then run `npm run tauri:build`.

- [How Tangle works](docs/how-it-works.md): the code layout and how a file becomes a graph.
- [CONTRIBUTING.md](CONTRIBUTING.md): checks to run, pull requests and releases.
- [AGENTS.md](AGENTS.md): the rules the code follows, for people and AI agents alike.
- [CHANGELOG.md](CHANGELOG.md): what changed in each version.

Built with React, TypeScript, Vite, React Flow, SheetJS, mdb-reader and Tauri.

## License

[MIT](LICENSE) © Chase Stoker
