#!/usr/bin/env node
// Writes the example data of the first tutorial (docs/tutorials/score-maps.md) into a new folder:
//   <folder>/store/                         a small nmzarr 0.3 model store with RANDOM parameters
//   <folder>/maps/sub-01_<MARKER>.nii       one map per marker (FA, MD, ICVF, ISOVF, OD) on its grid
//   <folder>/maps/sub-01_prob{CSF,WM}.nii   the tissue maps the models use as covariates
// Nothing here comes from UK Biobank or from a subject, and the z-scores mean nothing: the data
// exist only to learn the steps. The store and maps are the ones the browser tests use.
//
//   node docs/tutorials/make-example-data.mjs <folder>
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { MARKERS } from "../../packages/voxnormweb/src/model.js";
import { syntheticMap, syntheticModel, syntheticTissue, writeSyntheticStore } from "../../packages/voxnormweb/src/synthetic-store.js";

const USAGE = "Usage: node docs/tutorials/make-example-data.mjs <folder>";
const args = process.argv.slice(2);
if (args.length === 1 && ["-h", "--help"].includes(args[0])) {
  console.log(USAGE);
  process.exit(0);
}
if (args.length !== 1 || args[0].startsWith("-")) {
  console.error(USAGE);
  process.exit(2);
}
const [folder] = args;
const root = resolve(folder);
await mkdir(root, { recursive: true });
if ((await readdir(root)).length) {
  console.error(`${root} is not empty: give a new folder.`);
  process.exit(1);
}

const model = syntheticModel();
await writeSyntheticStore(join(root, "store"), model);
await mkdir(join(root, "maps"));
for (const [k, marker] of MARKERS.entries()) {
  await writeFile(join(root, "maps", `sub-01_${marker}.nii`), syntheticMap(model, marker, 100 + k).bytes);
}
for (const [name, { bytes }] of Object.entries(syntheticTissue(model))) {
  await writeFile(join(root, "maps", `sub-01_${name}.nii`), bytes);
}
console.log(`Wrote the example store to ${join(root, "store")} and its maps to ${join(root, "maps")}`);
