import inspect

import pytest

from tests.flags_workspace_support import _raise, make_db


@pytest.fixture
def db():
    yield from make_db()


def test_new_flag_defaults(db):
    f = _raise(db, actor=1, title="t")
    assert f.visibility == "team"
    assert (f.group_id, f.ai_requested_at, f.ai_requested_by, f.needs_from_you,
            f.ai_last_at) == (None,) * 5


def test_response_models_declare_the_new_fields():
    from flags.schemas import FlagResponse, CommentResponse, EventResponse
    assert {"visibility", "group_id", "ai_requested_at", "ai_requested_by",
            "needs_from_you", "ai_last_at"} <= set(FlagResponse.model_fields)
    assert "via" in CommentResponse.model_fields and "via" in EventResponse.model_fields


def test_migrations_add_every_column():
    import database
    src = inspect.getsource(database._run_migrations)
    for needle in ("flag_flags ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'team'",
                   "flag_flags ADD COLUMN IF NOT EXISTS group_id INTEGER",
                   "flag_flags ADD COLUMN IF NOT EXISTS ai_requested_at TIMESTAMP",
                   "flag_flags ADD COLUMN IF NOT EXISTS ai_requested_by INTEGER",
                   "flag_flags ADD COLUMN IF NOT EXISTS needs_from_you TEXT",
                   "flag_flags ADD COLUMN IF NOT EXISTS ai_last_at TIMESTAMP",
                   "flag_events ADD COLUMN IF NOT EXISTS via TEXT",
                   "flag_events ADD COLUMN IF NOT EXISTS via_connection_id INTEGER",
                   "flag_comments ADD COLUMN IF NOT EXISTS via TEXT",
                   "flag_comments ADD COLUMN IF NOT EXISTS via_connection_id INTEGER",
                   "ix_flag_flags_group"):
        assert needle in src
