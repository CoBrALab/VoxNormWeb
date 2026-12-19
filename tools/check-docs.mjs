#!/usr/bin/env node
// Checks the repository's Markdown (pnpm check:docs), without the network:
//   - every relative link and image points at a file or folder that exists, and every #anchor at a
//     heading of the page it names (GitHub's heading ids);
//   - every link to this repository's own files on GitHub (https://github.com/CoBrALab/VoxNormWeb/
//     blob|tree/main/…), as the exported READMEs use, points at a file here, anchors included;
//   - the --help block of docs/reference/command-line.md is the command line's current --help.
// Links to other sites, issues and pull requests are not checked.
// The files are the Markdown files git tracks or would track (not vendor/, not ignored ones).
//   node tools/check-docs.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_URL = /^https:\/\/github\.com\/CoBrALab\/VoxNormWeb\/(?:blob|tree)\/main\/([^#?]*)(#.*)?$/;
const HELP_PAGE = "docs/reference/command-line.md";
const HELP_BEGIN = "<!-- voxnormweb --help: begin -->";
const HELP_END = "<!-- voxnormweb --help: end -->";

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", "*.md"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((path) => path && !path.startsWith("vendor/") && existsSync(join(root, path)));

/** The page's text without fenced code blocks and inline code, so code is never read as links. */
function prose(text) {
  return text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, (block) => block.replace(/[^\n]/g, " "))
    .replace(/`[^`\n]*`/g, (code) => " ".repeat(code.length));
}

/** GitHub's id for a heading: lower case, punctuation dropped, each space a hyphen; repeats get -1, -2, … */
function headingIds(text) {
  const ids = new Set();
  const seen = new Map();
  for (const match of prose(text).matchAll(/^#{1,6}[ \t]+(.+?)[ \t#]*$/gm)) {
    // Use the heading as written (prose() blanked its inline code), with links reduced to their text.
    const line = text.slice(match.index, match.index + match[0].length).replace(/^#{1,6}[ \t]+/, "").replace(/[ \t#]*$/, "");
    const plain = line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "");
    const base = plain.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/ /g, "-");
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    ids.add(count ? `${base}-${count}` : base);
  }
  return ids;
}

const idCache = new Map();
function idsOf(path) {
  if (!idCache.has(path)) idCache.set(path, headingIds(readFileSync(path, "utf8")));
  return idCache.get(path);
}

/** Every link target in a page, with its line number: [text](target), ![alt](target) and <https://…>. */
function links(text) {
  const out = [];
  const body = prose(text);
  const lineAt = (index) => body.slice(0, index).split("\n").length;
  for (const match of body.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) out.push({ target: match[1], line: lineAt(match.index) });
  for (const match of body.matchAll(/<(https?:\/\/[^>\s]+)>/g)) out.push({ target: match[1], line: lineAt(match.index) });
  return out;
}

const problems = [];
for (const file of files) {
  const path = join(root, file);
  const text = readFileSync(path, "utf8");
  for (const { target, line } of links(text)) {
    const where = `${file}:${line}`;
    let local;
    let anchor;
    const repo = target.match(REPO_URL);
    if (repo) {
      local = join(root, decodeURIComponent(repo[1]));
      anchor = repo[2]?.slice(1);
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
      continue; // another site, mailto:, …
    } else {
      const [part, hash] = target.split("#");
      local = part ? resolve(dirname(path), decodeURIComponent(part)) : path;
      anchor = hash;
    }
    if (!existsSync(local)) {
      problems.push(`${where}: ${target}: ${relative(root, local)} does not exist`);
      continue;
    }
    if (anchor !== undefined && anchor !== "") {
      if (statSync(local).isDirectory() || !local.endsWith(".md")) {
        problems.push(`${where}: ${target}: an anchor on something that is not a Markdown page`);
      } else if (!idsOf(local).has(decodeURIComponent(anchor))) {
        problems.push(`${where}: ${target}: ${relative(root, local)} has no heading #${anchor}`);
      }
    }
  }
}

// The command line reference carries the command's own --help.
const page = readFileSync(join(root, HELP_PAGE), "utf8");
const begin = page.indexOf(HELP_BEGIN);
const end = page.indexOf(HELP_END);
if (begin < 0 || end < begin) {
  problems.push(`${HELP_PAGE}: the ${HELP_BEGIN} … ${HELP_END} block is missing`);
} else {
  const shown = page.slice(begin + HELP_BEGIN.length, end).trim().replace(/^```text\n/, "").replace(/\n```$/, "");
  const help = execFileSync(process.execPath, [join(root, "packages/voxnormweb/bin/voxnormweb.js"), "--help"], { encoding: "utf8" }).trimEnd();
  if (shown !== help) problems.push(`${HELP_PAGE}: the --help block differs from \`voxnormweb --help\`; paste the command's output between the markers`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} problem(s) in ${files.length} Markdown files.`);
  process.exit(1);
}
console.log(`Docs OK: ${files.length} Markdown files, every link and anchor checked, --help current.`);
