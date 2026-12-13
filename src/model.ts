export const metadataStart = "<!-- power-table-merges ";
const metadataEnd = " -->";
function splitRow(line) {
  const start = /^ {0,3}\|/.exec(line);
  if (!start) return null;
  const cells = [];
  let from = start[0].length;
  for (let i = from; i < line.length; i++) {
    if (line[i] === "\\") {
      i++;
    } else if (line[i] === "|") {
      cells.push(line.slice(from, i).trim());
      from = i + 1;
    }
  }
  const tail = line.slice(from).trim();
  if (tail || !cells.length) cells.push(tail);
  return cells;
}
const isSeparator = (cells) => cells.every((cell) => /^:?-+:?$/.test(cell));
export function tableAt(lines, start) {
  if (start < 0 || start + 1 >= lines.length) return null;
  const header = splitRow(lines[start]);
  const separator = splitRow(lines[start + 1]);
  if (!header || !separator || separator.length !== header.length || !isSeparator(separator)) return null;
  const cells = [header];
  let end = start + 1;
  while (end + 1 < lines.length) {
    const row = splitRow(lines[end + 1]);
    if (!row) break;
    if (row.length !== header.length) return null;
    cells.push(row);
    end++;
  }
  return { start, end, cells, width: header.length };
}
const contains = (rect, cell) => cell.row >= rect.row && cell.col >= rect.col && cell.row < rect.row + rect.rows && cell.col < rect.col + rect.cols;
function overlaps(a, b) {
  return a.row < b.row + b.rows && b.row < a.row + a.rows && a.col < b.col + b.cols && b.col < a.col + a.cols;
}
function integer(value, min) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}
function fits(rect, width, height) {
  return rect.row + rect.rows <= height && rect.col + rect.cols <= width && (rect.row > 0 || rect.rows === 1);
}
function decodeLayout(source) {
  try {
    const { v, width, height, merges } = JSON.parse(source);
    if (v !== 1 || !integer(width, 1) || !integer(height, 1) || !Array.isArray(merges)) return null;
    const validated = [];
    for (const item of merges) {
      if (!item || !integer(item.row, 0) || !integer(item.col, 0) || !integer(item.rows, 1) || !integer(item.cols, 1) || item.rows * item.cols < 2 || !fits(item, width, height) || validated.some((other) => overlaps(other, item)) || item.horizontal !== void 0 && !["left", "center", "right"].includes(item.horizontal) || item.vertical !== void 0 && !["top", "middle", "bottom"].includes(item.vertical) || !Array.isArray(item.covered) || item.covered.length !== item.rows * item.cols - 1 || !item.covered.every((key) => typeof key === "string" && /^[a-z0-9]{0,7}$/.test(key))) return null;
      validated.push(item);
    }
    return { width, height, merges: validated };
  } catch {
    return null;
  }
}
export function readLayout(lines, table) {
  const line = table.end + 2;
  const comment = lines[line];
  if (lines[line - 1]?.trim() !== "" || !comment?.startsWith(metadataStart)) return null;
  return {
    line,
    layout: comment.endsWith(metadataEnd) ? decodeLayout(comment.slice(metadataStart.length, -metadataEnd.length)) : null
  };
}
export function encodeLayout(layout) {
  return metadataStart + JSON.stringify({ v: 1, ...layout }) + metadataEnd;
}
function cellKey(raw) {
  const wrapper = /^<span class="ptb(?: [^"]*)?"([^>]*)>([\s\S]*)<\/span>$/.exec(raw);
  const formula = wrapper?.[1].match(/\b(data-f|data-calc|data-sum)="([^"]*)"/);
  const value = formula ? `${formula[1]}=${formula[2]}` : (wrapper?.[2] ?? raw).trim();
  if (value === "") return "";
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}
function coverKeys(table, rect) {
  const keys = [];
  for (let row = rect.row; row < rect.row + rect.rows; row++) {
    for (let col = rect.col; col < rect.col + rect.cols; col++) {
      if (row !== rect.row || col !== rect.col) keys.push(cellKey(table.cells[row][col]));
    }
  }
  return keys;
}
export function sameShape(layout, table) {
  return layout.width === table.width && layout.height === table.cells.length;
}
export function visibleMerges(layout, table) {
  if (!sameShape(layout, table)) return [];
  return layout.merges.filter((merge) => coverKeys(table, merge).every((key, i) => key === merge.covered[i]));
}
export function mergeAt(layout, cell) {
  return layout.merges.find((merge) => contains(merge, cell));
}
export function selectionRect(cells) {
  if (cells.length < 2) return null;
  let row = cells[0].row;
  let col = cells[0].col;
  let bottom = row;
  let right = col;
  const unique = /* @__PURE__ */ new Set();
  for (const cell of cells) {
    if (!integer(cell.row, 0) || !integer(cell.col, 0)) return null;
    row = Math.min(row, cell.row);
    col = Math.min(col, cell.col);
    bottom = Math.max(bottom, cell.row);
    right = Math.max(right, cell.col);
    unique.add(`${cell.row},${cell.col}`);
  }
  const rows = bottom - row + 1;
  const cols = right - col + 1;
  return unique.size === rows * cols ? { row, col, rows, cols } : null;
}
export function addMerge(layout, table, rect) {
  if (!sameShape(layout, table)) throw new Error("Clear the existing merges after resizing the table.");
  if (!fits(rect, table.width, table.cells.length)) {
    throw new Error("Merge cells within the header or within the body of the table.");
  }
  if (layout.merges.some((merge) => overlaps(merge, rect))) {
    throw new Error("Unmerge the overlapping cells first.");
  }
  return { ...rect, covered: coverKeys(table, rect) };
}
