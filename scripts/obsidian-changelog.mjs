#!/usr/bin/env node
// Writes a commit into the Obsidian vault changelog (called by the git post-commit hook).
//   <vault>/ProductDocs/Changelog/<repo>/Code/<date hash subject>.md   one note per commit
//   <vault>/ProductDocs/Changelog/<repo>/Features.md | Bug Fixes.md    newest entry first
// Usage: node scripts/obsidian-changelog.mjs [commit-ish]   (default HEAD; safe to re-run)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const VAULT = process.env.OBSIDIAN_VAULT ?? "C:\\Users\\abhis\\OneDrive\\Documents\\Obsidian Vault";
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();

try {
  const ref = process.argv[2] ?? "HEAD";
  const root = git("rev-parse", "--show-toplevel");
  const repo = path.basename(root);
  const [hash, branch, author, iso, subject] = git("show", "-s", "--format=%H%n%D%n%an%n%aI%n%s", ref).split("\n");
  const body = git("show", "-s", "--format=%b", ref);
  const co = /^co-authored-by:/i;
  const text = body.split("\n").filter((l) => !co.test(l)).join("\n").trim();
  const stat = git("show", "--stat=100", "--format=", ref);
  const short = hash.slice(0, 7);
  const date = iso.slice(0, 10);

  // Conventional "type(scope): subject" first; otherwise fall back to keywords.
  const m = subject.match(/^(\w+)(?:\(([^)]+)\))?!?:\s*(.+)$/);
  const type = m?.[1]?.toLowerCase() ?? "";
  const scope = m?.[2] ?? "";
  const title = m?.[3] ?? subject;
  let kind = "other";
  if (type === "fix" || (!m && /\b(fix|bug|hotfix|patch|resolve)/i.test(subject))) kind = "fix";
  else if (type === "feat" || (!m && /\b(add|implement|introduce|support|phase \d|build|create)/i.test(subject))) kind = "feature";

  const dir = path.join(VAULT, "ProductDocs", "Changelog", repo);
  const codeDir = path.join(dir, "Code");
  mkdirSync(codeDir, { recursive: true });
  const safe = subject.replace(/[\\/:*?"<>|#^[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
  const noteName = `${date} ${short} ${safe}`;
  const notePath = path.join(codeDir, `${noteName}.md`);
  if (existsSync(notePath)) process.exit(0); // already recorded

  const branchName = (branch.split(", ").find((b) => b.startsWith("HEAD -> "))?.slice(8)) ?? git("rev-parse", "--abbrev-ref", "HEAD");
  writeFileSync(
    notePath,
    `---\ntype: change\nrepo: ${repo}\ncommit: ${hash}\nbranch: ${branchName}\nauthor: ${author}\ndate: ${iso}\nkind: ${kind}\nscope: "${scope}"\ntitle: ${JSON.stringify(title)}\ntags: [changelog, code]\n---\n\n# ${title}\n\n${text}\n\n## Files changed\n\`\`\`\n${stat}\n\`\`\`\n`,
  );

  if (kind === "other") process.exit(0);
  const file = path.join(dir, kind === "fix" ? "Bug Fixes.md" : "Features.md");
  const heading = `# ${repo} ${kind === "fix" ? "bug fixes" : "feature updates"}\n`;
  const label = kind === "fix" ? "🐛 Fix" : "✨ Feature";
  const entry = `## ${date} · ${label}${scope ? ` · ${scope}` : ""}\n**${title}**\n\n${text ? `${text}\n\n` : ""}Code: [[${noteName}]]\n`;
  const existing = existsSync(file) ? readFileSync(file, "utf8") : heading;
  const nl = existing.indexOf("\n");
  writeFileSync(file, `${existing.slice(0, nl + 1)}\n${entry}\n${existing.slice(nl + 1).replace(/^\n+/, "")}`);
} catch (e) {
  // A changelog problem must never block or fail a commit.
  console.error(`obsidian-changelog: ${e.message}`);
}
