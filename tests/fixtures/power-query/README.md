# Power Query fixtures

- `Query1.xlsx` was saved by Excel with one query, `Query1`, loaded to a table. It is the template of Microsoft's [connected-workbooks](https://github.com/microsoft/connected-workbooks) (MIT), version 3.4.2, and shows the parts as Excel writes them: the M code in UTF-16 with the zip's own padding.
- `books.ts` builds a report whose queries read a table in the same workbook, a sheet, a table and a name of other workbooks, an Access table and a text file.
