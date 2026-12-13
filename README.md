# Power Table Merges

Merge rectangular groups of Markdown table cells and align their contents horizontally and vertically. The original Markdown grid stays editable. You can also use the plugin alongside [Power Tables](https://github.com/obsidian-power-plugins/obsidian-power-tables).

## Merge cells

Start with a table whose rows begin with a pipe. For example, merge the two **Monday** cells in this table.

```markdown
| Day     | Time  | Activity |
| ------- | ----- | -------- |
| Monday  | 09:00 | Planning |
| Monday  | 10:00 | Writing  |
```

- **Live Preview on desktop** — Select the two cells, right-click the selection and choose **Merge selected cells**.
- **Reading view on desktop** — Right-click the first corner and choose **Start merge here**. Right-click the opposite corner and choose **Merge to this cell**.
- **Mobile** — In Reading view or Live Preview, open **Table merge tools** from the command palette or navigation menu. Tap the first corner and choose **Start merge here**, then tap the opposite corner and choose **Merge to this cell**.

Open the menu on a merged cell to **Align merged cell text…** or **Unmerge cell**. On mobile, open **Table merge tools** again first. Header cells can merge horizontally. Body cells can merge in both directions.

## What changes in a note

The top-left value is displayed. Covered values stay in the Markdown grid, so Power Tables can still calculate using the original cell addresses. An HTML comment underneath the table stores the layout. Keep that comment with its table when moving it to another note.

Unmerge before rearranging rows or columns. If a covered value changes or the table dimensions change, the plugin stops displaying the affected merges to keep new data visible. Other Markdown readers show the original cells.

## Installation

Requires Obsidian 1.15.0 or later.

- **BRAT** — Open BRAT's **Add beta plugin** dialog and enter `hnajafli/obsidian-power-table-merges`. Choose the latest release.
- **Manual** — Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/hnajafli/obsidian-power-table-merges/releases/latest). Place the three files in `.obsidian/plugins/power-table-merges/` inside your vault. Restart Obsidian and enable **Power Table Merges** under **Settings → Community plugins**.

## Privacy

The plugin works offline. It makes no network requests and collects no telemetry.

## Development

Use Node.js 24 and pnpm 10. Run these commands in the repository root.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
```

The build writes `main.js` to the repository root. The build bundles the editor and table logic, then includes the mobile entry point.

## License

[MIT](LICENSE)
