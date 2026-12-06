<p align="center">
  <img src="https://raw.githubusercontent.com/snooky234/scribedog/main/vscode/icon.png" alt="ScribeDog logo" width="128">
</p>

<h1 align="center">ScribeDog for VS Code</h1>

<p align="center"><b>A lightweight Markdown editor for reading, writing and handing specs to your coding agent.</b></p>

In spec driven and AI assisted development, Markdown has become the place where people and code meet: the spec, the plan and the design note are what you read and what your coding agent works from. ScribeDog opens those files in VS Code as a formatted document with an outline beside it, so even a long spec reads like a document and not like a page of `#` and `|`. Select a few lines, press Ctrl+Shift+A, and they go to GitHub Copilot, Claude Code or Codex with the file and line numbers attached. No account and no AI of its own. The file stays plain Markdown.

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

## Find your way through long specs

Press **Ctrl+Shift+D** and the details panel opens beside the note. It stays there while you read and write.

- **Outline:** every heading of the note. A click jumps there, and the section you are in is marked, so you always know where you are in a spec of 30 sections.
- **Placemarks:** mark the spots you keep coming back to, such as open questions or the table you are working on (Ctrl+Shift+B), and jump back with one click.
- **Links and backlinks:** the notes this spec links to, and every note of the workspace that links to it.
- **File info:** words, reading time, and when the note was first and last edited.

<p align="center">
  <img src="https://raw.githubusercontent.com/snooky234/scribedog/main/docs/images/scribe-dog-vscode-details.png" alt="A spec open in ScribeDog inside VS Code, with the details panel on the right showing the outline, a placemark on the rules table and the links to and from another note" width="800">
</p>

## Read and write Markdown as a document

Tables, callouts, task lists, collapsible sections, Mermaid diagrams, images and drawings, find and replace and Zen mode. Links between notes open in ScribeDog again, and pasted images go into an `images/` folder. The editor takes its colours from your VS Code theme, or `scribedog.theme` picks one of ScribeDog's own.

The toolbar shows the buttons you need most often in one short row. Everything else, such as underline, highlight, code blocks, emoji, images, drawings and callouts, is under **…**. Pin it there if you want all buttons visible, like in the screenshot below.

<p align="center">
  <img src="https://raw.githubusercontent.com/snooky234/scribedog/main/docs/images/scribe-dog-vscode.png" alt="A design note from a project's docs folder open in the ScribeDog editor inside VS Code, with the full toolbar pinned above a callout, a Mermaid diagram, a table and a checklist" width="800">
</p>

## Made for git

VS Code still does the saving, so Ctrl+S, `files.autoSave`, Hot Exit and the git gutter work as usual, and the diff shows only the lines you changed. Opening a file changes nothing, and editing one paragraph of a README written in another style leaves the rest of it exactly as it was: ScribeDog writes back only the blocks you touched. The status bar shows whether ScribeDog would write the file back exactly as it is ("Round trip lossless") or how many lines it would change, and a click opens the diff.

To review a change the way it reads, click the eye icon in the title bar of any Markdown diff, or right click the file in Source Control: **Show Changes Rendered** puts the old and the new version side by side as formatted pages, with removed text in red and added text in green.

<p align="center">
  <img src="https://raw.githubusercontent.com/snooky234/scribedog/main/docs/images/scribe-dog-vscode-rendered-diff.png" alt="A changed design note opened from Source Control as a rendered diff: the committed version on the left with the old values in red, the working copy on the right with a new table row, a new diagram node and a new section in green, and a strip at the right edge marking where the changes lie" width="800">
</p>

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

The formatting shortcuts (bold, headings, lists and so on) can be changed with `scribedog.shortcuts` in your `settings.json`, see the [documentation](https://github.com/snooky234/scribedog/blob/main/docs/vscode.md#changing-the-editors-own-shortcuts).

## The ScribeDog app

The [ScribeDog app](https://github.com/snooky234/scribedog) is the same editor with a lot more around it, as a desktop app for Windows and Linux or as a self-hosted server you reach from any browser:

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

The extension collects nothing: no telemetry and no AI connection of its own. The only time it goes online is to load an image a note links from the web, as VS Code's own Markdown preview does. A passage you send to a code agent goes to that agent's extension inside VS Code, and from there wherever that agent sends it.

## License

MIT. The extension bundles open source components, their licenses are listed in `THIRD_PARTY_LICENSES.md` inside the extension and [in the repository](https://github.com/snooky234/scribedog/blob/main/THIRD_PARTY_LICENSES.md).

Bugs and ideas: [GitHub issues](https://github.com/snooky234/scribedog/issues).
