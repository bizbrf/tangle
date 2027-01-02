# Changelog

All notable changes to Tangle will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Sparklines, form controls and linked pictures make links.** A dashboard whose cells only hold sparklines, or that shows another sheet through the camera, seemed to read nothing. Tangle now links it to the cells they draw, and a sheet with combo boxes, list boxes, check boxes or scroll bars to the list they offer and the cell they are linked to. A link's details name each with its place, such as `Sparklines at C2:C13` or `Combo box “Region” at B4`. For `.xlsx` and `.xlsm` files; linked pictures for `.xlsb` too.
- **The Matrix can be exported.** In the Matrix, **View options** now saves the whole grid as a PNG, also what is scrolled out of view, or the links it shows as a CSV file. Its headings no longer let the cells that scroll under them shine through.
- **Folders that Power Query combines are on the graph.** A query that puts together every file of a folder, or of a SharePoint site, made no link, so its sheet seemed to read nothing. The folder is now drawn with a link to the sheet it fills, and its details say where it is. It isn't counted as a missing file.
- **Tables filled from Access make links.** Excel can fill a table or PivotTable straight from a database, without Power Query. Tangle now links its sheet to the Access tables, the sheets of another workbook or the text file it comes from, also when the connection asks with SQL. A link's details name the connection, such as `Connection “Orders” at A1`. For `.xlsx` and `.xlsm` files; servers aren't files, so they make no link.
- **Power Query makes links.** A table filled by Power Query has no formulas, so its sheet stood on the graph as if it read nothing. Tangle now links it to what its query reads: tables and names in the same workbook, sheets and tables in other workbooks and Access databases, and text files, also through other queries, path parameters and paths kept in a cell or a settings table. A PivotTable filled straight from a query is followed too, and a link's details name the query and its place, such as `Power Query “Sales” at A1`. For `.xlsx` and `.xlsm` files.
- **Problems checks charts and dropdown lists.** A chart, PivotTable, dropdown list or conditional format that reads deleted cells (`#REF!`), or fills itself through an INDIRECT that can't be followed, is listed under **Problems** with its name and place.
- **Dropdown lists make links.** A sheet also links to the sheets its dropdown lists, other data validation and conditional formats read, so a list of departments no longer looks unused. A link's details name each with its cells, such as `Dropdown list at B2:B9`.
- **Charts and PivotTables make links.** A dashboard of charts and PivotTables has no formulas, so it stood on the graph unconnected. Tangle now links it to the sheets and files its charts, PivotTables and linked text boxes read, and a link's details name each one and its place, such as `Chart “Revenue” at F2`. Looking up a cell lists the charts that read it too. For `.xlsx` and `.xlsm` files; charts and text boxes for `.xlsb` too.
- **Go to a sheet from the file list.** Click a sheet under its file in the sidebar, and the graph goes to it and opens its details.
- **Look up who reads a cell.** Search for a cell the way a formula writes it, such as `Inputs!B4`, or type it under **Look up a cell** in a sheet's details. Tangle lists every formula that reads it, on its own sheet, on other sheets and in other loaded files, by itself, inside a range or through a name, and what the cell reads from them.
- **See what a broken cell affects.** Click a cell in **Problems** or **Changes**, and its sheet opens with that cell looked up: the formulas that read it, and what it reads.
- **From a sheet to the formulas behind its links.** In a sheet's details, click the count beside a sheet it reads or feeds to open that link and its formulas.
- **See what changed in a new version.** Drop a newer version of a workbook that is already loaded, and a **Changes** pane lists what is different: sheets added, removed or hidden, links that are new or gone, changed formulas with the old and new one side by side, and changed names. A formula changed all the way down a column is one line, also when it reads another sheet or file. Click a row to go to its sheet, or save the list as CSV. A row or column that was added or removed is one line too: formulas that only moved with it, or read cells that did, aren't listed. **Changes in new versions** under Statistics opens it again. While the list is open, each changed sheet on the graph wears a mark with its number of changes, new links are amber, and links with a changed formula behind them are amber and dashed. Values aren't compared. Very large workbooks are compared in the background, so the page keeps working.
- **Templates and add-ins open.** Tangle now takes `.xltx`, `.xltm` and `.xlam` files, and the older `.xlt` and `.xla`, which it used to turn away, and links a workbook to one it reads.
- **Compare two loaded files.** When the old and new version have different names, such as `Model v1.xlsx` and `Model v2.xlsx`, load both, open the newer one in the file list and pick the older one under **Compare versions**. The Changes pane then lists what is different, and neither file is replaced.
- **Consolidated data makes links.** Excel's Consolidate command adds up ranges of other sheets or files and leaves only values, so the total seemed to come from nowhere. Tangle now links its sheet to the ranges the command was given. For `.xlsx` and `.xlsm` files.
- **See what changed in a new version.** Drop a newer version of a workbook that is already loaded, and a **Changes** pane lists what is different: sheets added, removed or hidden, links that are new or gone, changed formulas with the old and new one side by side, and changed names. A formula changed all the way down a column is one line, also when it reads another sheet or file. Click a row to go to its sheet, or save the list as CSV. A row or column that was added or removed is one line too: formulas that only moved with it, or read cells that did, aren't listed. **Changes in new versions** under Statistics opens it again. While the list is open, each changed sheet on the graph wears a mark with its number of changes, new links are amber, and links with a changed formula behind them are amber and dashed. Values aren't compared.

### Changed

- **Problems lists each file that isn't loaded once.** It took a row for every sheet that reads the file, 49 rows for 25 files on a consolidation model. Each file is now one row, with the sheets that read it and where it was when the workbook was saved. The CSV still has a line for each sheet.
- **A large window is put to use.** A small model stayed close to its actual size in the middle of a big monitor, with most of the window empty. It now grows with the window, so names are easier to read from a distance. So does the Matrix: its columns spread over the window, cells of a big model have room for their counts, and long names show in full.
- **Links go around other sheets.** On a model of some size half the links ran behind a sheet on their way, and looked like a link into that sheet and another one out of it. A link now takes a way around where there is one, so in a column of sheets you can see where each of them leads.
- **Many files load faster.** Tangle loaded its reader again for every file. It now does so once for a batch, so 14 small files take about a quarter of the time.
- **Big files respond sooner.** Every time files were added or hidden, or named ranges or tables switched on, Tangle also worked out an older layout nobody was looking at. A 300-query database or a 40-sheet workbook with 100,000 links now takes well under half the time. Arranging the sheets themselves is four times faster on such a database.
- **Tangle works on a phone.** In a narrow window the header, search and Statistics lay on top of each other. The header now takes two rows, the link filters scroll sideways, and Statistics, Problems and a sheet's details open as a sheet along the bottom, with the graph moved clear of it. Workbooks stack below each other there, so sheets are up to twice as big. The file list opens over the graph, and a tap beside it closes it.
- **A phone on its side shows more graph.** In a very short window the link filters keep to one row, the legend is gone and Statistics waits to be opened, so the graph gets about twice the room.
- **Links between two workbooks run together.** On a busy graph, three or more links from one workbook to another now join into one line between their islands and fan out to their sheets inside, so you can see at a glance which file feeds which. The more links, the stronger the line. Point at a link's end to trace it, or at a sheet to draw its own links straight to where they go.
- **Copied formulas are listed once.** A link's details repeated a formula for every cell it was filled into, 1,200 times over on a big model, in a small scrolling box. Each distinct formula now shows once, with the cells it fills and the cells it reads, so the one that breaks the pattern stands out.
- **Focus stays readable around a busy sheet.** Twenty-five sheets feeding one stood in a single tall column, which shrank everything until no name could be read. A long column now splits into lanes side by side. Each sheet's link has its count beside it and joins one line that leads to the focused sheet, so no link passes behind another sheet.
- **Nothing covers the sheets in Focus.** The longest-chain strip is lower, and sheets further down fade out above it instead of showing cut off around it. **Not connected** says how many sheets there are.
- **Messages keep off the graph.** After an import, a message such as `Replaced Budget.xlsx` stood over the lowest sheets. It now takes the legend's place in the corner while it shows.
- **Problems lists a copied formula once.** An INDIRECT or `#REF!` filled down a column took a row for every cell. It is now one row with the cells it fills, and so is a circular reference that repeats in every month's column; the CSV still has a line for each.
- **Links go around other sheets.** On a model of some size half the links ran behind a sheet on their way, and looked like a link into that sheet and another one out of it. A link now takes a way around where there is one, so in a column of sheets you can see where each of them leads. Links that run together between two workbooks do the same on the way to their own sheets.
- **Files that aren't loaded take less room.** A workbook that links to many files you haven't added had an island for each of them, and its own sheets shrank to make space. Three or more such files that the same workbooks use now share one island, **Files not loaded**, so everything on the graph is bigger. The details of one say that it isn't loaded once, at the top, and a sheet that formulas name but the file doesn't have is no longer called not loaded.
- **A large window is put to use.** A small model stayed close to its actual size in the middle of a big monitor, with most of the window empty. It now grows with the window, so names are easier to read from a distance.

### Fixed

- **No Hide button that does nothing.** The details of a file that isn't loaded offered **Hide workbook**, which had no effect.
- **Backspace and Delete no longer take a sheet off the graph.** With a sheet picked, either key removed it and its links until the page was loaded again. The graph now always shows what the files hold.
- **The keyboard gets around the graph.** Tab stopped at every link, hundreds on a big model, before it reached a sheet or a button, and a sheet showed no sign of being reached. Tab now goes to the tools and then from sheet to sheet, with a ring around the one you are on, and a screen reader says its name, its file and what it reads and feeds. Enter opens its details.
- **The canvas moves wherever you drag it.** A drag that happened to begin on a link did nothing, and on a full graph links are nearly everywhere.
- **Old .xls files with a name for a number open.** A name set to a whole number or TRUE, such as `Months` = 12 or the ones the Solver leaves behind, made the whole file fail to open.
- **Links go beside a workbook, not through it.** A link to a file further away ran straight through the workbooks in between, as if it read their sheets. On a busy graph it now takes the gap beside them, and the links of one workbook share that line and branch off to each file, so a consolidation of 25 files reads like a tree.
- **Link counts no longer cover each other.** With a sheet picked, the counts on two links along the same line sat on top of one another, and one could cover a workbook's title or another sheet's name. Each now slides along its link to a clear spot.
- **Details of sheets at the bottom stay in view.** Pointing at a sheet near the bottom of the window opened its details under the legend. They now open higher up there. With only databases loaded the legend says “object” instead of “sheet”, and a file that a query writes to no longer says it feeds nothing.
- **Focus shows the sheets that aren't connected.** In a small window the longest chain at the bottom covered them and cut their heading in half, with empty space above the columns. The view now moves up to show the first row of them where there is room.
- **The title stays readable over the graph.** Sheets moved up under the header ran through the letters of the title and the counts below it. They now fade out there.
- **Numbered files read in number order.** Files Tangle only knows from formulas, and workbooks that start at the same step, were drawn 1, 10, 11, 2. The graph and the Matrix now list them 1, 2, 10, 11.
- **Binary .xlsb files link to other files.** A formula in an `.xlsb` that read another file showed up as a read of a sheet called `SH33TJSSRC355`. It now links to the sheet and file it names.
- **Old .xls files link to other files.** A formula in an Excel 97-2003 workbook that read another file showed up as a read of a sheet in its own workbook that isn't there, and the link between the two files was missing. Names from another file are still not followed in this format.
- **Escape closes what is open.** It left a sheet's card, a selected link and a highlighted loop where they were. It now steps back one at a time: first a menu, then shown paths, then Focus, then the selection.
- **Picking a sheet never changes the zoom.** Sliding a sheet clear of the pane zoomed out a little on the way, and picking another one mid-slide kept it that way.
- **Link counts and Matrix headings aren't cut off.** The count on a link to the selected sheet sat half under that sheet's open card; it now stands on the part of the link you can see. The Matrix no longer cuts the first letter off its first column's name.
- **A big Matrix opens where its links are.** With a few hundred tables and queries it opened on an empty corner. It now starts at the first link when none is in view, and a link opened from the side pane is brought into view.
- **Large counts are easier to read.** Link counts have thousands separators, as the rest of the app does.
- **The Matrix keeps its sort buttons in view.** They scrolled away with the rows, and a big Matrix opened without them. The strip that names each workbook beside short groups of rows read “ENTITY-…” all the way down; it now shows the part that tells the files apart.
- **Linked files keep their name after a comma.** In `MIN(C6,[2]Financing!C15)` a formula still showed Excel's number for the file. It now reads `[Drivers.xlsx]Financing!C15`, as it already did elsewhere.
- **Statistics counts only other files as external.** A sheet or table missing from a file that is loaded was counted as one more file. A count of one now says “Sheet” and “Formula”.
- **Named ranges and Tables switches only where they do something.** A workbook whose names no other sheet reads through still offered **Named ranges**, which drew nothing and added an empty filter. A workbook that reads names in other files, without names of its own, now has the switch.
- **Links in Focus run from side to side.** They came in at the corners of the sheets beside the focused one, or over the top of one to reach the next, with their count on its name. They now leave the side of one sheet and enter the side of the other, and two sheets that read each other show both links instead of one on top of the other.
- **A resting pointer opens nothing.** After clicking **Focus**, or when the graph moved by itself, whichever sheet stopped under the pointer opened its details over the sheets around it. They now open only when you point at a sheet.
- **Two picked sheets stay in view.** Picking one sheet moved it clear of the legend and the pane, but picking a second one beside it could leave that one half covered. All picked sheets now move clear where they fit together.
- **Going to a sheet you can already see keeps the graph still.** Picking one from the search, the file list or a pane moved it to the middle, which could push the sheets around it under the side pane. It now moves only when the sheet is out of view, or too small to read.
- **Workbooks made by scripts show their links.** Tools such as openpyxl save formulas without their results until Excel opens the file. Tangle skipped every such formula, so these workbooks looked as if nothing was linked.
- **A workbook no longer links to itself as “Unknown file 0”.** Excel sometimes writes `[0]!Rate` for a name in the same workbook. Tangle took the 0 for another file that wasn't loaded.
- **Sheets of the same name read well in Focus.** In Focus and the older layouts a sheet whose name other files repeat shared its line with the file's name, so “Intercompany” broke into “Intercompa-ny” and the file was cut to “01 U…”. The file now stands on a line of its own under the sheet's name.

## [3.1.0] - 2026-12-23

### Added

- **Search that takes you there.** Typing in the search field now lists what it finds: sheets, workbooks, files that aren't loaded, named ranges and tables, best match first. Pick one with the arrows and Enter, or click it, and the canvas goes to its sheet and opens its details. Names and tables used to be found only while they were drawn as nodes, and Enter moved the view without selecting anything.
- **Hub sheets show a count.** On a busy graph, a sheet with 12 or more links on one side (assumptions every month reads, a summary that reads every entity) wears a chip with their number, and its links fade back so the rest of the flow can be read. Hover or select it, or a sheet it links with, to light them. **Count links of hubs** in View options turns this off.

### Changed

- **Cards stay readable when you zoom out.** On a big model that fits the window at half size, the box that opens over a sheet or a link was half size too, with buttons too small to hit. It now keeps nearly full size at any zoom. An open card is left out of **Export PNG**, where it covered the sheets behind it.
- **Big workbooks open about a quarter faster.** A 4 MB workbook with 453,600 formulas is read in 4.2 seconds instead of 5.8 on the same machine.
- **Workbooks sit closer together.** A workbook below a short one moves up beside a taller neighbour instead of starting under the whole row, which leaves less of the canvas empty.

### Fixed

- **A sheet's details no longer open under the pane.** Pointing at a sheet beside the pane on the right hid half of its details behind it. They now open to the left there.
- **A file that can't be opened is never passed over in silence.** Messages about failed, skipped or replaced files showed only in the sidebar, which starts closed. They now appear over the graph as well, and when several files fail, each reason is given with its files.
- **A linked file with no name says so.** When a workbook doesn't say which file its `[1]` link means, the graph showed a file called "1", and joined the "1" of two workbooks into one. It now reads "Unknown file 1 (Report.xlsx)", one for each workbook.
- **Link tooltips open only when you point at a link.** Focusing a sheet or jumping to one could slide a link under the resting pointer and leave its tooltip open behind the sheet's card. Pointing at the middle of a link no longer makes its tooltip flicker.
- **Softer shadows in Light.** The zoom buttons, link counts and link tooltips cast near-black shadows made for a dark canvas. They now use the same shadow as the other panels.
- **Long sheet names show in full.** "Income Statement" and "Exhibit 3 - Paid Triangle" were cut off on their capsules. A long name now wraps onto a second line, between words where it can.
- **A file with a password says so.** A workbook that needs a password to open was reported as damaged, and an encrypted Access database gave no reason at all. Tangle now says the file needs its password, and to add a copy saved without one.
- **The graph follows the window.** Resizing the window left the graph at its old size, half of it off the edge or adrift in a corner. It now fits the new size, unless auto-fit is off or you have moved the view yourself.
- **File names stay readable under many links.** Links coming down from another island ran through the letters of the island's title; they now pass under it.
- **Problems rows say something new.** Every INDIRECT, `#REF!` and hidden-sheet row repeated the sentence its heading already said. The heading now says it once, and each row shows its own formula, or whether the sheet is hidden or very hidden. The CSV is unchanged.
- **Sheet names have room on their islands.** When workbooks share sheet names, each capsule repeated part of its file's name, which cut "Trial Balance" to "Trial Bal..." right under the island's title. On islands the capsule now shows the sheet's name alone; Focus and the older layouts, which have no islands, still add the file.
- **The Matrix keeps its headings in view.** On a model with more sheets than fit, scrolling took the row and column names with it, leaving cells with no names. They now stay at the left and top while the cells scroll.
- **Access words in the Matrix and on hover, and no cut-off facts.** The Matrix speaks of databases, tables and queries when only databases are loaded, and an object's hover card counts links in and out, since a query can write as well as read. In Statistics, one workbook reads "1 Workbook", and long names in Too big to check, Heaviest link and Read by nothing wrap instead of being cut off.

## [3.0.0] - 2026-12-22

### Added

- **Big files load without freezing the page.** Workbooks and databases are read in the background, a few at a time, and a progress pill shows how many files are done. A 4 MB workbook used to stop the page for about 3.5 seconds; it now keeps drawing throughout.
- **Problems list.** A flag button in the header opens a list of everything that needs a look: circular references, `#REF!` cells and names, links to files that aren't loaded (with the path Excel stored for them), INDIRECT that Tangle can't follow, sheets hidden or very hidden in Excel, files no other loaded file links to, and files too big to check for circular references. Each row names the workbook, sheet and cell; clicking it opens the sheet. **Export CSV** downloads the whole list for an audit file.
- **Access databases.** Drop `.accdb` or `.mdb` files to see their tables, linked tables and saved queries as a graph. Each query links to what it reads (FROM and JOIN tables, other queries, subqueries, UNION parts, `DLookUp`-style functions) and action queries link to the table they change, in their own colors. Linked tables connect to the Access file, Excel sheet, CSV or ODBC source they come from, so a front end, its back end and the workbooks it links load as one graph. Click a query to read its SQL.
- **Glass layout, with Light and Dark themes.** The canvas fills the window and the controls float over it as translucent panels:
  - The workbook sidebar slides away behind a button at the top left, and remembers whether you left it open.
  - The header holds the title, a summary of what is shown, Graph and Matrix tabs, the layout tools, a Statistics button and an always-visible search field.
  - The right-hand pane shows the selected sheet's details, or Statistics when nothing is selected. A selected sheet that the pane would cover slides into view, and fitting the graph leaves room for the pane and the sidebar.
  - Light and Dark follow the system setting until you pick a theme.

- **Workbook islands.** Each workbook's sheets sit together on one island, laid out left to right in the order data flows, with external files on dashed islands of their own:
  - Sheets are compact capsules. Hovering one peeks at its workbook and link counts; clicking opens a small card with **Focus** and **Close**, and the full details in the right-hand pane.
  - Links rest in a quiet neutral colour and light up in their kind's colour around the selection.
  - Fitting the graph no longer zooms in past 125%.
  - **Reset** in the layout menu returns to islands; the older layouts are still under the same menu.

- **Matrix tab, in place of Overview.** A who-reads-whom grid: one row and one column per sheet, a filled cell where the row reads from the column, coloured by link kind and labelled with its reference count. Rows sort by workbook, by number of links or by depth; hovering traces the row and column; clicking a cell shows that link's formulas in the right-hand pane; dashed rings mark circular references. Links built from old `view=overview` addresses open the Graph tab.

- **Focus columns.** Focusing a sheet moves the sheets that feed it into columns on its left and the sheets that read from it into columns on its right, one column per step, and parks unconnected sheets underneath. The focus bar picks **Neighbours**, **Two steps** or **Everything**, **Back** returns to the sheet focused before, and **Exit focus** or Escape animates the graph back. This replaces the hop slider and direction toggle.

- **Closer to the design prototype.**
  - The workbook sidebar now starts closed, so the graph gets the whole window, and files dropped anywhere in the window load as if dropped on the sidebar.
  - Selecting a sheet fades the sheets and islands it has no link with, and its links stay solid in their kind's colour instead of animating.
  - The right-hand pane reads like the prototype: Statistics shows links by kind, the busiest and most depended-on sheets (click to select them), external files, named ranges, circular references and hidden workbooks; a selected sheet shows Formulas, Feeds and Reads from, where its formulas point, and the sheets it reads from and feeds, each a link.
  - Islands put the biggest workbook first among equals and each external file just before the workbook that reads it, so its link no longer crosses other islands. Links between islands are plain curves; only sheets on one island arc over each other.
  - Layout, direction, auto-fit and PNG export share one **View options** menu. The Query reads and Query writes filters only appear when Access files are loaded, and the bottom bar is one hint plus the link kinds these files have.
  - Focus shows the longest chain of links through the focused sheet along the bottom, from first input to last output; click a step to focus it.
  - A selected link reads as a sentence ("Income reads Assumptions") with its reference count, kind and formulas. In Matrix, Statistics adds the sheet that reads the most, the heaviest link and the sheets nothing reads.
  - Sheet capsules are a little wider, large formula counts are shortened (45.4k), and a cut-off name shows in full on hover.
  - Big models stay readable. Islands are packed into rows that match the window's shape, so fitting the graph draws the sheets larger. Once there are more than 24 links, links rest thin and light, and hovering a sheet lights its own links and fades the rest.

### Fixed

- **An Access object's details say what each link does.** A table listed the queries that write it under "Reads from". Its details now list Written by, Reads, Writes to and Read by, with "Links in" and "Links out" on the tiles and Hide database on the button.
- **Fit fills the screen.** On a laptop screen the fitted graph started well below the filter row, leaving an empty band, because fitting reserved a fixed number of pixels for the islands' titles and borders whatever the zoom. Fitting the whole graph now measures the islands themselves: the 26-file consolidation at 1280×720 is about a quarter bigger and starts just under the filters.
- **Big databases are readable.** A database of a few hundred tables and queries was drawn as one tall sliver that ran off the screen. Long columns on an island now split into columns side by side, so the island takes the window's shape and fits it.
- **Tangle opens faster.** The page's first download is about half the size (1.15 MB to 0.61 MB, 372 kB to 192 kB compressed): the Excel and Access readers now load only when a file is read.
- **The Problems list reads right for Access.** A linked table or query that reads a missing file showed as `xlsExposure!linked table`, as if "linked table" were a cell; it now reads `xlsExposure (linked table)`, and the explanation speaks of formulas or queries reading a file.
- **The rest of the screen speaks Access too.** With only databases loaded, the subtitle reads "2 databases, 34 objects", the filter bar and Statistics drop the empty Cross-sheet kind, loops are "Objects that read each other" ("object loops" on the loop button), and the circular reference rows that only make sense for formula cells are left out.
- **Every sheet in a loop is listed.** The loop menu showed the loops a search happened to meet, which could leave sheets out: on the three-statement model it listed 5 loops through some of the 10 sheets that read each other. Sheets that read each other are now listed as a group, with all their sheets (picking it lights them all), followed by its loops.
- **Sheets keep their tab order.** Sheets side by side in the flow were sorted by name, so a budget's months read Apr, Aug, Dec, Feb. Islands, Focus columns, the longest chain and the Matrix now follow the order of the tabs in Excel (Jan, Feb, Mar), and names without a tab count properly (Exhibit 2 before Exhibit 10).
- **Desktop app: security updates.** The Windows app builds with tauri 2.11.1, cookie 0.18.4, serde_with 3.22 and rand 0.8.8, which fix the advisories GitHub flagged for them.
- **File names stay on their islands.** A file with one column of sheets had its name run past the island's edge and into the next one. Islands are now wide enough for their title, a very long name is cut with an ellipsis, and Access islands count objects instead of sheets.
- **The space (intersection) operator reads only where ranges cross.** `=SUM(A1:C3 B2:B5)` in C1 was reported as a circular reference, because both ranges were read whole. Tangle now reads just the crossing (B2:B3), or nothing when the ranges don't cross, as Excel does.
- **A loop through an array formula's output, across files, is found.** When another workbook read the second or later cell an array formula fills (`{=[B.xlsx]S!B1:B2}` over A1:A2, read back as `[A.xlsx]S!A2`), the circular check only knew the formula's first cell and missed the loop.
- **Nothing hides under the controls.** Focusing a sheet with many readers put the column heading and first sheets under the focus bar, and the last ones under the longest-chain strip; on a narrow window the wrapped filters covered sheets too. Fitting now measures the rows and the strip as they are. The loop and view menus are nearly solid, so sheet names no longer show through their text.
- **A span of sheets in another workbook links every sheet in it.** `SUM([Budget.xlsx]Jan:Dec!H5)` drew links from Jan and Dec only. Once Budget.xlsx is loaded, the graph now links all twelve months, in that workbook's sheet order.
- **Statistics say which workbook a repeated sheet name belongs to.** With 24 "Trial Balance" sheets loaded, Most depended on read "Trial Balance (2)". Busiest sheet and Most depended on now add the workbook, as the graph does: "Trial Balance (2) · 01 UK Ltd", wrapping rather than cutting off.
- **Statistics speak Access for databases.** With only Access files loaded, the tiles read Databases, Objects and Queries, and the Excel-only rows (Busiest sheet, Named ranges) are left out. With Excel and Access together they read Files, Sheets and Formulas, and Busiest sheet only considers Excel sheets.
- **The same model always lists the same sheet loops.** "Sheets that read each other" could say 5 loops or 6 for the same three-statement model, depending on the order its files were loaded in. Loops are now found in a fixed order.
- **The graph sits in the middle of the free canvas.** Fitting used to center the graph on the whole window and then push it off the Statistics pane, so it hugged the pane and left a wide empty margin on the left. It now centers between the sidebar and the pane, on load, with the fit button and when the sidebar opens or closes.
- **Big counts fit their tiles.** The Formulas tile in Statistics and a sheet's details cut off counts of five digits or more ("116,...", "15,1..."). From 10,000 they now read 15.1k, 116k or 2.4M, and hovering the tile shows the exact count.
- **Show Paths follows the direction data flows and answers at once.** It used to walk every path in both directions, which froze the app for over 10 seconds on a 40-sheet model and lit up sheets that only share an input. It now shows the sheets on the way from one selected sheet to the other (or back), in linear time.
- **Loops are cut where an analyst would cut them.** When sheets read each other, the graph, the Matrix's depth order and the focus chain now treat the link with the fewest references as the one that closes the loop, instead of whichever sheet's name sorts first. In a three-statement model, Income Statement now comes before Balance Sheet.
- **Fewer crossing links.** Sheets inside each island column, and inside each focus column, are ordered to keep their links from crossing (26% fewer crossings in the three-statement model, 53% fewer in a focus on Chain Ladder). Islands also try an order where each workbook follows the workbooks it reads, and use it when it is clearly tidier (actuarial model: 38% fewer crossings).
- **A selected sheet loop lights only its own links,** not every link between two of its sheets.
- **Links the parser missed or invented**, found in a review with ten Excel users' models:
  - A table in another workbook (`[1]!Sales[Amount]`) links to that table's sheet, and its table node sits in the workbook that owns it.
  - A name built on other names (`TotalLoad = OffBal*(1+ExpenseLoad)`), on another workbook's name (`Base = [1]!BaseRate`) or a LAMBDA called like a function (`RatePremium(B5,I5)`) links to every sheet it reaches.
  - `INDIRECT("'Plant 1'!B4")` links to the address in its text. An INDIRECT whose address is built at run time is counted as "not followed" on the sheet and in Statistics.
  - `#REF!B4` is no longer drawn as a sheet called REF. Broken references are counted on the sheet and in Statistics.
  - "Refs within the sheet" counts plain references such as `SUM(B3:B5)`, not only `Sheet!A1` written out.
- **Circular references mean what they mean in Excel.** The warning lists cells that depend on themselves, on one sheet, across sheets or across loaded workbooks, as a chain of cells (`'Debt Schedule'!E6 → E9 → E8 → E6`). Sheets that only read each other on different cells are listed apart as sheet loops, with a neutral badge when there is nothing else. Before, every sheet loop was called a circular reference, and a loop of cells on one sheet was missed.
- **3D references include every sheet in the range.** `SUM(Jan:Dec!B5)` now links to each sheet from `Jan` to `Dec` in workbook order, not only the first and last.
- **Excel tables are read.** Structured references like `GL[Amount]` now link to the table's sheet.
- **Sheets named like cells (`Q1`, `M01`, `FY24`) stay themselves.** Filled formulas such as `SUM(Q1:Q4!C12)` no longer turn into references to invented sheets `R1`, `S1`... With monthly sheets `M01` to `M36` that flood of invented sheets made the graph take minutes to build.
- **Quoted 3D references cover every sheet in the span.** `SUM('Month 01:Month 36'!C5)` was read as one sheet named `Month 01:Month 36`.
- **Names that point into another workbook link to it.** A name like `LOB` defined as `[Assumptions.xlsx]Control!$B$5` no longer becomes a local sheet called `[1]Control`.
- **External names link across files.** `[Reserving-Model.xlsx]!TotalIBNR` now links to the sheet the name points at.
- **Names defined by formulas link to the sheets they read.** A name like `OFFSET(Ledger!$B$2,0,0,COUNTA(Ledger!$A:$A)-1,1)` no longer becomes a sheet called `OFFSET(Ledger`; it links to `Ledger`, and to every sheet a formula such as `'Balance Sheet'!$I$14+Debt!$B$3` reads. A constant name (`0.035`) adds no reference and no empty sheet node.
- **Sheet-scoped names resolve to their own sheet.** When several sheets each define `MonthNum`, a formula uses its own sheet's definition, and `Jan!MonthNum` from another sheet uses Jan's. Each scope gets its own name node, labelled like `Jan!MonthNum`.
- **Every external link is read,** not only the first 20.

### Changed

- The desktop app reports the same version as the web app (it said 1.2.0).
- Releases are published when the owner pushes a version tag, not on every push to `main`. The release adds `SHA256SUMS.txt` next to the installers. CI runs on Node 24.
- `AGENTS.md` is the one guide for contributors, people and agents alike. Tests now enforce its rules on layers, versions and graph output (`tests/golden/graph.txt`).

### Removed

- **The Refined, Dense and Cinematic themes.** The glass Light and Dark themes replace them. A saved choice of one of them falls back to Light or Dark to match the system.
- Docs that described removed code or past plans: `CONTRIBUTING.md` (folded into the README and `AGENTS.md`), `docs/architecture.md`, `docs/system-design-review.md`, the pull request template and the separate Copilot and Gemini instruction files.

## [2.0.1] - 2026-12-12

### Added

- **Dense theme chrome** — the design-handoff details that didn't make v2.0.0:
  - **Ruler gutter strips** on the canvas top + left edges, mono-spaced tick labels at 100px intervals.
  - **Bottom hotkey strip** pinned to the canvas bottom listing the active keyboard shortcuts (`G`/`L`/`F`/`Ctrl+F`/`Shift+click`/`Ctrl+\`/`Esc`).
  - Both render only when `theme.chrome.gutter` / `theme.chrome.statusStrip` are true (Dense only); Refined and Cinematic are unchanged.

### Fixed

- **Files restore after reload in development builds too.** Under React StrictMode the restore was always skipped.
- **Removing or clearing files is reliable.** A stale file list could delete saved files you hadn't removed, and an upload made while files were restoring could be overwritten.
- **Storage problems are shown, not swallowed.** If a file can't be saved, removed or restored (for example, storage is full), the file panel says which one. One unreadable saved file no longer blocks the others.
- **Clicking a node keeps your zoom.** Auto-fit used to rerun on every selection, snapping the view back to fit-all and moving nodes under the pointer. This was also the root cause of the intermittent E2E-31/32 failures.
- **No more user-drawn edges.** Dragging between node handles could add an edge with no reference behind it.
- **Reference counts are no longer inflated.** Structured table references (`Table[[#Headers],[Col]]`) and spill references (`Sheet!A1#`) were each counted twice per formula; a 3D reference and a plain reference to the same sheet were counted separately.
- **Circular references across files are found when a formula spells the file name differently** (case, or no extension). Cycles now follow the graph as shown, including hidden files and the overview.
- **Choosing a layout keeps your selection.** Picking another layout used to rebuild the graph, snapping nodes into place and clearing the selected node.
- **Highlights agree.** With search and a cycle both active, edges could stay lit while their nodes were dimmed.
- **Colors agree.** The minimap and detail panel now color uploaded files and unresolved sheets the same way as the canvas.
- E2E-31 / E2E-32 use Playwright's `modifiers: ['Shift']` for an atomic shift-click.
- Dense theme's `MiniMap` and `Legend` overlays now lift above the bottom hotkey strip instead of overlapping it.

### Changed

- A second copy of a file is labelled `Budget (2)` in the graph instead of `Budget_a1b2c3`.
- Edge kinds use one set of names everywhere: the same-workbook kind is "Cross-sheet" (was "Internal" in some places and "Same workbook" in others).

### Security

- SheetJS upgraded from 0.18.5 to 0.20.3 (prototype pollution CVE-2023-30533, ReDoS CVE-2024-22363). Fixed releases are only published on the SheetJS CDN, so the dependency is pinned to that tarball by integrity hash.
- Development and build dependencies updated within their ranges; `npm audit` reports no vulnerabilities.

### Removed

- Unused code paths with no UI: the grouped/by-table layouts and cluster nodes, layout reorganize/randomize helpers, the standalone structured-reference resolver, rename and topological-sort helpers. The README no longer mentions a "Grouped" layout.
- The filename sanitizer. Names are never written to disk, so it only served to make duplicate names unique.

## [2.0.0] - 2026-04-25

### Added — Theme system

- Three swappable visual themes with `Ctrl+\` (or `Cmd+\`) to cycle, plus a moon-icon switcher in the toolbar:
  - **Refined** — original polished dark theme, curved edges, dot grid (default).
  - **Dense** — mono-forward typography, sharp corners, orthogonal edges, denser line grid for power users.
  - **Cinematic** — full-bleed starfield with floating glass panels, blue-shifted palette, gentle pulse on the selected node (respects `prefers-reduced-motion`).
- Theme choice persists across reloads via `localStorage` (`tangle.theme`).
- Per-theme CSS custom properties on `:root[data-theme="..."]` — every color is a token; adding a fourth theme is a CSS-only change.
- `alpha(color, pct)` helper using `color-mix(in srgb, …)` so transparency math works on top of CSS variables.

### Added — Graph features (since 1.2.0)

- **PNG export** — toolbar button writes a timestamped, 2× resolution image of the current viewport.
- **Node search** — `Ctrl+F` or `/` to fuzzy-search by sheet, workbook, named range, or table; matched nodes stay vivid while non-matches dim.
- **Circular reference warnings** — toolbar badge surfaces detected cycles; click a cycle to fit-view its nodes and highlight the loop.
- **Stats panel** — workbook/sheet/formula counts, edge breakdown by kind, busiest sheets.
- **Edge hover tooltips** — source → target, edge kind, ref count, first cell ranges, first formula.
- **Click-to-navigate** — clicking sheet names in the detail panel pans to and selects that node.
- **IndexedDB persistence** — uploaded files survive page refresh; "Clear all" button; restored banner on revisit.
- **Path tracing** — Shift-select two nodes and click "Show paths" to highlight every route between them up to depth 5.
- **Acme Corp test fixtures** — 7-workbook financial model with realistic corporate patterns (22 sheets, named ranges, tables, cross-file refs).

### Fixed (since 1.2.0)

- Quoted sheet names with apostrophes — formula regex handled escaped quotes incorrectly in 4 places.
- String-literal false positives — formulas like `="A1"` were being parsed as references; `maskStringLiterals()` now strips literals before regex passes.
- Named-range shadowing — references to a name shadowing a function were misclassified.
- Radial layout infinite loop on cyclic graphs — BFS now visits each node once.
- Hex-alpha appended to CSS var strings (`${var}33`) — produced silently invalid CSS, hiding hover/path/cycle glow effects on three components.
- Side effect inside `setWorkbooks` updater — `removeFile` was called twice under React 19 StrictMode; now scheduled outside the pure updater.
- IndexedDB errors swallowed — `saveFile`/`loadAllFiles`/`removeFile`/`clearAllFiles` now log via `console.warn` and surface a "Could not restore previous files" banner when restore fails.
- Batch upload no longer drops the entire batch when one file fails to parse; failed file names are reported.

### Changed

- `edgeAccentColor()` and `edgeRestColor()` now return CSS-var references instead of literal hex/rgba — edges automatically retint when the theme changes.
- `WeightedEdge` and `SheetNode` are now `React.memo`-wrapped so unaffected items skip re-render on selection events.
- `SheetNode` collapsed from four near-identical render branches into a single shell driven by a `NODE_ACCENT` lookup.
- `Theme` interface trimmed to fields actually consumed at runtime (`canvas`, `edge.type`); typography, node radii, and chrome behaviour live in CSS variables now.
- `selectedNodeIds` state collapsed — derived from `selectedNodes` via memo so the three representations of selection stay in sync.
- CI workflows consolidated into a single `ci.yml` with `needs:` dependencies (no more cross-workflow artifact passing).
- 339 unit tests + 4 new theme E2E tests (theme cycle, hotkey, persistence, reduced-motion).

### Breaking

- `edgeRestColor()` returns a `color-mix(...)` string instead of `rgba(...)`. Visual output is equivalent, but downstream consumers that match on the `rgba(` prefix must update.
- `Theme` interface no longer carries `font`, `node`, `chrome`, or `edge.animated` fields. Forks that read those should migrate to CSS variables on `:root[data-theme="..."]`.

### Migration notes

If you have a fork that relied on the v1 color helpers:

- `${C.accent}33` style hex-alpha concatenation no longer works — `C.*` are CSS-var strings. Use `alpha(C.accent, 20)`.
- Color tokens are defined in `src/components/Graph/constants.ts`; per-theme palettes are in `src/index.css`.

## [1.2.0] - 2026-03-06

### Added

- Graph Reorganizer for on-demand deterministic layout reflow
- External file naming integrity with sanitization, collision handling, and display/storage separation
- Graph Controls redesign with improved grouping reliability
- Resizable left panel for file list
- Table reference tests (PARSE-12, PARSE-13, GRAPH-09)
- Comprehensive unit test pass covering graph helpers, edge helpers, and parser branches
- E2E modernization with cross-browser coverage, failure artifacts, and new test scenarios
- CONTRIBUTING.md with contributor guide
- GitHub issue and PR templates
- Architecture documentation
- SECURITY.md with data flow diagrams
- CHANGELOG.md backfilled from v1.0.0

### Changed

- README overhauled with live demo link, download links, and usage options
- CI steps reordered for faster failure feedback
- GraphView.tsx refactored into focused modules

### Fixed

- Structured formula reference resolution, cycle detection, and rename support
- Parser regex for hyphens and apostrophes in sheet names
- Edge ID safety for special characters
- Button accessibility attributes

## [1.1.0] - 2026-02-28

### Added

- CI/CD pipeline with GitHub Actions (lint, typecheck, unit tests, E2E tests, build)
- GitHub Pages auto-deployment of live demo
- Tauri desktop installer build (Windows .exe and .msi) attached to GitHub releases
- Auto-versioning: package.json version → git tag → GitHub release
- CI badge in README

### Changed

- README rewritten as a full user tutorial

### Fixed

- Use `VITE_PAGES` env var for base path instead of `GITHUB_ACTIONS` (which broke Tauri builds)
- Stable installer filenames for permanent download links
- Release created as draft until installer is attached

## [1.0.2] - 2026-02-27

### Added

- Vitest test infrastructure with coverage reporting
- Playwright E2E test suite (upload, interaction, detail panel, error handling)
- Parser unit tests (PARSE-01 through PARSE-11)
- Graph unit tests (GRAPH-01 through GRAPH-07)
- Excel test fixture generator and seven `.xlsx` fixture files
- Tables toggle with intermediate table nodes in graph
- `ExcelTable` type and `extractTables` parser

## [1.0.1] - 2026-02-25

### Fixed

- Overview nodes showing sheet count instead of file name
- README links updated for new GitHub username

## [1.0.0] - 2026-02-25

### Added

- Excel (`.xlsx`) file parsing with SheetJS
- Cross-sheet reference detection (`Sheet!A1`, `'Sheet Name'!A1:B2`)
- External file reference detection (`[Workbook.xlsx]Sheet!A1`)
- Named range and named range node toggle
- Interactive graph visualization with React Flow
- Drag-and-drop and click-to-browse file upload
- Three layout modes (left-right, top-bottom, grouped)
- File-level overview layout mode
- Edge kind filter with toggles and cross-file preset
- Highlight file in graph with locate button
- Per-file collapse to single node
- Hide/show file toggle
- Focus mode with hop-depth slider for neighborhood filtering
- Upstream/downstream direction toggle for focus mode
- Cluster view with workbook bounding boxes
- Detail panel for node and edge inspection
- Tauri v2 desktop app (Windows)

[3.1.0]: https://github.com/bizbrf/tangle/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/bizbrf/tangle/compare/v2.0.1...v3.0.0
[2.0.1]: https://github.com/bizbrf/tangle/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/bizbrf/tangle/compare/v1.2.0...v2.0.0
[1.2.0]: https://github.com/bizbrf/tangle/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/bizbrf/tangle/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/bizbrf/tangle/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/bizbrf/tangle/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/bizbrf/tangle/releases/tag/v1.0.0
