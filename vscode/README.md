<p align="center">
  <img src="https://raw.githubusercontent.com/snooky234/scribedog/main/vscode/icon.png" alt="ScribeDog logo" width="128">
</p>

<h1 align="center">ScribeDog for VS Code</h1>

<p align="center"><b>A lightweight Markdown editor for reading, writing and handing specs to your coding agent.</b></p>

In spec driven and AI assisted development, Markdown has become the place where people and code meet. The spec, the plan and the design note are what the developer reads and what the agent works from. ScribeDog makes those files pleasant to read and edit right in VS Code, and sends any passage to GitHub Copilot, Claude Code or Codex with one shortcut. It does that and little else: no account, no AI of its own, no bells and whistles. The file stays plain Markdown.

<p align="center">
  <img src="https://raw.githubusercontent.com/snooky234/scribedog/main/docs/images/scribe-dog-vscode-code-agent.gif" alt="Three acceptance criteria of a spec are selected in ScribeDog, Ctrl+Shift+A sends them to Claude Code as a reference to lines 26 to 28 of the file, and an instruction is typed into Claude Code's chat" width="800">
</p>

## Hand a passage to your code agent

Select a few lines of a spec, press **Ctrl+Shift+A** and type what the agent should do with them. The agent gets the file and the exact line numbers, so it reads the passage in context instead of a pasted copy.

- **GitHub Copilot:** VS Code's chat opens with the lines attached.
- **Claude Code:** a reference such as `@docs/specs/retry.md#26-28` goes into the current session.
- **Codex:** the lines are added to the current chat.
- **Clipboard:** file, line numbers and text, ready for any other chat.

`scribedog.codeAgent` picks the agent. The default takes the first one that is installed. The line numbers are those of the Markdown file, also where ScribeDog would write a line differently.

## Read and write Markdown as a document

- **The ScribeDog editor:** tables, callouts, collapsible sections, Mermaid diagrams, task lists, emoji, drawings and images, find and replace and Zen mode. No raw `#` or `|` in sight.
- **The details panel** (Ctrl+Shift+D): the outline of the note, placemarks, word count and reading time, and the links to and from other notes of the workspace.
- **Links between notes** open in ScribeDog again, external links in the browser.
- **Images:** relative paths load from the workspace. Pasted or dropped images go into an `images/` folder.
- **Insert from the explorer:** right click a file, then **Insert into ScribeDog Note**. An image inside the workspace is referenced where it is, a note becomes a link.
- **Search in all files** hands over to VS Code's search view (Ctrl+Shift+F in the editor).

<p align="center">
  <img src="https://raw.githubusercontent.com/snooky234/scribedog/main/docs/images/scribe-dog-vscode-details.png" alt="A spec open in ScribeDog inside VS Code, with the details panel on the right showing the outline, a placemark on the rules table and the links to and from another note" width="800">
</p>

## Made for git

- **Saves through VS Code:** Ctrl+S, the dirty dot on the tab, `files.autoSave`, Hot Exit and the git gutter all work as usual. Typing lands in the document as small edits, so the diff shows only what you changed.
- **Opening a file changes nothing.** Line endings and the final newline follow the file.
- **Round trip status:** the status bar shows whether ScribeDog would write the file back exactly as it is ("Round trip lossless") or how many lines it would change. A click opens the diff. A note written in ScribeDog stays as it is. A file from elsewhere is normalized on the first edit, for example `*` bullets become `-` and `__bold__` becomes `**bold**`.

## Fits into VS Code

- **Theme:** the editor takes its colours from the active VS Code theme and follows it when you switch. `scribedog.theme` picks one of ScribeDog's own themes instead (`scribedog`, `sepia`, `fjord`, `fireside`, `midnight`).
- **Language:** VS Code's display language, or English when ScribeDog does not have it.

## How to open a file

ScribeDog does not replace VS Code's text editor. Open a Markdown file with right click, **Open With… → ScribeDog**, with the pencil icon at the top right of the text editor, or with **Open in ScribeDog** in the explorer. The icon at the top right goes back to the text.

To make ScribeDog the default for Markdown:

```json
"workbench.editorAssociations": { "*.md": "scribedog.markdownEditor" }
```

## Shortcuts

| Action | Key |
|---|---|
| Send to code agent | Ctrl+Shift+A |
| Details panel | Ctrl+Shift+D |
| Zen mode | Ctrl+Shift+Y |
| Find and replace | Ctrl+F |
| Search in all files (VS Code) | Ctrl+Shift+F |

Ctrl+Shift+A, Ctrl+Shift+D and Ctrl+Shift+Y only apply while a ScribeDog editor is active, everywhere else the keys keep their VS Code meaning. Change them under *Keyboard Shortcuts* (search for "ScribeDog").

The formatting shortcuts (bold, headings, lists and so on) belong to the editor. Change them in your `settings.json`:

```json
"scribedog.shortcuts": {
  "bold": "ctrl+alt+b",
  "heading1": "alt+1"
}
```

## Want the full ScribeDog?

The extension is the editor and nothing more, on purpose. The [ScribeDog app](https://github.com/snooky234/scribedog) is the same editor with a lot more around it, as a desktop app for Windows and Linux or as a self-hosted server you reach from any browser:

- **AI writing help with local models:** rewrite, extend, translate and proofread with Ollama, Jan.ai or LM Studio, or a cloud provider with your own key. Every change shows as a review before it touches the note.
- **An agent across all your notes:** it plans, creates and edits notes, and you review every change before it is applied, with checkpoints to go back.
- **A knowledge base:** ask questions and get answers from your own notes, with the sources it used.
- **Version history** with a side by side comparison, and a second note open as a reference beside the one you edit.
- **Reminders** on any paragraph, **voice input** that runs offline, and **import** of Word, PDF and HTML, with screenshots and scans turned into text.
- **Export** to PDF, Word, OpenDocument and HTML, and printing with page breaks.
- **Themes and fonts of your own** with the theme builder.
- **The Server Edition:** shared vaults for a household or a team, and the same editor on phones and tablets.

[Download ScribeDog](https://github.com/snooky234/scribedog/releases/latest) · [Documentation](https://github.com/snooky234/scribedog/blob/main/docs/README.md)

## Privacy

The extension sends nothing over the network. There is no telemetry and no AI connection of its own. A passage you send to a code agent goes to that agent's extension inside VS Code, and from there wherever that agent sends it.

## License

MIT. The extension bundles open source components, their licenses are listed in `THIRD_PARTY_LICENSES.md` inside the extension and [in the repository](https://github.com/snooky234/scribedog/blob/main/THIRD_PARTY_LICENSES.md).

Bugs and ideas: [GitHub issues](https://github.com/snooky234/scribedog/issues).
