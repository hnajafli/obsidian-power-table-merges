const { Menu: MobileMenu, Notice: MobileNotice, Platform: MobilePlatform } = require("obsidian");

// The original v0.1.2 bundle defines the table editing and rendering behavior.
// Keep its desktop entry points and add an explicit tap mode on mobile.
const OriginalPowerTableMerges = module.exports.default;

class MobilePowerTableMerges extends OriginalPowerTableMerges {
  selectingMobileCell = false;
  mobileCorner = null;
  markedCell = null;
  mobileMenu = null;
  restoreSidebarReveal = null;
  sidebarOwner = null;

  onload() {
    super.onload();
    if (!this.app.isMobile && !MobilePlatform.isMobile) return;

    this.addRibbonIcon("combine", "Table merge tools", () => this.startMobileSelection());
    this.addCommand({
      id: "mobile-table-tools",
      name: "Table merge tools",
      callback: () => this.startMobileSelection(),
    });
    this.registerDomEvent(window, "click", (event) => this.onMobileCellTap(event), { capture: true });
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
      this.selectingMobileCell = false;
      this.clearMobileCorner();
    }));
  }

  onunload() {
    this.clearMobileCorner();
    this.restoreSidebarReveal?.();
    super.onunload();
  }

  refresh() {
    // Reading view reattaches cached tables when they scroll back into view.
    // Invalidate the source snapshot when the base refresh discards their paint.
    for (const table of this.reading.keys()) {
      if (!table.isConnected) this.readingSnapshots.delete(table);
    }
    super.refresh();
    this.markMobileCorner();
  }

  startMobileSelection() {
    this.clearReadingCorner();
    this.clearMobileCorner();
    this.selectingMobileCell = true;
    this.keepPowerSidebarClosedDuringSelection();
    this.app.workspace.rightSplit?.collapse();
    new MobileNotice("Tap a table cell to open the merge tools.");
  }

  keepPowerSidebarClosedDuringSelection() {
    const power = this.app.plugins?.plugins?.powertables;
    if (this.sidebarOwner === power) return;
    this.restoreSidebarReveal?.();
    this.sidebarOwner = power;
    this.restoreSidebarReveal = null;
    const reveal = power?.maybeAutoReveal;
    if (typeof reveal !== "function") return;

    // Power Tables can open a drawer on pointerdown, before the mobile tap menu runs.
    const wrapped = () => this.selectingMobileCell || this.mobileCorner || this.mobileMenu ? false : reveal.call(power);
    power.maybeAutoReveal = wrapped;
    this.restoreSidebarReveal = () => {
      if (power.maybeAutoReveal === wrapped) power.maybeAutoReveal = reveal;
    };
  }

  onMobileCellTap(event) {
    if (!this.selectingMobileCell && !this.mobileCorner) return;
    if (!(event.target instanceof Element) || event.target.closest(".menu,.modal-container")) return;
    const cell = event.target.closest("td,th");
    if (!(cell instanceof HTMLTableCellElement)) {
      this.selectingMobileCell = false;
      this.clearMobileCorner();
      return;
    }

    const view = this.viewForCell(cell);
    if (!view) return;
    const target = this.readingTarget(view, cell) ?? this.target(view, cell);
    if (!target) {
      new MobileNotice("Open a Markdown table in Reading view or Live Preview and try again.");
      return;
    }

    const menu = new MobileMenu();
    if (!this.addMobileActions(menu, target)) return;
    this.mobileMenu = menu;
    menu.onHide(() => { if (this.mobileMenu === menu) this.mobileMenu = null; });
    this.selectingMobileCell = false;
    event.preventDefault();
    event.stopImmediatePropagation();
    menu.showAtMouseEvent(event);
  }

  sameMobileTable(target) {
    const corner = this.mobileCorner;
    return corner && corner.view === target.view && corner.path === target.path &&
      corner.line === target.table.start && corner.cells === JSON.stringify(target.table.cells);
  }

  clearMobileCorner() {
    this.markedCell?.removeAttribute("data-ptm-merge-start");
    this.markedCell = null;
    this.mobileCorner = null;
  }

  markMobileCorner() {
    const corner = this.mobileCorner;
    if (!corner || this.markedCell?.isConnected) return;
    for (const table of corner.view.contentEl.querySelectorAll("table")) {
      const cell = table.rows[corner.cell.row]?.cells[corner.cell.col];
      if (!cell) continue;
      const target = this.readingTarget(corner.view, cell) ?? this.target(corner.view, cell);
      if (target && this.sameMobileTable(target)) {
        this.markedCell = cell;
        cell.setAttribute("data-ptm-merge-start", "");
        return;
      }
    }
  }

  addMobileActions(menu, target) {
    const selected = this.selectedMerge(target);
    const layout = target.stored?.layout;
    if (target.stored && (!layout || layout.width !== target.table.width || layout.height !== target.table.cells.length)) {
      menu.addItem((item) => item.setTitle("Unmerge all cells in this table").setIcon("split").onClick(() => {
        this.clearMobileCorner();
        void this.write(target, null);
      }));
      return true;
    }

    const corner = this.sameMobileTable(target) ? this.mobileCorner.cell : null;
    const { row, col } = target.cell;
    if (!selected && corner && (corner.row !== row || corner.col !== col)) {
      const rect = {
        row: Math.min(corner.row, row), col: Math.min(corner.col, col),
        rows: Math.abs(corner.row - row) + 1, cols: Math.abs(corner.col - col) + 1,
      };
      menu.addItem((item) => item.setTitle("Merge to this cell").setIcon("combine").onClick(() => {
        this.clearMobileCorner();
        void this.merge(target, rect);
      }));
    } else if (!selected && !corner && target.table.width * target.table.cells.length > 1) {
      menu.addItem((item) => item.setTitle("Start merge here").setIcon("combine").onClick(() => {
        this.clearMobileCorner();
        this.mobileCorner = {
          view: target.view,
          path: target.path,
          line: target.table.start,
          cells: JSON.stringify(target.table.cells),
          cell: target.cell,
        };
        this.markMobileCorner();
        new MobileNotice("Tap the opposite corner and choose Merge to this cell.");
      }));
    }
    if (this.mobileCorner) {
      menu.addItem((item) => item.setTitle("Cancel merge selection").setIcon("x").onClick(() => this.clearMobileCorner()));
    }
    if (selected?.visible) {
      menu.addItem((item) => item.setTitle("Align merged cell text…").setIcon("align-center")
        .onClick(() => {
          this.clearMobileCorner();
          this.align(target, selected.merge);
        }));
    }
    if (selected) {
      menu.addItem((item) => item.setTitle("Unmerge cell").setIcon("split")
        .onClick(() => {
          this.clearMobileCorner();
          this.unmerge(target, selected.layout, selected.merge);
        }));
    }
    return Boolean(selected || this.mobileCorner || target.table.width * target.table.cells.length > 1);
  }
}

module.exports = { default: MobilePowerTableMerges };
