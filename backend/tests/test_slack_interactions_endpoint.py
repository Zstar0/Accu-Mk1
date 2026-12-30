import os, sys
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
import hashlib, hmac, json
from types import SimpleNamespace
from urllib.parse import urlencode

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

SECRET = "shhh"


class FakeClient:
    def __init__(self):
        self.updates = []
    async def update_message(self, channel, ts, text, blocks):
        self.updates.append((channel, ts, blocks))
        return True


@pytest.fixture
def client(monkeypatch):
    from fastapi.testclient import TestClient
    from main import app
    from database import get_db, Base
    import models  # noqa: F401
    import flags.models  # noqa: F401
    from models import User, SlackDmPrefs
    from flags.models import FlagFlag

    engine = create_engine("sqlite://", connect_args={"check_same_thread": False},
                           poolclass=StaticPool)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    shared = Session()
    shared.add(User(id=5, email="a@x.t", hashed_password="x", role="standard"))
    shared.add(SlackDmPrefs(user_id=5, slack_member_id="U5"))
    shared.add(FlagFlag(id=1, entity_type="sample", entity_id="P-1", kind="issue",
                        type="blocker", status="open", title="t", created_by=5))
    shared.commit()

    monkeypatch.setenv("SLACK_SIGNING_SECRET", SECRET)
    monkeypatch.setenv("MK1_SLACK_BOT_TOKEN", "xoxb-test")
    fake = FakeClient()
    import slack_notify.interactions as inter
    monkeypatch.setattr(inter, "_client", lambda: fake)
    # The test signs with ts="1000"; pin the verifier's clock so it's in-window.
    monkeypatch.setattr(inter.time, "time", lambda: 1000)
    # interactions uses SessionLocal directly for its worker session:
    import database
    monkeypatch.setattr(database, "SessionLocal", Session)

    app.dependency_overrides[get_db] = lambda: iter([shared])
    tc = TestClient(app)
    tc.fake = fake  # type: ignore[attr-defined]
    tc.session = shared  # type: ignore[attr-defined]
    yield tc
    app.dependency_overrides.pop(get_db, None)
    shared.close()


def _post(tc, payload):
    body = urlencode({"payload": json.dumps(payload)})
    ts = "1000"
    sig = "v0=" + hmac.new(SECRET.encode(), f"v0:{ts}:{body}".encode(),
                           hashlib.sha256).hexdigest()
    return tc.post("/api/slack/interactions", content=body,
                   headers={"X-Slack-Request-Timestamp": ts,
                            "X-Slack-Signature": sig,
                            "Content-Type": "application/x-www-form-urlencoded"})


def _payload(action_id, flag_id=1, member="U5"):
    return {"type": "block_actions", "user": {"id": member},
            "channel": {"id": "D5"}, "message": {"ts": "111.222", "text": "t",
            "blocks": [{"type": "section", "text": {"type": "mrkdwn", "text": "t"}}]},
            "actions": [{"action_id": action_id, "value": str(flag_id)}]}


def test_assign_to_me_assigns_and_updates(client):
    r = _post(client, _payload("flag_assign_me"))
    assert r.status_code == 200
    from flags.models import FlagFlag
    assert client.session.get(FlagFlag, 1).assignee_id == 5
    assert client.fake.updates and "Assigned to you" in str(client.fake.updates[-1][2])


def test_resolve_routes_through_service(client):
    r = _post(client, _payload("flag_resolve"))
    assert r.status_code == 200
    from flags.models import FlagFlag
    assert client.session.get(FlagFlag, 1).status == "resolved"


def test_unmapped_member_prompts_to_link(client):
    r = _post(client, _payload("flag_mark_read", member="U-UNKNOWN"))
    assert r.status_code == 200
    assert "Preferences" in str(client.fake.updates[-1][2])


def test_bad_signature_401(client):
    body = urlencode({"payload": json.dumps(_payload("flag_mark_read"))})
    r = client.post("/api/slack/interactions", content=body,
                    headers={"X-Slack-Request-Timestamp": "1000",
                             "X-Slack-Signature": "v0=deadbeef",
                             "Content-Type": "application/x-www-form-urlencoded"})
    assert r.status_code == 401


def test_disabled_when_secret_unset(client, monkeypatch):
    monkeypatch.delenv("SLACK_SIGNING_SECRET", raising=False)
    r = _post(client, _payload("flag_mark_read"))
    assert r.status_code == 404


def test_flag_assign_me_on_hidden_flag_matches_missing(client):
    """Task 8 item 5: flag_assign_me must use get_visible_flag, not the ungated
    get_flag peek. A hidden flag reads as missing, same handling as one that
    does not exist."""
    from flags import seams
    from flags.models import FlagFlag
    seams.register_entity("secret_thing", label=lambda d, e: "s", deep_link=lambda e: "/s",
                          can_flag=lambda u, e: True, can_view=lambda d, u, e: False)
    try:
        client.session.add(FlagFlag(id=2, entity_type="secret_thing", entity_id="1",
                                    kind="issue", type="blocker", status="open",
                                    title="hidden", created_by=5))
        client.session.commit()
        hidden = _post(client, _payload("flag_assign_me", flag_id=2))
        missing = _post(client, _payload("flag_assign_me", flag_id=999999))
        assert hidden.status_code == missing.status_code == 200
        assert "didn't go through" in str(client.fake.updates[-2][2])
        assert "didn't go through" in str(client.fake.updates[-1][2])
        assert client.session.get(FlagFlag, 2).assignee_id is None
    finally:
        seams._REGISTRY.pop("secret_thing", None)


def test_unauthorized_actor_declined_flag_untouched(client):
    # Ruling: all 3 buttons ride EVERY DM (incl. watchers); the endpoint enforces
    # permissions. A mapped-but-unauthorized actor (not raiser/assignee/admin)
    # clicking Resolve must be declined with a line, and the flag must not move.
    from models import User, SlackDmPrefs
    from flags.models import FlagFlag
    client.session.add(User(id=6, email="w@x.t", hashed_password="x", role="standard"))
    client.session.add(SlackDmPrefs(user_id=6, slack_member_id="U6"))
    client.session.commit()
    r = _post(client, _payload("flag_resolve", member="U6"))
    assert r.status_code == 200                       # never a 500 into Slack
    assert client.session.get(FlagFlag, 1).status == "open"
    assert "permission" in str(client.fake.updates[-1][2]).lower()


def test_watcher_cannot_take_over_a_private_task_with_assign_me(client):
    from flags.models import FlagFlag, FlagParticipant
    client.session.add(FlagFlag(id=3, kind="issue", type="task", status="open", title="private",
                                created_by=9, visibility="private"))
    client.session.add(FlagParticipant(flag_id=3, user_id=5, role="watcher", added_by=9))
    client.session.commit()
    assert _post(client, _payload("flag_assign_me", flag_id=3)).status_code == 200
    assert "don't have permission" in str(client.fake.updates[-1][2])
    client.session.expire_all()
    assert client.session.get(FlagFlag, 3).assignee_id is None
