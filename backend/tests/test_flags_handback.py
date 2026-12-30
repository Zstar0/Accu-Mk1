"""Hand back in one call, and renaming a task."""
import os, sys
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, update
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from flags import seams, service
from flags.errors import BadRequestError, ConflictError, NotFoundError, PermissionDeniedError
from flags.models import FlagFlag
from tests.flags_workspace_support import (
    GLOBAL_TYPE, GROUPS, _admin, _group, _private, _raise_general, _user, make_db,
)

DOC = "SOP-0001"


def _register_document(can_view=None):
    """`document` as the host registers it, in the one way that matters here: only a
    known code resolves. make_db puts the registry back."""
    seams.register_entity("document",
                          label=lambda d, e: f"Item {e}" if e == DOC else None,
                          deep_link=lambda e: f"/x/{e}",
                          can_flag=lambda u, e: True,
                          can_view=can_view,
                          context=lambda d, e: {"label": f"Item {e}"} if e == DOC else None)


@pytest.fixture
def db():
    for session in make_db():
        session.autoflush = False   # as SessionLocal: an unflushed change is lost on a reload
        _register_document()
        yield session


def _state(db, flag_id):
    """All that a hand back writes, as stored."""
    db.expire_all()
    f = db.get(FlagFlag, flag_id)
    return (f.title, f.status, f.needs_from_you, f.ai_requested_at, f.ai_requested_by, f.updated_at,
            [c.id for c in f.comments], [e.id for e in f.events],
            [link.id for link in service.list_entity_links(db, flag_id)],
            len(seams.EVENT_SINK.events))


def _kinds(db, flag_id):
    return [e.event_type for e in db.get(FlagFlag, flag_id).events]


def _refused(db, flag_id, user, error, **kwargs):
    before = _state(db, flag_id)
    with pytest.raises(error):
        service.handback(db, user=user, flag_id=flag_id,
                         **{"comment": "x", "needs_from_you": "y", **kwargs})
    db.commit()   # a half-done write left on the session would land here
    assert _state(db, flag_id) == before


def test_handback_does_all_of_it_at_once(db):
    f = _raise_general(db, actor=1, title="t", assignee=1)
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    out = service.handback(db, user=_user(1), flag_id=f.id, comment="Draft is ready.",
                           needs_from_you="  pick headline A or B  ")
    assert (out.status, out.needs_from_you, out.ai_requested_at) == ("review", "pick headline A or B", None)
    kinds = [e.event_type for e in db.get(FlagFlag, f.id).events]
    assert "commented" in kinds and kinds[-1] == "status_changed"
    assert db.get(FlagFlag, f.id).comments[-1].body == "Draft is ready."


def test_handback_with_a_document_links_it_and_emits_every_event_once(db):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    sent = len(seams.EVENT_SINK.events)
    commits = []
    real = db.commit
    db.commit = lambda: (commits.append(1), real())[1]
    service.handback(db, user=_user(2), flag_id=f.id, comment="Ready, @u9.",
                     needs_from_you="approve it", document_code=f" {DOC} ")
    del db.commit
    assert commits == [1]
    db.expire_all()
    assert (f.status, f.needs_from_you, f.ai_requested_at, f.ai_requested_by) == (
        "review", "approve it", None, None)
    assert [(k.entity_type, k.entity_id, k.added_by) for k in service.list_entity_links(db, f.id)] == [
        ("document", DOC, 2)]
    assert f.comments[-1].mentions is None
    expected = ["commented", "entity_link_added", "ai_request_cleared", "status_changed"]
    assert _kinds(db, f.id)[-4:] == expected
    events = seams.EVENT_SINK.events[sent:]
    assert [e["event_type"] for e in events] == expected
    assert [e["event_id"] for e in events] == [e.id for e in f.events[-4:]]
    assert events[-1]["flag"]["needs_from_you"] == "approve it"


def test_handback_with_a_bad_document_writes_nothing(db):
    f = _raise_general(db, actor=1, title="t", assignee=1)
    before = len(db.get(FlagFlag, f.id).comments)
    with pytest.raises(NotFoundError, match="document 'WRK-9999' not found"):
        service.handback(db, user=_user(1), flag_id=f.id, comment="x", needs_from_you="y",
                         document_code="WRK-9999")
    db.expire_all()
    after = db.get(FlagFlag, f.id)
    assert (after.status, after.needs_from_you, len(after.comments)) == ("open", None, before)
    _refused(db, f.id, _user(1), NotFoundError, document_code="WRK-9999")
    _refused(db, f.id, _user(1), NotFoundError, document_code="")


def test_handback_with_a_document_the_caller_cannot_see_writes_nothing(db):
    _register_document(can_view=lambda d, u, e: u.id == 2)
    f = _raise_general(db, actor=1, title="t", assignee=2)
    _refused(db, f.id, _user(1), NotFoundError, document_code=DOC)
    assert service.handback(db, user=_user(2), flag_id=f.id, comment="x", needs_from_you="y",
                            document_code=DOC).status == "review"


def test_handback_with_a_document_already_linked_keeps_one_link(db):
    f = _raise_general(db, actor=1, title="t")
    service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="document", entity_id=DOC)
    out = service.handback(db, user=_user(1), flag_id=f.id, comment="x", needs_from_you="y",
                           document_code=DOC)
    assert out.status == "review" and len(service.list_entity_links(db, f.id)) == 1
    assert _kinds(db, f.id).count("entity_link_added") == 1


def test_creator_hands_back_a_private_task_with_a_document(db):
    f = _private(db, actor=1, title="t")
    out = service.handback(db, user=_user(1), flag_id=f.id, comment="x", needs_from_you="y",
                           document_code=DOC)
    assert (out.status, out.visibility) == ("review", "private")
    assert [(k.entity_type, k.entity_id) for k in service.list_entity_links(db, f.id)] == [
        ("document", DOC)]


def test_group_member_assignee_hands_back_a_group_task_with_a_document(db):
    GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7, assignee=4)
    out = service.handback(db, user=_user(4), flag_id=f.id, comment="x", needs_from_you="y",
                           document_code=DOC)
    assert (out.status, out.visibility, out.group_id) == ("review", "group", 7)
    assert [(k.entity_type, k.entity_id) for k in service.list_entity_links(db, f.id)] == [
        ("document", DOC)]


def test_handback_that_fails_at_the_last_step_writes_and_sends_nothing(db, monkeypatch):
    f = _raise_general(db, actor=1, title="t")
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)

    def boom(*a, **k):
        raise RuntimeError("died halfway")
    monkeypatch.setattr(service, "change_status", boom)
    _refused(db, f.id, _user(1), RuntimeError, document_code=DOC)


def test_handback_from_resolved_is_a_conflict(db):
    f = _raise_general(db, actor=1, title="t", assignee=1)
    service.change_status(db, user=_user(1), flag_id=f.id, to_status="resolved")
    with pytest.raises(ConflictError):
        service.handback(db, user=_user(1), flag_id=f.id, comment="x", needs_from_you="y")
    _refused(db, f.id, _user(1), ConflictError)


def test_an_outsider_cannot_hand_back(db):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    service.set_ai_request(db, user=_user(1), flag_id=f.id, on=True)
    _refused(db, f.id, _user(9), PermissionDeniedError, document_code=DOC)


def test_an_outsider_on_a_private_task_gets_not_found(db):
    f = _private(db, actor=1, title="Old")
    _refused(db, f.id, _user(9), NotFoundError)
    before = _state(db, f.id)
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        service.retitle(db, user=_user(9), flag_id=f.id, title="New")
    assert _state(db, f.id) == before


@pytest.mark.parametrize("blank", ["needs_from_you", "comment"])
def test_a_blank_text_is_refused(db, blank):
    f = _raise_general(db, actor=1, title="t")
    _refused(db, f.id, _user(1), BadRequestError, document_code=DOC, **{blank: " \n "})


@pytest.mark.parametrize("call", [
    lambda db, fid: service.handback(db, user=_admin(8), flag_id=fid, comment="x", needs_from_you="y"),
    lambda db, fid: service.retitle(db, user=_admin(8), flag_id=fid, title="New"),
], ids=["handback", "retitle"])
def test_a_caller_who_lost_the_task_while_waiting_is_refused(db, monkeypatch, call):
    # SQLite has no row lock: simulate the other writer committing while this one waits.
    real = service._lock_flag

    def lock(session, flag_id):
        with sessionmaker(bind=db.get_bind())() as other:
            other.execute(update(FlagFlag).where(FlagFlag.id == flag_id).values(
                visibility="private", updated_at=FlagFlag.updated_at))
            other.commit()
        return real(session, flag_id)
    f = _raise_general(db, actor=1, title="t")
    before = _state(db, f.id)
    monkeypatch.setattr(service, "_lock_flag", lock)
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        call(db, f.id)
    db.commit()
    assert _state(db, f.id) == before and f.visibility == "private"


def test_starting_work_again_clears_what_was_needed(db):
    f = _raise_general(db, actor=1, title="t")
    service.handback(db, user=_user(1), flag_id=f.id, comment="x", needs_from_you="y")
    assert f.needs_from_you == "y"
    service.change_status(db, user=_user(1), flag_id=f.id, to_status="in_progress")
    assert (f.status, f.needs_from_you) == ("in_progress", None)


def test_the_stored_event_keeps_the_ask_after_the_task_leaves_review(db):
    f = _raise_general(db, actor=1, title="t")
    service.handback(db, user=_user(1), flag_id=f.id, comment="x", needs_from_you=" approve it ")
    service.change_status(db, user=_user(1), flag_id=f.id, to_status="in_progress")
    db.expire_all()
    assert f.needs_from_you is None
    moves = [(e.to_value, e.details) for e in f.events if e.event_type == "status_changed"]
    assert moves == [("review", {"needs_from_you": "approve it"}), ("in_progress", None)]


def test_a_handback_sends_each_person_one_slack_dm(db):
    """Through the real sink and bus, as the Slack notifier subscribes."""
    import asyncio
    from flags.bus import FlagEventBus, SSEEventSink
    from slack_notify.planner import plan_dms
    f = _raise_general(db, actor=1, title="t", assignee=2)
    service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=3)

    async def received():
        bus = FlagEventBus()
        sub = bus.subscribe(None, system=True)
        seams.set_event_sink(SSEEventSink(bus))
        service.handback(db, user=_admin(8), flag_id=f.id, comment="x", needs_from_you="y")
        service.add_comment(db, user=_admin(8), flag_id=f.id, body="An ordinary comment")
        return [await asyncio.wait_for(sub.get(), 5) for _ in range(3)]
    events = asyncio.run(received())
    planned = [(e["event_type"], sorted(p.user_id for p in plan_dms(db, e))) for e in events]
    assert planned == [("commented", []), ("status_changed", [1, 2, 3]), ("commented", [1, 2, 3])]


def test_retitle(db):
    f = _raise_general(db, actor=1, title="Old", assignee=2)
    assert service.retitle(db, user=_user(2), flag_id=f.id, title="New").title == "New"
    ev = db.get(FlagFlag, f.id).events[-1]
    assert (ev.event_type, ev.from_value, ev.to_value) == ("retitled", "Old", "New")
    with pytest.raises(PermissionDeniedError):
        service.retitle(db, user=_user(9), flag_id=f.id, title="Nope")


def test_retitle_strips_and_the_same_or_a_blank_title_writes_nothing(db):
    f = _raise_general(db, actor=1, title="Old")
    assert service.retitle(db, user=_user(1), flag_id=f.id, title="  New ").title == "New"
    before = _state(db, f.id)
    assert service.retitle(db, user=_user(1), flag_id=f.id, title=" New ").title == "New"
    with pytest.raises(BadRequestError):
        service.retitle(db, user=_user(1), flag_id=f.id, title="   ")
    assert _state(db, f.id) == before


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
    tc = TestClient(app)
    yield tc
    app.dependency_overrides.pop(get_db, None) if prev_db is None else app.dependency_overrides.__setitem__(get_db, prev_db)
    app.dependency_overrides.pop(get_current_user, None) if prev_user is None else app.dependency_overrides.__setitem__(get_current_user, prev_user)
    shared.close()


def test_routes(client):
    fid = client.post("/api/flags", json={"entity_type": None, "entity_id": None,
                                          "type": GLOBAL_TYPE, "title": "Old"}).json()["id"]
    assert client.post(f"/api/flags/{fid}/handback",
                       json={"comment": "x", "needs_from_you": "n" * 501}).status_code == 422
    # The real document registration: an unknown code is not found.
    assert client.post(f"/api/flags/{fid}/handback",
                       json={"comment": "x", "needs_from_you": "y",
                             "document_code": "WRK-9999"}).status_code == 404
    ok = client.post(f"/api/flags/{fid}/handback", json={"comment": "Draft ready.", "needs_from_you": "approve it"})
    assert ok.status_code == 200 and ok.json()["status"] == "review" and ok.json()["needs_from_you"] == "approve it"
    assert client.patch(f"/api/flags/{fid}", json={"title": ""}).status_code == 422
    assert client.patch(f"/api/flags/{fid}", json={"title": "New"}).json()["title"] == "New"
