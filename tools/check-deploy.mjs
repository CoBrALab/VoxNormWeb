#!/usr/bin/env node
// Check that a GitHub Pages deploy serves exactly the files that were built.
//   node tools/check-deploy.mjs manifest <dist> <manifest.json>   (build job: path, bytes, sha256 per file)
//   node tools/check-deploy.mjs check <manifest.json> <site URL>  (after the deploy: fetch and compare)
//
// Each file is fetched with a query string unique to the run, so neither the browser-facing cache
// nor GitHub's CDN can answer with an older copy, and, as a browser does, accepting compression
// (Node's fetch asks for gzip and br and decompresses, so sizes and hashes are the built bytes). A file that is missing, empty or different is
// retried for a few minutes (a deploy takes a moment to reach every CDN node), then the check
// fails, listing each file. DEPLOY_CHECK_ATTEMPTS sets the number of tries (default 10, 30 s apart).
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const [mode, first, second] = process.argv.slice(2);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
// Pages configuration, not served content.
const SKIPPED = new Set([".nojekyll", "_headers"]);

async function filesUnder(path) {
  const files = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    files.push(...(entry.isDirectory() ? await filesUnder(child) : [child]));
  }
  return files;
}

if (mode === "manifest") {
  const files = [];
  for (const file of (await filesUnder(first)).sort()) {
    const path = relative(first, file).split(sep).join("/");
    if (SKIPPED.has(path)) continue;
    const bytes = await readFile(file);
    files.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
  }
  await writeFile(second, `${JSON.stringify({ files }, null, 1)}\n`);
  console.log(`${files.length} files in ${second}`);
} else if (mode === "check") {
  const { files } = JSON.parse(await readFile(first, "utf8"));
  const site = second.endsWith("/") ? second : `${second}/`;
  const run = `deploy-check=${process.env.GITHUB_RUN_ID ?? Date.now()}`;
  const problem = async ({ path, bytes, sha256: expected }) => {
    const url = `${new URL(path.split("/").map(encodeURIComponent).join("/"), site)}?${run}`;
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) return `HTTP ${response.status}`;
      const body = new Uint8Array(await response.arrayBuffer());
      if (body.length === 0 && bytes > 0) return "empty";
      if (body.length !== bytes) return `${body.length} bytes, built ${bytes}`;
      if (sha256(body) !== expected) return "different content";
      return null;
    } catch (error) {
      return error.message;
    }
  };
  let pending = files;
  let problems = [];
  const attempts = Number(process.env.DEPLOY_CHECK_ATTEMPTS) || 10;
  for (let attempt = 1; attempt <= attempts && pending.length; attempt++) {
    if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, 30_000));
    problems = [];
    // A few at a time: the site holds large WebAssembly and template files.
    for (let i = 0; i < pending.length; i += 8) {
      const batch = pending.slice(i, i + 8);
      const found = await Promise.all(batch.map(problem));
      batch.forEach((file, k) => found[k] && problems.push({ file, problem: found[k] }));
    }
    pending = problems.map(({ file }) => file);
    console.log(`Attempt ${attempt}: ${files.length - pending.length}/${files.length} files match`);
  }
  if (problems.length) {
    for (const { file, problem } of problems) console.error(`${file.path}: ${problem}`);
    process.exit(1);
  }
  console.log(`${site} serves all ${files.length} built files`);
} else {
  throw new Error("Usage: node tools/check-deploy.mjs manifest <dist> <manifest.json> | check <manifest.json> <site URL>");
}
