"""Creating a task at a level, and the rule that keeps private and group tasks away
from lab items (spec 6.4)."""
import os, sys
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from flags import seams, service, visibility
from flags.errors import BadRequestError, PermissionDeniedError
from flags.models import FlagEntityLink, FlagFlag
from tests.flags_workspace_support import GLOBAL_TYPE, GROUPS, _admin, _agent, _user, make_db


@pytest.fixture
def db():
    yield from make_db()


def _new(db, user, **kw):
    kw = {"entity_type": None, "entity_id": None, "type": GLOBAL_TYPE, "title": "t", **kw}
    return service.create_flag(db, user=user, **kw)


def _count(db):
    return len(db.execute(select(FlagFlag.id)).all())


def test_private_on_a_sample_is_refused(db):
    with pytest.raises(BadRequestError, match="can't be tied to a sample"):
        _new(db, _user(1), entity_type="sample", entity_id="P-1", type="question",
             visibility="private")
    assert _count(db) == 0


def test_private_unanchored_and_document_tasks_are_allowed(db):
    assert _new(db, _user(1), visibility="private").visibility == "private"
    d = _new(db, _user(1), entity_type="document", entity_id="SOP-0001",
             type="question", visibility="private")
    assert d.visibility == "private"


def test_a_task_on_a_sample_is_always_team(db):
    on_sample = {"entity_type": "sample", "entity_id": "P-1"}
    with pytest.raises(BadRequestError) as e:
        _new(db, _user(1), visibility="everyone", **on_sample)
    assert str(e.value) == ("A task tied to a sample, order or worksheet is always visible "
                            "to the lab team.") == visibility.LAB_ANCHOR_TEAM_ONLY
    assert _count(db) == 0
    assert _new(db, _user(1), visibility="team", **on_sample).visibility == "team"


def test_an_unanchored_everyone_task_may_link_a_sample(db):
    f = _new(db, _user(1), visibility="everyone")
    link = service.add_entity_link(db, user=_user(1), flag_id=f.id,
                                   entity_type="sample", entity_id="P-1")
    assert (link.entity_type, link.entity_id) == ("sample", "P-1")


def test_unknown_level_is_refused(db):
    with pytest.raises(BadRequestError):
        _new(db, _user(1), visibility="secret")


def test_group_needs_membership(db):
    with pytest.raises(BadRequestError):
        _new(db, _user(1), visibility="group")                  # no group_id
    for level in ("private", "team", "everyone"):
        with pytest.raises(BadRequestError):
            _new(db, _user(1), visibility=level, group_id=7)    # group_id without the group level
    for outsider in (_user(1), _admin(2)):                      # an admin is not a member either
        with pytest.raises(PermissionDeniedError, match="not a member of that group"):
            _new(db, outsider, visibility="group", group_id=7)
    GROUPS[1] = {7}
    f = _new(db, _user(1), visibility="group", group_id=7)
    assert (f.visibility, f.group_id) == ("group", 7)


def test_agents_create_team_only(db):
    GROUPS[30] = {7}
    for kw in ({"visibility": "private"}, {"visibility": "everyone"},
               {"visibility": "group", "group_id": 7}):
        with pytest.raises(BadRequestError, match="agents create Lab team tasks only"):
            _new(db, _agent(30), **kw)
    assert _new(db, _agent(30)).visibility == "team"


def test_lab_link_on_a_private_task_is_refused(db):
    f = _new(db, _user(1), visibility="private")
    with pytest.raises(BadRequestError, match="can't be tied to a sample"):
        service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="sample", entity_id="P-1")
    team = _new(db, _user(1))
    assert service.add_entity_link(db, user=_user(1), flag_id=team.id,
                                   entity_type="sample", entity_id="P-1").id


def test_what_counts_as_lab_free(db):
    seams.register_entity("brand_new_thing", label=lambda d, e: e, deep_link=lambda e: "/",
                          can_flag=lambda u, e: True)
    assert visibility.is_lab_free(db, None) and visibility.is_lab_free(db, "document")
    for et in ("sample", "sub_sample", "brand_new_thing", "never_registered"):
        assert visibility.is_lab_free(db, et) is False          # default deny, including later types


def test_item_kinds_are_lab_free_unless_also_a_registered_entity(db):
    from flags import kinds_service
    kinds_service.seed_builtins(db)
    kinds_service.create_kind(db, label="Purchase Task", color="#111111")
    seams.register_entity("order", label=lambda d, e: e, deep_link=lambda e: "/",
                          can_flag=lambda u, e: True)
    assert visibility.is_lab_free(db, "purchase_task") is True
    assert _new(db, _user(1), entity_type="purchase_task", visibility="private").visibility == "private"
    assert visibility.is_lab_free(db, "order") is False
    with pytest.raises(BadRequestError, match="can't be tied to a sample"):
        _new(db, _user(1), entity_type="order", entity_id="100", visibility="private")


def test_no_restricted_task_can_reach_a_lab_reader(db):
    """The invariant the six direct readers rely on, after allowed and refused attempts."""
    GROUPS[1] = {7}
    user = _user(1)
    plain = _new(db, user, visibility="private")
    linked = _new(db, user, visibility="private")
    service.add_entity_link(db, user=user, flag_id=linked.id, entity_type="document", entity_id="SOP-0001")
    grouped = _new(db, user, visibility="group", group_id=7)

    on_sample = {"entity_type": "sample", "entity_id": "P-1"}
    for attempt in (
        lambda: _new(db, user, visibility="private", **on_sample),
        lambda: _new(db, user, visibility="group", group_id=7, **on_sample),
        lambda: service.add_entity_link(db, user=user, flag_id=plain.id, **on_sample),
        lambda: service.add_entity_link(db, user=user, flag_id=grouped.id, **on_sample),
    ):
        with pytest.raises(BadRequestError, match="can't be tied to a sample"):
            attempt()

    rows = db.execute(select(FlagFlag).where(FlagFlag.visibility.in_(visibility.RESTRICTED))).scalars().all()
    links = db.execute(select(FlagEntityLink).join(FlagFlag, FlagFlag.id == FlagEntityLink.flag_id)
                       .where(FlagFlag.visibility.in_(visibility.RESTRICTED))).scalars().all()
    assert {f.id for f in rows} == {plain.id, linked.id, grouped.id}
    assert [(l.flag_id, l.entity_type) for l in links] == [(linked.id, "document")]
    assert all(visibility.is_lab_free(db, x.entity_type) for x in rows + links)


def test_raised_event_already_carries_the_level(db):
    """The level is set before the first event is staged, so a create never goes out as open."""
    _new(db, _user(1), visibility="private", assignee_id=2, first_comment="hello")
    events = seams.EVENT_SINK.events
    assert {e["event_type"] for e in events} == {"raised", "assigned", "commented"}
    for e in events:
        assert e["flag"]["visibility"] == "private"
        assert e["audience"]["strict"] is True and set(e["audience"]["users"]) <= {1, 2}


@pytest.mark.parametrize("status", ["open", "resolved", "closed"])
def test_group_with_tasks_cannot_be_deleted(db, status):
    from groups import service as groups_service
    from groups.errors import ConflictError
    from groups.models import UserGroup
    g = groups_service.create_group(db, slug="leadership", name="Leadership", description=None)
    GROUPS[1] = {g.id}
    f = _new(db, _user(1), visibility="group", group_id=g.id)
    if status != "open":
        service.change_status(db, user=_user(1), flag_id=f.id, to_status=status)
    with pytest.raises(ConflictError, match="group has tasks; deactivate it instead"):
        groups_service.delete_group(db, g.id)
    assert db.get(UserGroup, g.id) is not None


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
    tc.db = shared  # tests seed LIMS rows through the shared session
    yield tc
    app.dependency_overrides.pop(get_db, None) if prev_db is None else app.dependency_overrides.__setitem__(get_db, prev_db)
    app.dependency_overrides.pop(get_current_user, None) if prev_user is None else app.dependency_overrides.__setitem__(get_current_user, prev_user)
    shared.close()


def test_route_creates_at_a_level(client):
    body = {"type": GLOBAL_TYPE, "title": "t"}
    r = client.post("/api/flags", json={**body, "visibility": "private"})
    assert r.status_code == 201, r.text
    assert (r.json()["visibility"], r.json()["group_id"]) == ("private", None)
    assert client.post("/api/flags", json=body).json()["visibility"] == "team"
    r = client.post("/api/flags", json={**body, "entity_type": "sub_sample", "entity_id": "1",
                                        "visibility": "private"})
    assert (r.status_code, r.json()["detail"]) == (400, visibility.LAB_TIE_REFUSED)
    r = client.post("/api/flags", json={**body, "visibility": "group", "group_id": 7})
    assert r.status_code == 403
    assert client.post("/api/flags", json={**body, "visibility": "secret"}).status_code == 422
