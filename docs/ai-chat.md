# AI chat

[Documentation](README.md) / AI chat

The chat is a side panel next to your note. It is more than a question box:
it can read your note, propose edits, and work across your whole vault. Every
change is reviewed by you first.

<img src="images/scribe-dog-ai-chat.png" alt="ScribeDog agentic AI chat panel" width="700">

Open it with `Ctrl+Shift+A` or the toolbar button. The panel is resizable and
keeps its own session history, separate from the quick
[select and rewrite](ai-writing.md) flow.

> **Model size matters.** The chat relies on the model calling tools
> correctly. Local models from about 9B parameters upward (for example
> Qwen 3.5 9B or Gemma 4 12B) and the supported cloud models handle it well.
> Smaller models tend to call tools wrongly or not at all. For those, use
> select and rewrite with `Ctrl+E`. See [Which model size?](ai-setup.md#which-model-size).

## What the agent can do

It decides itself what a request needs. You do not spell out every step. It
can:

- read your document or the current selection
- insert text at the cursor
- replace a specific passage
- resize an embedded image
- look at an image from your note, if the model supports vision
- set, change and list [reminders](#reminders)

The chat supports several sessions, renders the replies as Markdown, and has a
request timeout so a stalled call never hangs the panel.

While you wait, a status line says what is actually going on: that the chat is
waiting for the model, that a local model is still loading, or which step the
agent is on. After ten seconds without an answer it also counts the seconds. If
nothing answers at the address of a local model, you get an error message
instead.

The panel follows the answer while it is being written. Scroll up to start
reading, and it stays where you are. The arrow button at the bottom, or
scrolling back down to the end, makes it follow again.

While a model reasons before it answers, the chat shows a single "Thinking…"
line. Click it to unfold the reasoning and read along. The lines about checking
for, writing and reviewing a plan unfold the same way when the model reasons
there. The reasoning is only there while the model works and is not kept in the
chat.

### Queue the next message

You do not have to wait for an answer to finish. Send another message while the
chat is still working and it is queued above the input field. As soon as the
current request is done, the next message goes out on its own, in order.

Each queued message can be edited or removed. **Answer now** stops the current
reply and continues with that message instead. What was already written stays in
the chat, and changes that were already made are kept.

A queued message keeps the images, attached files and selected text it was
written with, and it always belongs to the chat you wrote it in. The queue
waits in two cases:

- **You stopped a reply, or it failed.** Click **Resume** to carry on.
- **A proposal is open in your note.** Accept or discard it first, since the
  next message often builds on that. **Answer now** works regardless.

The queue is not saved. Closing ScribeDog discards messages that were not sent
yet.

### Show it an image

With a vision-capable model you can ask about a picture: drag it onto the
panel, paste it from the clipboard, or use the image button below the input
field. Up to four images fit into one message.

The images are sent with that message and leave the input field, so the next
message can come with another picture or none. Click an image above your
message to see it full size. Follow-up questions still work, because the
newest four images of the chat are sent along with them.

Images are not saved with the chat. After restarting ScribeDog only their
names are left. Attach an image again to ask more about it.

## Nothing changes silently

Every proposed edit goes through the same red and green review as the rest of
ScribeDog. You accept it, discard it, or ask for another version. Only then
is anything written.

Two small changes in the open note are applied straight away, because there
is no wording to review: resizing an image and setting a reminder. The
result is visible in the note at once, and `Ctrl+Z` takes it back.

## Edits across your whole vault

The agent is not limited to the open note. Ask it to change a note you have
not opened, and it proposes the change anyway.

Because a closed file has no editor for a proposal to live in, the change is
**staged** instead:

1. The proposal is kept aside, per file.
2. When you open that file, it shows the familiar red and green review.
3. The file is locked against typing until you accept, discard or ask for a
   revision. This keeps the review accurate: you always judge the change
   against the text it was computed from.

To find something in other notes, the agent lists them, searches their text
and reads them. It does not need the [knowledge base](knowledge-base.md) for
that, so this also works in the server edition. A long note is read in
parts: the agent can read on from where a part ended, or read just one
section by its heading.

> **Consent:** Reading and writing the whole vault is off by default and has
> its own switch in the agent settings. Deleting files is a separate switch.

### Undo a whole batch

Applying staged changes first writes a checkpoint. If a multi-file edit turns
out wrong, you can revert the whole batch in one step, not file by file.

## Plans for bigger goals

For a goal that spans several files, the agent keeps a visible, numbered plan
in the chat instead of trying everything in one reply.

Turn it on in the agent settings. There are two modes:

- **Separate planning step.** A planning call runs first, then the agent
  works through the steps.
- **The model keeps its own plan.** The model maintains the list as it works.

Every capability of the agent has its own switch in the agent settings, so
you can enable only what your model can handle.

## Reminders

Ask the chat to remind you of something, and it sets a
[reminder](notes-and-vault.md#reminders) on the paragraph, heading or list
item you mean:

- "Remind me on Friday to check the sources"
- "Move the reminder on the budget item to next Monday, 14:00"
- "What is due this week?"

The agent knows today's date and turns "Friday" or "next week" into a date
itself. If you name a day but no time, it picks 9:00. It never rewrites the
text of the paragraph: only the bell is added, changed or removed.

| Where | What happens |
|---|---|
| The open note | The reminder is set right away. The bell appears at the end of the line, `Ctrl+Z` undoes it. |
| Another note | The change is staged like any other edit to that note and waits for your review. This needs the agent's file access. |

Without file access, the agent only sees and sets reminders in the open note.
When several paragraphs match what you said, it asks for more detail instead
of guessing.

> **Switch:** Reminders have their own switch in the agent settings and are
> on by default. If your model keeps putting reminders on the wrong day,
> switch it off and set them with the bell in the editor.

## Custom assistants

An assistant is a named, reusable instruction set: an emoji, a name, a
description and a system prompt. Examples: "Translate to English", "Make more
formal", "Summarize technically". You stop retyping the same instructions.

<img src="images/scribe-dog-ai-assistant-selection.png" alt="ScribeDog assistant selection dropdown" width="300">

- Switch assistants in one click with the dropdown in the chat panel.
- Manage them in the **Assistants** tab of the settings.
- The built-in **Default** assistant can be customized too. **Reset to
  default** brings it back.

<img src="images/scribe-dog-ai-assistant-settings.png" alt="ScribeDog Assistants settings tab" width="450">
<img src="images/scribe-dog-ai-assistant-settings2.png" alt="ScribeDog edit assistant dialog" width="450">

### Assistants belong to the vault

Assistants are saved in the vault, in `.scribedog/assistants.json`. Every
device that opens the vault has the same ones: a server vault in any browser
or in the desktop app, or a local folder you sync with another tool. Each
vault has its own set, so a "Proofreader for my novel" stays with the novel.

Which assistant is selected is remembered per device and per vault, so the
phone and the desktop can use different ones.

In a [shared vault](../server/docs/multiuser.md#shared-vaults) your assistants
are your own. They sit in `.scribedog/users/<name>/`, next to your chat
history, and the other members do not see them.

Changes made on another device show up when you switch back to the window
or open the vault again.

**Import and export.** The **Assistants** tab has an **Import** button that
adds assistants to the open vault without replacing any it already has. The
sources are:

| Source | What it offers |
| --- | --- |
| **Choose file…** | A file made with **Export**, or the `.scribedog/assistants.json` of another vault |
| **From this device** | The assistants this device kept before they moved into the vault |

The dialog lists what the source contains. You tick the ones you want, and
assistants the vault already has are greyed out. A name that is already
taken gets a number, and a customized default arrives as an ordinary
assistant called "Default (imported)". Imported assistants keep their
**Access to notes** and **Reach**, so check them before you use them.

**Export** saves the vault's assistants as one file, in the same format as
`assistants.json`.

> **Note:** Older versions kept assistants in the app, separately on each
> device. The first time a vault is opened with this version, it takes over
> the assistants of that device, so nothing is lost. If the vault already has
> assistants from another device, those win, and **Import**, **From this
> device** brings yours in next to them. The device's old list stays
> untouched, so an older version still finds it.

### Access to notes

Each assistant has its own **Access to notes** setting. It decides which
tools the assistant gets, not just what its instruction asks for, so a model
cannot talk its way past it.

| Setting | Reads the open note | Reads other notes | Changes anything |
| --- | --- | --- | --- |
| **Read and change** | yes | with file access on | yes, always as a proposal you review |
| **Read only** | yes | with file access on | no, suggestions come as text in the chat |
| **No access (chat only)** | no | no | no |

**Read only** suits a proofreader or research assistant that should look
through your notes and quote them without ever touching them. It also helps
with mid-sized models that read reliably but make a mess when they edit.
**No access** is for small models that call tools when they should simply
answer. What you attach to the chat or select in the editor still reaches the
assistant in every setting.

### Reach

When an assistant may read notes, **Reach** decides which ones beyond the
note you are looking at.

| Setting | What the assistant reaches |
| --- | --- |
| **Only the displayed note** | The open note and nothing else. |
| **Folder note and everything below** | With a folder note open: its folder and all subfolders. With an ordinary note open: only that note, not the notes next to it. |
| **All notes** | Every note in the open folder. |

The reach is taken from the note that is open when you send a message, and
it stays the same until the answer is finished. It applies to everything the
assistant can read: the file tools, the [knowledge base](knowledge-base.md)
search and the reminder list. A note outside the reach does not show up in a
listing or a search result, and asking for it by name is refused.

**Folder note and everything below** suits project folders: open the
project's folder note, and the assistant works on that project without
seeing your other notes.

> **Note:** An assistant can only take access away. When the agent's file
> access is off in the AI settings, no assistant can read or change other
> notes with the file tools, whatever it is set to. The AI settings switch
> unlocks the feature, the assistant decides how much of it to use.

## How full the context is

The ring at the right end of the chat's control row shows how much of the
model's context window the open chat already fills. Hover over it for the
figure, click it for the details: what the last request and the last answer
took, what is still free, and the context length it is measured against.

The ring fills in the accent colour, turns yellow from 75 % and red from 90 %. When a
chat gets longer than the window, ScribeDog stops sending the oldest messages
to the model. The details say how many that are. They stay in the chat, the
model just no longer sees them. A new chat starts with an empty window.

| Shown as | Where the numbers come from |
| --- | --- |
| `31 %` | Counted by the model and reported back after the last answer. |
| `≈ 31 %` | Estimated from the length of the text, because the provider reports no token counts. |

The limit is the **Context length** in the AI settings, not the largest
window the model could handle. That is the value the chat trims its history
against and, for Ollama, the size of the window the model is loaded with.
The ring fills after the first answer in a chat. Chats from before this
version show it after their next answer.

## Related

- [Knowledge base](knowledge-base.md): let the chat answer from all your
  notes, with sources.
- [Attach files as context](knowledge-base.md#attach-files-to-the-chat): drag
  a file onto the chat.

[Back to the documentation index](README.md)
