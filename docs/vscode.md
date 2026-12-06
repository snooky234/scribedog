# ScribeDog in VS Code

[Documentation](README.md) / VS Code

The ScribeDog editor is also available as an extension for VS Code. It opens
`.md` files in the same WYSIWYG editor the app uses, with the toolbar, the
details panel, find and replace and Zen mode. The file stays plain Markdown,
and VS Code still does the saving, so git, auto-save and Hot Exit work as
usual.

The extension is the editor only. The AI features, the file tree, reminders,
version history, printing and export stay in the app.

## Installation

Install **ScribeDog** from the Extensions view in VS Code (publisher
`snooky234`), or from [Open VSX](https://open-vsx.org/) in editors that use
it, such as VSCodium.

Every [GitHub release](https://github.com/snooky234/scribedog/releases) also
has the extension attached as `scribedog-X.Y.Z.vsix`. To install that file,
open the Extensions view, click **…** at the top and pick **Install from
VSIX…**, or run:

```bash
code --install-extension scribedog-X.Y.Z.vsix
```

The extension has the same version number as the app. Each app release is
also an extension update, with exactly that release's editor.

## Opening a note

ScribeDog does not take over Markdown files on its own. VS Code's text editor
stays the default, and you choose when to use ScribeDog:

| Where | How |
|---|---|
| Explorer | Right click a `.md` file, **Open in ScribeDog** |
| Any `.md` file | Right click, **Open With… → ScribeDog** |
| Text editor | The pencil icon at the top right |
| ScribeDog editor | The icon at the top right goes back to the text |

To open every Markdown file in ScribeDog, add this to your settings:

```json
"workbench.editorAssociations": { "*.md": "scribedog.markdownEditor" }
```

## Toolbar

The toolbar sits above the note, its buttons in line with the start of the
page. It starts compact, as one row of the buttons used most:

| Group | Buttons |
|---|---|
| History | Undo, redo |
| Text | Bold, italic |
| Structure | Heading level, bullet list, numbered list, checklist |
| Code and links | Inline code, link |
| Insert | Table |
| View | Find and replace, details panel, Zen mode |

The others are behind **…** at the end of the row: strikethrough, underline,
highlight, indent and outdent, code block, quote, emoji, image, drawing,
callout and collapsible section. They open in a panel under the toolbar,
which closes with Esc or a click into the note.

To keep every button in view, click the pin at the end of that panel. The
toolbar then shows all of them in one row (two in a narrow tab), and **«** at
its end folds it back. The choice is remembered.

<img src="images/scribe-dog-vscode.png" alt="A design note from a project's docs folder open in the ScribeDog editor inside VS Code, with the full toolbar pinned above a callout, a Mermaid diagram, a table and a checklist" width="800">

## Saving

VS Code saves the note, not ScribeDog. Ctrl+S, the dot on the tab, the
`files.autoSave` setting and Hot Exit all work as with any other file. What
you type reaches VS Code's document in small edits, so the git gutter and the
diff show the lines you changed, not the whole file.

- **Opening a file changes nothing.** If you close it without typing, it stays
  byte for byte the same.
- **Line endings and the final newline** follow the file. A file with CRLF
  keeps CRLF.
- **Undo** inside the editor is ScribeDog's own, step by step. *Edit → Undo*
  from VS Code's menu also works, in larger steps.

## Round trip

ScribeDog writes back only the blocks you edit. Every other paragraph, list,
table and heading keeps the exact text it had in the file. A README written in
another style stays in that style, and the diff shows your change and nothing
else.

The block you edit is written in ScribeDog's form:

| In the file | ScribeDog writes |
|---|---|
| `Title` underlined with `===` | `# Title` |
| `*` bullets | `-` bullets |
| `1)` numbering | `1.` numbering |
| `__bold__`, `_italic_` | `**bold**`, `*italic*` |
| `\|---\|---\|` under a table header | `\| --- \| --- \|` |
| Code indented by four spaces | A fenced code block |

Change one word in a `*` list and that list comes back with `-` bullets. The
paragraphs, tables and other lists around it stay as they were. Reference
links (`[text][1]` with `[1]: https://...` further down) keep working: the
definitions stay in place, or move to the end of the file when the blocks
around them change.

The status bar shows how ScribeDog would write the open file back right now:

| Status | Meaning |
|---|---|
| **Round trip lossless** | Saving writes the file exactly as it is |
| **Round trip changes N lines** | N lines cannot be kept as they are and are written in ScribeDog's form on the first edit |

A click on it, or **ScribeDog: Show Round Trip Differences** in the command
palette, opens the diff between the file and what ScribeDog would write.

Lines that cannot be kept are rare. ScribeDog keeps a block's text only when
reading that text again gives exactly the same block. When it cannot be sure,
it writes the block in its own form, which is the safe choice.

> [!NOTE]
> Delete the paragraph between two lists and the two lists meet. ScribeDog
> writes both in its own form then, so they do not run together into one
> list the next time the file is opened.

## Changes, rendered

VS Code's diff shows Markdown as text. **ScribeDog: Show Changes Rendered**
shows the same change as two formatted pages side by side: the old version
on the left, the new one on the right.

<img src="images/scribe-dog-vscode-rendered-diff.png" alt="A changed design note opened from Source Control as a rendered diff: the committed version on the left with the old values in red, the working copy on the right with a new table row, a new diagram node and a new section in green, and a strip at the right edge marking where the changes lie" width="800">

| Mark | Meaning |
|---|---|
| Red block on the left | Removed, or changed |
| Green block on the right | Added, or changed |
| Stronger red or green inside a block | The words that differ |
| Hatched space with a coloured edge | The other side has blocks here that this one lacks |

As in VS Code's text diff, both sides are padded so that every passage
stands level with its counterpart, and scrolling one side scrolls the other.
Inside a list or a table only the start is lined up; a row or an item that
only one side has is marked with a thin line instead. The arrows at the top
jump from change to change. The strip at the right edge shows where the
changes lie in the whole note, red for the old side and green for the new
one, with the visible part as a slider: click or drag it to get there.

The view replaces the text diff it was opened from. To see the Markdown
source after all, for a change the rendered view does not show (spacing, a
`*` that became `-`), click **Show Text Diff** (the `<>` icon) at the top
right: the text diff of the same two versions takes its place again.

There are three ways to open it:

| From | Compares |
|---|---|
| The eye icon in the title bar of a text diff, or **ScribeDog** in the diff's editor menu at the top right | The two sides of that diff, for example a git change or a code agent's proposed edit |
| Right click on a file in **Source Control** | The same two versions as Git's own diff |
| The command palette or **…** in the ScribeDog editor | The open note against its last commit, unsaved edits included |

The view compares what you see, not the Markdown source. A bullet written
`*` instead of `-` or a reflowed paragraph is not a change. A word made bold,
a checked task or a new heading level is. A changed Mermaid diagram shows its
source with the changed lines marked, and the drawing below it; an unchanged
one shows only the drawing.

The view is read-only and follows edits to the open note while it is open.

## Images and links

Relative image paths load from the workspace, also with spaces or umlauts in
the file name. A pasted or dropped image is saved to an `images/` folder,
like in the app.

A link to another note opens it in ScribeDog. The details panel and the `[[`
suggestions know every note of the workspace, and they follow notes you
create, delete or rename.

### Inserting files from VS Code's explorer

Right click a file in the explorer and pick **Insert into ScribeDog Note**.
This also works with several files selected. They go to the cursor of the
ScribeDog note you used last.

- An **image inside the workspace** is linked where it is, not copied.
- An **image from outside the workspace** is copied into `images/`.
- A **note** becomes a link.

**ScribeDog: Insert Image…** in the command palette does the same with a file
picker.

> [!NOTE]
> Dragging files from VS Code's explorer into the editor does not work. VS
> Code does not pass those drags on to editors like this one. Use the right
> click entry instead. Files dragged in from your system's file manager work.

## Details panel

Ctrl+Shift+D, or the panel button in the toolbar, opens the details panel
beside the note:

- **Outline:** the headings of the note. A click jumps there, and the heading
  you are in is marked.
- **Placemarks:** spots you want to come back to. Right click a block's bar at
  the left edge or press Ctrl+Shift+B.
- **File info:** words, characters, reading time, and when the note was
  first and last edited.
- **Outgoing links and backlinks:** the notes this one links to, and the
  notes of the workspace that link to it.

<img src="images/scribe-dog-vscode-details.png" alt="A spec open in ScribeDog inside VS Code, with the details panel on the right showing the outline, a placemark on the rules table and the links to and from another note" width="800">

## Search

Ctrl+F opens ScribeDog's find and replace for the open note. Searching all
files goes to VS Code's own search view, since that one also covers notes you
have open with unsaved changes:

- **Search in VS Code** in the find panel hands over the search term, the
  replacement and the case and whole word options, limited to `*.md`.
- **Ctrl+Shift+F** in the editor does the same. With nothing typed into the
  find panel, it searches for the selected text.

## Keyboard shortcuts

| Action | Key |
|---|---|
| Find and replace | Ctrl+F |
| Search in all files (VS Code) | Ctrl+Shift+F |
| Details panel | Ctrl+Shift+D |
| Zen mode | Ctrl+Shift+Y |
| Send to code agent | Ctrl+Shift+A |

Ctrl+Shift+D, Ctrl+Shift+Y and Ctrl+Shift+A only apply while a ScribeDog editor is active.
Everywhere else they keep their VS Code meaning. To change them, open
*Keyboard Shortcuts* (Ctrl+K Ctrl+S) and search for "ScribeDog".

### Changing the editor's own shortcuts

The formatting shortcuts (bold, headings, lists and so on) are the same as in
the app. They belong to the editor, not to VS Code, so they do not show up in
VS Code's Keyboard Shortcuts. Change them in your `settings.json` instead,
with the setting `scribedog.shortcuts`: the action name, then the key
combination written like a VS Code keybinding.

```json
"scribedog.shortcuts": {
  "bold": "ctrl+alt+b",
  "heading1": "alt+1",
  "moveListItemUp": "ctrl+alt+up"
}
```

VS Code suggests the action names as you type. Every combination needs Ctrl,
Cmd or Alt, so it cannot swallow ordinary typing. Two actions may swap their
shortcuts. A shortcut you move somewhere else stops doing its old job, it
does not fall back to something else.

An entry that cannot apply (an unknown action, a misspelled combination, a
combination another action keeps, or one of the copy and paste shortcuts) is
ignored, and a message names how many. The output channel "ScribeDog" lists
each of them with the reason. Changes apply right away, without reloading.

Find and replace (Ctrl+F) and search in all files (Ctrl+Shift+F) are fixed.

## Sending a passage to a code agent

Select text in a note, right-click and choose **Send to code agent** (or
press Ctrl+Shift+A). The agent gets the file and the selected lines as context, and
you type your instruction in its chat, for example "turn this list into a
table" or "check these steps against the code". With nothing selected, the
line the cursor is on is sent.

<img src="images/scribe-dog-vscode-code-agent.gif" alt="Three acceptance criteria of a spec are selected in ScribeDog, Ctrl+Shift+A sends them to Claude Code as a reference to lines 26 to 28 of the file, and an instruction is typed into Claude Code's chat" width="800">

The setting **ScribeDog: Code Agent** (`scribedog.codeAgent`) picks the agent:

| Value | What happens |
|---|---|
| `auto` (default) | The first installed of GitHub Copilot, Claude Code and Codex, else the clipboard |
| `copilot` | VS Code's chat opens with the lines attached |
| `claude-code` | A reference such as `@docs/setup.md#12-18` goes into the current Claude Code session |
| `codex` | The lines are added to the current Codex chat |
| `clipboard` | File, line numbers and text are copied, ready to paste into any chat |

> [!NOTE]
> Claude Code and Codex read the file from disk, so a note with unsaved
> changes is saved first. For them the file opens as text for a moment, with
> the lines selected, because that is what they read the lines from.

The line numbers are those of the Markdown file, also where ScribeDog would
write a line differently. If an agent is not installed, or a new version no
longer offers the command ScribeDog uses, the passage goes to the clipboard
and a message says so.

## Zen mode

Zen mode from the toolbar or with Ctrl+Shift+Y also switches on VS Code's own
Zen mode, so the side bar, the panel and the tabs go away as well.

## Theme and language

By default the editor takes its colours from the active VS Code theme: page,
text and link colour come from the theme, so the editor looks like part of
VS Code with Dracula, Solarized or any other theme. Switching the VS Code
theme changes the editor right away.

The setting **ScribeDog: Theme** (`scribedog.theme`) picks something else:

| Value | Colours |
|---|---|
| `vscode` (default) | Taken from the active VS Code theme |
| `scribedog` | ScribeDog's own light or dark theme, light or dark like VS Code |
| `sepia`, `fjord`, `fireside`, `midnight` | One of ScribeDog's theme templates |

```json
"scribedog.theme": "sepia"
```

Callouts, highlights and the review colours keep ScribeDog's own colours in
every theme, so a warning stays yellow and a danger callout red. Custom themes
you made in the ScribeDog app are not available in the extension.

The editor's language is VS Code's display language, or English when
ScribeDog does not have that language.

## HTML in a note

A README often starts with HTML: a centred logo, badges, an image with a
width. The editor shows each section of HTML rendered, close to VS Code's
Markdown preview. The setting **ScribeDog: Render Html**
(`scribedog.renderHtml`) switches that off, and the HTML is then editable
text, as in the ScribeDog app by default:

```json
"scribedog.renderHtml": false
```

Click a rendered section to edit its source. The file keeps the HTML exactly
as written; scripts, embedded pages and `javascript:` links are never run.
Images from the workspace load like Markdown images, images with a web
address (shields.io badges, for example) are fetched from that server. HTML
in the middle of a sentence stays text. More in
[Writing: HTML in a note](writing.md#html-in-a-note).

## What is not included

| Not in the extension | Instead |
|---|---|
| AI features | The ScribeDog app |
| File tree, rename, move, delete | VS Code's explorer |
| Auto-save switch | VS Code's `files.autoSave` |
| Zoom control | VS Code's zoom (Ctrl+= and Ctrl+-) |
| Reminders, page breaks, printing, export | The ScribeDog app |

## Privacy

The extension collects nothing. There is no telemetry, and the AI features
are not part of it. The only time it goes online is to load an image a note
links from the web (`https://...`), as VS Code's own Markdown preview does. It reads and writes files only inside the
workspace folder of the note you opened.

## Licenses

The extension is MIT licensed, like ScribeDog. The licenses of the open
source components it bundles are in `THIRD_PARTY_LICENSES.md`, inside the
extension and in the root of the repository.
