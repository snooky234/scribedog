# Changelog

All notable changes to ScribeDog are documented here. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/).

## [0.30.0] - 2027-01-01

### Highlights
- The chat now says below the input field that you are talking to an AI, and every assistant is instructed to say so when asked
- PDF, Word, ODT, HTML and EPUB exports of notes with AI text carry a machine-readable mark, with an optional visible notice

### Bug Fixes
- Support Mistral 5 reasoning models

## [0.29.2] - 2026-12-16

### Highlights
- Queue chat messages while a reply is still running. Each one can be edited, removed or answered right away
- Scroll up during a reply to start reading, the chat no longer pulls you back down
- Attached images go out with one message and open full size from the chat
- Fold the model's reasoning behind one line that opens on click, also while it plans

### Bug Fixes
- Only show chat status lines that are true, and report an unreachable local model right away
- Wrap long lines in code blocks in the chat

## [0.29.1] - 2026-12-12

### Bug Fixes
- Update ws and fastify for security fixes

## [0.29.0] - 2026-12-12

### Highlights
- Keep assistants in the vault so every device has them. The first time a vault is opened, it takes over this device's assistants, so nothing is lost
- Import and export assistants
- Say when a local model is still loading
- Show how much of the context window a chat fills
- Show generation speed and a copy button under messages

### Improvements
- Group settings by where they apply

### Bug Fixes
- Retry OCR without thinking override on template conflict

## [0.28.5] - 2026-12-10

### Highlights
- Limit an assistant's reach to the open note or a folder note's subtree
- Let the agent read a long note by section or line range

### Bug Fixes
- Shorten the assistant reset button so it fits on phones

## [0.28.4] - 2026-12-07

### Bug Fixes
- Open notes reliably in the VS Code extension when clicking through them quickly

## [0.28.3] - 2026-12-07

### Highlights
- Saving rewrites only the blocks you edited, the rest of the file keeps its original Markdown

### Bug Fixes
- Keep the outline jump highlight inside the page
- Align the overflow panel with the "..." button

## [0.28.2] - 2026-12-06

### Highlights
- Show changes to a note rendered, side by side, in VS Code
- Switch from the rendered diff back to the text diff
- Overview ruler and fuller colours in the rendered diff
- Compact toolbar in VS Code with the rarely used buttons behind "..."
- Set notes in the font and size of VS Code's Markdown preview

## [0.28.1] - 2026-12-05

### Highlights
- Show raw HTML in a note rendered, like on GitHub

### Bug Fixes
- Keep a note's final newline on save
- Leave Undo off in a note that was only opened
- Refuse writes to dot folders in the VS Code extension and draw the script nonce from crypto

## [0.28.0] - 2026-12-04

### Highlights
- The ScribeDog editor as a VS Code extension
- Send a passage to a code agent (GitHub Copilot, Claude Code or Codex) from the VS Code extension
- Take the editor's colours from the VS Code theme
- Rebind the editor's shortcuts in VS Code's settings.json

### Bug Fixes
- Put Mermaid edge labels on the page colour
- Keep the link around an image and a row of images on save
- Keep the escape at the start of a line after a break
- Break lines in the export where the editor does
- Read [!CAUTION] as a danger callout
- Keep a callout's marker and write GitHub's alert names
- Keep a plain line break inside a paragraph
- Keep a tight checklist tight on save

## [0.27.3] - 2026-12-03

### Highlights
- Collapse list items that have nested content
- Fold the section under a heading
- Let a single table override the table width

### Improvements
- Drop the refresh button from the details panel

### Bug Fixes
- Keep a heading that starts a list item
- Keep a note's view state when it or its folder moves

## [0.27.2] - 2026-11-29

### Highlights
- Give an assistant read-only access: it can still read your notes but is offered no tools that propose, write, rename, delete or set reminders
- Reopen a note where you left it, also after a restart

## [0.27.1] - 2026-11-23

### Bug Fixes
- When a document does not fit into the model's context window, the chat and the AI actions now say so and suggest raising the context length or splitting the note, instead of showing the raw server error
- The sidebar action row can be swiped again on touch devices

## [0.27.0] - 2026-11-23

> **Breaking (server edition on a home network):** HTTPS no longer uses Caddy's own certificate authority, and `SCRIBEDOG_TLS=internal` is gone. Until you switch, `docker compose up` stops with a message. Update `docker-compose.yml` and `caddy/Caddyfile` as well (or `git pull`), not just the image, then follow [Upgrading the certificate](server/docs/upgrading-certificates.md): create the certificate, install the new CA on every device and remove the old "Caddy Local Authority" one. Installations using Let's Encrypt are not affected.

### Highlights
- Give each installation its own certificate authority: its key is deleted right after it signs the server certificate, so the CA you install on your devices cannot vouch for any other site (server edition)
- Remind you two months before the server certificate runs out, with a link to the renewal steps (server edition)

### Bug Fixes
- Show files that changed on the server while the live update connection was being set up, instead of only after the next change (server edition)

## [0.26.2] - 2026-11-21

### Highlights
- Keep the AI settings on the server, so every browser and device starts with the same ones (server edition)

## [0.26.1] - 2026-11-21

### Highlights
- Set the browser tab's title and icon yourself (server edition)

### Bug Fixes
- Keep the Markdown when copying a selection that contains a code block
- Show a placemark on a second right-click instead of removing it
- Show the placemark undo notice inverted at the bottom centre

## [0.26.0] - 2026-11-19

### Highlights
- Placemarks to find your way back in a note
- Run the server on one Windows PC without Docker (server edition)

### Bug Fixes
- Place the cursor with a right-click in code blocks, also inside links, instead of opening the browser's menu

## [0.25.0] - 2026-11-18

### Highlights
- Add a block numbers gutter to the editor
- Open a note as a read-only reference beside the editor
- Allow a folder's note as a reference
- Turn folder notes on by default for new installations
- Link the release notes next to the app version in the settings
- Give every document its own address in the browser (server edition)

### Bug Fixes
- Brighten the text marker and its text in dark mode
- Keep manuscript dialog actions visible while the body scrolls
- Show icon font glyphs in the outline and the panel font

## [0.24.1] - 2026-11-17

### Bug Fixes
- Allow accent colour on shipped themes
- Keep the draw-on-image dialog centred for tall images

## [0.24.0] - 2026-11-17

### Highlights
- Draw on images and keep the marks editable
- Expandable sections saved as HTML details
- Scale images to preset sizes from a bar or menu
- Name the open note in the browser tab title (web)
- Create notes and folders at the top level from the menu
- Colour links from the accent, custom link colour
- Convert a note into a folder note from the context menu
- Plain-http setup for one machine via a .env line (server)

### Improvements
- Drop AI insert from the right-click on an empty selection

### Bug Fixes
- Place images and the caret below an image in a list item
- Put an image in an empty list item on its line
- Toggle every selected task item with Ctrl+Shift+,

## [0.23.2] - 2026-11-08

### Highlights
- Set the icon size of an imported icon font (gear button on the font card in
  Settings > Fonts), for fonts whose icons look small next to the text
- Open the icon picker on the icon font used last

## [0.23.1] - 2026-11-07

### Highlights
- Paste the clipboard as Markdown with Ctrl+Alt+V, even text copied out of a
  code block in the browser, which Ctrl+V keeps as a code block

## [0.23.0] - 2026-11-04

### Highlights
- Syntax highlighting for 33 languages in code blocks, including PowerShell,
  INI/TOML, Dockerfile, Nginx, C/C++ and Kotlin. Common fence spellings such
  as sh, ps1 or toml resolve to their picker entry.
- Code blocks without a language are highlighted by a guess, and the badge
  says so. The fence stays bare until you pick a language.
- Import your own TTF and WOFF fonts into the vault (Settings, Fonts). They
  work in the editor, print and every export, and the PDF embeds the font
  files. WOFF2, variable fonts, collections and CFF outlines are refused.
- Fonts with icons (Nerd Fonts and the like) are recognised, and their icons
  show up in documents set in any other font.
- Pick icons of imported icon fonts from a new Icons tab in the emoji popover,
  with Ctrl+Shift+M to open it at the cursor or for the selected file or
  folder. Files and folders can use such an icon.

### Bug Fixes
- Toggling a code block keeps the scroll position instead of jumping.

## [0.22.1] - 2026-10-24

### Highlights
- Let the agent set, change and list reminders
- List the reminders of every vault in the bell

## [0.22.0] - 2026-10-22

### Highlights
- Reminders on paragraphs, headings, list and checklist items. A bell marks
  the line, a dialog sets, snoozes or removes the reminder, and the sidebar
  lists every reminder in the vault. The reminder is stored in the note
  itself, so it moves with its text. Due reminders show a system
  notification while the app runs, and ones missed while it was closed are
  announced once when the vault opens.
- Snooze a due reminder by an hour or until its own time tomorrow. On phones
  and tablets the sidebar button shows a pulsing dot while something is due.

### Bug Fixes
- The desktop app now reaches Ollama, Jan.ai or LM Studio on another computer
  by IP address. Before, the address passed the settings check but was then
  refused with "url not allowed on the configured scope".
- Code blocks stay inside list items (#79).
- Moving a block with Alt+Shift+Arrow no longer makes the view jump, and
  ArrowDown at the end of a code block in a list moves to the next item
  instead of adding an empty line.
- The AI settings stay inside the dialog on narrow screens.

## [0.21.1] - 2026-10-12

### Highlights
- Use Ollama, Jan.ai or LM Studio on another computer in your network by
  entering its address as the API URL. The browser edition reaches it through
  the server once the address is allowed in `SCRIBEDOG_LLM_ALLOWED_HOSTS`.
- Local model servers can have an API key too, in the AI settings and in the
  knowledge base connection.

## [0.21.0] - 2026-10-11

### Highlights
- Move images with a long press on touch screens: hold an image to lift it,
  drag it to a new spot with an insertion line showing where it lands, and
  let go. The note scrolls near its edges and the move is one undo step. A
  quick swipe over an image still scrolls.
- Take a photo from the image button on touch screens in the browser. It now
  asks whether to choose a file or use the camera. The desktop app still opens
  the file dialog directly.
- The browser edition reopens the last shared vault on start

## [0.20.0] - 2026-10-10

### Highlights
- Draw right in your note: a new toolbar button opens a drawing surface for
  the mouse, a finger or a pen, with a pen and a stroke eraser, four line
  widths, a colour palette, and undo and redo. The sketch is saved as an SVG
  image in your vault and inserted like any other image. Double-click it to
  edit it again.
- A new setting shows the first table row like any other row instead of as a
  header

## [0.19.2] - 2026-10-06

### Highlights
- Set the open note's highlight in your theme: name, background and marker
  bar are new advanced colours, separately for the file tree and the "In
  progress" list, and background and marker can be made transparent. Unset,
  they follow the theme's accent exactly as before, so no existing theme
  changes.
- A clearer page line, drawn the same everywhere up to the page edge

### Bug Fixes
- Fix a hook-order problem in three dialogs that close on a click outside

## [0.19.1] - 2026-10-04

### Bug Fixes
- Make the default assistant's locked fields read as locked
- Stop dialogs closing when a selection ends on the backdrop
- Tighten rule spacing and clicks in the page margin
- Stop the caret appearing in non-editable chrome
- Fix spacing and stray caret in the empty document panel

## [0.19.0] - 2026-10-04

### Highlights
- Shared vaults for multi-instance server setups: give everyone their own
  vault and password, then share a vault with the people you pick. Only the
  members see it, and everyone keeps their own sort order, chat history and
  version history inside it.
- Open shared vaults from the desktop app, listed under the server they
  belong to
- Merge concurrent edits on save instead of overwriting: when two people save
  the same note, only genuinely conflicting lines are handed back for a
  decision
- See who else has the same note open right now, marked in the file tree and
  next to the save button. It is a hint, nothing is locked.

### Improvements
- Manage folders, servers and shared vaults in one place: the vault menu's
  "Manage vaults…" replaces the Server page in the settings, and now also
  closes a folder you no longer want in the list (the files stay where they
  are)
- Rename a server, review its signed-in devices and disconnect it from that
  same dialog

## [0.18.2] - 2026-09-30

### Highlights
- Zoom the note's text with Ctrl + mouse wheel
- Pull the page narrower at its edges and dock it back

### Bug Fixes
- Keep hint banners inside list items and allow inserting them there
- Show space between paragraphs
- Wrap words longer than the line instead of cutting them off in print
- Derive the dark-mode highlight of custom themes from the new colour
- Frame the selection and keep unsaved dots and pins in one column in the file tree
- Break lists between sub-points instead of moving them to the next page whole in PDF export
- Cancel the print preview on window close instead of closing the app afterwards

## [0.18.1] - 2026-09-29

### Highlights
- Take auto-save versions when the note is left

### Improvements
- Load the emoji picker data on idle instead of at startup
- Make the dark-mode text highlight more transparent

### Bug Fixes
- Show page lines for freshly typed paragraphs
- Unpin an entry out of "In progress" and bring back the cross
- Keep menus open while scrolling inside them on touch
- Hide portalled mobile sheets in the print preview
- Copy lists as plain text without blank lines between items, keep list markers when copying items of one list as markdown
- Drop the leftover tint on a row opened by double-click
- Remove an emptied checkbox without leaving a gap in the list
- Separate the cursor from the open note in the file tree

## [0.18.0] - 2026-09-28

### Highlights
- Add configurable page size/margins with page break lines in the editor
- Open notes on double-click and pin from the row
- Show pins in the tree and ring the open note where focus is
- Attach images to the chat and show them to vision models
- Repair broken Mermaid diagrams before they reach the document

### Bug Fixes
- Apply grid column clamp at all viewport widths
- Link a folder's note when it is dropped into the editor
- Stop escaping `<` and `>` into entities when saving a note

## [0.17.0] - 2026-09-26

### Highlights
- Tablet layout for touch screens up to 1400px
- Switch to hide the AI features
- Reorder table rows and columns by keyboard and drag grips
- Bullet, numbered and checklists inside table cells
- Size table columns to their content
- Chat-only switch that takes every tool away
- Render Mermaid diagrams in code blocks, exports and agent edits
- Drag & drop reorder the working set list
- Move a selected image with Ctrl+Shift+Up/Down

### Improvements
- Render inline code as a grey pill without backticks

### Bug Fixes
- Make the theme builder dialog usable on phones
- Keep the list item when deleting an empty line inside it
- Mark folder notes with a folder icon in the working set
- Stop StarterKit's link extension from opening note links in a new tab
- Keep cut images until pasted and fix their paths on paste
- Delete the images of a folder's notes when the folder is deleted
- Clear the tree selection when the tree unmounts
- Drop deleted vaults from the recent vault list
- Reconcile empty folders on refresh and guard write targets against the vault
- Overlay the chat panel instead of resizing the grid in Zen mode

## [0.16.0] - 2026-09-22

### Highlights
- Add theme builder for custom themes, added four new built-in themes: Sepia, Fjord, Fireside, and Midnight
- Support Pandoc's {.unlisted} heading attribute
- Add touch buttons to insert a line above/below an image

### Bug Fixes
- Keep h4-h6 at body size in editor, export, and print

## [0.15.1] - 2026-09-22

### Bug Fixes
- The emoji picker showed a bare grid with no search and no categories in the installed app, and inline styles were refused elsewhere in the editor. Tauri adds a nonce to the app's content security policy, and a nonce makes the browser ignore the "unsafe-inline" that lets a stylesheet be applied from script. Only the desktop builds were affected; the browser edition never sees that policy

## [0.15.0] - 2026-09-22

### Highlights
- Tables in the editor: insert, edit, add and remove rows and columns, with a guard that stops content the Markdown export cannot represent from being silently lost
- Icons for files and folders: pick an emoji from a row's context menu, or click an icon in the path above a note. Icons are stored in the vault (`.scribedog/icons.json`), not in the notes, so setting one is not an edit: no unsaved changes, no new version, nothing in an export or a diff. They travel with the folder and follow a file when it is renamed or moved inside ScribeDog
- Open a folder in the system file manager from its context menu in the tree

### Improvements
- New files and folders are named in the file tree now, next to the siblings whose names they have to differ from, instead of in the path above the editor. On a phone the file list stays open, so creating several notes in a row no longer means reopening it every time. A new folder opens its folder note once the name is confirmed, so Escape leaves it as "New folder" instead of pulling you into a document
- The path above a note scrolls instead of being cut off. Truncating could only ever show one end of it, and the folders it hid are what says where a note lives; on a phone renaming has moved to the file tree with it

### Bug Fixes
- Image selection and stray blank lines in the editor
- The banner that pauses saving when a note cannot be written as Markdown showed no text

## [0.14.1] - 2026-09-21

### Bug Fixes
- Closing the window with the title bar button works again. 0.14.0 intercepted the close request to write the hot-exit drafts first, but lacked the permission to close the window afterwards, so the app could only be ended from the task manager

## [0.14.0] - 2026-09-21

### Highlights
- Hot exit: unsaved edits survive a restart. Dirty notes are kept as drafts in `.scribedog/drafts/` (in the browser edition: in local storage) and come back exactly as left when the vault is opened again; switching notes, opening another vault and closing the window no longer ask about unsaved edits
- "In progress" list above the file tree: pin notes (double-click, Enter, context menu) or, with a setting, let edited notes join automatically; close entries with the cross, middle-click or the new remappable Ctrl+W; the list is stored per vault and restored on open
- Save-time conflict check: a manual save over a file changed outside the app stops and asks (overwrite or cancel), and the disk version goes into the history first; an auto-save never overwrites, it leaves the note dirty until the next manual save
- URLs inside code blocks are clickable

### Bug Fixes
- Keep the toolbar in view after a large paste
- Undo/redo from a touch screen no longer raises the on-screen keyboard when the editor wasn't focused

## [0.13.1] - 2026-09-20

### Bug Fixes
- Stop code block controls from covering the first line: the copy and language buttons now sit as two small badges on the block's top edge and only show while the caret is inside the block

## [0.13.0] - 2026-09-20

### Highlights
- Highlight text with a marker (`==text==`): toolbar button, Ctrl+Shift+H, or a marker mode for the pointer; the highlight goes into every export
- Auto-save (off by default): saves the note after a pause in typing and on the way out of a note
- Paste Markdown: pasted plain text with Markdown markers becomes headings, lists, tables and bold right away; Ctrl+Shift+V pastes the raw text
- Check spelling and grammar of the whole document without selecting text first (Ctrl+Shift+X)
- Zen mode text zoom: pinch on touch screens, Ctrl+wheel on the desktop, remembered separately from the document font size

### Improvements
- Show the note title as a breadcrumb; with folder notes on, each crumb opens that folder's note
- File tree: hide the .md extension, drop the file icons, add "New folder" to the context menu
- Heading numbering: choose whether numbers show everywhere or only in the outline, and whether the `{-}` marker is always visible or only in the heading being edited (#47)
- Add undo and redo buttons to the toolbar
- Phone layout: group the AI actions into one menu and move the AI quick settings into Settings
- Swipe from the left edge to open the file list on phones, swipe back to close it
- Download the server certificate from Settings, Account in the browser, with a short explanation and a link to the install guide
- Slightly lighter default text in the dark theme
- Grammar check now tolerates the loose JSON of small local models (prose around the array, fences mid-sentence, list-shaped answers)
- AI error messages can be dismissed with an X
- Disable page pinch zoom on phones and tablets; the layout is built for the width it has

### Bug Fixes
- Fix code blocks hanging the tab on Android
- Fix the on-screen keyboard opening on Android when ticking a checkbox or tapping an image
- Fix extra spacing below indented checkboxes that sometimes remained after removing them
- Fix Ctrl+Shift+Up/Down not moving a list item past a blockquote, image or paragraph next to the list

## [0.12.2] - 2026-09-19

### Bug Fixes
- Fix the app failing to load a note (and then failing to start at all) once it contains an image whose file name is purely numeric, such as photos from a phone camera

## [0.12.1] - 2026-09-19

### Highlights
- Add image picker on mobile/web and rework phone toolbar
- Serve the CA certificate over HTTPS for direct download

### Improvements
- Make docker-compose.yml's data dir fallback generic
- Rename person slots and make base paths env-driven

### Bug Fixes
- Keep context menu closed on Android double-tap selection

## [0.12.0] - 2026-09-18

### Highlights
- Add ScribeDog Server Edition: run ScribeDog as a self-hosted web app with a full file API, live updates, and a PUID/PGID Docker entrypoint
- Open a vault on a ScribeDog server directly from the desktop app, next to local folders
- Let a remote vault download notes and folders directly
- Enable folder notes
- Add automatic heading numbering

### Improvements
- Restructure the settings dialog into grouped settings pages
- Add a duplicate-file action to the file tree context menu
- Add a selection context menu with copy variants / copy a selection as Markdown or bare text on touch
- Add a paper-white surface option for dark theme

### Bug Fixes
- Fix outline active-heading detection at the scroll limit
- Scale default text opacity per theme
- Keep inline marks when only part of a block is serialized
- Pick a certificate for browsers that open the site by IP
- Keep a note ending in a code block clean on open

## [0.11.0] - 2026-09-12

### Highlights
- Add a live outline to the details panel: jump to any heading with a click or the keyboard, tracks the section you're in as you type or scroll

## [0.10.1] - 2026-09-11

### Bug Fixes
- Report skipped plan steps instead of always marking them done

## [0.10.0] - 2026-09-02

### Highlights
- Add a portable Windows build (ScribeDog_X.Y.Z_portable.zip) alongside the installer: no installation, no admin rights, no registry entries or Start Menu shortcuts.

## [0.9.1] - 2026-08-25

### Bug Fixes
- Fix AI chat failing with Ollama after a tool was used ("Value looks like object, but can't find closing '}' symbol")

## [0.9.0] - 2026-08-05

### Highlights
- Add a vault-wide chat agent with staged changes, checkpoints, and file tools (read, write, edit, rename, delete, search) across the whole vault, not just the open document

## [0.8.3] - 2026-07-30

### Bug Fixes
- Fix local AI connections (Ollama, Jan.ai, LM Studio) returning 403 in the installed app, while working fine in development

## [0.8.2] - 2026-07-30

### Highlights
- Enable find/replace without an open file, with cumulative folder match badges when searching across the vault
- Default the file tree to Manual sort order, so drag & drop works right away — the starting order is the familiar folders-first alphabetical one

### Improvements
- Add spacing to the shortcuts-settings dialog

### Bug Fixes
- Normalize pasted slices with stray hard breaks

## [0.8.1] - 2026-07-29

### Highlights
- Add fuzzy/approximate text matching with punctuation tolerance
- Add theme boot and enhance import/drag-drop UX
- Add retrieval-augmented generation with indexing

### Improvements
- Consolidate shortcuts into settings dialog

## [0.8.0] - 2026-07-28

### Highlights
- RAG: retrieval-augmented generation with document indexing and search
- RAG: knowledge base folder controls and file attachments
- Chat: handle links in AI-generated answers

## [0.7.1] - 2026-07-27

### Highlights
- Add details panel showing document stats (word count, reading time), links, and backlinks
- Improve PDF export quality with manuscript rendering and expanded font support

## [0.7.0] - 2026-07-26

### Highlights
- Add AI chat panel with agent tools and context management
- Add request timeout and running indicator for active session
- Add document versioning with diff preview and restore
- Add document links, navigation history, and customizable shortcuts

## [0.6.0] - 2026-07-23

### Highlights
- Add zen mode for distraction-free writing

## [0.5.4] - 2026-07-23

### Highlights
- Add code language picker for syntax highlighting

### Bug Fixes
- Write grammar-check explanations in the app UI language
- Honor the image display width in PDF, DOCX and ODT export
- Stop moving a file from deleting its images
- Never rewrite image paths that point outside the vault
- Persist rewritten image paths when moving an opened file

## [0.5.3] - 2026-07-22

### Bug Fixes
- Voice transcription is roughly 4x faster — whisper.cpp was being built
  without optimizations in release binaries

## [0.5.2] - 2026-07-20

### Improvements
- AI thinking mode is now disabled by default

## [0.5.1] - 2026-07-19

Improve voice transcription performance and language handling.

## [0.5.0] - 2026-07-19

### Highlights
- Add voice input with model download and streaming transcription
- Add custom assistants management with templates and settings
- Add zoom control, find/replace panel, and improved UI toggles

## [0.4.1] - 2026-07-19

### Highlights
- Add document printing with print-optimized styling
- Add file selection and batch delete/export operations

## [0.4.0] - 2026-07-18

### Highlights
- Add document import for PDF, DOCX, HTML with image extraction
- Add export to PDF, DOCX, ODT, HTML with emoji and sans-serif styling

## [0.3.0] - 2026-07-14

### Highlights
- Add AI-powered spelling and grammar check
- Add support for 10 languages: English, German, Spanish, French, Italian, Japanese, Portuguese, Russian, Ukrainian, and Chinese

## [0.2.0] - 2026-07-13

### Highlights
- Add AI diff review interface for before-accept workflow
- Add drag-and-drop file organization with vault metadata

## [0.1.0] - 2026-07-12

### Highlights
- Initial release of ScribeDog
