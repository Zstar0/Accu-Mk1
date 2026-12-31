# AI Workspace Plan 1: Tasks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Mk1 tasks four visibility levels, a Review status with the one thing needed from the person, an "AI do it" switch, a one-call hand back, title edits, and a My Tasks page that opens on what is waiting on you.

**Architecture:** Everything hangs on the two gates the flags module already has: one SQL predicate (`seams.visibility_clause`) on every list, and one point gate (`service.get_visible_flag`) on every read and write. A new pure module, `backend/flags/visibility.py`, owns the task-level rules and is wired into both gates and into the live-update audience, so no list or route re-derives the rule. The frontend extends the existing Tasks page and flag components; no new page.

**Tech Stack:** FastAPI 0.115, SQLAlchemy 2, pydantic 2.9, pytest (SQLite in memory for service tests), React + TanStack Query + TanStack Table, vitest, shadcn/ui.

**Spec:** `C:/tmp/Accu-Mk1-ai-workspace/docs/superpowers/specs/2026-12-05-ai-workspace-design.md`, sections 4, 6.4, the `group` parts of 6.8, and 9 (plan 1). Read section 4 before Task 1.

**Base:** `origin/master` `3e5ba66c` (v1.67.0). Line numbers below were read there.

## Global Constraints

- **Additive only.** Every new column has a default that keeps today's behaviour. Every existing row is `team`. No existing test may need its expectation changed; if one fails, stop and report.
- **Branch and worktree.** `feat/tasks-workspace` off `origin/master`, in its own worktree `C:/tmp/Accu-Mk1-tasks-workspace`. Run `git branch --unset-upstream` after creating it. Never work in `C:/Users/forre/OneDrive/Documents/GitHub/Accumark-Workspace/Accu-Mk1`.
- **Commits.** `git commit -- <paths>` with explicit paths only. End every message with the Co-Authored-By trailer your session is told to use. Do not push; Task 13 opens the PR only on the Handler's word.
- **Line endings are LF.** After `git add`, `git ls-files --eol <file>` must show `i/lf`. The Write tool and Bash heredocs write CRLF on this machine: strip with `sed -i 's/\r$//' <file>`.
- **No em dashes** in code comments, UI copy, test names, commit messages or docs.
- **Frontend is npm only.** Never pnpm.
- **The flags module stays neutral.** `backend/flags/` has no FK to host tables and reaches host code only through `flags/seams.py`. `group_id` is a plain INTEGER.
- **`response_model` drops undeclared keys.** Every new field must be declared on the pydantic model AND returned by the route, or it silently disappears.
- **Migrations** are strings appended to the list in `_run_migrations()` in `backend/database.py`, run on every boot. No Alembic.
- **Backend tests.** Run from `backend/` with a venv that lives OUTSIDE `backend/` (`pip install -r backend/requirements.txt pytest pytest-asyncio`). Run ONE suite at a time. Tests that import `main` connect to the host dev Postgres and run boot DDL, so this branch's ALTERs will be applied there; that is additive and expected.
- **Shared test support.** Task 1 creates `backend/tests/flags_workspace_support.py`. Every backend test file in this plan imports its helpers from there and defines only `@pytest.fixture def db(): yield from make_db()`. Route tests copy the `client` fixture from `backend/tests/test_flags_routes.py:11` (it logs in as user 42).
- **Exact UI copy** (use verbatim): levels are `Private`, `Group`, `Lab team`, `Everyone`. Status label `Review`. Row prefix `Needs from you:`. Switch label `AI do it`. Refusal text: `A private or group task can't be tied to a sample, order or worksheet. Change it to Lab team first.`
- **Values from the spec:** `needs_from_you` max 500 characters. Title max 300. Review dot colour `#a855f7`. Status order: open, in_progress, blocked, review, resolved, closed.

## Review Focus

1. **Someone reassigned off a private task.** `assign` leaves the old assignee as a watcher, so they still see it. That is intended (they were on it). Pinned in Task 3.
2. **A member removed from a group while their browser is open.** They must stop receiving that group's live updates within 60 seconds, not at their next page load. Pinned in Task 4.
3. **Slack control text in `needs_from_you`** (`<!channel>`, `*bold*`). The DM must show it escaped. Pinned in Task 2.
4. **A task narrowed to private while another person has its thread open.** Their next comment or status change must answer "not found", the same text as a missing task. Pinned in Task 6.
5. **A browser tab left open across the deploy** receives a status it has no label for. Every status display must fall back to the raw text and never render blank or throw. Pinned in Task 10.

---

## File Structure

| File | Responsibility |
|---|---|
| `backend/flags/visibility.py` (new) | Task-level visibility: levels, the SQL clause, the point check, the lab-free rule, the live audience |
| `backend/flags/models.py` | New columns |
| `backend/flags/catalog.py` | `review` status and transitions |
| `backend/flags/schemas.py` | Request and response shapes |
| `backend/flags/service.py` | Create, set visibility, AI request, hand back, retitle, mentions, filters |
| `backend/flags/routes.py` | Five new routes, new list params |
| `backend/flags/seams.py` | `visibility_clause` ANDs the task-level clause |
| `backend/flags/bus.py` | `users` and `strict` in the audience; subscription refresh |
| `backend/flags/permissions.py` | `can_change_visibility` |
| `backend/database.py` | Migration strings |
| `backend/ready_to_publish.py` | `review` counts as open |
| `backend/slack_notify/messages.py` | `Review` label and the needs line |
| `backend/groups/service.py` | Refuse deleting a group that has tasks |
| `src/lib/flags-api.ts`, `src/hooks/use-flags.ts` | Types, endpoint functions, hooks |
| `src/components/flags/flag-status.ts` | The one open-status list |
| `src/components/flags/flag-visibility.ts` (new) | Level labels and helpers |
| `src/components/flags/VisibilitySelect.tsx` (new) | The level picker, shared by the dialog and the thread |
| `src/components/tasks/*` | Tabs, list hook, cells |
| `src/components/flags/RaiseFlagButton.tsx`, `FlagThread.tsx` | Dialog and thread controls |

---

### Task 1: Columns, models and response fields

**Files:**
- Modify: `backend/flags/models.py` (`FlagFlag`, `FlagComment`, `FlagEvent`)
- Modify: `backend/database.py` (append to the `_run_migrations` list, after the flags block near line 1426)
- Modify: `backend/flags/schemas.py` (`FlagResponse`, `CommentResponse`, `EventResponse`)
- Create: `backend/tests/flags_workspace_support.py`
- Test: `backend/tests/test_flags_workspace_columns.py`

**Interfaces:**
- Produces, in `flags_workspace_support.py` (later tasks' tests use these names):
  - `make_db()`: a generator that builds the in-memory SQLite session the way `tests/test_flags_activity.py:11` does, sets an `InMemoryEventSink`, seeds builtin types, registers the entity types `sample`, `sub_sample` and `document` with permissive lambdas, clears `GROUPS`, and installs `seams.set_membership_resolver(lambda db, u: (frozenset(GROUPS.get(u.id, ())), u.role == "admin"))`.
  - `GROUPS: dict[int, set[int]]` (user id to group ids), filled by tests.
  - `_user(id)`, `_admin(id)`, `_agent(id)`: `SimpleNamespace(id=id, role=..., email=..., is_active=True)` with roles `standard`, `admin`, `agent`.
  - `_raise(db, actor, title, assignee=None)`: a blocker on `sub_sample` 1, as in `test_flags_activity.py`.
  - `_raise_general(db, actor, title, assignee=None)`: an unanchored task (`entity_type=None`) with a global type, created the way `tests/test_flags_general_tasks.py:57` does.
  - `_private(db, actor, title, assignee=None)` and `_group(db, actor, title, group_id, assignee=None)`: `_raise_general`, then set `visibility` (and `group_id`) on the row and commit. They write the row directly so Tasks 3 and 4 do not depend on Task 5.
- Produces: `FlagFlag.visibility: str` (default `"team"`), `.group_id: Optional[int]`, `.ai_requested_at: Optional[datetime]`, `.ai_requested_by: Optional[int]`, `.needs_from_you: Optional[str]`, `.ai_last_at: Optional[datetime]`; `FlagEvent.via`, `FlagEvent.via_connection_id`, `FlagComment.via`, `FlagComment.via_connection_id` (all nullable, unwritten in this plan).

- [ ] **Step 1: Write the failing test**

```python
def test_new_flag_defaults(db):
    f = _raise(db, actor=1, title="t")           # same helper shape as test_flags_activity.py
    assert f.visibility == "team"
    assert (f.group_id, f.ai_requested_at, f.ai_requested_by, f.needs_from_you, f.ai_last_at) == (None,) * 5

def test_response_models_declare_the_new_fields():
    from flags.schemas import FlagResponse, CommentResponse, EventResponse
    assert {"visibility", "group_id", "ai_requested_at", "ai_requested_by",
            "needs_from_you", "ai_last_at"} <= set(FlagResponse.model_fields)
    assert "via" in CommentResponse.model_fields and "via" in EventResponse.model_fields

def test_migrations_add_every_column():
    import inspect, database
    src = inspect.getsource(database._run_migrations)
    for needle in ("flag_flags ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'team'",
                   "flag_flags ADD COLUMN IF NOT EXISTS group_id INTEGER",
                   "flag_flags ADD COLUMN IF NOT EXISTS ai_requested_at TIMESTAMP",
                   "flag_flags ADD COLUMN IF NOT EXISTS ai_requested_by INTEGER",
                   "flag_flags ADD COLUMN IF NOT EXISTS needs_from_you TEXT",
                   "flag_flags ADD COLUMN IF NOT EXISTS ai_last_at TIMESTAMP",
                   "flag_events ADD COLUMN IF NOT EXISTS via TEXT",
                   "flag_events ADD COLUMN IF NOT EXISTS via_connection_id INTEGER",
                   "flag_comments ADD COLUMN IF NOT EXISTS via TEXT",
                   "flag_comments ADD COLUMN IF NOT EXISTS via_connection_id INTEGER",
                   "ix_flag_flags_group"):
        assert needle in src
```

- [ ] **Step 2: Run it.** `python -m pytest tests/test_flags_workspace_columns.py -q` Expected: FAIL (`visibility` missing).
- [ ] **Step 3: Add the columns** to the three models (`visibility` with `default="team", server_default="team", index=True`; `group_id` plain `Integer`, indexed, no ForeignKey), the eleven strings to `_run_migrations` (one ALTER per column plus `CREATE INDEX IF NOT EXISTS ix_flag_flags_group ON flag_flags (group_id)`), and the fields to the three response models (`visibility: str = "team"`, the rest `Optional[...] = None`).
- [ ] **Step 4: Run it.** Expected: 3 passed. Then `python -m pytest tests/test_flags_models.py tests/test_flags_routes.py -q` Expected: same result as on master.
- [ ] **Step 5: Commit** `feat(flags): columns for task visibility, AI request and review`

---

### Task 2: The `review` status, everywhere a status list lives

**Files:**
- Modify: `backend/flags/catalog.py:18-35`, `backend/flags/schemas.py:11`
- Modify: `backend/database.py` (the `CREATE TABLE IF NOT EXISTS flag_flags` CHECK near line 1278, and a new DROP+ADD statement after the one near line 1410)
- Modify: `backend/ready_to_publish.py:51`
- Modify: `backend/flags/service.py` (`_flag_summary` line 96, `change_status` line 914)
- Modify: `backend/slack_notify/messages.py` (`_STATUS_LABEL`, `build_message` line 51)
- Test: `backend/tests/test_flags_review_status.py`

**Interfaces:**
- Produces: `catalog.STATUSES == ["open", "in_progress", "blocked", "review", "resolved", "closed"]`; `catalog.OPEN_STATES == ("open", "in_progress", "blocked", "review")`; `_flag_summary(flag)` gains `needs_from_you`, `visibility`, `group_id`.

- [ ] **Step 1: Write the failing tests**

```python
def test_review_transitions():
    from flags import catalog
    for frm in ("open", "in_progress", "blocked"):
        assert catalog.is_legal_transition(frm, "review")
    for to in ("in_progress", "blocked", "open", "resolved", "closed"):
        assert catalog.is_legal_transition("review", to)
    assert not catalog.is_legal_transition("resolved", "review")
    assert not catalog.is_legal_transition("closed", "review")

def test_review_counts_as_open(db):
    f = _raise(db, actor=1, title="t", assignee=1)
    service.change_status(db, user=_user(1), flag_id=f.id, to_status="review")
    assert [x.id for x in service.list_flags(db, user_id=1, tab="assigned", user=_user(1))] == [f.id]
    assert service.summary(db, user_id=1, user=_user(1))["assigned_to_me"] == 1

def test_publish_gate_list_matches_catalog():
    import ready_to_publish
    from flags import catalog
    assert ready_to_publish.OPEN_FLAG_STATUSES == frozenset(catalog.OPEN_STATES)

def test_leaving_review_clears_the_ask(db):
    f = _raise(db, actor=1, title="t", assignee=1)
    service.change_status(db, user=_user(1), flag_id=f.id, to_status="review")
    f.needs_from_you = "pick A or B"; db.commit()
    service.change_status(db, user=_user(1), flag_id=f.id, to_status="in_progress")
    assert db.get(FlagFlag, f.id).needs_from_you is None

def test_slack_message_carries_the_escaped_ask():
    from slack_notify.messages import build_message
    event = {"event_type": "status_changed", "to_value": "review", "flag_id": 7,
             "flag": {"id": 7, "title": "T", "type": "question", "needs_from_you": "ping <!channel> *now*"}}
    text, blocks = build_message(event, "status_changes", "Someone", "https://x")   # match the real signature
    blob = text + repr(blocks)
    assert "Review" in blob and "Needs from you:" in blob
    assert "<!channel>" not in blob            # escaped by _esc

def test_postgres_check_admits_review():
    import inspect, database
    assert "('open','in_progress','blocked','review','resolved','closed')" in inspect.getsource(database._run_migrations)
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Catalog as in Interfaces; `LEGAL_TRANSITIONS` gains `review` as a target of open, in_progress and blocked, and a `review` row. `FlagStatus` literal gains `"review"`. In `database.py` update the inline CHECK and append a new `ALTER TABLE flag_flags DROP CONSTRAINT IF EXISTS flag_flags_status_check, ADD CONSTRAINT flag_flags_status_check CHECK (...)` with the six statuses (leave the old statement in place; the new one runs after it). `OPEN_FLAG_STATUSES` gains `"review"` (keep it a literal: that module imports nothing). `change_status`: when `from_status == "review"` and `to_status != "review"`, set `flag.needs_from_you = None`. `build_message`: label `Review`; when `to_value == "review"` and the flag summary has `needs_from_you`, add a line `Needs from you: ` + `_esc(...)`.
- [ ] **Step 4: Run.** Expected: 6 passed. Then `python -m pytest tests/test_flags_blocked_status.py tests/test_flags_catalog.py tests/test_api_reports_ready_to_publish.py -q` Expected: same result as on master.
- [ ] **Step 5: Commit** `feat(flags): review status counts as open in every list and gate`

---

### Task 3: `flags/visibility.py` and the two gates

**Files:**
- Create: `backend/flags/visibility.py`
- Modify: `backend/flags/seams.py:235` (`visibility_clause`), `backend/flags/service.py:253` (`get_visible_flag`), `service.py:285` (`_relevant_flag_ids`)
- Test: `backend/tests/test_flags_task_visibility.py`

**Interfaces:**
- Produces, all in `flags.visibility`:
  - `LEVELS = ("private", "group", "team", "everyone")`, `RESTRICTED = ("private", "group")`
  - `member_flag_ids(user_id: int) -> Select` (assignee, creator or participant; `service._relevant_flag_ids` becomes an alias of it)
  - `clause(db, user) -> ColumnElement[bool]`
  - `can_see(db, user, flag: FlagFlag) -> bool`
  - `on_task_user_ids(db, flag: FlagFlag) -> list[int]`
- Rule (the same in `clause` and `can_see`): `team` and `everyone` are seen by everyone. Otherwise the user must be on the task, or the task is `group` and `flag.group_id` is in `seams.resolve_membership(db, user)[0]`. `role == "admin"` grants nothing. A user with no id sees only `team` and `everyone`.

- [ ] **Step 1: Write the failing tests.** Helpers come from `flags_workspace_support.py`.

```python
def test_private_seen_only_by_people_on_it(db):
    f = _private(db, actor=1, title="mine", assignee=2)
    service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=3)
    for uid in (1, 2, 3):
        assert service.get_visible_flag(db, _user(uid), f.id).id == f.id
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        service.get_visible_flag(db, _user(9), f.id)
    with pytest.raises(NotFoundError):
        service.get_visible_flag(db, _admin(8), f.id)          # no admin bypass

def test_group_seen_by_members_and_people_on_it(db):
    GROUPS[4] = {7}
    f = _group(db, actor=1, title="lead", group_id=7)
    assert service.get_visible_flag(db, _user(4), f.id)          # member
    assert service.get_visible_flag(db, _user(1), f.id)          # creator, not a member
    with pytest.raises(NotFoundError):
        service.get_visible_flag(db, _admin(8), f.id)
    GROUPS[4] = set()                                            # group deactivated or member removed
    with pytest.raises(NotFoundError):
        service.get_visible_flag(db, _user(4), f.id)

def test_every_list_hides_it_from_others(db):
    f = _private(db, actor=1, title="secretword", assignee=2)
    service.add_comment(db, user=_user(1), flag_id=f.id, body="hidden-comment-body")
    outsider = _user(9)
    assert f.id not in [x.id for x in service.list_flags(db, user_id=9, tab="all_open", user=outsider)]
    rows, _ = service.list_activity(db, user_id=9, limit=50, user=outsider)
    assert f.id not in [r.flag_id for r in rows]
    assert f.id not in [x.id for x in service.list_unread(db, user_id=9, user=outsider)]
    assert service.search_flags(db, q="secretword", user=outsider) == []
    assert service.search_flags(db, q="hidden-comment-body", user=outsider) == []
    assert service.summary(db, user_id=9, user=outsider) == service.summary(db, user_id=99, user=_user(99))

def test_reassigned_away_assignee_still_sees_it(db):                # Review Focus 1
    f = _private(db, actor=1, title="t", assignee=2)
    service.assign(db, user=_user(1), flag_id=f.id, assignee_id=3)
    assert service.get_visible_flag(db, _user(2), f.id)             # still a watcher

def test_team_and_everyone_are_unchanged(db):
    f = _raise(db, actor=1, title="t")
    assert service.get_visible_flag(db, _user(9), f.id)
    f.visibility = "everyone"; db.commit()
    assert service.get_visible_flag(db, _user(9), f.id)

def test_everything_behind_the_point_gate_answers_not_found(db):
    f = _private(db, actor=1, title="t")
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="x")
    other = _raise_general(db, actor=9, title="theirs")
    outsider = _user(9)
    for call in (lambda: service.add_comment(db, user=outsider, flag_id=f.id, body="y"),
                 lambda: service.add_watcher(db, user=outsider, flag_id=f.id, user_id=9),
                 lambda: service.add_reaction(db, user=outsider, comment_id=c.id, emoji="👍"),
                 lambda: service.add_flag_link(db, user=outsider, flag_id=other.id, other_id=f.id),
                 lambda: service.mark_read(db, user_id=9, flag_id=f.id, user=outsider)):
        with pytest.raises(NotFoundError):
            call()
```

- [ ] **Step 2: Run.** Expected: FAIL (module missing).
- [ ] **Step 3: Implement `visibility.py`.** In `seams.visibility_clause`, AND the result with `visibility.clause(db, user)` (import inside the function: the modules import each other). In `get_visible_flag`, raise the same `NotFoundError(f"flag {flag_id} not found")` when `not visibility.can_see(db, user, flag)`.
- [ ] **Step 4: Run.** Expected: 6 passed. Then `python -m pytest tests/test_flags_visibility_enforcement.py tests/test_flags_seams_visibility_hooks.py tests/test_flags_search.py tests/test_flags_unread.py tests/test_flags_activity.py -q` Expected: same result as on master.
- [ ] **Step 5: Commit** `feat(flags): private and group tasks hidden by the two visibility gates`

---

### Task 4: Live updates and Slack respect the rule

**Files:**
- Modify: `backend/flags/visibility.py` (add `audience`), `backend/flags/service.py:104` (`_audit`) and `:764` (reaction emit), `backend/flags/bus.py:15-90`, `backend/flags/routes.py` (the `/stream` route)
- Test: `backend/tests/test_flags_task_audience.py`

**Interfaces:**
- Consumes: `visibility.on_task_user_ids`, `visibility.RESTRICTED`.
- Produces: `visibility.audience(db, flag) -> Optional[dict]`: `None` for `team` and `everyone`; `{"users": [...], "strict": True}` for private; `{"groups": [gid], "users": [...], "strict": True}` for group. `Subscription.refresh(group_ids, is_admin) -> None`. `service._audience(db, flag)` returns `visibility.audience(db, flag)` or, when that is `None`, today's `seams.resolve_audience(...)`.
- Bus rule: the system subscriber always receives. `audience is None` reaches everyone. With `strict`, the admin bypass is off: deliver only when `sub.user_id` is in `users` or `sub.group_ids` meets `groups`. Without `strict`, today's behaviour.

- [ ] **Step 1: Write the failing tests**

```python
def test_strict_audience_skips_admins_and_outsiders():
    bus = FlagEventBus()
    ev = {"audience": {"users": [1, 2], "strict": True}}
    assert bus._visible_to(_sub(bus, user_id=1), ev)
    assert not bus._visible_to(_sub(bus, user_id=9), ev)
    assert not bus._visible_to(_sub(bus, user_id=8, is_admin=True), ev)
    assert bus._visible_to(_sub(bus, user_id=None, system=True), ev)

def test_group_audience_reaches_members_and_people_on_it():
    bus = FlagEventBus()
    ev = {"audience": {"groups": [7], "users": [1], "strict": True}}
    assert bus._visible_to(_sub(bus, user_id=4, group_ids=frozenset({7})), ev)
    assert bus._visible_to(_sub(bus, user_id=1), ev)
    assert not bus._visible_to(_sub(bus, user_id=5, group_ids=frozenset({3})), ev)

def test_legacy_group_audience_still_lets_admins_through():
    bus = FlagEventBus()
    assert bus._visible_to(_sub(bus, user_id=8, is_admin=True), {"audience": {"groups": [7]}})

def test_events_on_a_private_task_carry_a_strict_audience(db):
    f = _private(db, actor=1, title="t", assignee=2)
    service.add_comment(db, user=_user(1), flag_id=f.id, body="x")
    ev = seams.EVENT_SINK.events[-1]                              # InMemoryEventSink
    assert ev["audience"]["strict"] is True and set(ev["audience"]["users"]) == {1, 2}

def test_refresh_drops_a_removed_member():                         # Review Focus 2
    bus = FlagEventBus(); sub = _sub(bus, user_id=4, group_ids=frozenset({7}))
    sub.refresh(frozenset(), False)
    assert not bus._visible_to(sub, {"audience": {"groups": [7], "users": [], "strict": True}})

def test_slack_plans_only_people_on_a_private_task(db):
    f = _private(db, actor=1, title="t", assignee=2)
    service.add_comment(db, user=_user(2), flag_id=f.id, body="x")
    ev = seams.EVENT_SINK.events[-1]
    planned = {p.user_id for p in planner.plan_dms(db, ev)}
    assert planned <= {1, 2}

def test_a_slack_button_pressed_by_an_outsider_does_nothing(db):
    from slack_notify import interactions
    f = _private(db, actor=1, title="t", assignee=2)
    interactions._dispatch(db, _user(9), "flag_resolve", f.id)        # returns a refusal line, never raises
    assert db.get(FlagFlag, f.id).status == "open"
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `_audit` and the reaction emit call `service._audience`. `bus._visible_to` as in Interfaces; a malformed audience still fails closed for that subscriber. `Subscription.refresh` replaces `group_ids` and `is_admin`. In the `/stream` route, re-resolve membership at most every 60 seconds (the loop already wakes every 15 seconds for the keepalive) using a short-lived session, and call `sub.refresh`.
- [ ] **Step 4: Run.** Expected: 7 passed. Then `python -m pytest tests/test_flags_bus.py tests/test_flags_stream.py tests/test_flags_audience_membership.py -q` Expected: same result as on master. The 60 second refresh in the route has no unit test; Task 13 step 4 proves it on a stack.
- [ ] **Step 5: Commit** `feat(flags): live updates and Slack follow task visibility`

---

### Task 5: Creating with a level, and the lab-free rule

**Files:**
- Modify: `backend/flags/visibility.py` (add `is_lab_free`, `LAB_TIE_REFUSED`), `backend/flags/service.py` (`create_flag` line 177, `add_entity_link` line 822), `backend/flags/schemas.py` (`CreateFlagRequest`), `backend/flags/routes.py:121`, `backend/groups/service.py:76` (`delete_group`)
- Test: `backend/tests/test_flags_task_levels.py`

**Interfaces:**
- Produces:
  - `visibility.LAB_FREE_ENTITY_TYPES = frozenset({"document"})`
  - `visibility.is_lab_free(db, entity_type: Optional[str]) -> bool`: True for `None`, for a virtual kind that is not also a registered entity (`seams.resolve_virtual_kind(db, et) is not None and not seams.is_registered(et)`), and for a type in `LAB_FREE_ENTITY_TYPES`. Everything else is False, including types registered later.
  - `visibility.LAB_TIE_REFUSED = "A private or group task can't be tied to a sample, order or worksheet. Change it to Lab team first."`
  - `create_flag(..., visibility: str = "team", group_id: Optional[int] = None)`
  - `CreateFlagRequest.visibility: Literal["private", "group", "team", "everyone"] = "team"`, `.group_id: Optional[int] = None`
- Rules in `create_flag`: unknown level is `BadRequestError`. `group` needs a `group_id` the caller belongs to (`PermissionDeniedError("not a member of that group")`); any other level with a `group_id` is `BadRequestError`. A `RESTRICTED` level on a type that is not lab-free is `BadRequestError(LAB_TIE_REFUSED)`. A caller with `role == "agent"` may only create `team` (`BadRequestError("agents create Lab team tasks only")`).
- `add_entity_link`: on a `RESTRICTED` flag, a type that is not lab-free is `BadRequestError(LAB_TIE_REFUSED)`.
- `groups.service.delete_group`: refuse with the module's conflict error when any `flag_flags.group_id` equals the group ("group has tasks; move them first").

- [ ] **Step 1: Write the failing tests**

```python
def test_private_on_a_sample_is_refused(db):
    with pytest.raises(BadRequestError, match="can't be tied to a sample"):
        service.create_flag(db, user=_user(1), entity_type="sample", entity_id="P-1", type="question",
                            title="t", visibility="private")

def _new(db, user, **kw):                       # an unanchored task with a global type, like _raise_general
    return service.create_flag(db, user=user, entity_type=None, entity_id=None,
                               type=GLOBAL_TYPE, title="t", **kw)   # GLOBAL_TYPE from the support module

def test_private_unanchored_and_document_tasks_are_allowed(db):
    assert _new(db, _user(1), visibility="private").visibility == "private"
    d = service.create_flag(db, user=_user(1), entity_type="document", entity_id="SOP-0001",
                            type="question", title="t", visibility="private")
    assert d.visibility == "private"

def test_group_needs_membership(db):
    with pytest.raises(BadRequestError):
        _new(db, _user(1), visibility="group")                       # no group_id
    with pytest.raises(BadRequestError):
        _new(db, _user(1), visibility="team", group_id=7)            # group_id without the group level
    with pytest.raises(PermissionDeniedError):
        _new(db, _user(1), visibility="group", group_id=7)           # not a member
    GROUPS[1] = {7}
    f = _new(db, _user(1), visibility="group", group_id=7)
    assert (f.visibility, f.group_id) == ("group", 7)

def test_agents_create_team_only(db):
    with pytest.raises(BadRequestError):
        _new(db, _agent(30), visibility="private")
    assert _new(db, _agent(30)).visibility == "team"

def test_lab_link_on_a_private_task_is_refused(db):
    f = _new(db, _user(1), visibility="private")
    with pytest.raises(BadRequestError, match="can't be tied to a sample"):
        service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="sample", entity_id="P-1")

def test_what_counts_as_lab_free(db):
    seams.register_entity("brand_new_thing", label=lambda d, e: e, deep_link=lambda e: "/", can_flag=lambda u, e: True)
    assert visibility.is_lab_free(db, None) and visibility.is_lab_free(db, "document")
    for et in ("sample", "sub_sample", "brand_new_thing"):
        assert visibility.is_lab_free(db, et) is False               # default deny, including later types

def test_no_restricted_task_can_reach_a_lab_reader(db):
    # After every refused attempt above, the invariant the six direct readers rely on holds.
    rows = db.execute(select(FlagFlag).where(FlagFlag.visibility.in_(visibility.RESTRICTED))).scalars().all()
    assert all(visibility.is_lab_free(db, f.entity_type) for f in rows)
    links = db.execute(select(FlagEntityLink).join(FlagFlag, FlagFlag.id == FlagEntityLink.flag_id)
                       .where(FlagFlag.visibility.in_(visibility.RESTRICTED))).scalars().all()
    assert all(visibility.is_lab_free(db, l.entity_type) for l in links)

def test_group_with_tasks_cannot_be_deleted(db):
    from groups import service as groups_service
    from groups.models import UserGroup
    g = groups_service.create_group(db, slug="leadership", name="Leadership", description=None)
    GROUPS[1] = {g.id}
    _new(db, _user(1), visibility="group", group_id=g.id)
    with pytest.raises(Exception, match="has tasks"):
        groups_service.delete_group(db, g.id)
    assert db.get(UserGroup, g.id) is not None
```

Add `GLOBAL_TYPE` (the slug of a global flag type) to `flags_workspace_support.py` in this task, and have `_raise_general` use it. One more case to write here: a virtual item kind seeded the way `tests/test_flags_item_kinds.py` does is lab-free, and `visibility.is_lab_free(db, "order")` is False even though `order` is also a builtin kind (the registered entity wins).

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces. The route passes `req.visibility` and `req.group_id` through.
- [ ] **Step 4: Run.** Expected: 9 passed. Then `python -m pytest tests/test_flags_general_tasks.py tests/test_flags_links.py tests/test_flags_documents.py tests/test_flags_service.py -q` Expected: same result as on master.
- [ ] **Step 5: Commit** `feat(flags): create a task at a level; private and group never touch a lab item`

---

### Task 6: Changing a task's level

**Files:**
- Modify: `backend/flags/permissions.py`, `backend/flags/service.py`, `backend/flags/schemas.py`, `backend/flags/routes.py`
- Test: `backend/tests/test_flags_set_visibility.py`

**Interfaces:**
- Produces:
  - `permissions.can_change_visibility(user, flag, *, in_flag_group: bool) -> bool`. False for `role == "agent"`. For a `group` task: the assignee, or anyone with `in_flag_group`. For any other task: the creator or the assignee; an admin only when the task is `team` or `everyone`.
  - `service.set_visibility(db, *, user, flag_id: int, visibility: str, group_id: Optional[int] = None) -> FlagFlag`. Writes a `visibility_changed` event (`from_value` and `to_value` are the level, or `group:<id>`). Moving to a `RESTRICTED` level checks the anchor AND every existing entity link with `is_lab_free`, else `BadRequestError(LAB_TIE_REFUSED)`. Moving to `group` needs a `group_id` the caller belongs to. No-op when nothing changes.
  - `VisibilityRequest{visibility: Literal[...]; group_id: Optional[int] = None}`
  - Route `POST /api/flags/{flag_id}/visibility` -> `FlagResponse`. Declare it above `/{flag_id}` param routes only if the file's literal-before-param rule requires it (it does not: the path has a suffix).

- [ ] **Step 1: Write the failing tests**

```python
def test_creator_narrows_to_private_and_others_lose_it(db):          # Review Focus 4
    f = _raise_general(db, actor=1, title="t")
    service.add_comment(db, user=_user(9), flag_id=f.id, body="i can see this")     # commenting does not put 9 on the task
    service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="private")
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        service.add_comment(db, user=_user(9), flag_id=f.id, body="again")
    with pytest.raises(NotFoundError):
        service.change_status(db, user=_user(9), flag_id=f.id, to_status="in_progress")

def test_admin_may_change_a_team_task_but_not_a_private_one(db):
    f = _raise_general(db, actor=1, title="t")
    service.set_visibility(db, user=_admin(8), flag_id=f.id, visibility="everyone")
    p = _private(db, actor=1, title="p")
    with pytest.raises(NotFoundError):                                # cannot even see it
        service.set_visibility(db, user=_admin(8), flag_id=p.id, visibility="team")

def test_agents_never_change_visibility(db):
    f = _raise_general(db, actor=30, title="t")                       # raised by the agent itself
    with pytest.raises(PermissionDeniedError):
        service.set_visibility(db, user=_agent(30), flag_id=f.id, visibility="everyone")

def test_cannot_narrow_a_task_that_links_a_sample(db):
    f = _raise_general(db, actor=1, title="t")
    service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="sample", entity_id="P-1")
    with pytest.raises(BadRequestError, match="can't be tied to a sample"):
        service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="private")

def test_group_member_can_change_a_group_task(db):
    GROUPS[1] = {7}; GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7)
    service.set_visibility(db, user=_user(4), flag_id=f.id, visibility="team")
    assert db.get(FlagFlag, f.id).visibility == "team" and db.get(FlagFlag, f.id).group_id is None

def test_route_returns_the_new_level(client):
    fid = client.post("/api/flags", json={"entity_type": None, "entity_id": None,
                                          "type": GLOBAL_TYPE, "title": "t"}).json()["id"]
    r = client.post(f"/api/flags/{fid}/visibility", json={"visibility": "private"})
    assert r.status_code == 200 and r.json()["visibility"] == "private"
    assert client.post(f"/api/flags/{fid}/visibility", json={"visibility": "secret"}).status_code == 422
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Leaving `group` clears `group_id`.
- [ ] **Step 4: Run.** Expected: 6 passed. Then `python -m pytest tests/test_flags_permissions.py tests/test_flags_routes.py -q` Expected: same result as on master.
- [ ] **Step 5: Commit** `feat(flags): change a task's visibility, people only`

---

### Task 7: Mentions on private and group tasks

**Files:**
- Modify: `backend/flags/service.py:564` (`add_comment`), `backend/flags/schemas.py` (`CommentResponse`), `backend/flags/routes.py` (the comment route)
- Test: `backend/tests/test_flags_restricted_mentions.py`

**Interfaces:**
- Produces: on a `RESTRICTED` flag, `add_comment` keeps only mentioned users for whom `visibility.can_see` is already True. The others get no participant row, are left out of `FlagComment.mentions` and out of the event's `details["mentions"]`. The returned comment carries a plain attribute `dropped_mentions: list[int]`; `CommentResponse.dropped_mentions: List[int] = []`.

- [ ] **Step 1: Write the failing tests**

```python
def test_mention_of_an_outsider_on_a_private_task_is_dropped(db):
    f = _private(db, actor=1, title="t", assignee=2)
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="hey", mention_ids=[2, 9])
    assert c.mentions == [2] and c.dropped_mentions == [9]
    assert db.execute(select(FlagParticipant).where(FlagParticipant.flag_id == f.id,
                                                    FlagParticipant.user_id == 9)).scalar_one_or_none() is None
    assert seams.EVENT_SINK.events[-1]["details"]["mentions"] == [2]

def test_mention_on_a_team_task_still_adds_a_watcher(db):
    f = _raise_general(db, actor=1, title="t")
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="hey", mention_ids=[9])
    assert c.mentions == [9] and getattr(c, "dropped_mentions", []) == []
    assert service.get_visible_flag(db, _user(9), f.id)
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: 2 passed. Then `python -m pytest tests/test_flags_mentions.py -q` Expected: same result as on master.
- [ ] **Step 5: Commit** `feat(flags): a mention never shares a private or group task`

---

### Task 8: "AI do it" and the list filters

**Files:**
- Modify: `backend/flags/service.py` (`create_flag`, `list_flags` line 295), `backend/flags/schemas.py`, `backend/flags/routes.py` (`list_flags` line 133, new route)
- Test: `backend/tests/test_flags_ai_request.py`

**Interfaces:**
- Produces:
  - `service.set_ai_request(db, *, user, flag_id: int, on: bool) -> FlagFlag`. Needs `permissions.can(user, "change_status", flag)`. `on=True` stamps `ai_requested_at` and `ai_requested_by`, assigns an unassigned task to the caller (participant row and `assigned` event, as `assign` does), and writes an `ai_requested` event. `on=False` clears both and writes `ai_request_cleared`. No-op when unchanged. `ConflictError` when the status is `resolved` or `closed`.
  - `create_flag(..., ai_requested: bool = False)`; `CreateFlagRequest.ai_requested: bool = False`. With `ai_requested=True` and no assignee, the creator becomes the assignee.
  - `AiRequestBody{on: bool}`; route `POST /api/flags/{flag_id}/ai-request` -> `FlagResponse`
  - `list_flags(..., assignee_id: Optional[int] = None, ai_requested: Optional[bool] = None, visibility: Optional[str] = None, group_id: Optional[int] = None)`; the route takes the same four query params. Each is one extra `where` after the tab logic.

- [ ] **Step 1: Write the failing tests**

```python
def test_turning_it_on_assigns_an_unassigned_task_to_the_caller(db):
    f = _raise_general(db, actor=1, title="t")
    out = service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    assert out.assignee_id == 1 and out.ai_requested_by == 1 and out.ai_requested_at is not None

def test_only_the_assignee_raiser_or_admin_may_switch_it(db):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    with pytest.raises(PermissionDeniedError):
        service.set_ai_request(db, user=_user(9), flag_id=f.id, on=True)

def test_filters(db):
    a = _raise_general(db, actor=1, title="a", assignee=2)
    b = _raise_general(db, actor=1, title="b", assignee=2)
    service.set_ai_request(db, user=_user(2), flag_id=a.id, on=True)
    ids = lambda **kw: [x.id for x in service.list_flags(db, user_id=2, tab="assigned", user=_user(2), **kw)]
    assert ids(ai_requested=True) == [a.id]
    assert ids(ai_requested=False) == [b.id]
    all_open = lambda **kw: [x.id for x in service.list_flags(db, user_id=9, tab="all_open", user=_user(9), **kw)]
    assert set(all_open(assignee_id=2)) == {a.id, b.id}
    assert all_open(visibility="private") == []

def test_route_round_trip(client):
    fid = client.post("/api/flags", json={"entity_type": None, "entity_id": None, "type": GLOBAL_TYPE,
                                          "title": "t", "ai_requested": True}).json()["id"]
    got = client.get("/api/flags", params={"tab": "assigned", "ai_requested": "true"}).json()
    assert [f["id"] for f in got] == [fid] and got[0]["assignee_id"] == 42 and got[0]["ai_requested_at"]
    off = client.post(f"/api/flags/{fid}/ai-request", json={"on": False})
    assert off.status_code == 200 and off.json()["ai_requested_at"] is None
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: 4 passed.
- [ ] **Step 5: Commit** `feat(flags): AI do it switch and list filters`

---

### Task 9: Hand back in one call, and retitle

**Files:**
- Modify: `backend/flags/service.py` (`add_comment` and `add_entity_link` gain `commit: bool = True`; new `handback`, `retitle`), `backend/flags/schemas.py`, `backend/flags/routes.py`
- Test: `backend/tests/test_flags_handback.py`

**Interfaces:**
- Produces:
  - `service.handback(db, *, user, flag_id: int, comment: str, needs_from_you: str, document_code: Optional[str] = None) -> FlagFlag`. One transaction, one commit: validate first (permission as for a status change; the move to `review` is legal; the document, when given, resolves and is visible), then add the comment, link the document unless already linked, set `needs_from_you` (stripped), clear `ai_requested_at` and `ai_requested_by`, move to `review`. Any failure leaves nothing written.
  - `HandbackRequest{comment: str; needs_from_you: str = Field(min_length=1, max_length=500); document_code: Optional[str] = None}`; route `POST /api/flags/{flag_id}/handback` -> `FlagResponse`
  - `service.retitle(db, *, user, flag_id: int, title: str) -> FlagFlag`. Same permission as a status change. Writes a `retitled` event with `from_value` and `to_value`. No-op when unchanged.
  - `RetitleRequest{title: str = Field(min_length=1, max_length=300)}`; route `PATCH /api/flags/{flag_id}` -> `FlagResponse`

- [ ] **Step 1: Write the failing tests**

```python
def test_handback_does_all_of_it_at_once(db):
    f = _raise_general(db, actor=1, title="t", assignee=1)
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    out = service.handback(db, user=_user(1), flag_id=f.id, comment="Draft is ready.",
                           needs_from_you="  pick headline A or B  ")
    assert (out.status, out.needs_from_you, out.ai_requested_at) == ("review", "pick headline A or B", None)
    kinds = [e.event_type for e in db.get(FlagFlag, f.id).events]
    assert "commented" in kinds and kinds[-1] == "status_changed"
    assert db.get(FlagFlag, f.id).comments[-1].body == "Draft is ready."

def test_handback_with_a_bad_document_writes_nothing(db):
    f = _raise_general(db, actor=1, title="t", assignee=1)
    before = len(db.get(FlagFlag, f.id).comments)
    with pytest.raises((NotFoundError, BadRequestError)):
        service.handback(db, user=_user(1), flag_id=f.id, comment="x", needs_from_you="y",
                         document_code="WRK-9999")
    db.expire_all()
    after = db.get(FlagFlag, f.id)
    assert (after.status, after.needs_from_you, len(after.comments)) == ("open", None, before)

def test_handback_from_resolved_is_a_conflict(db):
    f = _raise_general(db, actor=1, title="t", assignee=1)
    service.change_status(db, user=_user(1), flag_id=f.id, to_status="resolved")
    with pytest.raises(ConflictError):
        service.handback(db, user=_user(1), flag_id=f.id, comment="x", needs_from_you="y")

def test_retitle(db):
    f = _raise_general(db, actor=1, title="Old", assignee=2)
    assert service.retitle(db, user=_user(2), flag_id=f.id, title="New").title == "New"
    ev = db.get(FlagFlag, f.id).events[-1]
    assert (ev.event_type, ev.from_value, ev.to_value) == ("retitled", "Old", "New")
    with pytest.raises(PermissionDeniedError):
        service.retitle(db, user=_user(9), flag_id=f.id, title="Nope")

def test_routes(client):
    fid = client.post("/api/flags", json={"entity_type": None, "entity_id": None,
                                          "type": GLOBAL_TYPE, "title": "Old"}).json()["id"]
    assert client.post(f"/api/flags/{fid}/handback",
                       json={"comment": "x", "needs_from_you": "n" * 501}).status_code == 422
    ok = client.post(f"/api/flags/{fid}/handback", json={"comment": "Draft ready.", "needs_from_you": "approve it"})
    assert ok.status_code == 200 and ok.json()["status"] == "review" and ok.json()["needs_from_you"] == "approve it"
    assert client.patch(f"/api/flags/{fid}", json={"title": ""}).status_code == 422
    assert client.patch(f"/api/flags/{fid}", json={"title": "New"}).json()["title"] == "New"
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The `commit` parameters pass straight to `_commit_and_emit(db, commit=commit)`; every existing caller keeps the default.
- [ ] **Step 4: Run.** Expected: 5 passed. Then the whole flags family, one command: `python -m pytest tests/ -q -k "flags" --continue-on-collection-errors` and compare the FAILED and ERROR node names with the same command on `origin/master`. Expected: no name on the branch that is not on master.
- [ ] **Step 5: Commit** `feat(flags): hand back in one transaction; retitle`

---

### Task 10: Frontend types, the one open-status list, hooks

**Files:**
- Modify: `src/lib/flags-api.ts`, `src/hooks/use-flags.ts`, `src/components/flags/flag-status.ts`
- Modify: `src/components/flags/EntityFlagButton.tsx:33`, `src/hooks/use-open-flags-by-sample.ts:24`, `src/components/hplc/EndoWorksheetTable.tsx:833` (each deletes its own set and imports the shared one)
- Create: `src/components/flags/flag-visibility.ts`
- Test: `src/components/flags/__tests__/flag-status.test.ts`, `src/components/flags/__tests__/flag-visibility.test.ts`

**Interfaces:**
- Produces:
  - `FlagStatus` gains `'review'`; `export type FlagVisibility = 'private' | 'group' | 'team' | 'everyone'`
  - `FlagResponse` gains `visibility: FlagVisibility`, `group_id: number | null`, `ai_requested_at: string | null`, `ai_requested_by: number | null`, `needs_from_you: string | null`, `ai_last_at: string | null`
  - `CommentResponse` gains `via?: string | null`, `dropped_mentions?: number[]`; `EventResponse` gains `via?: string | null`
  - `CreateFlagBody` gains `visibility?`, `group_id?`, `ai_requested?`; `ListFlagsParams` gains `assignee_id?`, `ai_requested?`, `visibility?`, `group_id?` (and `listFlags` sends them)
  - `setVisibility(id: number, visibility: FlagVisibility, group_id?: number | null)`, `setAiRequest(id: number, on: boolean)`, `retitleFlag(id: number, title: string)`, each returning `Promise<FlagResponse>`
  - Hooks `useSetVisibility(flagId)`, `useSetAiRequest(flagId)`, `useRetitleFlag(flagId)`: same invalidation as `useChangeStatus`
  - `flag-status.ts`: `review` in `STATUS_LABELS` (`'Review'`), `STATUS_DOT` (`'#a855f7'`), `STATUS_ORDER` (after `blocked`), `OPEN_STATUSES`; new `export const OPEN_STATUS_SET: ReadonlySet<string>` built from `OPEN_STATUSES`; new `export function statusLabel(status: string): string` that returns the label or the raw status
  - `flag-visibility.ts`: `VISIBILITY_LABELS: Record<FlagVisibility, string>` = Private, Group, Lab team, Everyone; `VISIBILITY_ORDER: FlagVisibility[]` = private, group, team, everyone; `export function isRestricted(v: string): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
it('review is an open status with a label, a colour and a place in the order', () => {
  expect(STATUS_LABELS.review).toBe('Review')
  expect(STATUS_DOT.review).toBe('#a855f7')
  expect(STATUS_ORDER).toEqual(['open', 'in_progress', 'blocked', 'review', 'resolved', 'closed'])
  expect(OPEN_STATUS_SET.has('review')).toBe(true)
})
it('an unknown status shows as its raw text', () => {            // Review Focus 5
  expect(statusLabel('some_future_status')).toBe('some_future_status')
})
it('names the four levels', () => {
  expect(VISIBILITY_ORDER.map(v => VISIBILITY_LABELS[v])).toEqual(['Private', 'Group', 'Lab team', 'Everyone'])
  expect(isRestricted('private') && isRestricted('group') && !isRestricted('team')).toBe(true)
})
```

- [ ] **Step 2: Run.** `npx vitest run src/components/flags/__tests__/flag-status.test.ts src/components/flags/__tests__/flag-visibility.test.ts` Expected: FAIL.
- [ ] **Step 3: Implement.** Replace every `STATUS_LABELS[x as FlagStatus] ?? x` you touch with `statusLabel(x)`; search `src/` for `STATUS_LABELS[` and make sure none can render `undefined`. Then search `src/` for any other hard-coded open-status list (`'in_progress'` beside `'blocked'`, for example the `isOpen` helper `src/components/flags/unread-buckets.ts` uses) and point it at `OPEN_STATUS_SET`.
- [ ] **Step 4: Run.** Expected: PASS. Then `npm run typecheck` Expected: clean. Then `npx vitest run src/components/flags src/components/tasks src/hooks` Expected: same failures as on master, no new ones.
- [ ] **Step 5: Commit** `feat(tasks): review status and visibility types in the frontend`

---

### Task 11: The My Tasks page

**Files:**
- Modify: `src/components/tasks/tasks-tabs.ts`, `src/components/tasks/use-task-list.ts`, `src/components/tasks/TasksPage.tsx`, `src/components/flags/flag-table-cells.tsx` (`TitleCell`)
- Test: `src/components/tasks/__tests__/tasks-tabs.test.ts`, extend `use-task-list.test.ts`, `TasksPage.test.tsx`, and add `src/components/flags/__tests__/TitleCell.test.tsx`

**Interfaces:**
- Consumes: `ListFlagsParams`, `useFlagsList`, `OPEN_STATUS_SET`, `VISIBILITY_LABELS`.
- Produces:
  - `TasksTab = 'waiting' | 'todo' | 'with_ai' | 'my_groups' | 'raised' | 'watching' | 'all_open' | 'unread' | 'activity'`. Labels in order: `Waiting on me`, `To do`, `With my AI`, `My groups`, `Raised by me`, `Watching`, `All open`, `Unread`, `Activity`. `DEFAULT_TASKS_TAB = 'waiting'`. The old `'assigned'` value is gone; a saved `'assigned'` falls back to the default (the parser in `tasks-page-settings.ts:67` already does this).
  - `export function tabQuery(tab: TasksTab): { apiTab: FlagTab; params?: ListFlagsParams; keep?: (f: FlagResponse) => boolean }`:

    | Tab | apiTab | params | keep |
    |---|---|---|---|
    | waiting | assigned | `{ status: 'review' }` | all |
    | todo | assigned | none | `status !== 'review' && !ai_requested_at` |
    | with_ai | assigned | `{ ai_requested: true }` | `status !== 'review'` |
    | my_groups | all_open | `{ visibility: 'group' }` | all |
    | raised, watching, all_open | the same name | none | all |

  - `TitleCell`: a lock icon (lucide `Lock`, `aria-label="Private"`) before the title when `visibility === 'private'`; a `Users` icon (`aria-label="Group"`) when `'group'`; a chip `AI do it` when `ai_requested_at`, else a chip `AI` when `ai_last_at`; and, when `status === 'review'` and `needs_from_you`, a second line `Needs from you: <text>` in muted text, truncated, full text in `title`.
  - `TasksPage`: the `Waiting on me` trigger shows a count (its own `useFlagsList('assigned', { status: 'review' })` query length) when above zero. The unread dot that sat on `Assigned to me` (the `assigned` bucket from `unread-buckets.ts`) now sits on `To do`; `Waiting on me`, `With my AI` and `My groups` carry no dot.

- [ ] **Step 1: Write the failing tests**

```ts
it('opens on Waiting on me and maps each tab to its query', () => {
  expect(DEFAULT_TASKS_TAB).toBe('waiting')
  expect(tabQuery('waiting')).toMatchObject({ apiTab: 'assigned', params: { status: 'review' } })
  expect(tabQuery('with_ai')).toMatchObject({ apiTab: 'assigned', params: { ai_requested: true } })
  expect(tabQuery('my_groups')).toMatchObject({ apiTab: 'all_open', params: { visibility: 'group' } })
  const keep = tabQuery('todo').keep!
  expect(keep(flag({ status: 'open' }))).toBe(true)
  expect(keep(flag({ status: 'review' }))).toBe(false)
  expect(keep(flag({ status: 'open', ai_requested_at: '2026-12-30T00:00:00Z' }))).toBe(false)
})
it('a saved "assigned" tab loads as the default', () => {
  expect(parseTasksSettings({ v: 1, tab: 'assigned' }).tab).toBe('waiting')
})
it('shows the ask, the lock and the AI chip', () => {
  render(<TitleCell flag={flag({ status: 'review', needs_from_you: 'pick A or B', visibility: 'private', ai_last_at: '2026-12-30T00:00:00Z' })} />)
  expect(screen.getByText('Needs from you: pick A or B')).toBeInTheDocument()
  expect(screen.getByLabelText('Private')).toBeInTheDocument()
  expect(screen.getByText('AI')).toBeInTheDocument()
})
it('shows no ask line outside review', () => {
  render(<TitleCell flag={flag({ status: 'open', needs_from_you: 'stale' })} />)
  expect(screen.queryByText(/Needs from you/)).toBeNull()
})
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `useTaskList` calls `tabQuery(tab)` and applies `keep` before the existing client filters. Update the existing tests that name the `'assigned'` tab to the new values; that is a rename, not a behaviour change.
- [ ] **Step 4: Run.** `npx vitest run src/components/tasks src/components/flags/__tests__/TitleCell.test.tsx` Expected: PASS. `npm run typecheck` Expected: clean.
- [ ] **Step 5: Commit** `feat(tasks): My Tasks opens on Waiting on me, with the ask on each row`

---

### Task 12: The New task dialog and the thread

**Files:**
- Create: `src/components/flags/VisibilitySelect.tsx`
- Modify: `src/components/flags/RaiseFlagButton.tsx`, `src/components/flags/FlagThread.tsx`
- Test: `src/components/flags/__tests__/VisibilitySelect.test.tsx`, extend `RaiseFlagButton` and `FlagThread` tests where they exist

**Interfaces:**
- Consumes: `useMyGroups` (`src/services/groups.ts:34`), `VISIBILITY_LABELS`, `VISIBILITY_ORDER`, `useSetVisibility`, `useSetAiRequest`, `useRetitleFlag`.
- Produces: `VisibilitySelect({ value, groupId, onChange, restrictedAllowed, disabled }: { value: FlagVisibility; groupId: number | null; onChange: (v: FlagVisibility, groupId: number | null) => void; restrictedAllowed: boolean; disabled?: boolean })`. Options in `VISIBILITY_ORDER`. `Group` is offered only when `useMyGroups()` returns at least one group; choosing it reveals a second select of those groups (`aria-label="Which group"`) and `onChange` fires only once a group is picked. When `restrictedAllowed` is false, `Private` and `Group` are disabled and a hint reads `Only a task that is not tied to a lab item can be private or for a group.`
- Dialog: a `VisibilitySelect` (default `team`; `restrictedAllowed` is true only when the chosen anchor is a general item kind or a document) and a `Switch` labelled `AI do it`; both go into `CreateFlagBody`.
- Thread: the title becomes editable in place (a pencil button; Enter saves through `useRetitleFlag`, Escape cancels) for the raiser, the assignee or an admin; a `VisibilitySelect` bound to `useSetVisibility` (a refused change shows the server's message in the existing error toast); a `Switch` `AI do it` bound to `useSetAiRequest`; and, when the task is in review with `needs_from_you`, a callout at the top of the thread header reading `Needs from you: <text>`.

- [ ] **Step 1: Write the failing tests**

```tsx
it('disables Private and Group for a lab item and says why', async () => {
  mockMyGroups([{ id: 7, slug: 'leadership', name: 'Leadership' }])
  render(<VisibilitySelect value="team" groupId={null} onChange={vi.fn()} restrictedAllowed={false} />)
  await userEvent.click(screen.getByRole('combobox'))
  expect(screen.getByRole('option', { name: 'Private' })).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByRole('option', { name: 'Group' })).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByRole('option', { name: 'Lab team' })).not.toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByText('Only a task that is not tied to a lab item can be private or for a group.')).toBeInTheDocument()
})
it('asks for a group before reporting Group', async () => {
  mockMyGroups([{ id: 7, slug: 'leadership', name: 'Leadership' }])
  const onChange = vi.fn()
  render(<VisibilitySelect value="team" groupId={null} onChange={onChange} restrictedAllowed />)
  await userEvent.click(screen.getByRole('combobox'))
  await userEvent.click(screen.getByRole('option', { name: 'Group' }))
  expect(onChange).not.toHaveBeenCalled()                     // nothing until a group is picked
  await userEvent.click(screen.getByRole('combobox', { name: 'Which group' }))
  await userEvent.click(screen.getByRole('option', { name: 'Leadership' }))
  expect(onChange).toHaveBeenLastCalledWith('group', 7)
})
it('hides Group when the person is in no group', async () => {
  mockMyGroups([])
  render(<VisibilitySelect value="team" groupId={null} onChange={vi.fn()} restrictedAllowed />)
  await userEvent.click(screen.getByRole('combobox'))
  expect(screen.queryByRole('option', { name: 'Group' })).toBeNull()
})
it('the dialog sends visibility and ai_requested', async () => {
  // In the RaiseFlagButton test file, with its existing render helper and createFlag mock:
  // type a title, pick Private in the level select, turn on the "AI do it" switch, submit.
  expect(createFlagSpy).toHaveBeenCalledWith(expect.objectContaining({ visibility: 'private', ai_requested: true }))
})
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Use the shadcn `Select`, `Switch` and `Tooltip` already in `src/components/ui`; they portal. Do not add a `position: fixed` element inside the flyout or the Tasks page: an ancestor transform traps it.
- [ ] **Step 4: Run.** `npx vitest run src/components/flags` Expected: no new failures against master. `npm run check:all` Expected: every failure also fails on master (compare the lists).
- [ ] **Step 5: Commit** `feat(tasks): pick a level and AI do it when creating; edit title and level on the thread`

---

### Task 13: Gates, a Postgres proof, evidence

**Files:**
- Modify: `CHANGELOG.md` (a new `## Unreleased` block at the top, in the file's own voice)
- Create: `docs/superpowers/e2e/2026-12-30-tasks-workspace/` (screenshots)

- [ ] **Step 1: CHANGELOG.** Under `### Tasks`: private and group tasks; the Review status and the "needs from you" line; AI do it; rename a task; My Tasks opens on Waiting on me. One line each, plain words, no em dashes. State that every existing task stays visible to the lab team exactly as before.
- [ ] **Step 2: Backend gate.** One suite at a time: the full `python -m pytest tests -q --continue-on-collection-errors` on `origin/master` and on the branch. Expected: the branch's FAILED and ERROR node names are a subset of master's.
- [ ] **Step 3: Frontend gates.** `npm run check:all`; then `docker build --platform linux/amd64 --build-arg ENV_FILE=.env.production -t mk1-frontend-buildcheck:local -f Dockerfile .` Expected: the build succeeds. Remove the image.
- [ ] **Step 4: Postgres proof on a devbox stack.** Use the `accumark-stack-platform` skill to create a stack and mount the branch. SQLite cannot prove any of these:
  1. The backend boots twice in a row with no migration error, and `\d flag_flags` shows the new columns and the six-status CHECK.
  2. `POST /api/flags/{id}/status {"to_status": "review"}` answers 200 (it is a 500 if the CHECK was not extended).
  3. With two logins A and B: A creates a private task. B's `GET /api/flags?tab=all_open`, `GET /api/flags/{id}`, `GET /api/flags/search?q=<title>` and B's open `/api/flags/stream` show nothing of it, including when A comments.
  4. A creates a blocker on a sample and moves it to `review`: the sample still shows as held in Ready to Publish.
  5. A tries to make a sample-anchored task private: the refusal text shows in the UI.
  6. A and B are in one group and B has `/api/flags/stream` open. An admin removes B from the group. Within 60 seconds a new comment on that group's task no longer reaches B's stream.
- [ ] **Step 5: Evidence.** Screenshots on that stack, with seeded task titles that carry no customer data: My Tasks on Waiting on me with an ask line; the New task dialog with the level picker; a thread with the review callout. Save under `docs/superpowers/e2e/2026-12-30-tasks-workspace/` using that exact lowercase path.
- [ ] **Step 6: Commit** `docs: changelog and evidence for the tasks workspace`
- [ ] **Step 7: Stop.** Report the gate results and the stack name to the Handler. Push and open the PR only on his word; the PR body needs a `## Verified` section naming the stack in backticks, a test result line with a count, and the embedded screenshot. Do not release or deploy: that needs its own go, after lab hours, through the `accumark-deploy` skill.

---

## Not in this plan

Left for later plans, by the spec's build order: personal AI connections and the `via` writer, the workspace login and its default-deny anchors, suggestions, check-ins, source fields, the Task tools switch and the `tasks_only` agent kind, group membership logging, moving a deactivated group's tasks, documents.

### Found during the build

- Plan 3 (identity): Slack never DMs the person who made a change. When a person's own AI hands a task back over
  a personal connection, that person is the actor, so "entering review notifies the assignee" sends nothing.
  With `via` set, the planner must still DM the person.
- Plans 3 and 4: turn on the `AI do it` controls (the frontend constant from ruling R35) when a personal AI
  connection can exist. The connector's hand back tool must say that a task already in `review` is refused: the
  AI marks a task `in_progress` when it starts.
- Plan 2: a person moving a task to Review by hand cannot type the "needs from you" line; only a hand back sets it.
- Follow-up, any time: automated-flag lookups match only `status == "open"`
  (`backend/lims_analyses/hplc_native.py:187, :229`; `backend/sub_samples/service.py:256`). Use the shared open
  list, so a flag in review or in progress is not duplicated and can clear itself.
- Follow-up, any time: `change_status` takes no row lock, so finishing a task at the same instant someone turns
  the AI request on can leave the request set on a finished task.
- Follow-up, any time: `groups.service.delete_group` checks for tasks and then deletes without a lock.
- Follow-up, any time: a refusal is lost if the thread closes before the reply, because `onError` is passed to
  `mutate()`; and a custom general item kind counts as a lab item until the kind list has loaded.
- Follow-up, any time: in a full frontend run the first `FlagsFlyout` and `RaiseFlagButton` tests hit the 5 s
  timeout on first import and their late renders leak into the next test. The same happens on master.
- Follow-up, any time: a comment, attachment, status or due date change that started just before a task went
  private still lands on it, because those writers do not check again after waiting. Its live update goes only
  to the people on the task (`_refresh_level`), so nothing leaks. `_lock_visible_flag` in `add_comment` and
  `add_attachment` closes it there; `change_status` cannot use it as is, because hand back sets fields first.
- Follow-up, any time: an event's audience reads the assignee from before the lock, so someone unassigned from
  a private task at that instant can still get that one update.
- Follow-up, any time: linking the same two tasks from both sides at the same instant answers 500 for the loser
  (the unique rule on `flag_links`; the link is stored once). The same happens on master.
- Rule for any new lock on a task row: `FOR NO KEY UPDATE` unless the row's key changes. A writer that has
  inserted a comment, attachment or link already holds a key-share lock on the task, and two of them asking for
  `FOR UPDATE` deadlock. Proven on Postgres on 2026-12-30; SQLite cannot show it.
