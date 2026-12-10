# Lab tools (static)

Browser-only tools built by lab staff, served as plain files next to the app.
They have no backend and make no network calls beyond their own files.

The layout mirrors the staff tools repos, so a tool is copied in unchanged:

- `theme.js`, `theme.css`: the shared light/dark theme from the repo root.
- `tools/accumol/`: AccuMol (peptide structures, masses, isotope patterns).

## AccuMol

- Source: `ValenceAnalytical/tools-josh`, branch `peptide-draw`, commit `0a0cb88`.
- Copied: `index.html`, `app.js`, `app.css`, `worker.js`, `worker3d.js`, `lib/`,
  `data/`, `vendor/`. No file is edited.
- Left out on purpose: `examples/` (a working draft; without it the tool opens
  on the first library entry), `test/`, `sample_input/`, `expected_output/`,
  `scripts/`, `package*.json`.
- To update: copy the same files again from a newer commit and change the
  commit above. The tool's own tests live in the source repo (`node --test`).
- Linked from the sidebar under AccuMark Tools. nginx serves `/lab-tools/`
  with `no-cache` and a real 404 for missing files (see `nginx.conf`).
