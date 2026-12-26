# Import and export

## Purpose

Take notes out of Denote and tidy notes that come from Notion. Copy a note as
a complete HTML document, export it to HTML, PDF, or Word with Pandoc, clean up
a page that Notion exported, and copy a CSV file as a Markdown table.

## Enablement and permissions

This plugin requires Denote 1.1.14 or newer and is disabled by default. Enabling
it asks for seven permissions:

- **Commands** adds the six commands described under Usage.
- **Sidebar** shows the Import and export view with the current note, the open
  CSV file, the settings in use, and the result of the last command.
- **Note events** tells the plugin which files you open, edit, save, and close.
  It uses them to find the current note and the open CSV file. Events carry the
  path only, never the text.
- **Workspace write** reads the current note or the CSV file while a command
  runs. Only the Notion cleanup writes, and only to the current note.
- **Clipboard write** puts the HTML document or the Markdown table on the
  clipboard while a command runs.
- **Project context** tells the plugin the folder of the active project. Denote
  runs Pandoc in that folder, so the plugin needs it to pass the right paths.
- **Process** runs Pandoc while an export command runs, and no other program.
  Denote starts it only from these paths: `/opt/homebrew/bin/pandoc` and
  `/usr/local/bin/pandoc` on macOS, `/usr/bin/pandoc` and
  `/usr/local/bin/pandoc` on Linux, and `C:\Program Files\Pandoc\pandoc.exe` on
  Windows.

The plugin has no network access and cannot read the clipboard. Enabling it
changes no note. Pandoc is a separate program with its own access to your files
and the network: for a PDF or Word file it loads the images that the note
links, and for a PDF it starts the PDF engine.

## Usage

Run the commands from the command palette. They act on the Markdown note you
opened or edited last, and they read it as it is saved on disk. The Import and
export view names that note.

### Copy a note as HTML

**Import and export: copy the current note as HTML** puts one complete HTML
document on the clipboard. Paste it into a file that ends in `.html`, or into
any tool that takes HTML source.

- The title is the frontmatter `title`, else the first heading, else the file
  name.
- The document has its own small style sheet with light and dark colors. It
  has no script and loads nothing besides the images that the note links.
- Tables, task lists, strikethrough, and bare links work as on GitHub.
  Footnotes, wiki links, and math are copied as written.
- Raw HTML in the note is shown as text and HTML comments are left out. A plain
  `<br>` stays a line break.
- Links keep `http`, `https`, `mailto`, and relative targets. Images keep
  `http`, `https`, and relative targets. Any other target is dropped and its
  label stays as text.
- Images are linked, not embedded. An image with a relative path shows only
  when the HTML file sits in the folder of the note.

### Export with Pandoc

Three commands run Pandoc on the current note:

- **Import and export: export the current note to HTML with Pandoc**
- **Import and export: export the current note to PDF with Pandoc**
- **Import and export: export the current note to Word with Pandoc**

Install Pandoc from pandoc.org first. The result is written next to the note,
with the name of the note and the ending `.html`, `.pdf`, or `.docx`. A file
with that name is replaced without a question.

Pandoc reads the note as GitHub-flavored Markdown and gets the same title as
the copied HTML. It prints that title above the text only when the first
heading does not show it already, so the title appears once. It follows its own rules for raw HTML, footnotes, and math, so
its HTML can differ from the copied HTML. For a PDF or Word file it looks for a
linked image in the folder of the note, then in the folder of the active
project, or in the vault when no project is active.

A PDF needs a PDF engine besides Pandoc: `pdflatex` unless you choose another
one in the settings. Pandoc looks for it on the `PATH` that Denote was started
with. On macOS that `PATH` usually leaves out the folders of Homebrew and
MacTeX. When Pandoc does not find the engine, the plugin runs Pandoc again with
the full path of the engine: in the folder that holds Pandoc and, for
`pdflatex` and `xelatex`, in `/Library/TeX/texbin`.

Denote sets limits for every program a plugin starts:

- Pandoc is stopped after 30 seconds.
- On macOS and Linux, no file that Pandoc or the PDF engine writes can be
  larger than 1 MiB. This covers the export itself.
- No program is started in an encrypted vault.

### Clean up a Notion export

Put a page that Notion exported as Markdown into the vault and open it. Then
run **Import and export: clean up the Notion export in the current note**. The
command rewrites the note:

- Page properties move into the frontmatter. Notion writes them as
  `Name: value` lines under the `# Title`. A paragraph right under the title
  counts when every line has that form and at least one has a value. Keys are
  written in lowercase with hyphens, so `Last edited` becomes `last-edited`. A
  key that the frontmatter already has keeps its value, and that line stays in
  the text.
- The 32 character ID that Notion adds to names is removed from the labels of
  links and images and from the first heading. Labels such as `My%20page` are
  decoded. Link targets stay as they are, so links keep working.
- `<aside>` callouts become quotes.
- `<details>` toggles become a bold line with the summary, followed by the
  content.
- `<br>` becomes a line break. Table rows keep theirs, because a table cell has
  no other way to break a line.
- Three or more blank lines in a row become one.

Code spans and fenced code stay as written, and line endings are kept. A second
run changes nothing.

### Copy a CSV file as a Markdown table

Open a `.csv` file in Denote, such as a database that Notion exported. Then run
**Import and export: copy the open CSV as a Markdown table** and paste the
table into a note. The command acts on the CSV file you opened or edited last.

- The first row becomes the header of the table.
- Fields are separated by commas. A field in double quotes can hold commas,
  quotes, and line breaks.
- A line break in a field becomes `<br>`, and a `|` is escaped.
- The table holds the first 1,000 rows. The view says how many the file has.

The clipboard takes at most 1 MiB from a plugin. A larger document or table is
not copied, and the view says how large it is.

## Settings

- **PDF engine**: the program Pandoc uses to make a PDF. **Chosen by Pandoc**
  leaves the choice to Pandoc, which takes `pdflatex`. The others are Tectonic,
  WeasyPrint, wkhtmltopdf, Typst, and XeLaTeX. The engine must be installed.
- **Include frontmatter in copied HTML**: shows the frontmatter of the note as
  a table at the top of the copied HTML. Off by default.

## Disable behavior

Disabling removes the commands, the Import and export view, and the package
code. Notes and exported files stay as they are, including a note that the
Notion cleanup rewrote. The plugin keeps no data of its own. The settings stay
until you choose **Delete saved data** for the plugin.

## Troubleshooting

- **"Open or edit a Markdown note, then run this command again."** The plugin
  has not seen a Markdown note yet. Open the note or type in it.
- **A command used another note.** Denote does not tell plugins which tab has
  the focus. The plugin uses the note you opened or edited last. Type in the
  note first when several notes are open.
- **"Pandoc could not be started".** Pandoc is not at one of the paths under
  Enablement and permissions. Install it from pandoc.org, or link your
  installation to one of these paths.
- **"Pandoc did not find the PDF engine".** Install the engine, or choose one
  that you have in the settings. The message names the places that were tried.
- **Pandoc failed or was stopped.** The view shows what Pandoc printed. A note
  with many images can pass the limits of 30 seconds and 1 MiB. Export it to
  HTML, which links the images, or split the note.
- **An export shows a title and a different heading.** The frontmatter `title`
  and the first heading are not the same text, so both are kept. Make them the
  same, or remove one.
- **An image is missing in a PDF or Word file.** Pandoc did not find it in the
  folder of the note or the working folder, or could not download it. The view
  shows the warning of Pandoc.
- **The note changed on disk.** Save the note or reopen it, then run the
  cleanup again. The plugin never overwrites a newer version.
- **The cleanup moved a line of text into the frontmatter.** The line stood
  right under the title and read like a property. Move it back. A later run
  leaves it alone as long as the frontmatter has a key with that name.
- **The table has one column.** The file uses another separator than the
  comma. Export it again with commas.

The plugin cannot unpack a Notion export, create or rename notes, export a
folder, or make a PDF without Pandoc.

## Third-party licenses

The package includes marked 18.4.4 under the MIT License. The licenses are in
`legal/`.
