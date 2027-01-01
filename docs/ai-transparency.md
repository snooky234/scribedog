# AI transparency

[Documentation](README.md) / AI transparency

Where ScribeDog uses AI, how you can tell, and what to keep in mind when you
publish text that an AI helped to write.

## Where AI is used

All AI features are optional and use the model you configured.

| Feature | What the AI does |
| --- | --- |
| [Rewrite and insert](ai-writing.md) | Changes a passage or writes new text |
| [Spelling and grammar check](ai-writing.md#spelling-and-grammar-check) | Suggests corrections |
| [Chat and assistants](ai-chat.md) | Answers questions and proposes edits |
| [Knowledge base](knowledge-base.md) | Answers from your own notes |
| OCR for images and scans | Turns a picture into text |

[Dictation](voice.md) also uses a speech recognition model, which runs on your
computer.

## How you can tell

- **In the chat**, a line below the input field always says that you are
  chatting with an AI.
- **Assistants** are told to say that they are an AI when you ask, even if you
  gave them a name or a character of their own. This is an instruction to the
  model, and small models do not follow every instruction reliably.
- **In your notes**, rewrites, inserted text and edits from the chat are shown
  as a proposal first. They become part of the note when you accept them.

## AI answers can be wrong

A model can invent facts, names and sources, and it can change the meaning of a
passage while rewriting it. Read a proposal before you accept it, and check
facts that matter.

## Exports are marked

When a note contains AI text, its export carries a hidden, machine-readable
mark. It says only that the file contains AI-generated text, not which model
wrote it, when, or from which prompt. The page itself looks the same.

| Format | Where the mark is |
| --- | --- |
| PDF | Document properties: **Keywords** and `DigitalSourceType` |
| DOCX | **Keywords**, and the custom property `DigitalSourceType` |
| ODT | `meta.xml`: a keyword and the user-defined field `DigitalSourceType` |
| HTML | Two `<meta>` tags: `keywords` and `DigitalSourceType` |
| EPUB | `content.opf`: a subject and the property `Iptc4xmpExt:DigitalSourceType` |

The keyword is `Contains AI-generated text`. The value of `DigitalSourceType` is
the IPTC term
`http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia`.
To check a PDF, open its document properties in your PDF reader and look at the
keywords.

### A note readers can see

The export dialog has the switch **Add a visible AI note**. It is off by default,
and ScribeDog remembers your choice. When it is on, a document with AI text ends
with the sentence "This text contains passages created with AI.", in the language
of the app. Documents without AI text stay as they are. The hidden mark does not
depend on this switch.

### How ScribeDog knows

When you accept AI text, or copy a chat reply with its copy button, ScribeDog
stores fingerprints of it in `.scribedog/ai-text/` in your vault. These are
hashes, not the text. An export compares the note with them. So the mark goes
away by itself when you undo the change or delete the passage, and it follows a
passage you move to another note.

Wording you had written yourself does not count, and neither do spelling
corrections. Translations made by the AI do count.

### What is not marked

- `.md` files, text you copy out of a note, and printing, also to a PDF. Plain
  text has no place for a hidden mark.
- AI text accepted before this feature existed, or added in another program.
- Passages shorter than about 40 letters, and passages you reworded throughout.
- Chat text you selected and copied by hand.

If a note combines passages from several of your other notes, the AI may be
credited with text that is yours.

## When you publish AI text

Depending on where you live and what you publish, you may have to say that a
text was generated or changed by an AI.

In the EU, Article 50 of the AI Act covers, among other things, AI text that is
published to inform the public on matters of public interest. There is an
exception for text that a person has reviewed and for which someone holds
editorial responsibility. Purely personal, non-professional use is not covered
by this duty.

You are responsible for what you publish. A simple sentence is often enough,
for example:

> Parts of this text were written with the help of AI.

> **Note:** This page is general information, not legal advice.

## Related

- [Privacy](privacy.md): what is sent to a model, and when.
- [Setting up AI](ai-setup.md): local models and cloud providers.

[Back to the documentation index](README.md)
