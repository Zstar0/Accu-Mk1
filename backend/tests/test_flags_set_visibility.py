"""Changing an existing task's level: who may, what is refused, what is recorded."""
import os, sys
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, select, update
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from flags import kinds_service, seams, service, visibility
from flags.errors import BadRequestError, NotFoundError, PermissionDeniedError
from flags.models import FlagEntityLink, FlagEvent, FlagFlag, FlagParticipant
from tests.flags_workspace_support import (
    GLOBAL_TYPE, GROUPS, _admin, _agent, _group, _private, _raise, _raise_general,
    _seed_users, _user, make_db,
)


@pytest.fixture
def db():
    yield from make_db()


def _changes(db, flag):
    return [(e.actor_id, e.from_value, e.to_value) for e in db.execute(
        select(FlagEvent).where(FlagEvent.flag_id == flag.id,
                                FlagEvent.event_type == "visibility_changed")
        .order_by(FlagEvent.id)).scalars()]


def test_creator_narrows_to_private_and_others_lose_it(db):
    f = _raise_general(db, actor=1, title="t")
    service.add_comment(db, user=_user(9), flag_id=f.id, body="i can see this")  # does not put 9 on the task
    service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="private")
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        service.add_comment(db, user=_user(9), flag_id=f.id, body="again")
    with pytest.raises(NotFoundError):
        service.change_status(db, user=_user(9), flag_id=f.id, to_status="in_progress")


def test_admin_may_change_a_team_task_but_not_a_private_one(db):
    f = _raise_general(db, actor=1, title="t")
    service.set_visibility(db, user=_admin(8), flag_id=f.id, visibility="everyone")
    service.set_visibility(db, user=_admin(8), flag_id=f.id, visibility="team")
    p = _private(db, actor=1, title="p")
    with pytest.raises(NotFoundError):                                # cannot even see it
        service.set_visibility(db, user=_admin(8), flag_id=p.id, visibility="team")
    service.add_watcher(db, user=_user(1), flag_id=p.id, user_id=8)
    with pytest.raises(PermissionDeniedError):                        # sees it as a watcher, still may not
        service.set_visibility(db, user=_admin(8), flag_id=p.id, visibility="team")


def test_only_creator_or_assignee_changes_a_team_task(db):
    f = _raise_general(db, actor=1, title="t", assignee=2)
    with pytest.raises(PermissionDeniedError):
        service.set_visibility(db, user=_user(3), flag_id=f.id, visibility="everyone")
    assert service.set_visibility(db, user=_user(2), flag_id=f.id,
                                  visibility="everyone").visibility == "everyone"


def test_agents_never_change_visibility(db):
    f = _raise_general(db, actor=30, title="t")                       # raised by the agent itself
    with pytest.raises(PermissionDeniedError):
        service.set_visibility(db, user=_agent(30), flag_id=f.id, visibility="everyone")
    GROUPS[30] = {7}
    g = _group(db, actor=1, title="g", group_id=7, assignee=30)       # assignee and member
    with pytest.raises(PermissionDeniedError):
        service.set_visibility(db, user=_agent(30), flag_id=g.id, visibility="team")


def test_cannot_narrow_a_task_that_links_a_sample(db):
    GROUPS[1] = {7}
    f = _raise_general(db, actor=1, title="t")
    service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="document", entity_id="SOP-0001")
    service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="sample", entity_id="P-1")
    for kw in ({"visibility": "private"}, {"visibility": "group", "group_id": 7}):
        with pytest.raises(BadRequestError, match="can't be tied to a sample"):
            service.set_visibility(db, user=_user(1), flag_id=f.id, **kw)
    assert db.get(FlagFlag, f.id).visibility == "team" and _changes(db, f) == []
    # Only the anchor matters for everyone.
    assert service.set_visibility(db, user=_user(1), flag_id=f.id,
                                  visibility="everyone").visibility == "everyone"


def test_document_link_does_not_block_private(db):
    f = _raise_general(db, actor=1, title="t")
    service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="document", entity_id="SOP-0001")
    assert service.set_visibility(db, user=_user(1), flag_id=f.id,
                                  visibility="private").visibility == "private"


def test_a_task_on_a_lab_item_stays_team(db):
    GROUPS[1] = {7}
    f = _raise(db, actor=1, title="t")
    for kw, text in (({"visibility": "everyone"}, visibility.LAB_ANCHOR_TEAM_ONLY),
                     ({"visibility": "private"}, visibility.LAB_TIE_REFUSED),
                     ({"visibility": "group", "group_id": 7}, visibility.LAB_TIE_REFUSED)):
        with pytest.raises(BadRequestError) as e:
            service.set_visibility(db, user=_user(1), flag_id=f.id, **kw)
        assert str(e.value) == text
    assert db.get(FlagFlag, f.id).visibility == "team"


def test_a_task_on_a_retired_kind_can_be_made_private(db):
    kinds_service.seed_builtins(db)
    f = service.create_flag(db, user=_user(1), entity_type="general_task", entity_id=None,
                            type=GLOBAL_TYPE, title="t")
    seams.register_entity("order", label=lambda d, e: e, deep_link=lambda e: "/",
                          can_flag=lambda u, e: True)
    for slug in ("general_task", "order"):
        kinds_service.set_active(db, kinds_service.get_kind_by_slug(db, slug).id, False)
    assert service.set_visibility(db, user=_user(1), flag_id=f.id,
                                  visibility="private").visibility == "private"
    assert visibility.is_lab_free(db, "order") is False               # the registered entity still wins
    with pytest.raises(BadRequestError, match="unknown entity_type"):  # still takes no new tasks
        service.create_flag(db, user=_user(1), entity_type="general_task", entity_id=None,
                            type=GLOBAL_TYPE, title="t2")


def test_moving_to_a_group_needs_membership(db):
    f = _raise_general(db, actor=1, title="t")
    with pytest.raises(BadRequestError):
        service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="group")
    with pytest.raises(BadRequestError):
        service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="team", group_id=7)
    for outsider in (_user(1), _admin(8)):                            # an admin is not a member either
        with pytest.raises(PermissionDeniedError, match="not a member of that group"):
            service.set_visibility(db, user=outsider, flag_id=f.id, visibility="group", group_id=7)
    GROUPS[1] = {7}
    service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="group", group_id=7)
    assert (f.visibility, f.group_id) == ("group", 7)


def test_group_member_can_change_a_group_task(db):
    GROUPS[1] = {7}; GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7)
    service.set_visibility(db, user=_user(4), flag_id=f.id, visibility="team")
    assert db.get(FlagFlag, f.id).visibility == "team" and db.get(FlagFlag, f.id).group_id is None


def test_only_the_creator_or_an_admin_takes_a_group_task_private(db):
    GROUPS.update({1: {7}, 4: {7}, 8: {7}})
    for refused, assignee in ((_user(4), None), (_user(4), 4), (_user(2), 2)):   # member, both, assignee
        f = _group(db, actor=1, title="t", group_id=7, assignee=assignee)
        with pytest.raises(PermissionDeniedError, match="not allowed to change who can see"):
            service.set_visibility(db, user=refused, flag_id=f.id, visibility="private")
        db.refresh(f)
        assert (f.visibility, f.group_id) == ("group", 7) and _changes(db, f) == []
    for allowed in (_user(1), _admin(8)):
        f = _group(db, actor=1, title="t", group_id=7)
        assert service.set_visibility(db, user=allowed, flag_id=f.id,
                                      visibility="private").visibility == "private"


def test_the_private_rule_gives_nobody_outside_the_group_a_new_right(db):
    GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7)                    # its creator left the group
    service.add_watcher(db, user=_user(4), flag_id=f.id, user_id=8)
    for outsider in (_user(1), _admin(8)):
        with pytest.raises(PermissionDeniedError):
            service.set_visibility(db, user=outsider, flag_id=f.id, visibility="private")


def test_group_task_creator_outside_the_group_may_not_but_the_assignee_may(db):
    f = _group(db, actor=1, title="t", group_id=7, assignee=2)
    with pytest.raises(PermissionDeniedError):
        service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="team")
    assert service.set_visibility(db, user=_user(2), flag_id=f.id, visibility="team").visibility == "team"


def test_change_is_recorded_once_and_reaches_the_new_audience(db):
    GROUPS[1] = {7, 8}
    f = _raise_general(db, actor=1, title="t")
    seams.EVENT_SINK.events.clear()
    for group_id in (7, 8, 8):                                        # the repeat changes nothing
        service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="group", group_id=group_id)
    service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="private")
    assert _changes(db, f) == [(1, "team", "group:7"), (1, "group:7", "group:8"),
                               (1, "group:8", "private")]
    sent = seams.EVENT_SINK.events
    assert [e["event_type"] for e in sent] == ["visibility_changed"] * 3
    assert sent[1]["audience"] == {"users": [1], "strict": True, "groups": [8]}
    assert sent[2]["audience"] == {"users": [1], "strict": True}
    assert (sent[2]["flag"]["visibility"], sent[2]["flag"]["group_id"]) == ("private", None)


def _refused_to_take_over(db, flag, user):
    with pytest.raises(PermissionDeniedError, match="not allowed to assign"):
        service.assign(db, user=user, flag_id=flag.id, assignee_id=user.id)
    with pytest.raises(PermissionDeniedError):
        service.set_visibility(db, user=user, flag_id=flag.id, visibility="everyone")
    db.refresh(flag)
    assert flag.assignee_id is None and flag.visibility in visibility.RESTRICTED


def test_watcher_on_a_private_task_cannot_self_assign_to_widen_it(db):
    f = _private(db, actor=1, title="t")
    for watcher in (_user(9), _admin(8)):
        service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=watcher.id)
        _refused_to_take_over(db, f, watcher)


def test_outside_watcher_on_a_group_task_cannot_self_assign_to_widen_it(db):
    GROUPS[1] = {7}
    f = _group(db, actor=1, title="t", group_id=7)
    for watcher in (_user(9), _admin(8)):
        service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=watcher.id)
        _refused_to_take_over(db, f, watcher)


def test_group_member_can_hand_a_group_task_to_an_outsider_who_may_then_widen_it(db):
    GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7)
    service.assign(db, user=_user(4), flag_id=f.id, assignee_id=9)
    assert service.set_visibility(db, user=_user(9), flag_id=f.id, visibility="team").visibility == "team"


def test_creator_then_assignee_can_assign_a_private_task(db):
    f = _private(db, actor=1, title="t")
    service.assign(db, user=_user(1), flag_id=f.id, assignee_id=2)
    assert service.assign(db, user=_user(2), flag_id=f.id, assignee_id=3).assignee_id == 3


def test_former_member_cannot_take_back_the_group_task_they_created(db):
    GROUPS[1] = {7}
    f = _group(db, actor=1, title="t", group_id=7)
    GROUPS[1] = set()                                                 # left the group
    _refused_to_take_over(db, f, _user(1))


def test_agent_in_the_group_cannot_assign_a_group_task(db):
    GROUPS[30] = {7}
    f = _group(db, actor=30, title="t", group_id=7, assignee=30)      # creator, assignee and member
    for target in (9, 30, None):
        with pytest.raises(PermissionDeniedError, match="not allowed to assign"):
            service.assign(db, user=_agent(30), flag_id=f.id, assignee_id=target)
    team = _raise_general(db, actor=1, title="t")
    assert service.assign(db, user=_agent(30), flag_id=team.id, assignee_id=9).assignee_id == 9


def test_agent_on_a_private_or_group_task_cannot_add_a_watcher(db):
    GROUPS[30] = {7}
    for f in (_private(db, actor=1, title="t", assignee=30), _group(db, actor=1, title="t", group_id=7)):
        with pytest.raises(PermissionDeniedError):
            service.add_watcher(db, user=_agent(30), flag_id=f.id, user_id=9)
        assert 9 not in visibility.on_task_user_ids(db, f)
    team = _raise_general(db, actor=1, title="t")
    assert service.add_watcher(db, user=_agent(30), flag_id=team.id, user_id=9).user_id == 9


def _refused_to_add_a_watcher(db, flag, user):
    with pytest.raises(PermissionDeniedError, match="not allowed to add a watcher"):
        service.add_watcher(db, user=user, flag_id=flag.id, user_id=11)
    assert 11 not in visibility.on_task_user_ids(db, flag)


def test_creator_of_a_private_task_can_add_a_watcher_who_cannot_add_another(db):
    f = _private(db, actor=1, title="t")
    for watcher in (_user(9), _admin(8)):
        assert service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=watcher.id).user_id == watcher.id
        _refused_to_add_a_watcher(db, f, watcher)


def test_group_member_can_add_an_outside_watcher_who_cannot_add_another(db):
    GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7)
    assert service.add_watcher(db, user=_user(4), flag_id=f.id, user_id=9).user_id == 9
    _refused_to_add_a_watcher(db, f, _user(9))


def test_anyone_can_still_add_a_watcher_to_a_team_task(db):
    f = _raise_general(db, actor=1, title="t")
    assert service.add_watcher(db, user=_user(9), flag_id=f.id, user_id=11).user_id == 11


def test_assignee_cannot_narrow_a_team_task_but_the_creator_and_an_admin_can(db):
    GROUPS.update({2: {7}, 1: {7}, 8: {7}})
    for kw in ({"visibility": "private"}, {"visibility": "group", "group_id": 7}):
        for start in ("team", "everyone"):
            f = service.create_flag(db, user=_user(1), entity_type=None, entity_id=None,
                                    type=GLOBAL_TYPE, title="t", visibility=start)
            service.assign(db, user=_user(2), flag_id=f.id, assignee_id=2)      # self-granted
            with pytest.raises(PermissionDeniedError, match="not allowed to change who can see"):
                service.set_visibility(db, user=_user(2), flag_id=f.id, **kw)
            assert db.get(FlagFlag, f.id).visibility == start and _changes(db, f) == []
            service.set_visibility(db, user=_user(1), flag_id=f.id, **kw)
            assert f.visibility == kw["visibility"]
        a = _raise_general(db, actor=1, title="t")
        assert service.set_visibility(db, user=_admin(8), flag_id=a.id, **kw).visibility == kw["visibility"]


def test_assignee_of_a_private_task_can_still_widen_it(db):
    f = _private(db, actor=1, title="t", assignee=2)
    assert service.set_visibility(db, user=_user(2), flag_id=f.id, visibility="team").visibility == "team"


def test_any_user_can_still_assign_a_team_or_everyone_task(db):
    f = _raise_general(db, actor=1, title="t")
    assert service.assign(db, user=_user(9), flag_id=f.id, assignee_id=9).assignee_id == 9
    e = service.create_flag(db, user=_user(1), entity_type=None, entity_id=None, type=GLOBAL_TYPE,
                            title="e", visibility="everyone")
    assert service.assign(db, user=_user(9), flag_id=e.id, assignee_id=9).assignee_id == 9


# SQLite has no row locks, so the race itself is not reproduced: these pin the mechanism
# and simulate the other writer committing while this one waits.
@pytest.fixture
def made_private_during_the_wait(db, monkeypatch):
    real = service._lock_flag

    def lock(session, flag_id):
        with sessionmaker(bind=db.get_bind())() as other:
            other.execute(update(FlagFlag).where(FlagFlag.id == flag_id).values(visibility="private"))
            other.commit()
        return real(session, flag_id)
    monkeypatch.setattr(service, "_lock_flag", lock)


def test_admin_widening_that_waited_is_refused_once_the_task_is_private(db, made_private_during_the_wait):
    f = _raise_general(db, actor=1, title="t")
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        service.set_visibility(db, user=_admin(8), flag_id=f.id, visibility="everyone")
    db.refresh(f)
    assert f.visibility == "private" and _changes(db, f) == []


def test_asking_for_the_level_it_now_has_returns_no_row_to_someone_who_lost_it(db, made_private_during_the_wait):
    f = _raise_general(db, actor=1, title="t")
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        service.set_visibility(db, user=_admin(8), flag_id=f.id, visibility="private")


def test_admin_watcher_widening_that_waited_is_refused_by_permission(db, made_private_during_the_wait):
    f = _raise_general(db, actor=1, title="t")
    # Straight to the table: add_watcher takes the lock too, which would narrow it early.
    db.add(FlagParticipant(flag_id=f.id, user_id=8, role="watcher"))   # still sees the task
    db.commit()
    with pytest.raises(PermissionDeniedError):
        service.set_visibility(db, user=_admin(8), flag_id=f.id, visibility="everyone")


def test_outsider_self_assign_that_waited_is_refused_once_the_task_is_private(db, made_private_during_the_wait):
    f = _raise_general(db, actor=1, title="t")
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        service.assign(db, user=_user(9), flag_id=f.id, assignee_id=9)
    db.refresh(f)
    assert f.assignee_id is None and 9 not in visibility.on_task_user_ids(db, f)


def test_outsider_adding_a_watcher_that_waited_is_refused_once_the_task_is_private(
        db, made_private_during_the_wait):
    f = _raise_general(db, actor=1, title="t")
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        service.add_watcher(db, user=_user(9), flag_id=f.id, user_id=9)
    assert 9 not in visibility.on_task_user_ids(db, f)


def test_mention_that_waited_is_dropped_once_the_task_is_private(db, made_private_during_the_wait):
    _seed_users(db, 9)
    f = _raise_general(db, actor=1, title="t")
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="hey", mention_ids=[9])
    assert c.mentions is None and c.dropped_mentions == [9]
    assert 9 not in visibility.on_task_user_ids(db, f)


def test_outsider_link_that_waited_is_refused_once_the_task_is_private(db, made_private_during_the_wait):
    f = _raise_general(db, actor=1, title="t")
    with pytest.raises(NotFoundError, match=f"flag {f.id} not found"):
        service.add_entity_link(db, user=_user(9), flag_id=f.id, entity_type="document", entity_id="SOP-0001")
    assert service.list_entity_links(db, f.id) == []


def test_a_sample_link_committed_during_the_wait_blocks_narrowing(db, monkeypatch):
    real = service._lock_flag

    def lock(session, flag_id):
        with sessionmaker(bind=db.get_bind())() as other:
            other.add(FlagEntityLink(flag_id=flag_id, entity_type="sample", entity_id="P-1"))
            other.commit()
        return real(session, flag_id)
    f = _raise_general(db, actor=1, title="t")
    monkeypatch.setattr(service, "_lock_flag", lock)
    with pytest.raises(BadRequestError) as e:
        service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="private")
    assert str(e.value) == visibility.LAB_TIE_REFUSED
    db.commit()
    db.refresh(f)
    assert f.visibility == "team" and _changes(db, f) == []


def test_creator_sample_link_that_waited_is_refused_once_the_task_is_private(
        db, made_private_during_the_wait):
    f = _raise_general(db, actor=1, title="t")
    with pytest.raises(BadRequestError) as e:
        service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="sample", entity_id="P-1")
    assert str(e.value) == visibility.LAB_TIE_REFUSED
    assert service.list_entity_links(db, f.id) == []


def test_permission_is_judged_against_the_group_the_task_has_after_the_wait(db, monkeypatch):
    GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7)
    db.add(FlagParticipant(flag_id=f.id, user_id=4, role="watcher"))   # still sees it after the move
    db.commit()
    real = service._lock_flag

    def lock(session, flag_id):
        with sessionmaker(bind=db.get_bind())() as other:
            other.execute(update(FlagFlag).where(FlagFlag.id == flag_id).values(group_id=8))
            other.commit()
        return real(session, flag_id)
    monkeypatch.setattr(service, "_lock_flag", lock)
    with pytest.raises(PermissionDeniedError, match="not allowed to change who can see"):
        service.set_visibility(db, user=_user(4), flag_id=f.id, visibility="team")
    db.commit()
    db.refresh(f)
    assert (f.visibility, f.group_id) == ("group", 8) and _changes(db, f) == []


@pytest.fixture
def calls(monkeypatch):
    seen = []
    for module, name in ((service, "_lock_flag"), (visibility, "is_lab_free")):
        real = getattr(module, name)
        monkeypatch.setattr(module, name, lambda *a, _real=real, _name=name:
                            (seen.append(_name), _real(*a))[1])
    return seen


def test_level_change_locks_the_task_before_the_lab_check(db, calls):
    f = _raise_general(db, actor=1, title="t")
    service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="document", entity_id="SOP-0001")
    calls.clear()
    service.set_visibility(db, user=_user(1), flag_id=f.id, visibility="private")
    assert calls == ["_lock_flag", "is_lab_free", "is_lab_free"]      # the anchor, then the link


def test_entity_link_locks_the_task_before_the_lab_check(db, calls):
    f = _private(db, actor=1, title="t")
    calls.clear()
    service.add_entity_link(db, user=_user(1), flag_id=f.id, entity_type="document", entity_id="SOP-0001")
    assert calls == ["_lock_flag", "is_lab_free"]


def test_the_lock_is_a_row_lock_on_postgres():
    from sqlalchemy.dialects import postgresql
    sql = str(service._lock_flag_stmt(1).compile(dialect=postgresql.dialect()))
    assert sql.rstrip().endswith("FOR UPDATE") and "JOIN" not in sql


def test_the_lock_reloads_the_row_and_404s_when_it_is_gone(db):
    f = _raise_general(db, actor=1, title="t")
    db.execute(update(FlagFlag).where(FlagFlag.id == f.id).values(visibility="private")
               .execution_options(synchronize_session=False))
    assert f.visibility == "team"                                     # the session's copy is stale
    assert service._lock_flag(db, f.id).visibility == "private"
    with pytest.raises(NotFoundError, match="flag 999 not found"):
        service._lock_flag(db, 999)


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


def test_route_returns_the_new_level(client):
    fid = client.post("/api/flags", json={"entity_type": None, "entity_id": None,
                                          "type": GLOBAL_TYPE, "title": "t"}).json()["id"]
    r = client.post(f"/api/flags/{fid}/visibility", json={"visibility": "private"})
    assert r.status_code == 200 and r.json()["visibility"] == "private"
    assert client.post(f"/api/flags/{fid}/visibility", json={"visibility": "secret"}).status_code == 422
    r = client.post(f"/api/flags/{fid}/visibility", json={"visibility": "group", "group_id": 7})
    assert r.status_code == 403
    last = client.get(f"/api/flags/{fid}").json()["events"][-1]
    assert (last["event_type"], last["from_value"], last["to_value"]) == ("visibility_changed", "team", "private")


def test_comment_route_reports_dropped_mentions(client):
    _seed_users(client.db, 9)
    fid = client.post("/api/flags", json={"entity_type": None, "entity_id": None, "type": GLOBAL_TYPE,
                                          "title": "t", "visibility": "private"}).json()["id"]
    r = client.post(f"/api/flags/{fid}/comments", json={"body": "hey", "mention_ids": [9]})
    assert r.status_code == 201 and r.json()["mentions"] == [] and r.json()["dropped_mentions"] == [9]


def test_only_the_creator_or_an_admin_moves_a_group_task_to_another_group(db):
    """Moving it to another group takes it from this one, like taking it private."""
    GROUPS.update({1: {7, 8}, 4: {7, 8}, 9: {7, 8}})
    for refused, assignee in ((_user(4), None), (_user(4), 4)):       # a member, a member who is assignee
        f = _group(db, actor=1, title="t", group_id=7, assignee=assignee)
        with pytest.raises(PermissionDeniedError, match="not allowed to change who can see"):
            service.set_visibility(db, user=refused, flag_id=f.id, visibility="group", group_id=8)
        db.refresh(f)
        assert (f.visibility, f.group_id) == ("group", 7) and _changes(db, f) == []
    for allowed in (_user(1), _admin(9)):
        f = _group(db, actor=1, title="t", group_id=7)
        moved = service.set_visibility(db, user=allowed, flag_id=f.id, visibility="group", group_id=8)
        assert (moved.visibility, moved.group_id) == ("group", 8)


def test_a_group_member_still_opens_a_group_task_up_and_asking_for_its_own_group_changes_nothing(db):
    GROUPS.update({1: {7}, 4: {7}})
    f = _group(db, actor=1, title="t", group_id=7)
    same = service.set_visibility(db, user=_user(4), flag_id=f.id, visibility="group", group_id=7)
    assert (same.visibility, same.group_id) == ("group", 7) and _changes(db, f) == []
    assert service.set_visibility(db, user=_user(4), flag_id=f.id, visibility="team").visibility == "team"
