import { MarkdownView, Menu, Modal, Notice, Plugin, Setting } from "obsidian";
import { hideMetadata } from "./editor-extension.ts";
import { addMerge, encodeLayout, mergeAt, metadataStart, readLayout, sameShape, selectionRect, tableAt, visibleMerges } from "./model.ts";

function tableEditor(view) {
  return view.editMode ?? view.editor;
}
function startLine(editor, table) {
  try {
    const cm = editor.cm;
    return cm ? cm.state.doc.lineAt(cm.posAtDOM(table)).number - 1 : null;
  } catch {
    return null;
  }
}
function coordinates(cell) {
  const row = cell.closest("tr");
  return row ? { row: row.rowIndex, col: cell.cellIndex } : null;
}
function layoutEdit({ lines, table, stored }, layout) {
  const endOf = (line) => ({ line, ch: lines[line].length });
  if (!layout?.merges.length) {
    return stored ? { from: endOf(table.end), to: endOf(stored.line), text: "" } : null;
  }
  const comment = encodeLayout(layout);
  if (stored) return { from: { line: stored.line, ch: 0 }, to: endOf(stored.line), text: comment };
  const after = lines[table.end + 1]?.trim() ? "\n" : "";
  return { from: endOf(table.end), to: endOf(table.end), text: `

${comment}${after}` };
}
function resetCell(cell, decoration) {
  if (decoration.covered) {
    cell.removeAttribute("data-ptm-covered");
    return;
  }
  cell.removeAttribute("colspan");
  cell.removeAttribute("rowspan");
  cell.removeAttribute("data-ptm-horizontal");
  cell.removeAttribute("data-ptm-vertical");
}
function setAttribute(cell, name, value) {
  if (value === void 0) {
    cell.removeAttribute(name);
  } else if (cell.getAttribute(name) !== value) {
    cell.setAttribute(name, value);
  }
}
export default class PowerTableMerges extends Plugin {
  applied = /* @__PURE__ */ new Map();
  reading = /* @__PURE__ */ new Map();
  readingSections = /* @__PURE__ */ new WeakMap();
  readingSnapshots = /* @__PURE__ */ new WeakMap();
  readingCorner = null;
  filterObservers = /* @__PURE__ */ new Map();
  filledMenus = /* @__PURE__ */ new WeakSet();
  contextCell = null;
  powerMenu;
  refreshFrame = null;
  stopped = false;
  onload() {
    this.registerEditorExtension(hideMetadata);
    this.addCommand({
      id: "merge",
      name: "Merge selected cells",
      checkCallback: (checking) => {
        const target = this.target();
        if (!target || target.selection.length < 2) return false;
        if (!checking) void this.merge(target, selectionRect(target.selection));
        return true;
      }
    });
    this.addCommand({
      id: "align",
      name: "Align merged cell text",
      checkCallback: (checking) => {
        const target = this.target();
        const selected = target && this.selectedMerge(target);
        if (!target || !selected?.visible) return false;
        if (!checking) this.align(target, selected.merge);
        return true;
      }
    });
    this.addCommand({
      id: "unmerge",
      name: "Unmerge cell",
      checkCallback: (checking) => {
        const target = this.target();
        const selected = target && this.selectedMerge(target);
        if (!target || !selected) return false;
        if (!checking) this.unmerge(target, selected.layout, selected.merge);
        return true;
      }
    });
    this.addCommand({
      id: "clear",
      name: "Unmerge all cells in the current table",
      checkCallback: (checking) => {
        const target = this.target();
        if (!target?.stored) return false;
        if (!checking) void this.write(target, null);
        return true;
      }
    });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, info) => {
      const view = info instanceof MarkdownView ? info : this.app.workspace.getActiveViewOfType(MarkdownView);
      if (view?.editor !== editor) return;
      const target = this.target(view, this.contextCell);
      if (target) this.addTableMenu(menu, target);
    }));
    this.registerDomEvent(window, "contextmenu", (event) => {
      if (!(event.target instanceof Element)) return;
      const cell = event.target.closest("td,th");
      if (!(cell instanceof HTMLTableCellElement)) return;
      const view = this.viewForCell(cell);
      const reading = view && this.readingTarget(view, cell);
      if (!reading && !cell.closest(".cm-table-widget")) return;
      this.contextCell = cell;
      window.setTimeout(() => {
        if (this.contextCell === cell) this.contextCell = null;
      }, 0);
      this.connectPowerMenu();
      if (reading && !this.powerMenu && !event.target.closest("a")) {
        const menu = new Menu();
        if (this.addTableMenu(menu, reading, cell)) {
          event.preventDefault();
          menu.showAtMouseEvent(event);
        }
      }
    }, { capture: true });
    this.registerMarkdownPostProcessor(async (root, context) => {
      const tables = Array.from(root.querySelectorAll("table"));
      if (root instanceof HTMLTableElement) tables.unshift(root);
      if (!tables.length) return;
      for (const tableEl of tables) {
        const getInfo = () => context.getSectionInfo(tableEl) ?? context.getSectionInfo(root);
        this.readingSections.set(tableEl, { path: context.sourcePath, getInfo });
      }
      const file = this.app.vault.getFileByPath(context.sourcePath);
      if (!file) return;
      const source = await this.app.vault.cachedRead(file);
      if (this.stopped || !source.includes(metadataStart)) return;
      const lines = source.split(/\r?\n/);
      for (const tableEl of tables) {
        const section = this.readingSections.get(tableEl)?.getInfo();
        const table = section && tableAt(lines, section.lineStart);
        const layout = table && readLayout(lines, table)?.layout;
        if (table && layout) {
          this.reading.set(tableEl, { table, layout });
          this.paint(tableEl, visibleMerges(layout, table), table);
          this.queueRefresh();
        }
      }
    }, 50);
    this.registerEvent(this.app.workspace.on("editor-change", () => this.queueRefresh()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.queueRefresh()));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (this.app.workspace.getLeavesOfType("markdown").some(({ view }) => view instanceof MarkdownView && view.file === file && view.getMode() === "preview")) this.queueRefresh();
    }));
    const observer = new MutationObserver((records) => {
      if (records.some((record) => {
        return record.target instanceof Element && record.target.matches("tr,thead,tbody,table") || [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Element && (node.matches("table,.cm-table-widget") || !!node.querySelector("table")));
      })) this.queueRefresh();
    });
    observer.observe(this.app.workspace.containerEl, { childList: true, subtree: true });
    this.register(() => observer.disconnect());
    this.app.workspace.onLayoutReady(() => this.queueRefresh());
  }
  onunload() {
    this.stopped = true;
    this.clearReadingCorner();
    this.powerMenu?.restore();
    if (this.refreshFrame !== null) window.cancelAnimationFrame(this.refreshFrame);
    for (const table of this.applied.keys()) this.clearPaint(table);
    for (const observer of this.filterObservers.values()) observer.disconnect();
    this.filterObservers.clear();
    this.reading.clear();
  }
  target(view = this.app.workspace.getActiveViewOfType(MarkdownView), clicked) {
    if (!view?.file || view.getMode() !== "source") return null;
    const editor = tableEditor(view);
    const tableCell = editor.tableCell;
    const tableEl = clicked ? clicked.closest("table") : tableCell?.table?.tableEl;
    if (!tableEl?.isConnected || !view.contentEl.contains(tableEl)) return null;
    const cell = clicked ? coordinates(clicked) : tableCell?.cell;
    if (!cell) return null;
    const start = startLine(editor, tableEl);
    if (start === null) return null;
    const selected = tableCell?.table?.tableEl === tableEl ? tableCell.table.selectedCells ?? [] : [];
    const inSelection = selected.some(({ row, col }) => row === cell.row && col === cell.col);
    return this.noteTarget(
      view,
      tableEl,
      cell,
      start,
      view.editor.getValue().split("\n"),
      !clicked || inSelection ? selected : []
    );
  }
  viewForCell(cell) {
    return this.app.workspace.getLeavesOfType("markdown").map((leaf) => leaf.view).find((view) => view instanceof MarkdownView && view.contentEl.contains(cell));
  }
  readingTarget(view, clicked) {
    if (!view.file || view.getMode() !== "preview" || clicked.closest(".markdown-embed")) return null;
    const tableEl = clicked.closest("table");
    const cell = coordinates(clicked);
    if (!tableEl || !cell) return null;
    const section = this.readingSections.get(tableEl);
    if (section?.path !== view.file.path) return null;
    const info = section.getInfo();
    return info ? this.noteTarget(view, tableEl, cell, info.lineStart, info.text.split(/\r?\n/), []) : null;
  }
  noteTarget(view, tableEl, cell, start, lines, selection) {
    if (!view.file) return null;
    const table = tableAt(lines, start);
    if (!table || table.cells.length !== tableEl.rows.length || Array.from(tableEl.rows).some((row) => row.cells.length !== table.width)) return null;
    if (!table.cells[cell.row] || cell.col < 0 || cell.col >= table.width) return null;
    return {
      view,
      file: view.file,
      path: view.file.path,
      lines,
      table,
      tableEl,
      cell: { row: cell.row, col: cell.col },
      stored: readLayout(lines, table),
      selection: selection.map(({ row, col }) => ({ row, col }))
    };
  }
  // Power Tables may open its own menu before Obsidian emits editor-menu.
  // Extend that instance's menu builder and restore it when this plugin unloads.
  connectPowerMenu() {
    const app = this.app;
    const owner = app.plugins?.plugins?.powertables;
    if (owner === this.powerMenu?.owner) return;
    this.powerMenu?.restore();
    this.powerMenu = void 0;
    if (!owner || typeof owner.addStructureItems !== "function") return;
    const original = owner.addStructureItems;
    const wrapped = (menu, cell) => {
      original.call(owner, menu, cell);
      const clicked = cell ?? this.contextCell;
      if (!clicked || this.stopped) return;
      const view = this.viewForCell(clicked);
      if (!view) return;
      const reading = this.readingTarget(view, clicked);
      if (reading) this.addTableMenu(menu, reading, clicked);
      else {
        const target = this.target(view, clicked);
        if (target) this.addTableMenu(menu, target);
      }
    };
    owner.addStructureItems = wrapped;
    this.powerMenu = { owner, restore: () => {
      if (owner.addStructureItems === wrapped) owner.addStructureItems = original;
    } };
  }
  selectedMerge(target) {
    const layout = target.stored?.layout;
    if (!layout || !sameShape(layout, target.table)) return null;
    const merge = mergeAt(layout, target.cell);
    return merge ? { layout, merge, visible: visibleMerges(layout, target.table).includes(merge) } : null;
  }
  addTableMenu(menu, target, readingCell) {
    if (this.filledMenus.has(menu)) return false;
    const corner = readingCell && this.readingCorner?.closest("table") === target.tableEl ? this.readingCorner : null;
    const start = corner && coordinates(corner);
    const end = target.cell;
    const rect = start && corner !== readingCell ? {
      row: Math.min(start.row, end.row),
      col: Math.min(start.col, end.col),
      rows: Math.abs(start.row - end.row) + 1,
      cols: Math.abs(start.col - end.col) + 1
    } : selectionRect(target.selection);
    const selected = this.selectedMerge(target);
    const layout = target.stored?.layout;
    const stale = readingCell && target.stored && (!layout || !sameShape(layout, target.table));
    const canStart = readingCell && !corner && !selected && !stale && target.table.width * target.table.cells.length > 1;
    if (!rect && !selected && !canStart && !corner && !stale) return false;
    this.filledMenus.add(menu);
    menu.addSeparator();
    if (rect && !stale && (!readingCell || !selected)) {
      menu.addItem((item) => item.setTitle(readingCell ? "Merge to this cell" : "Merge selected cells").setIcon("combine").onClick(() => {
        if (readingCell) this.clearReadingCorner();
        void this.merge(target, rect);
      }));
    } else if (canStart) {
      menu.addItem((item) => item.setTitle("Start merge here").setIcon("combine").onClick(() => {
        this.clearReadingCorner();
        this.readingCorner = readingCell;
        readingCell.setAttribute("data-ptm-merge-start", "");
        new Notice("Right-click the opposite corner and choose Merge to this cell.");
      }));
    }
    if (corner) {
      menu.addItem((item) => item.setTitle("Cancel merge selection").setIcon("x").onClick(() => this.clearReadingCorner()));
    }
    if (selected?.visible) {
      menu.addItem((item) => item.setTitle("Align merged cell text\u2026").setIcon("align-center").onClick(() => this.align(target, selected.merge)));
    }
    if (selected) {
      menu.addItem((item) => item.setTitle("Unmerge cell").setIcon("split").onClick(() => this.unmerge(target, selected.layout, selected.merge)));
    }
    if (stale) {
      menu.addItem((item) => item.setTitle("Unmerge all cells in this table").setIcon("split").onClick(() => {
        this.clearReadingCorner();
        void this.write(target, null);
      }));
    }
    return true;
  }
  clearReadingCorner() {
    this.readingCorner?.removeAttribute("data-ptm-merge-start");
    this.readingCorner = null;
  }
  unmerge(target, layout, merge) {
    void this.write(target, { ...layout, merges: layout.merges.filter((item) => item !== merge) });
  }
  async merge(target, rect) {
    try {
      if (!rect || rect.rows * rect.cols < 2) throw new Error("Select a rectangle of adjacent cells.");
      for (let row = rect.row; row < rect.row + rect.rows; row++) {
        if (target.tableEl.rows[row]?.classList.contains("ptb-fhidden")) {
          throw new Error("Clear the Power Tables filter before merging across hidden rows.");
        }
      }
      const layout = target.stored?.layout ?? { width: target.table.width, height: target.table.cells.length, merges: [] };
      if (target.stored && !target.stored.layout) throw new Error("Clear the invalid merge information first.");
      const merge = addMerge(layout, target.table, rect);
      const saved = await this.write(target, { ...layout, merges: [...layout.merges, merge] });
      if (saved && merge.covered.some(Boolean)) new Notice("Merged. Unmerge to show the other cells again.");
    } catch (error) {
      new Notice(error instanceof Error ? error.message : "Could not merge those cells.");
    }
  }
  align(target, merge) {
    const layout = target.stored?.layout;
    if (!layout) return;
    new AlignmentModal(this.app, merge, (alignment) => {
      const merges = layout.merges.map((item) => item === merge ? { ...item, ...alignment } : item);
      void this.write(target, { ...layout, merges });
    }).open();
  }
  async write(target, layout) {
    const { view, file, path, lines } = target;
    const edit = layoutEdit(target, layout);
    if (!edit) return false;
    const changed = "The note changed. Select the cells again and retry.";
    const expected = lines.join("\n");
    try {
      if (view.file !== file || file.path !== path) throw new Error(changed);
      const editingView = view.getMode() === "source" ? view : this.app.workspace.getLeavesOfType("markdown").map((leaf) => leaf.view).find((view2) => view2 instanceof MarkdownView && view2.file === file && view2.getMode() === "source");
      if (editingView) {
        const editor = editingView.editor;
        if (editor.getValue() !== expected) throw new Error(changed);
        editor.replaceRange(edit.text, edit.from, edit.to);
      } else {
        await this.app.vault.process(file, (data) => {
          if (data.replace(/\r\n/g, "\n") !== expected) throw new Error(changed);
          const breaks = Array.from(data.matchAll(/\r?\n/g));
          const eol = breaks[edit.from.line]?.[0] ?? breaks[0]?.[0] ?? "\n";
          const offset = ({ line, ch }) => line === 0 ? ch : breaks[line - 1].index + breaks[line - 1][0].length + ch;
          return data.slice(0, offset(edit.from)) + edit.text.replace(/\n/g, eol) + data.slice(offset(edit.to));
        });
      }
    } catch (error) {
      new Notice(error instanceof Error ? error.message : "Could not save the table merge.");
      return false;
    }
    this.repaintReading(target, layout);
    this.queueRefresh();
    return true;
  }
  repaintReading(target, layout) {
    const expectedGrid = JSON.stringify(target.table.cells);
    const merges = layout ? visibleMerges(layout, target.table) : [];
    for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      if (!(view instanceof MarkdownView) || view.file !== target.file || view.getMode() !== "preview") continue;
      for (const element of view.contentEl.querySelectorAll(".markdown-preview-view table")) {
        const section = this.readingSections.get(element);
        if (section?.path !== target.path) continue;
        const info = section.getInfo();
        if (info?.lineStart !== target.table.start) continue;
        const rendered = tableAt(info.text.split(/\r?\n/), info.lineStart);
        if (!rendered || JSON.stringify(rendered.cells) !== expectedGrid) continue;
        this.readingSnapshots.set(element, info.text);
        this.setReadingLayout(element, rendered, layout);
        if (layout?.merges.length) this.paint(element, merges, rendered);
      }
    }
  }
  setReadingLayout(element, table, layout) {
    if (table && layout?.merges.length) {
      this.reading.set(element, { table, layout });
    } else {
      this.reading.delete(element);
      this.clearPaint(element);
    }
  }
  syncReadingView(view) {
    let source;
    let lines = [];
    for (const element of view.contentEl.querySelectorAll(".markdown-preview-view table")) {
      const section = this.readingSections.get(element);
      if (!section || section.path !== view.file?.path) continue;
      const info = section.getInfo();
      if (!info || this.readingSnapshots.get(element) === info.text) continue;
      this.readingSnapshots.set(element, info.text);
      if (info.text !== source) {
        source = info.text;
        lines = source.includes(metadataStart) ? source.split(/\r?\n/) : [];
      }
      const table = tableAt(lines, info.lineStart);
      const layout = table ? readLayout(lines, table)?.layout ?? null : null;
      this.setReadingLayout(element, table, layout);
    }
  }
  queueRefresh() {
    if (this.stopped || this.refreshFrame !== null) return;
    this.refreshFrame = window.requestAnimationFrame(() => {
      this.refreshFrame = null;
      this.refresh();
    });
  }
  refresh() {
    if (this.readingCorner && !this.readingCorner.isConnected) this.clearReadingCorner();
    const rendered = /* @__PURE__ */ new Set();
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) return;
      if (view.getMode() === "preview") {
        this.syncReadingView(view);
        return;
      }
      const tables = view.contentEl.querySelectorAll(".cm-table-widget table");
      if (!tables.length) return;
      const source = view.editor.getValue();
      if (!source.includes(metadataStart)) return;
      const lines = source.split("\n");
      const editor = tableEditor(view);
      for (const element of tables) {
        const start = startLine(editor, element);
        const table = start === null ? null : tableAt(lines, start);
        const layout = table && readLayout(lines, table)?.layout;
        if (!table || !layout) continue;
        rendered.add(element);
        this.paint(element, visibleMerges(layout, table), table);
      }
    });
    for (const [element, { table, layout }] of this.reading) {
      if (!element.isConnected) {
        this.reading.delete(element);
        continue;
      }
      rendered.add(element);
      this.paint(element, visibleMerges(layout, table), table);
    }
    for (const element of this.applied.keys()) {
      if (!rendered.has(element)) this.clearPaint(element);
    }
    for (const [element, observer] of this.filterObservers) {
      if (!rendered.has(element)) {
        observer.disconnect();
        this.filterObservers.delete(element);
      }
    }
  }
  clearPaint(table) {
    for (const [cell, decoration] of this.applied.get(table) ?? []) resetCell(cell, decoration);
    this.applied.delete(table);
  }
  paint(element, merges, table) {
    if (!this.filterObservers.has(element)) {
      const observer = new MutationObserver((records) => {
        if (records.some(({ target }) => target.localName === "tr")) this.queueRefresh();
      });
      observer.observe(element, { attributes: true, attributeFilter: ["class"], subtree: true });
      this.filterObservers.set(element, observer);
    }
    const previous = this.applied.get(element) ?? /* @__PURE__ */ new Map();
    const next = /* @__PURE__ */ new Map();
    const rows = Array.from(element.rows);
    if (rows.length === table.cells.length && rows.every((row) => row.cells.length === table.width)) {
      for (const merge of merges) {
        const affected = rows.slice(merge.row, merge.row + merge.rows);
        if (affected.some((row) => row.classList.contains("ptb-fhidden"))) continue;
        const cells = affected.flatMap((row) => Array.from(row.cells).slice(merge.col, merge.col + merge.cols));
        if (cells.some((cell) => !previous.has(cell) && (cell.colSpan !== 1 || cell.rowSpan !== 1))) continue;
        next.set(cells[0], {
          covered: false,
          rows: merge.rows,
          cols: merge.cols,
          horizontal: merge.horizontal,
          vertical: merge.vertical
        });
        for (const cell of cells.slice(1)) next.set(cell, { covered: true });
      }
    }
    for (const [cell, decoration] of previous) {
      if (next.get(cell)?.covered !== decoration.covered) resetCell(cell, decoration);
    }
    for (const [cell, decoration] of next) {
      if (decoration.covered) {
        setAttribute(cell, "data-ptm-covered", "");
      } else {
        setAttribute(cell, "rowspan", decoration.rows > 1 ? String(decoration.rows) : void 0);
        setAttribute(cell, "colspan", decoration.cols > 1 ? String(decoration.cols) : void 0);
        setAttribute(cell, "data-ptm-horizontal", decoration.horizontal);
        setAttribute(cell, "data-ptm-vertical", decoration.vertical);
      }
    }
    if (next.size) this.applied.set(element, next);
    else this.applied.delete(element);
  }
}
class AlignmentModal extends Modal {
  constructor(app, initial, apply) {
    super(app);
    this.initial = initial;
    this.apply = apply;
  }
  onOpen() {
    this.setTitle("Align merged cell text");
    let { horizontal, vertical } = this.initial;
    new Setting(this.contentEl).setName("Horizontal").addDropdown((dropdown) => dropdown.addOption("", "Column default").addOption("left", "Left").addOption("center", "Center").addOption("right", "Right").setValue(horizontal ?? "").onChange((value) => {
      horizontal = value || void 0;
    }));
    new Setting(this.contentEl).setName("Vertical").addDropdown((dropdown) => dropdown.addOption("", "Theme default").addOption("top", "Top").addOption("middle", "Middle").addOption("bottom", "Bottom").setValue(vertical ?? "").onChange((value) => {
      vertical = value || void 0;
    }));
    new Setting(this.contentEl).addButton((button) => button.setButtonText("Cancel").onClick(() => this.close())).addButton((button) => button.setButtonText("Apply").setCta().onClick(() => {
      this.apply({ horizontal, vertical });
      this.close();
    }));
  }
  onClose() {
    this.contentEl.empty();
  }
}
