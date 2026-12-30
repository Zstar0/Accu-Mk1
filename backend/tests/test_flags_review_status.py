"""The `review` status counts as open in every status list and gate."""
import pytest

from flags import service
from flags.models import FlagFlag
from tests.flags_workspace_support import make_db, _user, _raise


@pytest.fixture
def db():
    yield from make_db()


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
    text, blocks = build_message(event, "status_changes", "Someone", "https://x")
    blob = text + repr(blocks)
    assert "Review" in blob and "Needs from you:" in blob
    assert "<!channel>" not in blob            # escaped by _esc


def test_postgres_check_admits_review():
    import inspect, database
    source = inspect.getsource(database._run_migrations)
    assert "('open','in_progress','blocked','review','resolved','closed')" in source
    assert "('open','in_progress','blocked','resolved','closed')" not in source
    assert source.count("ADD CONSTRAINT flag_flags_status_check") == 1
