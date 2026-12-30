"""A mention never shares a private or group task: it only notifies who can already see it."""
import pytest
from sqlalchemy import select

from flags import seams, service
from flags.errors import NotFoundError
from flags.models import FlagParticipant
from flags.schemas import CommentResponse
from tests.flags_workspace_support import (
    GROUPS, _agent, _group, _private, _raise_general, _seed_users, _user, make_db,
)


@pytest.fixture
def db():
    yield from make_db()


@pytest.fixture(autouse=True)
def people(db):
    _seed_users(db, 1, 2, 4, 9, 30)


def _on_task(db, flag, user_id):
    return db.execute(select(FlagParticipant).where(
        FlagParticipant.flag_id == flag.id,
        FlagParticipant.user_id == user_id)).scalar_one_or_none() is not None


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
    assert _on_task(db, f, 9)


def test_group_member_is_kept_and_an_outsider_dropped_on_a_group_task(db):
    GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7)
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="hey", mention_ids=[4, 9])
    assert c.mentions == [4] and c.dropped_mentions == [9]
    assert not _on_task(db, f, 4) and not _on_task(db, f, 9)


@pytest.mark.parametrize("author", [_user(9), _agent(30)], ids=["outside watcher", "agent"])
def test_a_mentioned_group_member_is_notified_but_keeps_no_access_after_leaving(db, author):
    GROUPS[1] = GROUPS[4] = {7}
    f = _group(db, actor=1, title="t", group_id=7)
    service.add_watcher(db, user=_user(1), flag_id=f.id, user_id=author.id)
    c = service.add_comment(db, user=author, flag_id=f.id, body="hey", mention_ids=[4])
    assert c.mentions == [4] and c.dropped_mentions == []
    assert seams.EVENT_SINK.events[-1]["details"]["mentions"] == [4]
    assert not _on_task(db, f, 4)
    assert service.get_visible_flag(db, _user(4), f.id)
    GROUPS[4] = set()
    with pytest.raises(NotFoundError):
        service.get_visible_flag(db, _user(4), f.id)


def test_mentioning_people_already_on_a_private_task_adds_no_rows(db):
    f = _private(db, actor=1, title="t", assignee=2)
    c = service.add_comment(db, user=_user(2), flag_id=f.id, body="hey", mention_ids=[1, 2])
    assert c.mentions == [1, 2] and c.dropped_mentions == []
    assert db.execute(select(FlagParticipant.user_id).where(
        FlagParticipant.flag_id == f.id)).scalars().all() == [2]     # the assignee's own row


def test_an_agent_author_cannot_mention_an_outsider_in_either(db):
    GROUPS[30] = {7}
    for f in (_private(db, actor=1, title="p", assignee=30), _group(db, actor=1, title="g", group_id=7)):
        c = service.add_comment(db, user=_agent(30), flag_id=f.id, body="hey", mention_ids=[9])
        assert c.mentions is None and c.dropped_mentions == [9]
        assert not _on_task(db, f, 9)
        assert "mentions" not in seams.EVENT_SINK.events[-1]["details"]


def test_a_group_member_who_cannot_see_the_document_is_dropped_not_refused(db):
    GROUPS[4] = {7}
    seams.register_entity("document", label=lambda d, e: e, deep_link=lambda e: "/",
                          can_flag=lambda u, e: True, can_view=lambda d, u, e: u.id in (1, 2))
    f = service.create_flag(db, user=_user(1), entity_type="document", entity_id="SOP-0001",
                            type="task", title="t", assignee_id=2)
    f.visibility, f.group_id = "group", 7
    db.commit()
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="hey", mention_ids=[2, 4])
    assert c.mentions == [2] and c.dropped_mentions == [4]


def test_the_response_reports_dropped_mentions(db):
    f = _private(db, actor=1, title="t")
    c = service.add_comment(db, user=_user(1), flag_id=f.id, body="hey", mention_ids=[9])
    assert CommentResponse.model_validate(c).dropped_mentions == [9]
    db.expunge(c)
    [stored] = service.get_visible_flag(db, _user(1), f.id).comments
    assert CommentResponse.model_validate(stored).dropped_mentions == []
