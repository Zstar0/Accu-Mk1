"""Live updates and Slack follow the task visibility rule."""
import asyncio
import threading
from datetime import datetime
from types import SimpleNamespace

import pytest
from sqlalchemy import update
from sqlalchemy.orm import sessionmaker

from flags import bus as flag_bus
from flags import seams, service, visibility
from flags.errors import BadRequestError, PermissionDeniedError
from flags.bus import FlagEventBus, Subscription
from flags.models import FlagFlag
from slack_notify import planner
from tests.flags_workspace_support import (
    GLOBAL_TYPE, GROUPS, make_db, _agent, _group, _private, _raise_general, _seed_users, _user,
    _with_visibility,
)


@pytest.fixture
def db():
    yield from make_db()


def _sub(bus, user_id, **kw):
    return Subscription(bus, user_id, **kw)


def _last():
    return seams.EVENT_SINK.events[-1]


_PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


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
    _seed_users(db, 1, 2)
    f = _private(db, actor=1, title="t", assignee=2)
    service.add_comment(db, user=_user(2), flag_id=f.id, body="x")
    planned = {p.user_id for p in planner.plan_dms(db, _last())}
    assert planned and planned <= {1, 2}


def test_slack_rechecks_the_level_of_a_private_or_group_task(db, monkeypatch):
    """A second lock: the event names an outsider, as if the mention filter had failed."""
    monkeypatch.setattr(planner, "_wants", lambda db, uid, category: True)
    _seed_users(db, 1, 2, 4, 9)
    GROUPS[4] = {7}
    private = _private(db, actor=1, title="p", assignee=2)
    group = _group(db, actor=1, title="g", group_id=7, assignee=2)
    team = _raise_general(db, actor=1, title="t", assignee=2)
    for f, expected in ((private, {2}), (group, {2, 4}), (team, {2, 4, 9})):
        event = {"event_type": "commented", "flag_id": f.id, "actor_id": 1,
                 "details": {"mentions": [4, 9]}, "flag": service._flag_summary(f)}
        assert {p.user_id for p in planner.plan_dms(db, event)} == expected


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


def _raises(db, uid):
    raise RuntimeError("db down")


def _inactive(db, uid):
    return SimpleNamespace(id=uid, role="admin", is_active=False)


@pytest.mark.parametrize("load_user", [lambda db, uid: None, _inactive])
def test_a_missing_or_deactivated_account_has_no_membership(monkeypatch, load_user):
    from flags import routes
    calls = _stub_lookup(monkeypatch, load_user, lambda db, u: (frozenset({7}), True))
    assert routes._current_membership(4) is None
    assert [c for c, _ in calls] == ["open", "close"]


def test_a_failed_lookup_grants_nothing_and_logs_once(monkeypatch, caplog):
    from flags import routes
    calls = _stub_lookup(monkeypatch, _raises, lambda db, u: (frozenset({7}), True))
    assert routes._current_membership(4) == (frozenset(), False)
    assert [c for c, _ in calls] == ["open", "close"]
    assert [r.levelname for r in caplog.records if r.name == routes.logger.name] == ["WARNING"]


def test_an_event_queued_before_a_removal_is_not_sent_after_it():
    from flags import routes

    async def scenario():
        async def connected():
            return False

        resp = await routes.stream(SimpleNamespace(is_disconnected=connected), user=_user(4))
        gen = resp.body_iterator
        try:
            assert await gen.__anext__() == ": connected\n\n"
            (sub,) = [s for s in flag_bus.BUS._subs if s.user_id == 4]
            sub.refresh(frozenset({7}), False)
            flag_bus.BUS._deliver({"event_type": "raised", "flag_id": 1,
                                   "audience": {"groups": [7], "users": [], "strict": True}})
            assert sub.queue.qsize() == 1
            sub.refresh(frozenset(), False)
            flag_bus.BUS._deliver({"event_type": "raised", "flag_id": 2, "audience": None})
            frame = await asyncio.wait_for(gen.__anext__(), timeout=2)
            assert '"flag_id": 2' in frame
        finally:
            await gen.aclose()

    asyncio.run(scenario())


def test_membership_refresh_interval_keeps_the_60_second_bound():
    from flags import routes
    assert routes.MEMBERSHIP_REFRESH_SECONDS == 45     # plus the 15 second keepalive wake


# --- a restricted anchor narrows the audience further -------------------------
def _on_document(db, anchor_audience, visibility, group_id=None):
    seams.register_entity("document", label=lambda d, e: f"Item {e}",
                          deep_link=lambda e: f"/x/{e}", can_flag=lambda u, e: True,
                          audience=lambda d, e: anchor_audience)
    f = service.create_flag(db, user=_user(1), entity_type="document", entity_id="5",
                            type=GLOBAL_TYPE, title="t", assignee_id=2)
    _with_visibility(db, f, visibility, group_id)
    service.add_comment(db, user=_user(1), flag_id=f.id, body="x")
    return _last()


def test_a_group_task_on_a_restricted_document_needs_both_audiences(db):
    ev = _on_document(db, {"groups": [5]}, "group", 7)
    assert ev["audience"] == {"groups": [7], "users": [1, 2], "strict": True,
                              "and": {"groups": [5]}}
    bus = FlagEventBus()

    def gets(user_id, groups=(), **kw):
        return bus._visible_to(_sub(bus, user_id=user_id, group_ids=frozenset(groups), **kw), ev)

    assert not gets(4, {7})                     # in the task's group only
    assert not gets(4, {5})                     # may open the document only
    assert gets(4, {5, 7})
    assert not gets(2)                          # on the task, cannot open the document
    assert gets(2, {5})
    assert gets(2, is_admin=True)               # an admin on the task
    assert not gets(8, is_admin=True)           # an admin who is not
    assert gets(None, system=True)


def test_a_private_task_on_a_restricted_document_needs_both_audiences(db):
    ev = _on_document(db, {"groups": [5]}, "private")
    assert ev["audience"] == {"users": [1, 2], "strict": True, "and": {"groups": [5]}}


def test_an_open_document_adds_nothing_and_a_team_task_is_unchanged(db):
    assert "and" not in _on_document(db, None, "private")["audience"]
    assert _on_document(db, {"groups": [5]}, "team")["audience"] == {"groups": [5]}


@pytest.mark.parametrize("nested", [{"groups": ["x"]}, ["not a dict"]])
def test_a_malformed_nested_audience_fails_closed_for_non_admins(nested):
    bus = FlagEventBus()
    ev = {"audience": {"users": [1], "strict": True, "and": nested}}
    assert not bus._visible_to(_sub(bus, user_id=1), ev)
    assert bus._visible_to(_sub(bus, user_id=1, is_admin=True), ev)
    assert not bus._visible_to(_sub(bus, user_id=8, is_admin=True), ev)


# --- an open stream after its membership or account changes ---------------------
GROUP_EVENT = {"event_type": "raised", "flag_id": 1,
               "audience": {"groups": [7], "users": [], "strict": True}}
TEAM_EVENT = {"event_type": "raised", "flag_id": 2, "audience": None}


def _drive(monkeypatch, scenario):
    """Open the route's stream for user 4 as an admin in group 7, then run
    scenario(gen, sub, expire). expire() moves the route's clock past the interval."""
    from flags import routes
    clock = [1000.0]
    monkeypatch.setattr(routes, "time", SimpleNamespace(monotonic=lambda: clock[0]))

    def expire():
        clock[0] += routes.MEMBERSHIP_REFRESH_SECONDS + 1

    async def run():
        async def connected():
            return False

        resp = await routes.stream(SimpleNamespace(is_disconnected=connected), user=_user(4))
        gen = resp.body_iterator
        try:
            assert await gen.__anext__() == ": connected\n\n"
            (sub,) = [s for s in flag_bus.BUS._subs if s.user_id == 4]
            sub.refresh(frozenset({7}), True)
            await asyncio.wait_for(scenario(gen, sub, expire), timeout=5)
        finally:
            await gen.aclose()

    asyncio.run(run())


def test_a_stalled_stream_refreshes_before_it_sends_a_queued_event(monkeypatch):
    _stub_lookup(monkeypatch, lambda db, uid: _user(uid), lambda db, u: (frozenset(), False))

    async def scenario(gen, sub, expire):
        flag_bus.BUS._deliver(GROUP_EVENT)
        flag_bus.BUS._deliver(TEAM_EVENT)
        assert sub.queue.qsize() == 2
        expire()
        assert '"flag_id": 2' in await gen.__anext__()

    _drive(monkeypatch, scenario)


def test_the_refresh_runs_before_an_event_that_arrives_after_the_interval(monkeypatch):
    """The stream is already waiting when the interval passes and the event arrives."""
    _stub_lookup(monkeypatch, lambda db, uid: _user(uid), lambda db, u: (frozenset(), False))

    async def scenario(gen, sub, expire):
        pending = asyncio.ensure_future(gen.__anext__())
        await asyncio.sleep(0.05)
        expire()
        flag_bus.BUS._deliver(GROUP_EVENT)
        flag_bus.BUS._deliver(TEAM_EVENT)
        assert '"flag_id": 2' in await pending

    _drive(monkeypatch, scenario)


@pytest.mark.parametrize("load_user", [lambda db, uid: None, _inactive])
def test_the_stream_ends_when_the_account_is_missing_or_deactivated(monkeypatch, load_user):
    _stub_lookup(monkeypatch, load_user, lambda db, u: (frozenset({7}), True))

    async def scenario(gen, sub, expire):
        flag_bus.BUS._deliver(TEAM_EVENT)
        expire()
        with pytest.raises(StopAsyncIteration):
            await gen.__anext__()
        assert sub not in flag_bus.BUS._subs

    _drive(monkeypatch, scenario)


def test_a_failed_lookup_keeps_the_stream_open_without_membership(monkeypatch):
    calls = _stub_lookup(monkeypatch, _raises, lambda db, u: (frozenset({7}), True))

    async def scenario(gen, sub, expire):
        flag_bus.BUS._deliver(GROUP_EVENT)
        flag_bus.BUS._deliver(TEAM_EVENT)
        expire()
        assert '"flag_id": 2' in await gen.__anext__()
        assert sub.group_ids == frozenset() and sub.is_admin is False
        assert len(calls) == 2                      # one try per interval
        monkeypatch.setattr(seams, "load_user", lambda db, uid: _user(uid))
        expire()
        flag_bus.BUS._deliver(TEAM_EVENT)
        await gen.__anext__()
        assert sub.group_ids == frozenset({7})      # the next refresh restores it

    _drive(monkeypatch, scenario)


def test_the_refresh_reads_the_database_off_the_event_loop(monkeypatch):
    calls = _stub_lookup(monkeypatch, lambda db, uid: _user(uid),
                         lambda db, u: (frozenset({9}), False))

    async def scenario(gen, sub, expire):
        flag_bus.BUS._deliver(TEAM_EVENT)
        expire()
        await gen.__anext__()
        assert sub.group_ids == frozenset({9})
        assert [c for c, _ in calls] == ["open", "close"]
        assert all(thread != threading.get_ident() for _, thread in calls)

    _drive(monkeypatch, scenario)


# --- a level nobody knows is restricted, not open -------------------------
def test_slack_treats_an_unknown_level_as_restricted(db, monkeypatch):
    monkeypatch.setattr(planner, "_wants", lambda db, uid, category: True)
    _seed_users(db, 1, 2, 9)          # a missing row would be dropped anyway
    f = _with_visibility(db, _raise_general(db, actor=1, title="t", assignee=2), "later")
    event = {"event_type": "commented", "flag_id": f.id, "actor_id": 1,
             "details": {"mentions": [9]}, "flag": service._flag_summary(f)}
    assert {p.user_id for p in planner.plan_dms(db, event)} == {2}


def test_the_service_treats_an_unknown_level_as_restricted(db):
    _seed_users(db, 9)
    f = _with_visibility(db, _raise_general(db, actor=1, title="t"), "later")
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="hey", mention_ids=[9])
    assert c.mentions is None and c.dropped_mentions == [9]
    assert 9 not in visibility.on_task_user_ids(db, f)
    with pytest.raises(BadRequestError, match="can't be tied to a sample"):
        service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="sample", entity_id="P-1")


def test_a_reaction_reaches_a_new_watcher_without_autoflush(db):
    f = _private(db, actor=1, title="t", assignee=2)
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="x")
    db.autoflush = False
    service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=3)
    service.add_reaction(db, user=_user(2), comment_id=c.id, emoji="\u2705")
    ev = _last()
    assert ev["event_type"] == "comment_reaction"
    assert ev["audience"] == {"users": [1, 2, 3], "strict": True}


# --- a level change that lands while another writer is at work -----------------
@pytest.mark.parametrize("act", [
    lambda db, f: service.add_comment(db, user=_user(2), flag_id=f.id, body="x"),
    lambda db, f: service.change_status(db, user=_user(2), flag_id=f.id, to_status="in_progress"),
    lambda db, f: service.set_due(db, user=_user(2), flag_id=f.id, due_at=datetime(2027, 1, 5)),
    lambda db, f: service.add_attachment(db, user=_user(2), flag_id=f.id, data=_PNG, filename="a.png"),
], ids=["comment", "status", "due", "attachment"])
def test_an_event_carries_the_level_in_force_when_it_is_written(db, monkeypatch, act):
    """The task went private after this writer read it: its event must not go to everyone."""
    seams.set_attachment_storage_for_tests(seams.InMemoryAttachmentStorage())
    f = _raise_general(db, actor=1, title="t", assignee=2)
    real = service._refresh_level

    def refresh(session, flag):
        with sessionmaker(bind=db.get_bind())() as other:
            other.execute(update(FlagFlag).where(FlagFlag.id == flag.id).values(visibility="private"))
            other.commit()
        return real(session, flag)
    monkeypatch.setattr(service, "_refresh_level", refresh)
    act(db, f)
    assert _last()["audience"] == {"users": [1, 2], "strict": True}
    assert _last()["flag"]["visibility"] == "private"


def test_the_level_refresh_keeps_this_writers_own_changes_without_autoflush(db):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    db.autoflush = False
    service.change_status(db, user=_user(2), flag_id=f.id, to_status="in_progress")
    service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="private")
    db.expire_all()
    got = db.get(FlagFlag, f.id)
    assert (got.status, got.visibility) == ("in_progress", "private")
    assert _last()["event_type"] == "visibility_changed"
    assert _last()["audience"] == {"users": [1, 2], "strict": True}


# --- taking a watcher off a private or group task --------------------------------
def _watchers(db, flag):
    return sorted(p.user_id for p in service.list_watchers(db, flag.id))


def test_a_watcher_cannot_take_another_watcher_off_a_private_task(db):
    f = _private(db, actor=1, title="t", assignee=2)
    for uid in (3, 5):
        service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=uid)
    with pytest.raises(PermissionDeniedError, match="not allowed to remove a watcher"):
        service.remove_watcher(db, user=_user(3), flag_id=f.id, user_id=5)
    assert 5 in _watchers(db, f)
    service.remove_watcher(db, user=_user(3), flag_id=f.id, user_id=3)         # anyone may leave
    service.remove_watcher(db, user=_user(2), flag_id=f.id, user_id=5)         # the assignee may
    assert 3 not in _watchers(db, f) and 5 not in _watchers(db, f)


def test_only_a_member_or_the_assignee_takes_a_watcher_off_a_group_task(db):
    GROUPS.update({1: {7}, 4: {7}})
    f = _group(db, actor=1, title="t", group_id=7)
    for uid in (3, 5):
        service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=uid)
    with pytest.raises(PermissionDeniedError, match="not allowed to remove a watcher"):
        service.remove_watcher(db, user=_user(3), flag_id=f.id, user_id=5)     # a watcher from outside
    service.remove_watcher(db, user=_user(4), flag_id=f.id, user_id=5)         # a member
    assert _watchers(db, f) == [3]


def test_anyone_still_takes_a_watcher_off_a_lab_team_task(db):
    f = _raise_general(db, actor=1, title="t")
    service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=3)
    service.remove_watcher(db, user=_user(9), flag_id=f.id, user_id=3)
    assert 3 not in _watchers(db, f)
