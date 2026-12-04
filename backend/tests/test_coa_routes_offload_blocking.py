"""Async routes must not run the blocking COA helpers ON the event loop.

These helpers call the Integration Service (requests, 15 s timeout) and then
open a SECOND DB session (sub_samples.service._apply_variance_override). Run on
the loop, they stop finished requests from handing back their pooled
connections, so that second checkout waits the full 30 s pool timeout and the
whole API freezes with QueuePool 500s (incident 2026-12-03, Generate COA).
In an async def they must go through `await run_in_threadpool(...)`.
"""
import ast
import pathlib

BLOCKING = {
    "fetch_sample_services",
    "a_la_carte_verdict",
    "build_native_sections",
    "build_coa_wire_document",
    "build_vial_wire_document",
    "cascade_parent_add_to_vials",
    "replace_analyte_slot",
}
# Same class, left out of the 1.61.2 hotfix (write paths, no incident seen).
# Any other occurrence fails this test.
KNOWN_UNFIXED = {
    ("add_sample_analysis", "cascade_parent_add_to_vials"),
    ("replace_analyte", "replace_analyte_slot"),
}
MAIN = pathlib.Path(__file__).resolve().parents[1] / "main.py"


def _tree():
    return ast.parse(MAIN.read_text(encoding="utf-8"))


def _calls_on_loop(fn):
    """Calls made directly in fn's body, skipping nested defs and lambdas."""
    stack = list(fn.body)
    while stack:
        node = stack.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
            continue
        if isinstance(node, ast.Call):
            f = node.func
            name = f.id if isinstance(f, ast.Name) else getattr(f, "attr", None)
            if name:
                yield name, node.lineno
        stack.extend(ast.iter_child_nodes(node))


def test_async_defs_offload_blocking_coa_helpers():
    bad = sorted(
        f"{fn.name} calls {name} at main.py:{line}"
        for fn in ast.walk(_tree()) if isinstance(fn, ast.AsyncFunctionDef)
        for name, line in _calls_on_loop(fn)
        if name in BLOCKING and (fn.name, name) not in KNOWN_UNFIXED
    )
    assert not bad, "wrap in await run_in_threadpool(...):\n" + "\n".join(bad)


def test_hplc_analysis_reads_are_sync_routes():
    # A plain def runs in the threadpool, so its DB reads never hold the loop.
    defs = {n.name: n for n in ast.walk(_tree())
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
    for name in ("get_hplc_analyses", "get_analyses_by_sample_prep"):
        assert isinstance(defs[name], ast.FunctionDef), f"{name} must be a plain def"
