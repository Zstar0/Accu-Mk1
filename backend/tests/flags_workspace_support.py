"""Shared helpers for the task visibility / review / AI request tests.

Each test file imports from tests.flags_workspace_support and defines only:

    @pytest.fixture
    def db():
        yield from make_db()
"""
from types import SimpleNamespace

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

# Builtin type with entity_types == [], so it can be raised with no anchor.
GLOBAL_TYPE = "task"

# user id -> group ids, filled by tests, cleared by make_db.
GROUPS: dict[int, set[int]] = {}


def make_db():
    from database import Base
    import models  # noqa: F401
    import flags.models  # noqa: F401
    import groups.models  # noqa: F401
    from flags import seams, types_service
    saved_registry = dict(seams._REGISTRY)
    saved_resolver = seams._MEMBERSHIP_RESOLVER
    saved_sink = seams.EVENT_SINK
    seams.set_event_sink(seams.InMemoryEventSink())
    for entity_type in ("sample", "sub_sample", "document"):
        seams.register_entity(entity_type,
                              label=lambda d, e: f"Item {e}",
                              deep_link=lambda e: f"/x/{e}",
                              can_flag=lambda u, e: True)
    GROUPS.clear()
    seams.set_membership_resolver(
        lambda db, u: (frozenset(GROUPS.get(u.id, ())), u.role == "admin"))
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine)()
    types_service.seed_builtins(s)
    try:
        yield s
    finally:
        s.close()
        seams._REGISTRY.clear()
        seams._REGISTRY.update(saved_registry)
        seams.set_membership_resolver(saved_resolver)
        seams.set_event_sink(saved_sink)


def _person(id, role):
    return SimpleNamespace(id=id, role=role, email=f"u{id}@x.t", is_active=True)


def _user(id):
    return _person(id, "standard")


def _admin(id):
    return _person(id, "admin")


def _agent(id):
    return _person(id, "agent")


def _seed_users(db, *ids):
    """User rows, for code that loads a target by id (mentions, Slack planning)."""
    from models import User
    for id in ids:
        db.add(User(id=id, email=f"u{id}@x.t", hashed_password="x", is_active=True))
    db.commit()


def _raise(db, actor, title, assignee=None):
    from flags import service
    return service.create_flag(db, user=_user(actor), entity_type="sub_sample",
                               entity_id="1", type="blocker", title=title,
                               assignee_id=assignee)


def _raise_general(db, actor, title, assignee=None):
    from flags import service
    return service.create_flag(db, user=_user(actor), entity_type=None,
                               entity_id=None, type=GLOBAL_TYPE, title=title,
                               assignee_id=assignee)


def _with_visibility(db, flag, visibility, group_id=None):
    # Writes the row directly, so a test can set up a level its actor could not choose.
    flag.visibility = visibility
    flag.group_id = group_id
    db.commit()
    db.refresh(flag)
    return flag


def _private(db, actor, title, assignee=None):
    return _with_visibility(db, _raise_general(db, actor, title, assignee), "private")


def _group(db, actor, title, group_id, assignee=None):
    return _with_visibility(db, _raise_general(db, actor, title, assignee),
                            "group", group_id)
