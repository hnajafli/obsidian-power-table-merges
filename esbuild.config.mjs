import { readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "@codemirror/view"],
  format: "cjs",
  target: "es2022",
  banner: { js: '"use strict";' },
  write: false,
});

const mobile = await readFile(new URL("./src/mobile.js", import.meta.url), "utf8");
await writeFile(new URL("./main.js", import.meta.url), `${outputFiles[0].text}\n${mobile}`);
