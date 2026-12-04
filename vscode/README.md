# ScribeDog for VS Code

The WYSIWYG Markdown editor of [ScribeDog](https://github.com/snooky234/scribedog) as an editor for `.md` files in VS Code. You write in formatted text, the file stays plain Markdown.

## What it does

- **The full ScribeDog editor:** toolbar, tables, callouts, collapsible sections, Mermaid diagrams, emoji, drawings and images, find and replace, the details panel (outline, links, file info) and Zen mode.
- **Saves through VS Code:** Ctrl+S, the dirty dot on the tab, `files.autoSave`, Hot Exit and the git gutter all work as usual. Typing lands in the document as small edits, so the diff shows only what you changed.
- **Opening a file changes nothing.** Line endings and the final newline follow the file.
- **Links between notes** open in ScribeDog again, external links in the browser.
- **Images:** relative paths load from the workspace. Pasted or dropped images go into an `images/` folder.
- **Insert from the explorer:** right click a file, then **Insert into ScribeDog Note**. An image inside the workspace is referenced where it is, a note becomes a link.
- **Search in all files** hands over to VS Code's search view (Ctrl+Shift+F in the editor).
- **Theme and language** follow VS Code.

## How to open a file

ScribeDog does not replace VS Code's text editor. Open a Markdown file with right click, **Open With… → ScribeDog**, with the pencil icon at the top right of the text editor, or with **Open in ScribeDog** in the explorer. The icon at the top right goes back to the text.

To make ScribeDog the default for Markdown:

```json
"workbench.editorAssociations": { "*.md": "scribedog.markdownEditor" }
```

## Shortcuts

| Action | Key |
|---|---|
| Details panel | Ctrl+Shift+D |
| Zen mode | Ctrl+Shift+Y |
| Find and replace | Ctrl+F |
| Search in all files (VS Code) | Ctrl+Shift+F |

The first two only apply while a ScribeDog editor is active, everywhere else the keys keep their VS Code meaning. You can change them under *Keyboard Shortcuts* (search for "ScribeDog").

## Round trip

The status bar shows whether ScribeDog would write the file back exactly as it is ("Round trip lossless") or how many lines it would change. A click opens the diff. A note written in ScribeDog stays as it is. A file from elsewhere is normalized on the first edit, for example `*` bullets become `-` and `__bold__` becomes `**bold**`.

## What is not included

The AI features, the file tree, reminders, page breaks, printing, export and the zoom control belong to the ScribeDog app. VS Code's own explorer, `files.autoSave` and zoom take their place. Dragging files from VS Code's explorer into the editor does not work, because VS Code does not pass those drags on to an editor like this one. Use the right click entry instead.

## Privacy

The extension sends nothing over the network. There is no telemetry and no AI connection.

## License

MIT. The extension bundles open source components, their licenses are listed in `THIRD_PARTY_LICENSES.md` inside the extension and [in the repository](https://github.com/snooky234/scribedog/blob/main/THIRD_PARTY_LICENSES.md).

Bugs and ideas: [GitHub issues](https://github.com/snooky234/scribedog/issues).
