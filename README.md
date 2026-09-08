# MyLearn — Work &amp; Savings Ledger

Track what I build across **Power BI**, **VS Code** and **Android**, measure it
against published global benchmarks, and keep a running record of what it saved
the company.

**Live dashboard:** https://claude.ai/code/artifact/736fd088-c926-4175-bc26-2fd68618d9db

---

## Why this exists

The savings figure only means something if it comes from real work. Nothing in
this repository invents a number: the scanner reads *your* machine, the
benchmarks come from published studies (every one cited in
[`docs/benchmarks.md`](docs/benchmarks.md)), and the dashboard shows clearly
marked example rows only until your first real item exists.

## Getting your work in

The dashboard runs in the cloud and cannot see your PC. The scanner bridges
that: it runs locally, reads nothing but file names and your own git history,
uploads nothing, and writes a single JSON file you paste into the dashboard.

```bash
# macOS / Linux / Windows with Node installed
node tools/scan-my-work.mjs

# Windows without Node (Power BI Desktop machines)
powershell -ExecutionPolicy Bypass -File tools/Scan-MyWork.ps1
```

Useful flags:

```bash
node tools/scan-my-work.mjs --root "D:\Work" --root "C:\Users\me\OneDrive - Contoso"
node tools/scan-my-work.mjs --email you@company.com   # whose commits count as yours
node tools/scan-my-work.mjs --depth 8                 # search deeper
```

Then open the dashboard → **Import from scan** → paste `my-work-inventory.json`.

### What it finds

| Stream | Detected from |
|---|---|
| Power BI | `.pbix` `.pbit` `.rdl` `.dax` `.pq` `.bim` `.tmdl` files and `.pbip` project folders |
| VS Code | git repositories and `.code-workspace` files |
| Android | Gradle/Manifest projects and `.apk` / `.aab` artifacts |

For git projects it also reads real effort signals — your commit count, the
number of distinct days you worked on it, first and last commit, lines added.
A shallow clone is flagged, because its history would understate your effort.

The scan knows *what* you built and *how long you worked on it*. It cannot know
what manual work you replaced, so those fields import as zero for you to fill in
— and that is the field the recurring saving depends on.

## The two savings models

Kept strictly separate so nothing is ever counted twice:

| Model | Formula | Counted |
|---|---|---|
| **A — recurring time saved** | `(manual hours per run × runs per year − your upkeep) × your internal rate` | every year |
| **B — outsourcing avoided** | `agency quote − what it cost you to build in-house` | once, in the year delivered |

Speed against the benchmark (`benchmark hours ÷ your hours`) is reported as a
productivity result and **deliberately excluded** from the money total — adding
it would double-count Model B.

## Rates

Defaults are Thai-market and editable in the dashboard's *Rates &amp; assumptions*
panel. Note that ฿400/hr and $45/hr are **not** the same number in two
currencies — ฿400 ≈ $12. The ledger therefore uses one internal cost (yours) and
lets you choose whether the avoided quote is a **local** or a **global** agency.

| Setting | Default | Basis |
|---|---|---|
| Your internal cost | ฿400/hr | PayScale Thailand average × 1.4 employer burden ÷ 170 h |
| Local agency | ฿1,200/hr | Asia contract band of $30–70/hr at current FX |
| Global agency | $120/hr | Mid of US $100–200 and W. Europe $80–150 |
| FX | 32.87 ฿/$ | 7 September 2026 |

## Layout

```
dashboard/work-savings-dashboard.html   the dashboard (published as the artifact above)
tools/scan-my-work.mjs                  local scanner, Node, no dependencies
tools/Scan-MyWork.ps1                   local scanner, Windows PowerShell 5.1+
docs/benchmarks.md                      every benchmark, with its source and workings
```

## Privacy

Both scanners run entirely on your machine and make no network calls. The output
file stays on your disk until you choose to paste it in. The dashboard's stored
ledger is private to you unless you share the artifact.
