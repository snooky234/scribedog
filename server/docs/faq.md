# FAQ

## Setting up

**Do I need a domain?**
No. On a home network, `SCRIBEDOG_SITE_ADDRESS` can be the box's name or IP
and the installation makes its own certificate; install its CA once per
device (see [The certificate](certificates.md)). A domain only matters if
you want Let's Encrypt or reach the server from the internet.

**I only use it on one computer. Do I need HTTPS at all?**
No. One line in `.env` (`COMPOSE_FILE=docker-compose.local.yml`) runs it
without Caddy at <http://localhost:8080/>, reachable from that computer only.
See [Getting started](getting-started.md#only-on-this-machine-without-https).

**The browser says the connection is not private.**
The device does not know this installation's CA yet. Install it once
(`http://<address>/scribedog-ca.crt`, or "Download certificate" in Settings,
Account) as described in [The certificate](certificates.md). If it was
installed and the warning is back, the certificate has run out or the
server's address changed: [renew it](certificates.md#renewing-the-certificate).

**Avast says the certificate is invalid, although the CA is installed.**
Antivirus programs with HTTPS scanning check certificates with their own
code, and Avast rejects this one. Add an exception for the server's address
in the antivirus, see
[The certificate](certificates.md#installing-it-on-your-devices).

**I can reach the app on the server but not from my laptop.**
Caddy answers only for the addresses in `SCRIBEDOG_SITE_ADDRESS`. Add the
name or IP your laptop uses, run `docker compose run --rm certificates` and
`docker compose up -d`, install the new CA on your devices, and check that
ports 443 (and 80) are open on the box's firewall.

**Can I use my existing nginx or Traefik?**
Yes. Proxy to the container's port 3000, forward the WebSocket upgrade for
`/api/events`, do not strip a path prefix, and set `SCRIBEDOG_TRUST_PROXY`
to the number of proxies. See [Configuration](configuration.md).

**Can the browser tab show a different title or icon?**
Yes. `SCRIBEDOG_TITLE_FORMAT` decides what the tab says (`{doc}` for only
the note, a fixed text for always the same title), and `SCRIBEDOG_FAVICON`
points to an icon of your own. Under Docker the icon has to be mounted into
the container. See [Tab title and icon](configuration.md#tab-title-and-icon).

**Can two people use one server?**
Each person gets their own instance under a path prefix, with their own
password and folder; [`examples/multi-instance/`](../examples/multi-instance/)
is a ready compose file. There are no shared vaults or accounts, on purpose.

## The password and signing in

**I forgot the password.**
Delete `.scribedog/server/auth.json`, set `SCRIBEDOG_INIT_PASSWORD` and
restart. Notes are untouched; stored AI API keys have to be entered again;
desktop apps sign in again. See [Security](security.md).

**Someone forgot their password on a multi-instance setup.**
Each person is a separate container with a separate data folder, so this
only touches that one instance. Delete `auth.json` in *that* person's data
folder (e.g. `anna-data/.scribedog/server/auth.json`, not `bob-data/`), set
their `PERSON<N>_INIT_PASSWORD` in `.env`, and restart only their service
(`docker compose up -d scribedog-1`). Everyone else's container, password
and sessions are untouched.

**Why am I locked out after a few wrong tries?**
Brute-force protection: a minute after five failures, then five, then
fifteen. Wait, or fix the password. The numbers are configurable.

**How long do I stay signed in?**
In the browser, 60 days of use; every visit extends it. The desktop app's
access key does not expire until it is revoked.

**Does changing the password sign out my phone?**
Yes, every browser and every desktop app except the one you changed it on.
To sign out one device only, revoke it in the device list instead.

## The desktop app

**Can I use the desktop app with the server?**
Yes: "Add server vault…" in the vault menu. Notes stay on the server; AI,
dictation, import and export run on your computer, and the file tree's
context menu can save a note or a folder from the server as Markdown. See
[The desktop app as a client](desktop-app.md).

**The desktop app says the server cannot be reached, but the browser works.**
Usually the certificate: the desktop app trusts the operating system's
certificate store, and accepting a warning in the browser does not put the CA
there. Install the CA into the system store as described in
[The certificate](certificates.md). On Linux, the app does not use Firefox's
store.

**Can I add a server over plain HTTP?**
Only `localhost`. Everything else must be HTTPS, because the password and the
access key would otherwise cross the network in clear text.

**Where is my access key stored?**
In the operating system's credential store (Windows Credential Manager,
macOS Keychain, Linux Secret Service), never in a file the app writes. The
server keeps only a fingerprint of it.

**I lost a laptop that had the server added.**
Revoke its key: Settings → Account in the browser, or, in another desktop
app, the vault menu → Manage vaults… → Edit on that server. Its next
request is refused. The password stays.

**Why is the knowledge base greyed out for a server vault?**
Its index runs inside the desktop app and reads the notes from your disk. A
server vault is not on your disk. The chat agent's own search works.

**Can I open the same vault in the browser and the desktop app at once?**
Yes, and each sees the other's changes live. Even typing in the same note in
both is safe: the later save merges the other edit in, and asks only when
both changed the same lines. See
[Editing from more than one place](data-and-backups.md#editing-from-more-than-one-place).

**How do I get my colour theme from the browser into the desktop app?**
Custom themes (Settings → Appearance → theme builder) are stored in the
browser, not on the server, so another browser or the desktop app does not
have them yet. Open the theme in the theme builder and export it, as a file
(the browser downloads a small `.scribedog-theme.json`) or to the clipboard.
In the desktop app, open the theme builder and import the file or paste it.
The same way works between two browsers. Clearing the browser's site data
deletes the themes stored there, so keep an exported copy of the ones you
care about.

## Notes and data

**Where are my notes?**
In `./scribedog-data` next to the compose file, as plain `.md` files.
Everything the app knows is in that folder. See
[Your data and backups](data-and-backups.md).

**Can I bookmark a document or send a link to it?**
Yes. Right-click it in the file tree and choose **Copy link**; the link
opens exactly that document. See
[Links to a document](getting-started.md#links-to-a-document).

**Why does the browser's back button leave ScribeDog instead of going to the previous document?**
By default the address bar does not follow the open document, so the
browser's history does not fill up with every note you open. Switch on
**Settings, Show documents in the address bar and browser history** to step
through documents with the browser's buttons, or use the arrows next to the
document's path.

**A link to a document stopped working. Why?**
The link contains the document's path, so it breaks when the document is
renamed, moved to another folder or deleted. Opening it shows a notice and
nothing else changes. Open the document again and copy the new address.

**Can I use my own fonts in the browser?**
Yes. **Settings, Fonts, Import font** takes `.ttf` and `.woff` files from
your computer and stores them in the vault, in `.scribedog/fonts/`, so every
browser and device that opens the vault has them, and the PDF export embeds
them. Variable fonts and WOFF2 are refused, because a PDF cannot embed them.
Which font is selected is kept per browser. See
[Fonts](../../docs/customizing.md#fonts).

**Can a note show its HTML, like a README on GitHub?**
Yes. Switch on **Settings, Application, Show HTML rendered**. It is off by
default and kept per browser. Sections of raw HTML then appear rendered,
and the file keeps them exactly as written. Click a section to edit its
source. An image with a web address in such a section is loaded by your
browser from that server, as a Markdown image with a web address is. See
[HTML in a note](../../docs/writing.md#html-in-a-note).

**Can several people share a vault?**
Yes, in the multi-instance setup: next to their own vault, people can keep
shared vaults that only the chosen members see, with a trash that keeps a
deleted one for 30 days. See [Shared vaults](multiuser.md#shared-vaults).
With a single instance there is one vault and one password, so sharing
means sharing that password.

**I already run a multi-instance setup. How do I get shared vaults?**
Your compose file was written before the feature existed, so it passes none
of its variables into the containers and filling in `.env` alone does
nothing. Add three environment lines and one volume per instance, then the
names and a free group id to `.env`. Step by step:
[Turning it on in a setup you already run](multiuser.md#turning-it-on-in-a-setup-you-already-run).
Until you do, everything keeps running as before.

**Can I edit the files directly on the server?**
Yes, with any editor, over SSH, with a sync tool. Open browsers and desktop
apps see the change within a second.

**How do I back up?**
Back up the folder with restic, kopia or whatever you use, encrypted and with
history, from a cron job on the host. Backing up while the app runs is fine.

**Are the notes encrypted?**
Not by ScribeDog: they are plain Markdown on purpose. Use full-disk
encryption or gocryptfs below the folder if the box's location calls for it.
API keys and password are protected (encrypted, hashed).

**What is the `.scribedog-foldernote.md` file in some of my folders?**
A folder note: the folder's own text, written once you turn folder notes on
under Settings → Open folder. It is a normal Markdown file, so search,
version history and backups treat it like any other note; only the file tree
shows it on the folder row. Switching the setting off leaves the files where
they are.

**Can I give files and folders their own icons?**
Yes. Right-click a row in the file tree and pick **Change icon** (the same
entry removes one again); on the desktop you can also click an icon in the
path above the note. The icons are stored in the vault, in
`.scribedog/icons.json`, not in the notes themselves, so setting one is not
an edit: no unsaved changes, no new version, and nothing shows up in an
export or in Git. Copy the folder somewhere else and the icons come along;
rename a file outside ScribeDog and its icon is gone, the same way its place
in a manual sort order is.

**What is the "In progress" list above the file tree?**
The notes you pinned as the ones you are working on (the pin that shows
when you hover a row in the tree, Shift+Enter, the context menu, or a
double-click); it stays hidden until you pin the first one. A
setting adds every note you edit as well, if you want that. Another one,
"Open notes with a double-click", makes a click only select a note; a
double-click or Enter opens it then, and a double-click no longer pins. On
a touch screen a tap still opens. Taking the pin away closes an entry, and so do a
middle-click, Delete and the context menu; a note with unsaved changes asks
whether to save or discard first. The list is stored in the vault
(`.scribedog/open-files.json`), so it is the same in every browser and
desktop app that opens this vault; only the unsaved drafts themselves stay
in the browser they were typed in. In the browser, Ctrl+W closes the tab,
as it always does, not the entry; use the pin or the context menu.

**Why is a note marked as changed after I reopen the tab?**
You typed into it and did not save. The app keeps such unsaved edits as a
draft in the browser and brings them back when you open the vault again, so
nothing is lost by closing the tab. Save the note to keep the edits; the
draft belongs to this browser, so on another device the note shows its
saved content until you do.

**Will images show up on my phone?**
Yes: the web app resolves the relative image paths itself, unlike some
third-party Markdown apps used with a sync folder.

**How do I get a note out of the browser?**
Right-click it in the file tree (long-press on a phone). **Export…** renders
it as PDF, DOCX, ODT or HTML and the browser downloads the file; for a
folder or a selection you get one ZIP with one document per note, or one
merged document if you tick "Merge into one file" (EPUB is offered there
too, since a book is one file). **Download as Markdown** saves the note as
the `.md` it is; it is also in the editor's ⋮ menu next to Print. For a
folder, or the whole vault from the vault name at the top, **Download as
ZIP (Markdown files)** gives you the folder as it is on the server: notes,
images and subfolders, without the `.scribedog` metadata.
The rendering happens in the browser, so a very large folder export takes a
moment; the Markdown ZIP comes straight from the server.

**Where do I set the paper size and the margins?**
In Settings › Appearance. Paper size (A4, US Letter, A5, US Legal) and
margins (Normal, Narrow, Wide) apply to the PDF, DOCX and ODT export and to
printing. Like the other appearance settings they are kept in the browser,
so every device starts from the region of its own language setting (US
Letter in the US, Canada and Mexico, A4 elsewhere) until you pick one there.
A manual page break goes in with the toolbar button or Ctrl+Enter and is
saved in the note as `<div style="page-break-after: always;"></div>`, the
line Typora and browser printing understand too. **Show page breaks** in the
editor's ⋮ menu draws where the pages end, updated after a pause in typing.
The PDF export and printing both break exactly there: the pages are planned
once and every page keeps a line free at the bottom, so the browser's print
fits too. Scaling in the print dialog ("Fit to page", 90 %) is the one thing
that still moves them.

**Do reminders work in the browser?**
Yes. A reminder is stored in the note itself (a comment at the end of the
paragraph), so it is the same reminder in the browser, on the phone and in
the desktop app. The bell in the sidebar lists them, from your own vault and
from the shared vaults you are in. A notification when one
comes due needs an open tab: the browser asks for permission the first time
you save a reminder, and nothing is sent while no tab is open. The server
itself does not send reminders (no e-mail, no push) yet; a reminder that came
due in the meantime is announced when you open the vault again. The chat
agent can set, move and list reminders in the browser too.

**Can I import files in the browser?**
Not yet; the import runs in the desktop app, also with a server vault. In
the browser, paste the text or upload the file to the server folder (SSH,
a sync tool) and it shows up in the tree.

## AI

**Which AI providers work in the browser?**
OpenAI, Anthropic and Mistral through the server (the key never reaches the
browser), and Ollama, Jan.ai or LM Studio running on the device you browse
from, if they allow the page's origin, or on another machine in your
network, if the server allows its address. See [AI](ai.md).

**Can I use the Ollama or Jan.ai on another computer in my network?**
Yes. Enter its address as the API URL (e.g. `http://192.168.1.50:1337`) and
allow it on the server with
`SCRIBEDOG_LLM_ALLOWED_HOSTS=default,http://192.168.1.50:1337` in the
`.env`. The model server has to listen on the network, not only on
localhost. See [AI](ai.md#a-model-server-elsewhere-in-your-network).

**I set `SCRIBEDOG_LLM_ALLOWED_HOSTS` and now OpenAI is refused.**
The variable replaces the default list. Put `default,` in front of your own
entries to keep the cloud providers.

**I set `SCRIBEDOG_LLM_ALLOWED_HOSTS` and nothing changed.**
Either your `docker-compose.yml` is older than the setting and does not pass
it on, or the container was restarted with `restart` instead of `up -d`. See
[If it does not work](ai.md#if-it-does-not-work).

**Can I show the chat an image?**
Yes: drag it onto the chat panel, paste it from the clipboard, or use the
image button below the input field. The model has to support images, though;
without that it says so instead of answering. An attached image lives in the
browser tab, not in the vault, so it is gone after a reload while the
conversation stays. See [AI](ai.md#the-chat-agent).

**I don't use AI. Can I get rid of the buttons?**
Yes: Settings → Application → Show AI features. It hides the toolbar
buttons, the chat and the AI settings pages in that browser; your AI
configuration is kept. See [AI](ai.md#hiding-the-ai-features).

**Do I have to label text the AI wrote?**
That depends on what you publish and where. Exported files carry a hidden mark
when they contain AI text, `.md` files and copied text do not. See [AI transparency](../../docs/ai-transparency.md).

**Where are my API keys?**
Encrypted on the server, under a key derived from your password. The browser
sees a placeholder that says "stored". A password reset (not a change) makes
them unreadable; enter them again then.

**My AI settings are back to Ollama on localhost in another browser.**
Since version 0.26.2 they are kept on the server and are the same in every
browser. Before that each browser had its own, which is what you see on an
older server. After the update, the first browser that opens the app hands
its settings to the server. See [AI](ai.md#cloud-providers).

**My Jan.ai or LM Studio asks for an API key. Where does it go?**
In Settings → AI, like a cloud provider's key. It works when the model server
is reached through the server, i.e. by its network address. For `localhost`
the browser sends the request itself and has no key to send; use the network
address or the desktop app there. See [AI](ai.md#a-model-server-elsewhere-in-your-network).

**Is there dictation?**
Not in the web app; use the system's dictation (Win+H, the macOS dictation
key, the keyboard microphone on phones), which types straight into the
editor. The desktop app's Whisper dictation works with a server vault.

## Updating

**How do I update?**
Set the new version in `SCRIBEDOG_IMAGE`, then `docker compose pull` and
`docker compose up -d`, or `git pull` and `docker compose up -d --build`.
Nobody is signed out. See [Updating](updating.md).

**Does an update need changes to my .env?**
No. New settings come with defaults, so a server started on the old `.env`
keeps behaving as before. Shared vaults, for instance, stay off until you
set `SCRIBEDOG_USER` and `SCRIBEDOG_SHARED_PATH` yourself. Release notes use
the word **breaking** when something you configured really has to change.

**The server refuses to start after I went back to an older version.**
The data folder was written by a newer server and its layout moved on. Start
the newer version again, or restore a backup from before the upgrade.

**Do the desktop app and the server have to match?**
Keep them at the same version where you can. The release notes say when a
release needs both updated together.
