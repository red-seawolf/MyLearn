#!/usr/bin/env node
/**
 * scan-my-work.mjs — inventory YOUR real work from YOUR machine.
 *
 * Runs entirely on your computer. Nothing is uploaded, nothing is sent
 * anywhere. It writes one file, my-work-inventory.json, which you then
 * import into the Work & Savings Dashboard.
 *
 *   node tools/scan-my-work.mjs
 *   node tools/scan-my-work.mjs --root "D:\\Work" --root "C:\\Users\\me\\OneDrive"
 *   node tools/scan-my-work.mjs --email you@company.com
 *
 * Detects three streams of work:
 *   Power BI  — .pbix .pbit .pbip .rdl .dax .pq files
 *   VS Code   — git repositories and .code-workspace projects
 *   Android   — Gradle/Manifest projects and built .apk/.aab artifacts
 *
 * For git projects it measures real effort signals: your commit count,
 * the number of distinct days you actually worked on it, and the span
 * from first to last commit. Those are facts from your own history, not
 * estimates.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

// ---------------------------------------------------------------- config

const args = process.argv.slice(2);
const flag = (name) => {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === `--${name}` && args[i + 1]) out.push(args[++i]);
  }
  return out;
};
const has = (name) => args.includes(`--${name}`);

if (has("help") || has("h")) {
  console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]);
  process.exit(0);
}

const HOME = os.homedir();
const MAX_DEPTH = Number(flag("depth")[0] || 6);
const OUT = flag("out")[0] || "my-work-inventory.json";

// Directories that never contain your authored work, only machine noise.
const SKIP = new Set([
  "node_modules", ".git", ".svn", ".hg", "vendor", "bower_components",
  "AppData", "Library", "Applications", "Windows", "Program Files",
  "Program Files (x86)", "ProgramData", "$Recycle.Bin", "System Volume Information",
  ".gradle", ".m2", ".nuget", ".cargo", ".rustup", ".npm", ".cache", ".venv",
  "venv", "env", "__pycache__", "dist", "out", "target", ".next", ".nuxt",
  "Pods", "DerivedData", ".idea", ".vs", "bin", "obj", "packages",
  "OneDriveTemp", "Temp", "tmp", ".Trash", ".local", ".config",
]);

function defaultRoots() {
  const candidates = [
    HOME,
    path.join(HOME, "Documents"),
    path.join(HOME, "Desktop"),
    path.join(HOME, "Downloads"),
    path.join(HOME, "Projects"),
    path.join(HOME, "projects"),
    path.join(HOME, "source"),
    path.join(HOME, "src"),
    path.join(HOME, "repos"),
    path.join(HOME, "dev"),
    path.join(HOME, "workspace"),
    path.join(HOME, "AndroidStudioProjects"),
    path.join(HOME, "Power BI"),
    path.join(HOME, "PowerBI"),
  ];
  // OneDrive / business sync folders are where most Power BI files actually live.
  try {
    for (const entry of fs.readdirSync(HOME, { withFileTypes: true })) {
      if (entry.isDirectory() && /^OneDrive/i.test(entry.name)) {
        candidates.push(path.join(HOME, entry.name));
        for (const sub of ["Documents", "Desktop", "Power BI", "Reports"]) {
          candidates.push(path.join(HOME, entry.name, sub));
        }
      }
    }
  } catch { /* home unreadable — the explicit roots still work */ }

  const seen = new Set();
  return candidates.filter((p) => {
    const real = path.resolve(p);
    if (seen.has(real)) return false;
    seen.add(real);
    try { return fs.statSync(real).isDirectory(); } catch { return false; }
  });
}

const roots = flag("root").length ? flag("root").map((r) => path.resolve(r)) : defaultRoots();

// ------------------------------------------------------------------ git

function git(cwd, gitArgs) {
  try {
    return execFileSync("git", gitArgs, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 32 * 1024 * 1024,
      timeout: 20000,
    }).trim();
  } catch {
    return null;
  }
}

let userEmails = flag("email");
if (!userEmails.length) {
  const configured = git(HOME, ["config", "--global", "user.email"]);
  if (configured) userEmails = [configured];
}

/** Real effort signals pulled from your own commit history. */
function gitEffort(repoDir) {
  const inside = git(repoDir, ["rev-parse", "--is-inside-work-tree"]);
  if (inside !== "true") return null;

  const authorArgs = userEmails.flatMap((e) => ["--author", e]);
  const log = git(repoDir, ["log", "--no-merges", ...authorArgs, "--date=short", "--pretty=%ad"]);
  if (log === null) return null;

  const dates = log ? log.split("\n").filter(Boolean) : [];
  const allLog = git(repoDir, ["log", "--no-merges", "--date=short", "--pretty=%ad"]);
  const allDates = allLog ? allLog.split("\n").filter(Boolean) : [];

  // Lines you added/removed — a size signal that survives squashed commits.
  let added = 0, removed = 0;
  const stat = git(repoDir, ["log", "--no-merges", ...authorArgs, "--numstat", "--pretty=tformat:"]);
  if (stat) {
    for (const line of stat.split("\n")) {
      const [a, r] = line.split("\t");
      if (a && a !== "-") added += Number(a) || 0;
      if (r && r !== "-") removed += Number(r) || 0;
    }
  }

  // A shallow clone (git clone --depth N) hides history and would
  // understate effort. Flag it rather than reporting a wrong number.
  const shallow = fs.existsSync(path.join(repoDir, ".git", "shallow")) ||
    git(repoDir, ["rev-parse", "--is-shallow-repository"]) === "true";

  const uniqueDays = [...new Set(dates)].sort();
  return {
    shallow,
    yourCommits: dates.length,
    totalCommits: allDates.length,
    activeDays: uniqueDays.length,
    firstCommit: uniqueDays[0] || null,
    lastCommit: uniqueDays[uniqueDays.length - 1] || null,
    linesAdded: added,
    linesRemoved: removed,
    branch: git(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]),
    remote: git(repoDir, ["config", "--get", "remote.origin.url"]),
  };
}

// ------------------------------------------------------------- detection

const POWERBI_EXT = new Set([".pbix", ".pbit", ".pbip", ".rdl", ".dax", ".pq", ".bim", ".tmdl"]);
const ANDROID_ARTIFACT = new Set([".apk", ".aab"]);

const found = new Map(); // key -> item, de-duplicated by resolved path

function record(key, item) {
  if (!found.has(key)) found.set(key, item);
  else Object.assign(found.get(key), item); // later, richer detection wins
}

function safeStat(p) {
  try { return fs.statSync(p); } catch { return null; }
}

function isAndroidProject(dir, names) {
  if (names.has("AndroidManifest.xml")) return true;
  for (const g of ["build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"]) {
    if (!names.has(g)) continue;
    try {
      const text = fs.readFileSync(path.join(dir, g), "utf8");
      if (/com\.android|android\s*\{|agp|androidApplication/i.test(text)) return true;
    } catch { /* unreadable gradle file — fall through to other signals */ }
  }
  return false;
}

let scanned = 0;

function walk(dir, depth) {
  if (depth > MAX_DEPTH) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // permission denied — skip quietly, this is someone's whole disk
  }

  scanned++;
  if (scanned % 400 === 0) process.stderr.write(`  …scanned ${scanned} folders\r`);

  const names = new Set(entries.map((e) => e.name));
  const stat = safeStat(dir);

  // --- a git repository is one unit of work, not many ---------------------
  if (names.has(".git")) {
    const effort = gitEffort(dir);
    if (effort && (effort.yourCommits > 0 || effort.totalCommits > 0)) {
      const android = isAndroidProject(dir, names) ||
        fs.existsSync(path.join(dir, "app", "src", "main", "AndroidManifest.xml"));
      record(dir, {
        stream: android ? "Android" : "VS Code",
        title: path.basename(dir),
        path: dir,
        detectedBy: android ? "gradle/manifest + git" : "git repository",
        git: effort,
        modified: stat ? stat.mtime.toISOString().slice(0, 10) : null,
      });
    }
    // Do not descend into a repo's subfolders — the repo is the work item.
    return;
  }

  // --- non-git Android project -------------------------------------------
  if (isAndroidProject(dir, names)) {
    record(dir, {
      stream: "Android",
      title: path.basename(dir),
      path: dir,
      detectedBy: "gradle/manifest",
      git: null,
      modified: stat ? stat.mtime.toISOString().slice(0, 10) : null,
    });
    return;
  }

  for (const entry of entries) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (SKIP.has(entry.name)) continue;
      if (entry.name.startsWith(".") && entry.name !== ".vscode") continue;
      // A .pbip project is a folder, not a file.
      if (entry.name.endsWith(".pbip") || entry.name.endsWith(".Report") || entry.name.endsWith(".SemanticModel")) {
        const st = safeStat(full);
        record(full, {
          stream: "Power BI",
          title: entry.name.replace(/\.(pbip|Report|SemanticModel)$/, ""),
          path: full,
          detectedBy: "PBIP project folder",
          modified: st ? st.mtime.toISOString().slice(0, 10) : null,
        });
        continue;
      }
      walk(full, depth + 1);
      continue;
    }

    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();

    if (POWERBI_EXT.has(ext)) {
      const st = safeStat(full);
      record(full, {
        stream: "Power BI",
        title: path.basename(entry.name, ext),
        path: full,
        detectedBy: `${ext} file`,
        sizeMB: st ? +(st.size / 1048576).toFixed(2) : null,
        created: st && st.birthtime ? st.birthtime.toISOString().slice(0, 10) : null,
        modified: st ? st.mtime.toISOString().slice(0, 10) : null,
      });
    } else if (ANDROID_ARTIFACT.has(ext)) {
      const st = safeStat(full);
      record(full, {
        stream: "Android",
        title: path.basename(entry.name, ext),
        path: full,
        detectedBy: `${ext} build artifact`,
        sizeMB: st ? +(st.size / 1048576).toFixed(2) : null,
        modified: st ? st.mtime.toISOString().slice(0, 10) : null,
      });
    } else if (ext === ".code-workspace") {
      const st = safeStat(full);
      record(full, {
        stream: "VS Code",
        title: path.basename(entry.name, ext),
        path: full,
        detectedBy: "VS Code workspace",
        modified: st ? st.mtime.toISOString().slice(0, 10) : null,
      });
    }
  }
}

// ------------------------------------------------------------------- run

console.error("Scanning your machine for Power BI, VS Code and Android work…");
console.error(`Identity for git effort: ${userEmails.length ? userEmails.join(", ") : "(none — pass --email)"}`);
console.error("Roots:");
for (const r of roots) console.error(`  ${r}`);
console.error("");

for (const root of roots) walk(root, 0);
process.stderr.write(" ".repeat(40) + "\r");

const items = [...found.values()].sort((a, b) => (b.modified || "").localeCompare(a.modified || ""));

const summary = { "Power BI": 0, "VS Code": 0, Android: 0 };
for (const it of items) summary[it.stream] = (summary[it.stream] || 0) + 1;

const inventory = {
  schema: "work-savings-inventory/v1",
  generatedAt: new Date().toISOString(),
  machine: { platform: process.platform, hostname: os.hostname() },
  identity: userEmails,
  rootsScanned: roots,
  foldersScanned: scanned,
  summary,
  items,
};

fs.writeFileSync(OUT, JSON.stringify(inventory, null, 2));

const shallowCount = items.filter((i) => i.git && i.git.shallow).length;

console.error("─".repeat(58));
console.error(`Power BI : ${summary["Power BI"]}`);
console.error(`VS Code  : ${summary["VS Code"]}`);
console.error(`Android  : ${summary["Android"]}`);
console.error("─".repeat(58));
console.error(`${items.length} work items written to ${path.resolve(OUT)}`);
console.error("");
if (shallowCount) {
  console.error(`Note: ${shallowCount} repo(s) are shallow clones, so their commit`);
  console.error("      counts understate real effort. Run `git fetch --unshallow`");
  console.error("      in those folders and re-scan for accurate history.");
  console.error("");
}
console.error("Next: open your dashboard, click Import, and paste this file's contents.");
