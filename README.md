# block-notes

[English](README.md) | [简体中文](README.zh.md)

Adds notes to text in Orca Note blocks: select some text, click the note button in the formatting toolbar, and write a note for it. Noted text is highlighted; hover it to see the note in a custom-styled popup, and click the popup to edit.

A note can include references to other blocks (shown as chips), so you can link a thought back to the block it came from.

## Installation

### From the plugin marketplace

Open the top-right menu → Plugin Marketplace, find **Block Notes** and click **Install**. If it is not enabled automatically, turn on the `block-notes` switch in Settings → Plugins.

### Manual installation

1. Put the `block-notes/` folder into `<documents folder>/orca/plugins/` (on macOS/Linux usually `<home>/Documents/orca/plugins/`, on Windows usually `<home>\Documents\orca\plugins\`). The folder should contain `dist/`, `icon.svg`, `package.json`, `LICENSE`, `README.md` and `README.zh.md`. Alternatively, download `block-notes-v<version>.zip` from [Releases](https://github.com/sethyuan/orca-plugin-block-notes/releases), unzip it, and put the `block-notes/` folder into that directory.
2. Restart Orca Note.
3. Open Settings → Plugins → select `block-notes` → turn it on.

## Usage

1. Select some text in any text block. The formatting toolbar appears — click the **Note** button (sticky-note icon) at the end of it.
2. A note editor opens. Type your note and press `Enter` to save, `Shift+Enter` for a new line, `Esc` to cancel (clicking outside the editor also cancels).
3. Once saved, the noted text gets a yellow highlight and underline.
4. Hover the noted text to see the note in a custom popup (different from the default tooltip). The popup appears once at the mouse position when hovering starts and stays put while you move along the noted text; it is centered on the mouse horizontally and stays inside the window. Click the popup to edit the note — the editor opens at the same position.
5. In the editor, `Enter` saves the changes. The **Delete** button, or saving with empty content, removes the note.
6. A block can have several notes on different pieces of text, each independent of the others. Notes are saved with the block and still there after restarting the app or disabling and re-enabling the plugin.

### Inserting references in a note

A note can reference other blocks; references are displayed as chips:

- Type `@` to open the reference lookup. Keep typing to filter blocks (candidate text has trailing `#tags` removed, just like the chip's default text). Use `↑`/`↓` to choose, `Enter` or click to insert, `Esc` to close the lookup.
- Or copy one (or several) blocks in Orca Note and paste them into the note editor: reference chips pointing to those blocks are inserted (plain text still pastes as text).

Working with chips:

- While the note is not being edited (in the hover popup): click a chip to jump to the referenced block; hold `Shift` while clicking to open the referenced block in a side panel.
- While the note is being edited: hover a chip to bring up a small edit box (with a `ti ti-forms` icon on the left) to change the chip's display text. The box does not grab focus by itself — click its input to type. It stays open while the mouse is over the chip or the box, and closes shortly after the mouse leaves. `Enter` or leaving the input commits, `Esc` cancels. Clearing the text or matching the default text restores the referenced block's default text. Display text only affects how the chip looks; it never changes where the chip jumps.
- By default a chip shows the referenced block's text (its alias if it has one); trailing `#tags` are left out, e.g. `A second thought. #Text` shows as `A second thought.`.

### Notes and limitations

- One note covers one continuous piece of text inside a single block; selections across blocks do not create notes (you'll be asked to select text in one block first).
- Leading and trailing spaces in a note are trimmed; an empty note is not created, and saving an empty editor deletes the note when editing.
- You cannot add a note over text that already has a note — you'll get a prompt that the selection already has a note.
- Notes are tied to the text they are on: typing inside the noted text keeps the note attached, while deleting that text makes the note disappear with it.
- Notes are shown on all instances of a block, including mirrors. Hovering and editing work in mirrored instances too; edits are applied to the original block.
- Adding, editing and deleting notes can be undone/redone with the editor's undo (`Cmd/Ctrl+Z`).
- The note command takes no required arguments, so you can assign your own shortcut to it in Settings → Shortcuts.
- The plugin has no settings.

## License

MIT (see `LICENSE`). Copyright (c) 2026 Seth Yuan.
