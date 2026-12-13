import { Decoration, ViewPlugin } from "@codemirror/view";
import { metadataStart } from "./model.ts";

const metadataLine = Decoration.line({ attributes: { class: "ptm-metadata-line" } });
function decorateMetadata(view) {
  const ranges = [];
  let last = -1;
  for (const { from, to } of view.visibleRanges) {
    const { doc } = view.state;
    for (let line = doc.lineAt(from); line.from <= to; line = doc.line(line.number + 1)) {
      if (line.from > last && line.text.startsWith(metadataStart)) {
        ranges.push(metadataLine.range(line.from));
        last = line.from;
      }
      if (line.number === doc.lines) break;
    }
  }
  return Decoration.set(ranges);
}
export const hideMetadata = ViewPlugin.fromClass(class {
  decorations;
  constructor(view) {
    this.decorations = decorateMetadata(view);
  }
  update({ view, docChanged, viewportChanged }) {
    if (docChanged || viewportChanged) this.decorations = decorateMetadata(view);
  }
}, { decorations: (plugin) => plugin.decorations });
