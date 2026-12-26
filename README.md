# Import and export

Copy a note as a complete HTML document, export it to HTML, PDF, or Word with
Pandoc, clean up a page that Notion exported, and copy a CSV file as a Markdown
table.

This is an optional [Denote](https://github.com/denote-io/denote) plugin. Its
user guide is [guide.md](guide.md); Denote shows the same guide in
**Settings → Plugins**.

## Install

The plugin is not in Denote's built-in catalog yet. Until it is, build the
archive and load it in Denote Development as described under
[Development](#development).

Once listed, enable **Import and export** from **Settings → Plugins** in Denote.
Denote downloads the release archive pinned in its catalog, verifies its size
and SHA-256 digest, and only then loads the plugin in an isolated worker.

The export commands need [Pandoc](https://pandoc.org) at one of the paths in
`plugin.json`, and a PDF engine for PDF. The other commands need nothing else.

## Development

Use the Node.js version in `.node-version`.

```bash
npm ci
npm run typecheck
npm test
npm run check     # manifest, guide, and import boundaries
npm run package   # build, verify, and write .plugin-artifacts/denote.import-export-<version>.tgz
```

`npm run dev` rebuilds `.plugin-dev/denote.import-export.tgz` on every change.
Load it in Denote Development from **Settings → Plugins → Load local plugin
archive**. Disable the local plugin before loading rebuilt bytes with the same
ID.

The build uses the [Denote plugin SDK](https://github.com/denote-io/denote-plugin-sdk)
and its `denote-plugin` command. The pinned Vite and Rolldown versions keep
archive bytes stable. The plugin bundles one runtime dependency besides the
SDK: [marked](https://github.com/markedjs/marked), which turns Markdown into
HTML for the copy command.

The tests do not need Pandoc, except `tests/realPandoc.test.ts`, which runs only
when `PANDOC` names an executable, as in CI. They run the export commands against a fake
process runner that answers like the Denote host.

## How it works

`src/index.ts` exports the plugin and `src/plugin.ts` wires it to the host. The
rest is pure and tested on its own:

- `src/html.ts` renders a note as one HTML document with marked. Its renderer
  escapes raw HTML and every text itself, leaves comments out, and keeps a link
  or image target only when it is relative or uses an allowed scheme.
- `src/frontmatter.ts` finds the frontmatter of a note and reads its top-level
  keys as display text.
- `src/pandoc.ts` plans the Pandoc arguments, runs Pandoc from the first
  declared executable that starts, and explains a failed run.
- `src/notion.ts` cleans up a Notion export line by line and repeats its passes
  until nothing changes, which makes a second run a no-op.
- `src/markdown.ts` finds fenced code and masks code spans, so the cleanup
  leaves code alone.
- `src/csv.ts` parses RFC 4180 CSV and writes a GFM table.
- `src/settings.ts` reads the settings.
- `src/currentNote.ts` tracks the files that were opened or edited last.

A plugin gets no event for the focused tab. The current note is the open
Markdown note with the most recent `opened`, `changed`, or `saved` event, and
the open CSV file is found the same way.

Pandoc runs through the `process` permission:

- Denote runs a plugin process in the root of the active project, or in the
  vault root without one. The plugin knows the note by its vault path, so it
  reads the project root from `project-context` and rewrites the note and
  output paths to start with `./` or `../` from that folder.
- The arguments are `<note> --from gfm --standalone --metadata title=<title>
  --output <note>.<ending>`. When the first heading is the title, `title` is
  empty and `pagetitle` names the page, so Pandoc does not print it twice. PDF and Word add `--resource-path` for the working
  folder and the folder of the note, because Denote resolves images from the
  note while Pandoc resolves them from the working folder. PDF adds
  `--pdf-engine` when the setting names one.
- A plugin is not told its platform. The plugin tries the executables that the
  manifest declares, one platform's list after the other. A missing file moves
  on to the next path. A path that Denote refuses belongs to another platform,
  so the rest of that list is skipped. The path that started is tried first
  from then on.
- `process.run` passes no environment, so Pandoc looks for the PDF engine on
  the `PATH` of Denote. When Pandoc exits with code 47, engine not found, the
  plugin runs it again with the full path of the engine in the folder of
  Pandoc and, for the LaTeX engines, in `/Library/TeX/texbin`.

Only the Notion cleanup writes. It writes inside its command, to the current
note, with the version of the read in the same command. Activation only
registers commands and the sidebar view.

The sidebar view is plain text. Registering it again under the same ID replaces
it in place, so the view stays selected while it updates.

## Not yet possible

These parts of the idea need host capabilities that plugin API 1 does not have:

- **Import a whole Notion export.** A plugin cannot unpack an archive, create
  notes, or rename files, so it cannot remove the IDs from file names or fix
  link targets. It needs capabilities to read binary files, to create a file at
  a path, and to rename a file.
- **Make a PDF without Pandoc.** Plugins write text into existing files only
  and have no print surface. It needs a capability to write binary files or a
  host command that prints a document.
- **Export a folder.** There is no directory listing. It needs a capability to
  list the files of a vault folder.
- **Embed local images in the copied HTML.** Reads return text only. It needs
  a capability to read binary files.
- **Find the PDF engine like a shell does.** `process.run` takes no
  environment. It needs a way to pass a `PATH`, or to declare helper
  executables that Denote resolves.
- **Export more than 1 MiB on macOS and Linux.** Denote limits each file that
  a plugin process writes to 1 MiB, and stops the process after 30 seconds. A
  large PDF needs a higher limit for the declared output.
- **Know the focused note.** Note events have no focus kind, so the plugin uses
  the note that was opened or edited last.

## Release

Published versions are immutable. To release a change:

1. Bump `version` in both `plugin.json` and `package.json`.
2. Merge to `main` with CI passing.
3. Run the **Release** workflow. It builds, verifies, and publishes
   `denote.import-export-<version>.tgz` as the `v<version>` release asset.
4. Add or update the plugin's entry in Denote's catalog to the new release so
   the application offers it.

## License

[MIT](LICENSE). The bundled marked package uses the MIT License, see
[legal](legal/THIRD_PARTY_NOTICES.md).
