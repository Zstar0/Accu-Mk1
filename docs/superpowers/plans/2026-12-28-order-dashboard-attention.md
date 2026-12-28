# Order Dashboard Attention Page Implementation Plan

> **For agentic workers:** executed natively in one session (superpowers:executing-plans), with one independent review of the whole branch at the end.

**Goal:** Replace Outstanding Orders with a server-computed SLA At Risk list and attention cards.

**Architecture:** One new read-only endpoint reuses the Ready to Publish loader and row engine through an opt-in flag. The page is a shell over sections that load and fail on their own.

**Tech Stack:** FastAPI, SQLAlchemy, React, TanStack Query, recharts.

**Spec:** `docs/superpowers/specs/2026-12-28-order-dashboard-attention-design.md`; look: `docs/superpowers/specs/assets/2026-12-28-order-dashboard/comp.html`

## Global Constraints

- Ready to Publish output does not change. No database change, no writes.
- SLA values use the shared `SlaBreakdownTooltip` (through `SlaCell`).
- A failed source shows "Unavailable", never 0.
- npm only. No em dashes in new copy.
- Never run two backend pytest processes at once against the dev Postgres.

## Decisions added after the comp

- An order with one listed sample is a single row.
- Parking precedence: On Hold, then Waiting on Customer, then schedule. One entry per sample.
- "Ready to publish" needs at least one live line and none pending. No live lines reads "No tests recorded".
- Test names come from the service catalog, falling back to the keyword.
- `WP-` is stripped (`shortOrder`) before opening Order Status, which filters on the bare number.

## Review Focus

- Received sample with no live lines: must not read as finished.
- Sample with two parking reasons: one entry, hold wins.
- Samples with no order number: not grouped under a clickable order.
- Summary request failing: "Unavailable", not 0.
- Month with no new customers: shown as 0, not skipped.

### Task 1: At-risk engine

**Files:** modify `backend/ready_to_publish.py`; create `backend/sla_at_risk.py`, `backend/tests/test_sla_at_risk.py`; extend `backend/tests/test_ready_to_publish.py`.

**Produces:** `build_ready_rows(..., include_unready: bool = False)`; `build_at_risk(rows, *, waiting: Iterable[FlagIn], waiting_type: FlagTypeIn | None, titles: Mapping[str, str]) -> {"rows", "parked", "totals"}`. Rows gain `waiting_on: list[str]` and `ready: bool`. Parked entries are `{sample_id, order, client, label, color, title, since}`. Totals are `late, at_risk, orders, parked`.

- [ ] Failing tests for each at-risk rule, parking reason and precedence, no lines, name mapping, sort order, and default output unchanged
- [ ] Implement, run, commit

### Task 2: Endpoint

**Files:** modify `backend/main.py`, `backend/ready_to_publish_cache.py` (type hint only); create `backend/tests/test_api_reports_sla_at_risk.py`.

**Consumes:** Task 1. **Produces:** `GET /reports/sla-at-risk` -> `{generated_at, rows, parked, totals}`; `_load_sla_at_risk_extras(db)` -> `{waiting, waiting_type, titles}`; cache key `"sla_at_risk"`.

- [ ] Failing tests: 401, payload, test orders excluded, 503, cached and cleared by `invalidate()`, engine keys all declared on the models
- [ ] Implement, run, commit

### Task 3: Page

**Files:** modify `src/lib/api.ts`, `src/hooks/use-ready-to-publish-count.ts` (additive `isLoading`, `isError`), `src/components/dashboard/OrderDashboard.tsx`; create `SlaAtRiskCard.tsx`, `AttentionCards.tsx`, `DashboardCharts.tsx` and `OrderDashboard.test.tsx` in `src/components/dashboard/`.

- [ ] Failing tests: grouping, single row, click targets, failed and empty states, no zero on error, partial month
- [ ] Implement, run, commit

### Task 4: Verify

- [ ] Backend suite on master then branch, one after the other; compare failure sets
- [ ] `npm run typecheck`, lint on changed files, vitest
- [ ] Run on real-shaped data; report the count and age of the late list
- [ ] Independent review, fixes, changelog entry, commit
