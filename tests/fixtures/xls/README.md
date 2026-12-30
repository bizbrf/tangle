# Old .xls workbooks

Small Excel 97-2003 files for `tests/unit/xls-links.test.ts`. Two link to each other:

- `Model.xls`: sheets `Inputs` and `Model`. `Model` reads its own `Inputs`, two sheets of `Rates.xls` (one with a space in its name, one that reads like a cell), and `Other Book.xls`, which is not here. The name `FirstRate` points into `Rates.xls`.
- `Rates.xls`: sheets `FX Rates`, `Q1` and `Q2`.

They were written as .xlsx and saved as .xls by LibreOffice, because SheetJS can't write links to other files in this format.

`Constants.xls` stands alone: its names `Months` (12), `Offset` (0) and `Closed` (TRUE) are values, not cells. It was made the same way.
