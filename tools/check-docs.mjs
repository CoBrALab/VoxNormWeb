#!/usr/bin/env node
// Checks the repository's Markdown (pnpm check:docs), without the network:
//   - every relative link and image points at a file or folder inside the repository that exists,
//     and every #anchor at a heading of the page it names (GitHub's heading ids); reference-style
//     links ([text][id]) must have their definition, which is checked the same way;
//   - every link to this repository on GitHub (https://github.com/CoBrALab/VoxNormWeb/blob|tree/…):
//     on main, it points at a file here, anchors included, as the exported READMEs need; at a
//     40-hex commit, the file exists in that commit; any other branch or tag is refused, because
//     branches are deleted after they merge;
//   - the --help block of docs/reference/command-line.md is the command line's current --help.
// Links to other sites, issues and pull requests are not checked.
// The files are the Markdown files git tracks or would track (not vendor/, not ignored ones).
//   node tools/check-docs.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_URL = /^https:\/\/github\.com\/CoBrALab\/VoxNormWeb\/(?:blob|tree)\/([^/#?]+)\/?([^#?]*)(#.*)?$/;
const COMMIT = /^[0-9a-f]{40}$/;
const HELP_PAGE = "docs/reference/command-line.md";
const HELP_BEGIN = "<!-- voxnormweb --help: begin -->";
const HELP_END = "<!-- voxnormweb --help: end -->";

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", "*.md"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((path) => path && !path.startsWith("vendor/") && existsSync(join(root, path)));

const read = (path) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
const blank = (text) => text.replace(/[^\n]/g, " ");

/**
 * The page's text with fenced code blocks (``` or ~~~, three or more, indented or not, as in list
 * items) and inline code blanked out, keeping every offset, so code is never read as links or headings.
 */
function prose(text) {
  const lines = text.split("\n");
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(lines[i]);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^\s*[`~]+\s*$/.test(lines[i])) fence = null;
      lines[i] = blank(lines[i]);
    } else if (marker) {
      fence = marker[1];
      lines[i] = blank(lines[i]);
    }
  }
  return lines.join("\n").replace(/(`+)[^`\n]*?\1/g, blank);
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
  if (!idCache.has(path)) idCache.set(path, headingIds(read(path)));
  return idCache.get(path);
}

/**
 * Every link target in a page, with its line number: [text](target), ![alt](target), <https://…>,
 * and the definitions of reference-style links; and the problems of reference-style links whose
 * definition is missing.
 */
function links(text) {
  const out = [];
  const missing = [];
  const body = prose(text);
  const lineAt = (index) => body.slice(0, index).split("\n").length;
  for (const match of body.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) out.push({ target: match[1], line: lineAt(match.index) });
  for (const match of body.matchAll(/<(https?:\/\/[^>\s]+)>/g)) out.push({ target: match[1], line: lineAt(match.index) });
  const definitions = new Set();
  for (const match of body.matchAll(/^ {0,3}\[([^\]]+)\]:[ \t]*<?(\S+?)>?(?:[ \t]+["'(].*)?$/gm)) {
    definitions.add(match[1].trim().toLowerCase());
    out.push({ target: match[2], line: lineAt(match.index) });
  }
  for (const match of body.matchAll(/\[([^\]]+)\]\[([^\]]*)\]/g)) {
    const label = (match[2] || match[1]).trim().toLowerCase();
    if (!definitions.has(label)) missing.push({ line: lineAt(match.index), label });
  }
  return { out, missing };
}

const problems = [];
const decode = (value, where, target) => {
  try {
    return decodeURIComponent(value);
  } catch {
    problems.push(`${where}: ${target}: bad percent-encoding`);
    return null;
  }
};

for (const file of files) {
  const path = join(root, file);
  const { out, missing } = links(read(path));
  for (const { line, label } of missing) problems.push(`${file}:${line}: [${label}]: no definition for this reference-style link`);
  for (const { target, line } of out) {
    const where = `${file}:${line}`;
    let local;
    let anchor;
    const repo = target.match(REPO_URL);
    if (repo) {
      const [, ref, rest, hash] = repo;
      const inRepo = decode(rest, where, target);
      if (inRepo === null) continue;
      if (COMMIT.test(ref)) {
        try {
          execFileSync("git", ["cat-file", "-e", `${ref}:${inRepo.replace(/\/$/, "")}`], { cwd: root, stdio: "ignore" });
        } catch {
          problems.push(`${where}: ${target}: ${inRepo} is not in commit ${ref.slice(0, 9)} (or the commit is not fetched)`);
        }
        continue;
      }
      if (ref !== "main") {
        problems.push(`${where}: ${target}: links to the branch or tag ${ref}; link to main, or to a 40-hex commit`);
        continue;
      }
      local = join(root, inRepo);
      anchor = hash?.slice(1);
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) {
      continue; // another site, mailto:, …
    } else {
      const at = target.indexOf("#");
      const part = at < 0 ? target : target.slice(0, at);
      anchor = at < 0 ? undefined : target.slice(at + 1);
      const decoded = decode(part, where, target);
      if (decoded === null) continue;
      local = part ? resolve(dirname(path), decoded) : path;
    }
    const inside = relative(root, local);
    if (inside.startsWith("..") || isAbsolute(inside)) {
      problems.push(`${where}: ${target}: points outside the repository`);
      continue;
    }
    if (!existsSync(local)) {
      problems.push(`${where}: ${target}: ${inside} does not exist`);
      continue;
    }
    if (anchor === undefined) continue;
    if (anchor === "") {
      problems.push(`${where}: ${target}: empty anchor`);
      continue;
    }
    const id = decode(anchor, where, target);
    if (id === null) continue;
    if (statSync(local).isDirectory() || !local.endsWith(".md")) {
      problems.push(`${where}: ${target}: an anchor on something that is not a Markdown page`);
    } else if (!idsOf(local).has(id)) {
      problems.push(`${where}: ${target}: ${relative(root, local)} has no heading #${anchor}`);
    }
  }
}

// The command line reference carries the command's own --help.
const page = read(join(root, HELP_PAGE));
const begin = page.indexOf(HELP_BEGIN);
const end = page.indexOf(HELP_END);
if (begin < 0 || end < begin) {
  problems.push(`${HELP_PAGE}: the ${HELP_BEGIN} … ${HELP_END} block is missing`);
} else {
  const shown = page.slice(begin + HELP_BEGIN.length, end).trim().replace(/^```text\n/, "").replace(/\n```$/, "");
  const help = execFileSync(process.execPath, [join(root, "packages/voxnormweb/bin/voxnormweb.js"), "--help"], { encoding: "utf8" }).replace(/\r\n?/g, "\n").trimEnd();
  if (shown !== help) problems.push(`${HELP_PAGE}: the --help block differs from \`voxnormweb --help\`; paste the command's output between the markers`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} problem(s) in ${files.length} Markdown files.`);
  process.exit(1);
}
console.log(`Docs OK: ${files.length} Markdown files, every link and anchor checked, --help current.`);
