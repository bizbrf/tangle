# Old .xls workbooks

Two small Excel 97-2003 files that link to each other, for `tests/unit/xls-links.test.ts`:

- `Model.xls`: sheets `Inputs` and `Model`. `Model` reads its own `Inputs`, two sheets of `Rates.xls` (one with a space in its name, one that reads like a cell), and `Other Book.xls`, which is not here. The name `FirstRate` points into `Rates.xls`.
- `Rates.xls`: sheets `FX Rates`, `Q1` and `Q2`.

They were written as .xlsx and saved as .xls by LibreOffice, because SheetJS can't write links to other files in this format.
