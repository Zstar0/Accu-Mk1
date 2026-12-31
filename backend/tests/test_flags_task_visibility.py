"""Private and group tasks: hidden by visibility_clause (lists) and get_visible_flag (points)."""
from datetime import datetime
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select

import boards.models  # noqa: F401  (make_db creates the board tables too)
from flags import seams, service, visibility
from flags.errors import NotFoundError
from flags.models import FlagFlag
from tests.flags_workspace_support import (
    GROUPS, _admin, _group, _private, _raise, _raise_general, _user, make_db,
)


@pytest.fixture
def db():
    yield from make_db()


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


def test_reassigned_away_assignee_still_sees_it(db):
    f = _private(db, actor=1, title="t", assignee=2)
    service.assign(db, user=_user(1), flag_id=f.id, assignee_id=3)
    assert service.get_visible_flag(db, _user(2), f.id)             # still a watcher


def test_team_and_everyone_are_unchanged(db):
    f = _raise(db, actor=1, title="t")
    assert service.get_visible_flag(db, _user(9), f.id)
    f.visibility = "everyone"
    db.commit()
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


def test_former_group_member_loses_their_own_activity_on_it(db):
    # The activity feed includes a user's own actions, so commenting without
    # joining the task reaches the visibility predicate, not the relevance one.
    GROUPS[4] = {7}
    f = _group(db, actor=1, title="lead", group_id=7)
    service.add_comment(db, user=_user(4), flag_id=f.id, body="was a member")
    feed = lambda: [r.flag_id for r in  # noqa: E731
                    service.list_activity(db, user_id=4, limit=50, user=_user(4))[0]]
    assert f.id in feed()
    GROUPS[4] = set()
    assert f.id not in feed()


def test_list_gate_and_point_gate_agree_for_every_level_and_viewer(db):
    GROUPS[4] = {7}
    GROUPS[5] = {6}
    private = _private(db, actor=1, title="private", assignee=2)
    group = _group(db, actor=1, title="group", group_id=7, assignee=2)
    for f in (private, group):
        service.add_watcher(db, user=_user(2), flag_id=f.id, user_id=3)
    _private(db, actor=1, title="private unassigned")
    _group(db, actor=1, title="group unassigned", group_id=7)
    _group(db, actor=1, title="group without id", group_id=None)
    unknown = _raise_general(db, actor=1, title="unknown level")
    unknown.visibility = "bogus"
    _raise_general(db, actor=1, title="team")
    everyone = _raise_general(db, actor=1, title="everyone")
    everyone.visibility = "everyone"
    db.commit()

    flags = db.execute(select(FlagFlag)).scalars().all()
    opened = {"team", "everyone"}
    on_both = opened | {"private", "group"}
    cases = [
        ("creator", _user(1), {f.title for f in flags}),
        ("assignee", _user(2), on_both),
        ("watcher", _user(3), on_both),
        ("member", _user(4), opened | {"group", "group unassigned"}),
        ("member of another group", _user(5), opened),
        ("outsider", _user(9), opened),
        ("admin", _admin(8), opened),
        ("no id", SimpleNamespace(id=None, role="admin", is_active=True), opened),
        ("no user", None, opened),
    ]
    for name, viewer, expected in cases:
        listed = set(db.execute(select(FlagFlag.title).where(
            seams.visibility_clause(db, viewer))).scalars())
        pointed = {f.title for f in flags if visibility.can_see(db, viewer, f)}
        assert listed == expected, name
        assert pointed == expected, name


# --- one test per surface (spec 6.4); each also shows that someone on the task sees it ---
def test_slack_digest_leaves_a_private_task_out(db):
    from slack_notify import digest
    due = datetime(2026, 12, 1)
    for f in (_private(db, actor=1, title="secret", assignee=2),
              _raise_general(db, actor=1, title="team", assignee=9)):
        service.set_due(db, user=_user(1), flag_id=f.id, due_at=due)
    for uid, title in ((2, "secret"), (9, "team")):
        stats = digest.compute_stats(db, uid, now=datetime(2026, 12, 30), user=_user(uid))
        assert (stats["assigned_open"], stats["unread"], stats["oldest_overdue"]["title"]) == (1, 1, title)


def test_watches_list_leaves_out_a_private_task(db):
    from flags import watches
    from flags.models import FlagEntityWatch
    f = _private(db, actor=1, title="secret")
    common = dict(entity_type="sub_sample", entity_id="1", status="armed", created_by=1,
                  condition={"field": "state", "equals": "received"})
    on_it = FlagEntityWatch(watch_flag_id=f.id, action={"kind": "create_flag", "title": "x"}, **common)
    comments_on_it = FlagEntityWatch(action={"kind": "comment", "flag_id": f.id, "body": "x"}, **common)
    db.add_all([on_it, comments_on_it])
    db.commit()
    assert {w.id for w in watches.list_watches(db, user=_user(1))} == {on_it.id, comments_on_it.id}
    assert watches.list_watches(db, user=_user(9)) == []
    with pytest.raises(NotFoundError):
        watches.list_watches(db, user=_user(9), flag_id=f.id)


def test_board_rollup_leaves_out_a_private_task(db):
    from boards import service as boards_service
    from boards.models import Board, BoardNode
    board = Board(slug="org", name="Org")
    db.add(board)
    db.flush()
    db.add(BoardNode(board_id=board.id, kind="entity", entity_type="document", entity_id="SOP-0001"))
    db.commit()
    f = service.create_flag(db, user=_user(1), entity_type="document", entity_id="SOP-0001",
                            type="task", title="secret", visibility="private")
    assert boards_service.board_open_flags(db, _user(1), "org") == [f]
    assert boards_service.board_open_flags(db, _user(9), "org") == []


def test_attachment_download_answers_not_found_on_a_private_task(db, monkeypatch):
    from flags import routes
    monkeypatch.setattr(seams, "_ATTACHMENT_STORAGE", seams.InMemoryAttachmentStorage())
    f = _private(db, actor=1, title="secret")
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 32
    att = service.add_attachment(db, user=_user(1), flag_id=f.id, data=png, filename="s.png")
    assert routes.get_attachment(att.id, db=db, user=_user(1)).body == png
    with pytest.raises(HTTPException) as e:
        routes.get_attachment(att.id, db=db, user=_user(9))
    assert e.value.status_code == 404


def test_flag_link_chips_leave_out_a_private_task(db):
    from flags import routes
    f = _private(db, actor=1, title="secret")
    team = _raise_general(db, actor=1, title="team")
    service.add_flag_link(db, user=_user(1), flag_id=team.id, other_id=f.id)
    chips = lambda uid: [c.title for c in  # noqa: E731
                         routes.get_flag(team.id, db=db, user=_user(uid)).flag_links]
    assert chips(1) == ["secret"]
    assert chips(9) == []
