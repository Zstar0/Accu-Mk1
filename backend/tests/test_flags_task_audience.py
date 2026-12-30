"""Live updates and Slack follow the task visibility rule."""
import asyncio
import threading
from types import SimpleNamespace

import pytest

from flags import bus as flag_bus
from flags import seams, service
from flags.bus import FlagEventBus, Subscription
from flags.models import FlagFlag
from slack_notify import planner
from tests.flags_workspace_support import (
    GROUPS, make_db, _agent, _group, _private, _raise_general, _user,
)


@pytest.fixture
def db():
    yield from make_db()


def _sub(bus, user_id, **kw):
    return Subscription(bus, user_id, **kw)


def _last():
    return seams.EVENT_SINK.events[-1]


# --- the bus rule ---------------------------------------------------------
def test_strict_audience_skips_admins_and_outsiders():
    bus = FlagEventBus()
    ev = {"audience": {"users": [1, 2], "strict": True}}
    assert bus._visible_to(_sub(bus, user_id=1), ev)
    assert not bus._visible_to(_sub(bus, user_id=9), ev)
    assert not bus._visible_to(_sub(bus, user_id=8, is_admin=True), ev)
    assert not bus._visible_to(_sub(bus, user_id=None), ev)
    assert bus._visible_to(_sub(bus, user_id=None, system=True), ev)


def test_group_audience_reaches_members_and_people_on_it():
    bus = FlagEventBus()
    ev = {"audience": {"groups": [7], "users": [1], "strict": True}}
    assert bus._visible_to(_sub(bus, user_id=4, group_ids=frozenset({7})), ev)
    assert bus._visible_to(_sub(bus, user_id=1), ev)
    assert not bus._visible_to(_sub(bus, user_id=5, group_ids=frozenset({3})), ev)
    assert not bus._visible_to(_sub(bus, user_id=8, is_admin=True), ev)


def test_legacy_group_audience_still_lets_admins_through():
    bus = FlagEventBus()
    assert bus._visible_to(_sub(bus, user_id=8, is_admin=True), {"audience": {"groups": [7]}})


@pytest.mark.parametrize("audience", [
    {"users": ["x"], "strict": True},
    {"users": [1], "groups": ["x"], "strict": True},
    ["not a dict"],
])
def test_malformed_audience_reaches_nobody_but_the_system(audience):
    bus = FlagEventBus()
    ev = {"audience": audience}
    assert not bus._visible_to(_sub(bus, user_id=1), ev)
    assert not bus._visible_to(_sub(bus, user_id=8, is_admin=True), ev)
    assert bus._visible_to(_sub(bus, user_id=None, system=True), ev)


def test_refresh_drops_a_removed_member():
    bus = FlagEventBus()
    sub = _sub(bus, user_id=4, group_ids=frozenset({7}))
    sub.refresh(frozenset(), False)
    assert not bus._visible_to(sub, {"audience": {"groups": [7], "users": [], "strict": True}})


# --- what the service stamps on an event ----------------------------------
def test_events_on_a_private_task_carry_a_strict_audience(db):
    f = _private(db, actor=1, title="t", assignee=2)
    service.add_comment(db, user=_user(1), flag_id=f.id, body="x")
    ev = _last()
    assert ev["audience"]["strict"] is True and set(ev["audience"]["users"]) == {1, 2}
    assert not ev["audience"].get("groups")


def test_events_on_a_team_task_still_reach_everyone(db):
    f = _raise_general(db, actor=1, title="t")
    service.add_comment(db, user=_user(1), flag_id=f.id, body="x")
    assert _last()["audience"] is None


def test_an_unknown_level_reaches_only_the_people_on_the_task(db):
    f = _raise_general(db, actor=1, title="t")
    f.visibility = "later"
    db.commit()
    service.add_comment(db, user=_user(1), flag_id=f.id, body="x")
    assert _last()["audience"] == {"users": [1], "strict": True}


def test_a_group_task_in_review_carries_the_ask_to_its_audience_only(db):
    GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7, assignee=2)
    f.needs_from_you = "pick A or B"
    db.commit()
    service.change_status(db, user=_user(1), flag_id=f.id, to_status="review")
    ev = _last()
    assert ev["event_type"] == "status_changed" and ev["to_value"] == "review"
    assert ev["audience"] == {"groups": [7], "users": [1, 2], "strict": True}
    summary = ev["flag"]
    assert summary["needs_from_you"] == "pick A or B"
    assert summary["visibility"] == "group" and summary["group_id"] == 7


def test_a_reaction_on_a_private_task_carries_a_strict_audience(db):
    f = _private(db, actor=1, title="t", assignee=2)
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="x")
    for react in (service.add_reaction, service.remove_reaction):
        react(db, user=_user(2), comment_id=c.id, emoji="✅")
        ev = _last()
        assert ev["event_type"] == "comment_reaction"
        assert ev["audience"] == {"users": [1, 2], "strict": True}


# Production sessions run with autoflush off (database.SessionLocal).
def test_an_added_watcher_is_in_the_audience_without_autoflush(db):
    f = _private(db, actor=1, title="t", assignee=2)
    db.autoflush = False
    service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=3)
    ev = _last()
    assert ev["event_type"] == "watcher_added"
    assert ev["audience"]["users"] == [1, 2, 3]


def test_a_removed_watcher_leaves_the_audience_without_autoflush(db):
    f = _private(db, actor=1, title="t", assignee=2)
    db.autoflush = False
    service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=3)
    service.remove_watcher(db, user=_user(1), flag_id=f.id, user_id=3)
    ev = _last()
    assert ev["event_type"] == "watcher_removed"
    assert ev["audience"]["users"] == [1, 2]
    service.add_comment(db, user=_user(1), flag_id=f.id, body="x")
    assert _last()["audience"]["users"] == [1, 2]


def test_a_staged_event_on_a_private_task_keeps_its_event_id(db):
    """The flush for the audience must not write the audit row before it is staged."""
    f = _private(db, actor=1, title="t", assignee=2)
    db.autoflush = False
    service.change_status(db, user=_user(1), flag_id=f.id, to_status="in_progress", commit=False)
    db.commit()
    ev = _last()
    assert ev["event_type"] == "status_changed" and isinstance(ev["event_id"], int)


# --- Slack ----------------------------------------------------------------
def test_slack_plans_only_people_on_a_private_task(db, monkeypatch):
    monkeypatch.setattr(planner, "_wants", lambda db, uid, category: True)
    f = _private(db, actor=1, title="t", assignee=2)
    service.add_comment(db, user=_user(2), flag_id=f.id, body="x")
    planned = {p.user_id for p in planner.plan_dms(db, _last())}
    assert planned and planned <= {1, 2}


def test_a_slack_button_pressed_by_an_outsider_does_nothing(db):
    from slack_notify import interactions
    f = _private(db, actor=1, title="t", assignee=2)
    for action in ("flag_resolve", "flag_assign_me", "flag_mark_read"):
        interactions._dispatch(db, _user(9), action, f.id)
    db.expire_all()
    row = db.get(FlagFlag, f.id)
    assert row.status == "open" and row.assignee_id == 2


# --- the stream route's membership refresh ----------------------------------
def _stub_lookup(monkeypatch, load_user, resolver):
    """Swap the route's session for a stub. Returns the calls it made."""
    from flags import routes
    calls = []

    class Session:
        def __init__(self):
            calls.append(("open", threading.get_ident()))

        def close(self):
            calls.append(("close", threading.get_ident()))

    monkeypatch.setattr(routes, "SessionLocal", Session)
    monkeypatch.setattr(seams, "load_user", load_user)
    monkeypatch.setattr(seams, "_MEMBERSHIP_RESOLVER", resolver)
    return calls


def test_the_membership_lookup_reads_the_user_again_and_closes(monkeypatch):
    from flags import routes
    resolver = lambda db, u: (frozenset({7}), u.role == "admin")  # noqa: E731
    calls = _stub_lookup(monkeypatch, lambda db, uid: _agent(uid), resolver)
    assert routes._current_membership(4) == (frozenset({7}), False)
    assert [c for c, _ in calls] == ["open", "close"]


def test_a_missing_user_or_a_failed_lookup_grants_nothing(monkeypatch):
    from flags import routes
    resolver = lambda db, u: (frozenset({7}), True)  # noqa: E731
    calls = _stub_lookup(monkeypatch, lambda db, uid: None, resolver)
    assert routes._current_membership(4) == (frozenset(), False)

    def boom(db, uid):
        raise RuntimeError("db down")
    monkeypatch.setattr(seams, "load_user", boom)
    assert routes._current_membership(4) == (frozenset(), False)
    assert [c for c, _ in calls] == ["open", "close"] * 2


def test_the_stream_refreshes_membership_off_the_event_loop(monkeypatch):
    from flags import routes
    calls = _stub_lookup(monkeypatch, lambda db, uid: _user(uid),
                         lambda db, u: (frozenset({7}), False))
    monkeypatch.setattr(routes, "MEMBERSHIP_REFRESH_SECONDS", 0)
    ev = {"event_type": "raised", "flag_id": 1,
          "audience": {"groups": [7], "users": [], "strict": True}}

    async def scenario():
        monkeypatch.setattr(flag_bus.BUS, "_loop", asyncio.get_running_loop())

        async def connected():
            return False

        resp = await routes.stream(SimpleNamespace(is_disconnected=connected), user=_user(4))
        gen = resp.body_iterator
        try:
            assert await gen.__anext__() == ": connected\n\n"
            pending = asyncio.ensure_future(gen.__anext__())
            while not any(c == "close" for c, _ in calls):
                await asyncio.sleep(0.01)
            await asyncio.sleep(0.05)               # let the loop apply the refresh
            flag_bus.BUS.publish(ev)
            assert "event: raised" in await asyncio.wait_for(pending, timeout=2)
        finally:
            await gen.aclose()
        return threading.get_ident()

    loop_thread = asyncio.run(asyncio.wait_for(scenario(), timeout=10))
    assert all(t != loop_thread for _, t in calls)
