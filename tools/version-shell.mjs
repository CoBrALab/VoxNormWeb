#!/usr/bin/env node
// Move the Neurodesk shell's fixed-name files into a folder named after their content, so that a
// deploy never mixes shell files of two builds:
//   node tools/version-shell.mjs <dist>
//
// Upstream's theme step (scripts/lib/app-theme-dist.mjs) writes theme.js, app-theme.css,
// app-shell.js, shell-adapters/, standalone.json, fonts/ and analytics.js at the root of dist with
// the same names in every build. GitHub Pages lets browsers keep each file for 10 minutes, each on
// its own clock, so after a deploy a page could run a new app-shell.js against an old
// shell-adapters/index.js and fail (resolveShellAdapter). In shell-<hash>/ every file a build
// ships sits beside the files it was built with: the shell's relative references (imports,
// componentsHref and standaloneHref beside app-shell.js, fonts/ beside app-theme.css) stay
// within one build. index.html, which names the folder, is the only file that points into it.
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const SHELL_FILES = ["theme.js", "app-theme.css", "app-shell.js", "analytics.js", "standalone.json"];
const SHELL_FOLDERS = ["shell-adapters", "fonts"];
// The references to the shell in the themed index.html (scripts/lib/composite-theme.mjs).
const REFERENCES = [
  ['src="./theme.js"', "theme.js"],
  ['href="./app-theme.css"', "app-theme.css"],
  ['src="./app-shell.js"', "app-shell.js"],
  ['data-analytics-href="./analytics.js"', "analytics.js"],
];

const dist = process.argv[2];
if (!dist) throw new Error("Usage: node tools/version-shell.mjs <dist>");

async function filesUnder(path) {
  const entries = await readdir(path, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const child = join(path, entry.name);
    files.push(...(entry.isDirectory() ? await filesUnder(child) : [child]));
  }
  return files;
}

// The folder's name: a hash of every shell file's path and bytes, so that any change gives a new one.
const files = [...SHELL_FILES.map((name) => join(dist, name))];
for (const folder of SHELL_FOLDERS) files.push(...(await filesUnder(join(dist, folder))));
const hash = createHash("sha256");
for (const file of files.sort()) {
  hash.update(relative(dist, file).split(sep).join("/")).update("\0");
  hash.update(await readFile(file)).update("\0");
}
const folder = `shell-${hash.digest("hex").slice(0, 16)}`;

const indexPath = join(dist, "index.html");
let html = await readFile(indexPath, "utf8");
for (const [reference, name] of REFERENCES) {
  const count = html.split(reference).length - 1;
  if (count !== 1) throw new Error(`Expected ${reference} once in ${indexPath}, found it ${count} times.`);
  html = html.replace(reference, reference.replace(`./${name}`, `./${folder}/${name}`));
}

await mkdir(join(dist, folder));
for (const name of [...SHELL_FILES, ...SHELL_FOLDERS]) await rename(join(dist, name), join(dist, folder, name));
await writeFile(indexPath, html);
console.log(`Shell files in ${folder}/`);
