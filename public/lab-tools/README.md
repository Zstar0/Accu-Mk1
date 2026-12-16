# Lab tools (static)

Browser-only tools built by lab staff, served as plain files next to the app.
They have no backend and make no network calls beyond their own files.

The layout mirrors the staff tools repos, so a tool is copied in unchanged:

- `theme.js`, `theme.css`: the shared light/dark theme from the repo root.
- `tools/accumol/`: AccuMol (peptide structures, masses, isotope patterns).

## AccuMol

- Source: `ValenceAnalytical/tools-josh`, branch `peptide-draw`. First copy: commit
  `0a0cb88`. Current copy: Josh's update bundle of 2026-12-10 (adds predicted NMR,
  Bruker spectrum overlay and a ring tool); its commit was not recorded.
- Copied: `index.html`, `app.js`, `app.css`, `worker.js`, `worker3d.js`,
  `workernmr.js`, `lib/`, `data/` (with `data/nmr/`), `vendor/`. No file is edited;
  a bundle that arrives with Windows line endings is copied with LF.
- Left out on purpose: `examples/` (a working draft; the tool starts on a blank
  page; the last Library menu entry, the ChemDraw example, does nothing), the tool's own `README.md`, `test/`, `sample_input/`,
  `expected_output/`, `scripts/`, `package*.json`, and the old
  `tools/peptide-draw/` redirect page.
- To update: copy the same files again from a newer commit and change the
  source line above. The repo ignores `data/`: after copying, check that
  `git ls-files public/lab-tools | wc -l` matches the file count on disk. The tool's own tests live in the source repo (`node --test`).
- Linked from the sidebar under AccuMark Tools. nginx serves `/lab-tools/`
  with `no-cache` and a real 404 for missing files (see `nginx.conf`).
