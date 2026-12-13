import assert from "node:assert/strict";
import { test } from "node:test";
import { addMerge, encodeLayout, readLayout, selectionRect, tableAt, visibleMerges } from "../src/model.ts";

const lines = [
  "| Item | Value | Result |",
  "| --- | ---: | --- |",
  '| [[Note\\|Label]] | Hidden | <span class="ptb" data-f="=B3*2">8</span> |',
  "| Second | 4 | 6 |",
  "",
];

test("a merge saves only layout and preserves the editable Markdown grid", () => {
  const table = tableAt(lines, 0);
  const rect = selectionRect([{ row: 1, col: 0 }, { row: 1, col: 1 }]);
  const layout = { width: 3, height: 3, merges: [] };
  layout.merges.push({ ...addMerge(layout, table, rect), horizontal: "center", vertical: "bottom" });
  const note = [...lines, encodeLayout(layout)];
  assert.deepEqual(note.slice(0, lines.length), lines);
  assert.deepEqual(readLayout(note, table)?.layout, layout);
  assert.equal(table.cells[1][0], "[[Note\\|Label]]");
  assert.equal(table.cells[1][2], '<span class="ptb" data-f="=B3*2">8</span>');
  assert.deepEqual(visibleMerges(layout, table), layout.merges);
});

test("a changed covered cell is kept visible", () => {
  const table = tableAt(lines, 0);
  const layout = { width: 3, height: 3, merges: [] };
  layout.merges.push(addMerge(layout, table, { row: 1, col: 0, rows: 1, cols: 2 }));
  const updated = structuredClone(table);
  updated.cells[1][1] = "New text";
  assert.deepEqual(visibleMerges(layout, updated), []);
});

test("a merge must form a rectangle entirely within the header or body", () => {
  const table = tableAt(lines, 0);
  const layout = { width: 3, height: 3, merges: [] };
  assert.equal(selectionRect([{ row: 1, col: 0 }, { row: 2, col: 1 }]), null);
  assert.throws(() => addMerge(layout, table, { row: 0, col: 0, rows: 2, cols: 1 }), /header/);
  layout.merges.push(addMerge(layout, table, { row: 1, col: 0, rows: 2, cols: 1 }));
  assert.throws(() => addMerge(layout, table, { row: 2, col: 0, rows: 1, cols: 2 }), /overlap/);
  assert.deepEqual(visibleMerges(layout, { ...table, width: 4 }), []);
});

test("invalid layout data cannot hide cells", () => {
  const table = tableAt(lines, 0);
  const broken = [...lines, "<!-- power-table-merges {bad} -->"];
  assert.equal(readLayout(broken, table).layout, null);
  const invalid = { width: 3, height: 3, merges: [{ row: 1, col: 0, rows: 5, cols: 1, covered: [] }] };
  assert.equal(readLayout([...lines, encodeLayout(invalid)], table).layout, null);
});
