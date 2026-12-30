"""The "AI do it" switch and the task list filters."""
import os, sys
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from itertools import product
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, select, update
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from flags import service, visibility
from flags.errors import BadRequestError, ConflictError, NotFoundError, PermissionDeniedError
from flags.models import FlagEvent, FlagFlag, FlagParticipant
from tests.flags_workspace_support import (
    GLOBAL_TYPE, GROUPS, _admin, _agent, _group, _private, _raise_general, _user, make_db,
)


@pytest.fixture
def db():
    yield from make_db()


def _events(db, flag):
    return [(e.actor_id, e.event_type, e.to_value) for e in db.execute(
        select(FlagEvent).where(FlagEvent.flag_id == flag.id).order_by(FlagEvent.id)).scalars()]


def _refused(db, flag, user, error, match):
    """Turning it on raises `error` and leaves nothing behind."""
    before = (_events(db, flag), visibility.on_task_user_ids(db, flag), flag.assignee_id)
    with pytest.raises(error, match=match):
        service.set_ai_request(db, user=user, flag_id=flag.id, on=True)
    db.commit()                                # a change left on the row would be saved here
    db.refresh(flag)
    assert (_events(db, flag), visibility.on_task_user_ids(db, flag), flag.assignee_id) == before
    assert flag.ai_requested_at is None and flag.ai_requested_by is None


def test_turning_it_on_assigns_an_unassigned_task_to_the_caller(db):
    f = _raise_general(db, actor=1, title="t")
    out = service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    assert out.assignee_id == 1 and out.ai_requested_by == 1 and out.ai_requested_at is not None
    assert _events(db, f)[1:] == [(1, "assigned", "1"), (1, "ai_requested", None)]
    assert db.execute(select(FlagParticipant.user_id).where(
        FlagParticipant.flag_id == f.id)).scalars().all() == [1]


def test_only_the_assignee_raiser_or_admin_may_switch_it(db):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    with pytest.raises(PermissionDeniedError):
        service.set_ai_request(db, user=_user(9), flag_id=f.id, on=True)
    for who in (_user(1), _user(2), _admin(8)):
        assert service.set_ai_request(db, user=who, flag_id=f.id, on=True).ai_requested_by == who.id
        assert f.assignee_id == 2                                     # stays with the person
        service.set_ai_request(db, user=who, flag_id=f.id, on=False)


def test_repeating_a_switch_changes_nothing_and_off_clears_both_fields(db):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=False)  # already off
    for on in (True, True, False, False):
        service.set_ai_request(db, user=_user(1), flag_id=f.id, on=on)
        service.set_ai_request(db, user=_user(2), flag_id=f.id, on=on)
    assert _events(db, f)[2:] == [(1, "ai_requested", None), (1, "ai_request_cleared", None)]
    assert f.ai_requested_at is None and f.ai_requested_by is None and f.assignee_id == 2


@pytest.mark.parametrize("status", ["resolved", "closed"])
def test_a_finished_task_is_a_conflict(db, status):
    f = _raise_general(db, actor=1, title="t")                        # unassigned, so an assign would show
    service.change_status(db, user=_user(1), flag_id=f.id, to_status=status)
    _refused(db, f, _user(1), ConflictError, status)
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=False)  # already clear: a no-op
    assert _events(db, f)[-1][1] == "status_changed"


@pytest.mark.parametrize("status", ["resolved", "closed"])
def test_finishing_a_task_ends_the_request_and_reopening_does_not_bring_it_back(db, status):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    service.change_status(db, user=_user(2), flag_id=f.id, to_status="in_progress")
    assert f.ai_requested_by == 1                                     # still open, still on
    service.change_status(db, user=_user(2), flag_id=f.id, to_status=status)
    assert f.ai_requested_at is None and f.ai_requested_by is None
    service.change_status(db, user=_user(2), flag_id=f.id, to_status="open")
    assert f.ai_requested_at is None and f.ai_requested_by is None
    assert [e for e in _events(db, f) if e[1] == "ai_request_cleared"] == [(2, "ai_request_cleared", None)]


def test_unassigning_clears_it_and_it_can_be_turned_on_again(db):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    service.assign(db, user=_user(1), flag_id=f.id, assignee_id=None)  # off: nothing to clear
    service.assign(db, user=_user(1), flag_id=f.id, assignee_id=2)
    service.set_ai_request(db, user=_user(2), flag_id=f.id, on=True)
    service.assign(db, user=_user(9), flag_id=f.id, assignee_id=None)
    assert (f.assignee_id, f.ai_requested_at, f.ai_requested_by) == (None, None, None)
    assert _events(db, f)[-2:] == [(9, "unassigned", None), (9, "ai_request_cleared", None)]
    assert [e[1] for e in _events(db, f)].count("ai_request_cleared") == 1
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    assert (f.assignee_id, f.ai_requested_by) == (1, 1) and f.ai_requested_at is not None


def test_reassigning_keeps_it_on(db):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    service.set_ai_request(db, user=_user(2), flag_id=f.id, on=True)
    service.assign(db, user=_user(1), flag_id=f.id, assignee_id=3)
    assert (f.assignee_id, f.ai_requested_by) == (3, 2) and f.ai_requested_at is not None
    assert _events(db, f)[-1] == (1, "assigned", "3")


def test_an_agent_cannot_turn_it_on_but_may_turn_it_off(db):
    f = _raise_general(db, actor=30, title="t")                       # raised by the agent
    _refused(db, f, _agent(30), PermissionDeniedError, "agents cannot ask for AI work")
    service.set_ai_request(db, user=_user(30), flag_id=f.id, on=True)
    service.set_ai_request(db, user=_agent(30), flag_id=f.id, on=False)
    assert f.ai_requested_at is None and _events(db, f)[-1] == (30, "ai_request_cleared", None)


def test_an_agent_cannot_create_a_task_with_it_on(db):
    for assignee in (None, 2):
        with pytest.raises(BadRequestError, match="agents cannot ask for AI work"):
            service.create_flag(db, user=_agent(30), entity_type=None, entity_id=None, type=GLOBAL_TYPE,
                                title="t", assignee_id=assignee, ai_requested=True)
    db.commit()
    for model in (FlagFlag, FlagEvent, FlagParticipant):
        assert db.execute(select(model)).first() is None


def test_creator_of_an_unassigned_private_task_becomes_its_assignee(db):
    f = _private(db, actor=1, title="t")
    out = service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    assert (out.assignee_id, out.ai_requested_by, out.visibility) == (1, 1, "private")


def test_watcher_on_a_private_task_cannot_turn_it_on(db):
    f = _private(db, actor=1, title="t")
    for watcher, text in ((_user(9), "AI"), (_admin(8), "not allowed to assign")):
        service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=watcher.id)
        _refused(db, f, watcher, PermissionDeniedError, text)


def test_turning_it_on_does_not_get_round_the_group_assignment_rule(db):
    GROUPS[1] = {7}
    left = _group(db, actor=1, title="t", group_id=7)
    GROUPS[1] = set()                                                 # the creator left the group
    _refused(db, left, _user(1), PermissionDeniedError, "not allowed to assign")


# As in test_flags_set_visibility.py: another writer commits while this one waits on the lock.
@pytest.fixture
def made_private_during_the_wait(db, monkeypatch):
    real = service._lock_flag

    def lock(session, flag_id):
        with sessionmaker(bind=db.get_bind())() as other:
            other.execute(update(FlagFlag).where(FlagFlag.id == flag_id).values(visibility="private"))
            other.commit()
        return real(session, flag_id)
    monkeypatch.setattr(service, "_lock_flag", lock)


def test_caller_who_lost_the_task_during_the_wait_is_refused(db, made_private_during_the_wait):
    f = _raise_general(db, actor=1, title="t")
    _refused(db, f, _admin(8), NotFoundError, f"flag {f.id} not found")


def test_caller_who_may_no_longer_assign_after_the_wait_is_refused(db, made_private_during_the_wait):
    f = _raise_general(db, actor=1, title="t")
    db.add(FlagParticipant(flag_id=f.id, user_id=8, role="watcher"))   # still sees the task
    db.commit()
    _refused(db, f, _admin(8), PermissionDeniedError, "not allowed to assign")


def test_creating_with_it_on(db):
    def make(**kw):
        return service.create_flag(db, user=_user(1), entity_type=None, entity_id=None,
                                   type=GLOBAL_TYPE, title="t", ai_requested=True, **kw)
    mine = make(visibility="private")
    assert (mine.assignee_id, mine.ai_requested_by) == (1, 1) and mine.ai_requested_at is not None
    assert [e[1] for e in _events(db, mine)] == ["raised", "assigned", "ai_requested"]
    assert make(assignee_id=2).assignee_id == 2
    plain = _raise_general(db, actor=1, title="t")
    assert plain.assignee_id is None and plain.ai_requested_at is None


def test_filters(db):
    a = _raise_general(db, actor=1, title="a", assignee=2)
    b = _raise_general(db, actor=1, title="b", assignee=2)
    service.set_ai_request(db, user=_user(2), flag_id=a.id, on=True)
    ids = lambda **kw: [x.id for x in service.list_flags(db, user_id=2, tab="assigned", user=_user(2), **kw)]
    assert ids(ai_requested=True) == [a.id]
    assert ids(ai_requested=False) == [b.id]
    all_open = lambda **kw: [x.id for x in service.list_flags(db, user_id=9, tab="all_open", user=_user(9), **kw)]
    assert set(all_open(assignee_id=2)) == {a.id, b.id}
    assert all_open(assignee_id=3) == []
    assert all_open(visibility="private") == []


def test_level_and_group_filters(db):
    GROUPS[1] = {7, 8}
    p = _private(db, actor=1, title="p")
    g7 = _group(db, actor=1, title="g7", group_id=7)
    g8 = _group(db, actor=1, title="g8", group_id=8)
    ids = lambda **kw: {x.id for x in service.list_flags(db, user_id=1, tab="all_open", user=_user(1), **kw)}
    assert ids(visibility="private") == {p.id}
    assert ids(visibility="group") == {g7.id, g8.id}
    assert ids(group_id=7) == {g7.id}


def test_no_filter_shows_a_task_to_someone_not_on_it(db):
    GROUPS[1] = {7}
    hidden = {_private(db, actor=1, title="p", assignee=2).id,
              _group(db, actor=1, title="g", group_id=7, assignee=2).id}
    for fid in hidden:
        service.set_ai_request(db, user=_user(1), flag_id=fid, on=True)
    seen_by_creator = set()
    for assignee, ai, level, gid in product((None, 2), (None, True, False),
                                            (None, *visibility.LEVELS), (None, 7)):
        kw = dict(tab="all_open", assignee_id=assignee, ai_requested=ai, visibility=level, group_id=gid)
        for outsider in (_user(9), _admin(8)):
            assert service.list_flags(db, user_id=outsider.id, user=outsider, **kw) == []
        seen_by_creator |= {f.id for f in service.list_flags(db, user_id=1, user=_user(1), **kw)}
    assert seen_by_creator == hidden


def test_unknown_level_filter_is_a_bad_request(db):
    for level in ("secret", ""):
        with pytest.raises(BadRequestError, match="unknown visibility"):
            service.list_flags(db, user_id=1, tab="all_open", user=_user(1), visibility=level)


@pytest.fixture
def client():
    from fastapi.testclient import TestClient
    from main import app
    from auth import get_current_user
    from database import get_db, Base
    import models  # noqa: F401  (register FlagType on Base)
    import flags.models  # noqa: F401
    from flags import seams, types_service
    seams.set_event_sink(seams.InMemoryEventSink())
    seams.register_mk1_entities()

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False},
                           poolclass=StaticPool)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    shared = Session()
    types_service.seed_builtins(shared)

    def _db():
        yield shared
    prev_db = app.dependency_overrides.get(get_db)
    prev_user = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_db] = _db
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=42, role="standard", email="t@x.t")
    yield TestClient(app)
    app.dependency_overrides.pop(get_db, None) if prev_db is None else app.dependency_overrides.__setitem__(get_db, prev_db)
    app.dependency_overrides.pop(get_current_user, None) if prev_user is None else app.dependency_overrides.__setitem__(get_current_user, prev_user)
    shared.close()


def test_route_round_trip(client):
    fid = client.post("/api/flags", json={"entity_type": None, "entity_id": None, "type": GLOBAL_TYPE,
                                          "title": "t", "ai_requested": True}).json()["id"]
    got = client.get("/api/flags", params={"tab": "assigned", "ai_requested": "true"}).json()
    assert [f["id"] for f in got] == [fid] and got[0]["assignee_id"] == 42 and got[0]["ai_requested_at"]
    off = client.post(f"/api/flags/{fid}/ai-request", json={"on": False})
    assert off.status_code == 200 and off.json()["ai_requested_at"] is None


def test_route_filters_and_errors(client):
    fid = client.post("/api/flags", json={"type": GLOBAL_TYPE, "title": "t", "visibility": "private"}).json()["id"]
    ids = lambda **kw: [f["id"] for f in client.get("/api/flags", params=kw).json()]
    assert ids(visibility="private") == [fid] and ids(visibility="team") == []
    assert ids(assignee_id=42) == [] and ids(group_id=7) == [] and ids(ai_requested="true") == []
    assert client.get("/api/flags", params={"visibility": "bogus"}).status_code == 400
    client.post(f"/api/flags/{fid}/status", json={"to_status": "closed"})
    assert client.post(f"/api/flags/{fid}/ai-request", json={"on": True}).status_code == 409


# --- R28: an AI request needs a person as assignee ------------------------
def _agent_row(db, id=30):
    from models import User
    db.add(User(id=id, email=f"u{id}@x.t", hashed_password="x", is_active=True, role="agent"))
    db.commit()


def test_create_with_an_ai_request_for_an_agent_assignee_is_refused(db):
    _agent_row(db)
    with pytest.raises(BadRequestError, match="needs a person"):
        service.create_flag(db, user=_user(1), entity_type=None, entity_id=None, type=GLOBAL_TYPE,
                            title="t", assignee_id=30, ai_requested=True)
    db.commit()
    assert db.execute(select(FlagFlag)).first() is None
    assert db.execute(select(FlagEvent)).first() is None
    assert db.execute(select(FlagParticipant)).first() is None


def test_turning_it_on_for_an_agent_assignee_is_refused(db):
    _agent_row(db)
    f = _raise_general(db, actor=1, title="t", assignee=30)
    _refused(db, f, _user(1), ConflictError, "needs a person")
    db.expire_all()
    assert f.ai_requested_at is None and f.ai_requested_by is None


def test_reassigning_to_an_agent_clears_the_request(db):
    _agent_row(db)
    db.autoflush = False
    f = _raise_general(db, actor=1, title="t", assignee=1)
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    service.assign(db, user=_user(1), flag_id=f.id, assignee_id=30)
    db.expire_all()
    assert (f.assignee_id, f.ai_requested_at, f.ai_requested_by) == (30, None, None)
    assert _events(db, f)[-2:] == [(1, "assigned", "30"), (1, "ai_request_cleared", None)]
