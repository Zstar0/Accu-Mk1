"""Service layer for flags. All DB writes go through here; every state-changing
call writes a flag_events audit row AND emits to the event sink in the same
transaction boundary."""
from __future__ import annotations

import base64
import logging
import re
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

from sqlalchemy import and_, event, or_, select
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.orm import Session

from flags import catalog, permissions, seams, types_service, visibility
from flags.errors import BadRequestError, NotFoundError, PermissionDeniedError
from flags.models import (
    FlagAttachment, FlagComment, FlagCommentReaction, FlagEntityLink, FlagEvent,
    FlagFlag, FlagLink, FlagParticipant, FlagRead,
)

log = logging.getLogger(__name__)

MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
_ATTACHMENT_TOKEN = re.compile(r"\{attachment:(\d+)\}")
_AGENT_ASKS_AI = "agents cannot ask for AI work"
_AI_NEEDS_A_PERSON = "an AI request needs a person as assignee"


@event.listens_for(Session, "after_flush_postexec")
def _stamp_pending_flag_event_ids(session, _ctx) -> None:
    """Fill `event_id` on staged events as soon as their FlagEvent row has an
    id (post-flush). Lets the after_commit listener below emit without touching
    expired row attributes.

    Session-wide listener (finding 5, 2026-09-14): runs on EVERY flush in the
    process, including ones with nothing to do with flags. A stale entry
    whose FlagEvent row was since expunged/deleted must never raise out of
    an unrelated flush — skip detached rows and swallow any access error."""
    from sqlalchemy import inspect as _sa_inspect
    try:
        for row, event_ in session.info.get("flag_pending_events", []):
            state = _sa_inspect(row)
            if state.detached or state.deleted:
                continue
            if event_.get("event_id") is None and row.id is not None:
                event_["event_id"] = row.id
    except Exception:
        log.exception("flags.stamp_pending_event_ids_failed")


@event.listens_for(Session, "after_commit")
def _emit_pending_flag_events_on_commit(session) -> None:
    """Root-cause twin of the rollback listener: ANY real commit on ANY session
    emits whatever flag events are still staged, so a commit=False
    create_flag/change_status caller (seed_native_hplc_rows, the placeholder
    seed under seed_parent_from_services, relabel) never has to remember to
    call emit_pending_events after its own db.commit(). _commit_and_emit pops
    the queue itself, so nothing is ever emitted twice. Never raises."""
    emit_pending_events(session)


@event.listens_for(Session, "after_rollback")
def _clear_pending_flag_events_on_rollback(session) -> None:
    """`db.info` lives on the Session, not the transaction, so it survives a
    rollback untouched (verified empirically — SQLAlchemy does not clear
    Session.info on rollback). Without this, a commit=False create_flag/
    change_status caller (e.g. seed_native_hplc_rows(commit=False)) that
    rolls back instead of committing would leave its staged
    `flag_pending_events` sitting in `db.info` — and a LATER, unrelated
    commit=True flags call in the SAME session would then emit events for
    a write that never happened. Clear it the moment any rollback fires,
    on any session, regardless of which code path caused it — this is a
    session-wide listener (registered once, at import), not scoped to a
    single call, because the pending list itself is session-scoped."""
    session.info.pop("flag_pending_events", None)

_MD_LINK = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_MD_INLINE = re.compile(r"[*_`~]+")
_MD_BULLET = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+", re.MULTILINE)


def strip_markdown(text: str) -> str:
    """Flatten markdown-lite source to plain text for the Slack excerpt.
    Keeps @mentions literal; drops attachment tokens and formatting marks."""
    t = _MD_LINK.sub(r"\1", text or "")           # [label](url) -> label
    t = _ATTACHMENT_TOKEN.sub("", t)              # drop {attachment:ID}
    t = _MD_BULLET.sub("", t)                     # list markers
    t = _MD_INLINE.sub("", t)                     # ** * _ ` ~
    return " ".join(t.split())                    # collapse whitespace/newlines


def _excerpt_for_comment(body: str) -> str:
    return (strip_markdown(body) or "📎 image")[:140]


def _flag_summary(flag) -> dict:
    return {
        "id": flag.id, "title": flag.title, "type": flag.type, "kind": flag.kind,
        "status": flag.status, "entity_type": flag.entity_type, "entity_id": flag.entity_id,
        "assignee_id": flag.assignee_id, "created_by": flag.created_by,
        "needs_from_you": flag.needs_from_you, "visibility": flag.visibility,
        "group_id": flag.group_id,
    }


def _audience(db, flag) -> Optional[dict]:
    """Live-event audience. Both the task's own level and its anchor must allow a reader,
    as in get_visible_flag, so a limited task carries a limited anchor's audience as "and"."""
    own = visibility.audience(db, flag)
    anchor = seams.resolve_audience(db, flag.entity_type, flag.entity_id)
    if own is None:
        return anchor
    return own if anchor is None else {**own, "and": anchor}


def _refresh_level(db, flag) -> None:
    """Read the task's level again under its row lock, so an event's audience is the level
    in force when this writer commits: a level change waits for this writer, and this writer
    for a level change. Without it a comment written while the task goes private would be
    sent to everyone. Only the two level columns are read, so this writer's other unflushed
    changes stay. Skipped when this writer is the one changing the level: it holds the lock
    already, and a re-read would undo the change. SQLite ignores the lock.

    The lock is FOR NO KEY UPDATE, never FOR UPDATE. A writer that has already inserted a
    comment, attachment or link holds a key-share lock on the task through the foreign
    key; two such writers each asking for FOR UPDATE wait on each other and Postgres
    kills one. The weaker lock passes key-share locks and still waits for, and blocks, a
    level change, which takes FOR UPDATE."""
    state = sa_inspect(flag)
    if (state.attrs.visibility.history.has_changes()
            or state.attrs.group_id.history.has_changes()):
        return
    db.refresh(flag, attribute_names=("visibility", "group_id"),
               with_for_update={"key_share": True})


def _audit(db, flag, actor_id, event_type, *, from_value=None, to_value=None, details=None):
    """Write the audit row now; STAGE the sink event to fire after commit.

    Accepts a FlagFlag object (preferred — enables the summary) so the emitted
    event can carry a post-mutation snapshot. Pass the object, not the id.
    """
    # Before db.add(row): both can flush, and a row flushed before it is staged
    # never gets its event_id stamped on the commit=False path.
    _refresh_level(db, flag)
    audience = _audience(db, flag)
    row = FlagEvent(flag_id=flag.id, actor_id=actor_id, event_type=event_type,
                    from_value=from_value, to_value=to_value, details=details)
    db.add(row)
    pending = db.info.setdefault("flag_pending_events", [])
    pending.append((row, {
        "event_type": event_type, "flag_id": flag.id, "actor_id": actor_id,
        "from_value": from_value, "to_value": to_value, "details": details or {},
        "event_id": None,                 # filled in post-commit from row.id
        "flag": _flag_summary(flag),
        "audience": audience,
    }))


def emit_pending_events(db) -> int:
    """Pop and emit the staged flags event queue (`db.info["flag_pending_events"]`)
    WITHOUT flushing or committing. For a commit=False create_flag/change_status
    caller (e.g. `seed_native_hplc_rows(commit=False)` inside
    `set_assignment_role`'s atomic seed-then-one-commit unit): call this
    immediately after YOUR OWN `db.commit()` succeeds, so the sink still sees
    the event exactly once, on the same session, post-commit.

    Safe to call after a rollback instead of a commit: the `after_rollback`
    listener above clears the pending list the moment the rollback fires, so
    this is then a no-op (0 events, nothing stale re-emitted later).

    Never raises: a sink failure is logged, not propagated — same "log never
    raise" contract the seed/flag machinery around this uses throughout.
    Returns the number of events actually emitted.
    """
    pending = db.info.pop("flag_pending_events", [])
    n = 0
    for _row, event_ in pending:
        try:
            seams.EVENT_SINK.emit(event_)
            n += 1
        except Exception:
            log.exception("flags.emit_pending_event_failed event_type=%s flag_id=%s",
                          event_.get("event_type"), event_.get("flag_id"))
    return n


def _commit_and_emit(db, *, commit: bool = True):
    """Flush to populate row ids, commit, then emit staged events in order.

    event_id is read after flush (ids populated) but before commit (rows not yet
    expired) so the post-commit emit needs no per-event reload. Emit is strictly
    post-commit: a rollback never reaches the sink.

    `commit=False` (additive; every existing caller keeps the default) flushes
    only, leaving the row(s) and the staged events pending in `db.info` for the
    CALLER's own commit — for a caller that must stay inside a larger atomic
    transaction (e.g. `seed_native_hplc_rows(commit=False)`). That caller is
    responsible for calling `emit_pending_events(db)` itself right after its
    own commit (see that function's docstring) — this function never leaves
    events unemitted after a REAL commit of its own.
    """
    if not commit:
        db.flush()
        return
    pending = db.info.get("flag_pending_events", [])
    db.flush()                       # populate FlagEvent.id on every staged row
    for row, event_ in pending:
        event_["event_id"] = row.id
    db.commit()
    emit_pending_events(db)


def _check_level(db: Session, user, level: str, group_id: Optional[int], entity_type,
                 link_types=()) -> None:
    """May this user put a task with this anchor and these entity links at this level?
    Raises if not. Links only matter for the RESTRICTED levels."""
    if level not in visibility.LEVELS:
        raise BadRequestError(f"unknown visibility {level!r}")
    if level != "team" and getattr(user, "role", None) == "agent":
        raise BadRequestError("agents create Lab team tasks only")
    if level != "group" and group_id is not None:
        raise BadRequestError("group_id needs visibility 'group'")
    if level != "team" and not visibility.is_lab_free(db, entity_type):
        raise BadRequestError(visibility.LAB_TIE_REFUSED if level in visibility.RESTRICTED
                              else visibility.LAB_ANCHOR_TEAM_ONLY)
    if level in visibility.RESTRICTED and not all(
            visibility.is_lab_free(db, t) for t in link_types):
        raise BadRequestError(visibility.LAB_TIE_REFUSED)
    if level == "group":
        if group_id is None:
            raise BadRequestError("visibility 'group' needs a group_id")
        if group_id not in seams.resolve_membership(db, user)[0]:
            raise PermissionDeniedError("not a member of that group")


def create_flag(db: Session, *, user, entity_type, entity_id, type, title,
                assignee_id=None, first_comment=None, due_at=None,
                event_details=None, commit: bool = True,
                visibility: str = "team", group_id: Optional[int] = None,
                ai_requested: bool = False) -> FlagFlag:
    """`ai_requested` turns "AI do it" on; with no assignee the creator becomes it."""
    # A NULL anchor = a general task (spec §5). entity_id without an entity_type
    # is malformed. A present entity_type is either a registered code entity
    # (sample/worksheet — carries an entity_id) or a virtual item kind
    # (general_task/purchase_task — pure category, entity_id MUST be NULL).
    is_virtual_kind = False
    if entity_type is None:
        if entity_id is not None:
            raise BadRequestError("entity_id requires entity_type")
    else:
        is_virtual_kind = seams.resolve_virtual_kind(db, entity_type) is not None
        if not seams.is_registered(entity_type) and not is_virtual_kind:
            raise BadRequestError(f"unknown entity_type {entity_type!r}")
        if is_virtual_kind and entity_id is not None:
            raise BadRequestError(f"item kind {entity_type!r} takes no entity_id")
    if not types_service.is_valid_type(db, type):
        raise BadRequestError(f"unknown flag type {type!r}")
    if not permissions.can(user, "create", None):
        raise PermissionDeniedError("not allowed to create flags")
    _check_level(db, user, visibility, group_id, entity_type)
    if ai_requested and getattr(user, "role", None) == "agent":
        raise BadRequestError(_AGENT_ASKS_AI)
    actor_id = getattr(user, "id", None)
    if ai_requested and assignee_id is None:
        assignee_id = actor_id  # before the target guard below
    if ai_requested and _is_agent(db, assignee_id):
        raise BadRequestError(_AI_NEEDS_A_PERSON)
    # can_flag only applies to registered code entities; a virtual kind has no
    # seam (and no entity_id) to authorize against.
    if entity_type is not None and not is_virtual_kind:
        spec = seams.get_entity_spec(entity_type)
        # can_raise (db-aware, planning boards) wins over the legacy can_flag when defined.
        # It may raise BadRequestError itself (e.g. "flag the underlying entity instead").
        allowed = (spec.can_raise(db, user, str(entity_id)) if spec.can_raise is not None
                   else spec.can_flag(user, str(entity_id)))
        if not allowed:
            raise PermissionDeniedError(f"not allowed to flag {entity_type} {entity_id}")
        # Opt-in per entity type: a typo'd id would otherwise open a thread nobody can see.
        if spec.must_exist and seams.resolve_context(db, entity_type, str(entity_id)) is None:
            raise BadRequestError(f"{entity_type} {entity_id!r} not found")
        _require_target_can_view(db, entity_type, entity_id, assignee_id, "assignment")
    # Enforces "general task ⇒ global type": is_allowed_for_entity returns True
    # for entity_type=None only when the type's entity_types list is empty.
    if not types_service.is_allowed_for_entity(db, type, entity_type):
        raise BadRequestError(
            f"flag type {type!r} is not allowed for {entity_type or 'general tasks'}")

    flag = FlagFlag(entity_type=entity_type,
                    entity_id=str(entity_id) if entity_id is not None else None,
                    kind=types_service.kind_for_type(db, type), type=type, status="open",
                    title=title, created_by=actor_id, assignee_id=assignee_id,
                    due_at=due_at, visibility=visibility, group_id=group_id,
                    ai_requested_at=datetime.utcnow() if ai_requested else None,
                    ai_requested_by=actor_id if ai_requested else None)
    db.add(flag)
    db.flush()  # populate flag.id

    details = {"type": type, **(event_details or {})}
    if entity_type is not None and not is_virtual_kind:
        snap = seams.resolve_snapshot(db, entity_type, str(entity_id))
        if snap:
            details["entity_snapshot"] = snap
    _audit(db, flag, actor_id, "raised", to_value="open", details=details)
    if due_at is not None:
        _audit(db, flag, actor_id, "due_set", to_value=due_at.isoformat())
    if assignee_id is not None:
        db.add(FlagParticipant(flag_id=flag.id, user_id=assignee_id, role="watcher", added_by=actor_id))
        _audit(db, flag, actor_id, "assigned", to_value=str(assignee_id))
    if ai_requested:
        _audit(db, flag, actor_id, "ai_requested")
    if first_comment:
        db.add(FlagComment(flag_id=flag.id, author_id=actor_id, body=first_comment))
        _audit(db, flag, actor_id, "commented")
    _commit_and_emit(db, commit=commit)
    db.refresh(flag)
    return flag


def get_flag(db: Session, flag_id: int) -> FlagFlag:
    flag = db.get(FlagFlag, flag_id)
    if flag is None:
        raise NotFoundError(f"flag {flag_id} not found")
    return flag


def _lock_flag_stmt(flag_id: int):
    return select(FlagFlag).where(FlagFlag.id == flag_id).with_for_update()


def _lock_flag(db: Session, flag_id: int) -> FlagFlag:
    """Row-lock a flag until commit and reload its committed state. SQLite ignores the lock."""
    flag = db.execute(_lock_flag_stmt(flag_id).execution_options(populate_existing=True)
                      ).scalar_one_or_none()
    if flag is None:
        raise NotFoundError(f"flag {flag_id} not found")
    return flag


def get_visible_flag(db: Session, user, flag_id: int) -> FlagFlag:
    """The point-read gate (spec §6.3). Same NotFoundError text as a missing flag, so a
    caller cannot tell "hidden" from "absent". The anchor and the task's own level must
    both allow it."""
    flag = get_flag(db, flag_id)
    if flag.entity_type is not None and not seams.can_view_entity(
            db, user, flag.entity_type, flag.entity_id):
        raise NotFoundError(f"flag {flag_id} not found")
    if not visibility.can_see(db, user, flag):
        raise NotFoundError(f"flag {flag_id} not found")
    return flag


def _lock_visible_flag(db: Session, user, flag_id: int) -> FlagFlag:
    """For a level change, a new entity link or a new person on the task: two at once could
    leave a private task with a lab link, or with someone nobody entitled chose. Gates before
    the lock, so a hidden task answers not found without waiting, and again after it,
    because the task may have been narrowed during the wait. Check permissions and
    levels on the returned flag."""
    get_visible_flag(db, user, flag_id)
    _lock_flag(db, flag_id)
    return get_visible_flag(db, user, flag_id)


def _in_flag_group(db: Session, user, flag: FlagFlag) -> bool:
    return (flag.visibility == "group"
            and flag.group_id in seams.resolve_membership(db, user)[0])


def _require_target_can_view(db: Session, entity_type, entity_id, target_user_id, what: str) -> None:
    """Target guard (spec §6.3): never pull a user into a flag whose anchor they cannot see.
    Checks the anchor only: no anchor, or a legacy one, takes any user. The task's own
    level is checked by the callers through permissions.can_share."""
    if entity_type is None or target_user_id is None:
        return
    if not seams.is_view_scoped(entity_type):
        return  # legacy anchors take any user
    target = seams.load_user(db, target_user_id)
    if target is None or not seams.can_view_entity(db, target, entity_type, str(entity_id)):
        raise BadRequestError(f"user {target_user_id} cannot see this flag; {what} refused")


def _is_agent(db: Session, user_id) -> bool:
    return getattr(seams.load_user(db, user_id), "role", None) == "agent"


def _can_already_see(db: Session, user_id: int, flag: FlagFlag) -> bool:
    """get_visible_flag's rule for another user: the task's level and its anchor."""
    target = seams.load_user(db, user_id)
    return (target is not None and visibility.can_see(db, target, flag)
            and (flag.entity_type is None
                 or seams.can_view_entity(db, target, flag.entity_type, flag.entity_id)))


def _valid_user_ids(db: Session, ids) -> list[int]:
    """Existing user ids only, order-preserving + deduped."""
    from models import User
    if not ids:
        return []
    uniq = list(dict.fromkeys(int(i) for i in ids))
    present = set(db.execute(select(User.id).where(User.id.in_(uniq))).scalars().all())
    return [i for i in uniq if i in present]


_relevant_flag_ids = visibility.member_flag_ids
_LEVELS = visibility.LEVELS  # for functions whose `visibility` parameter hides the module


def list_flags(db: Session, *, user_id: int, tab: str, status: Optional[str] = None,
               entity_type: Optional[str] = None, entity_id: Optional[str] = None,
               include_descendants: bool = False, user=None,
               assignee_id: Optional[int] = None, ai_requested: Optional[bool] = None,
               visibility: Optional[str] = None, group_id: Optional[int] = None) -> list[FlagFlag]:
    stmt = select(FlagFlag).where(seams.visibility_clause(db, user)).order_by(FlagFlag.updated_at.desc())
    open_states = catalog.OPEN_STATES
    if tab == "assigned":
        stmt = stmt.where(FlagFlag.assignee_id == user_id, FlagFlag.status.in_(open_states))
    elif tab == "raised":
        stmt = stmt.where(FlagFlag.created_by == user_id)
    elif tab == "watching":
        sub = select(FlagParticipant.flag_id).where(FlagParticipant.user_id == user_id)
        stmt = stmt.where(FlagFlag.id.in_(sub))
    elif tab == "all_open":
        stmt = stmt.where(FlagFlag.status.in_(open_states))
    elif tab == "all":
        # Every status, resolved/closed included: one entity's flag history (the
        # past flags beside its Flag button). Entity-only so it never lists the table.
        if not (entity_type and entity_id):
            raise BadRequestError("tab 'all' needs entity_type and entity_id")
    else:
        raise BadRequestError(f"unknown tab {tab!r}")
    # These only narrow the list: the visibility clause above still applies.
    if assignee_id is not None:
        stmt = stmt.where(FlagFlag.assignee_id == assignee_id)
    if ai_requested is not None:
        stmt = stmt.where(FlagFlag.ai_requested_at.is_not(None) if ai_requested
                          else FlagFlag.ai_requested_at.is_(None))
    if visibility is not None:
        if visibility not in _LEVELS:
            raise BadRequestError(f"unknown visibility {visibility!r}")
        stmt = stmt.where(FlagFlag.visibility == visibility)
    if group_id is not None:
        stmt = stmt.where(FlagFlag.group_id == group_id)
    if status:
        stmt = stmt.where(FlagFlag.status == status)
    if entity_type and entity_id:
        if not seams.can_view_entity(db, user, entity_type, str(entity_id)):
            # A hidden anchor answers like a missing one: no direct flags and no
            # roll-up of what sits on it (spec §6.3).
            return []
        # The matched set is the entity itself plus — when rolling up — its
        # registry-resolved descendants (a sample's vials). The hierarchy lives
        # entirely behind `resolve_descendants`; this stays entity-agnostic.
        pairs = [(entity_type, str(entity_id))]
        if include_descendants:
            pairs.extend(seams.resolve_descendants(db, entity_type, str(entity_id)))
        stmt = stmt.where(or_(*[
            and_(FlagFlag.entity_type == et, FlagFlag.entity_id == eid)
            for et, eid in pairs
        ]))
    elif entity_type:
        # Type-only filter (no id): every thread on one kind of entity, e.g. the
        # documents library counting open threads per code in a single request.
        stmt = stmt.where(FlagFlag.entity_type == entity_type)
    return list(db.execute(stmt).scalars().all())


def _encode_cursor(ev: FlagEvent) -> str:
    raw = f"{ev.created_at.isoformat()}|{ev.id}"
    return base64.urlsafe_b64encode(raw.encode()).decode()


def _decode_cursor(cursor: str) -> tuple[datetime, int]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        ts_str, id_str = raw.rsplit("|", 1)
        return datetime.fromisoformat(ts_str), int(id_str)
    except Exception:
        raise BadRequestError("bad activity cursor")


def list_activity(db: Session, *, user_id: int, cursor: Optional[str] = None,
                  limit: int = 25, user=None) -> tuple[list[FlagEvent], Optional[str]]:
    """Newest-first feed of flag events relevant to `user_id`: events on flags
    they're the assignee/creator/watcher of, unioned with their own actions.
    Keyset paginated on (created_at, id); returns (rows, next_cursor)."""
    limit = max(1, min(limit, 50))
    stmt = select(FlagEvent).where(or_(
        FlagEvent.actor_id == user_id,
        FlagEvent.flag_id.in_(_relevant_flag_ids(user_id)),
    ))
    stmt = stmt.where(FlagEvent.flag_id.in_(select(FlagFlag.id).where(seams.visibility_clause(db, user))))
    if cursor:
        c_ts, c_id = _decode_cursor(cursor)
        stmt = stmt.where(or_(
            FlagEvent.created_at < c_ts,
            and_(FlagEvent.created_at == c_ts, FlagEvent.id < c_id),
        ))
    stmt = stmt.order_by(FlagEvent.created_at.desc(), FlagEvent.id.desc()).limit(limit + 1)
    rows = list(db.execute(stmt).scalars().all())
    next_cursor = None
    if len(rows) > limit:
        rows = rows[:limit]
        next_cursor = _encode_cursor(rows[-1])
    return rows, next_cursor


def compute_relevance(db: Session, events: list[FlagEvent], *,
                      user_id: int) -> dict[int, list[str]]:
    """Why each event is in this user's feed, keyed by event id. Markers are a
    subset of actor/assigned/raised/watching/mentioned. Batch queries — no N+1."""
    flag_ids = {e.flag_id for e in events}
    flags = {f.id: f for f in db.execute(
        select(FlagFlag).where(FlagFlag.id.in_(flag_ids))).scalars()}
    watching = {fid for (fid,) in db.execute(
        select(FlagParticipant.flag_id).where(
            FlagParticipant.user_id == user_id,
            FlagParticipant.flag_id.in_(flag_ids),
            FlagParticipant.role == "watcher"))}
    out: dict[int, list[str]] = {}
    for e in events:
        rel: list[str] = []
        f = flags.get(e.flag_id)
        if e.actor_id == user_id:
            rel.append("actor")
        if f is not None and f.assignee_id == user_id:
            rel.append("assigned")
        if f is not None and f.created_by == user_id:
            rel.append("raised")
        if e.flag_id in watching:
            rel.append("watching")
        if user_id in ((e.details or {}).get("mentions") or []):
            rel.append("mentioned")
        out[e.id] = rel
    return out


def list_unread(db: Session, *, user_id: int, user=None) -> list[FlagFlag]:
    """Flags relevant to the user that changed since they last read them
    (never-read counts as unread), newest-updated first."""
    stmt = (select(FlagFlag)
            .outerjoin(FlagRead, and_(FlagRead.flag_id == FlagFlag.id,
                                      FlagRead.user_id == user_id))
            .where(FlagFlag.id.in_(_relevant_flag_ids(user_id)))
            .where(seams.visibility_clause(db, user))
            .where(or_(FlagRead.last_read_at.is_(None),
                       FlagFlag.updated_at > FlagRead.last_read_at))
            .order_by(FlagFlag.updated_at.desc()))
    return list(db.execute(stmt).scalars().all())


# --- comment/title search (Plan 4) --------------------------------------
_WS_RE = re.compile(r"\s+")


@dataclass
class SearchHit:
    """One title/comment search match (service-internal; the route maps it to
    the FlagSearchHit wire model). `snippet` is empty on a title-only hit.
    `title`/`status`/`type` decorate the hit so a picker renders without a
    follow-up fetch."""
    flag_id: int
    snippet: str = ""
    matched_in: list[str] = field(default_factory=list)
    title: str = ""
    status: str = ""
    type: str = ""


def _clean_body(body: str) -> str:
    """Drop Slice-3 `{attachment:N}` tokens and collapse whitespace so a snippet
    reads as one clean line. @mention tokens (`@name`) are readable — kept."""
    return _WS_RE.sub(" ", _ATTACHMENT_TOKEN.sub("", body or "")).strip()


def _snippet(body: str, needle: str, *, radius: int = 48) -> str:
    """A one-line excerpt of `body` centered on the first case-insensitive
    occurrence of `needle`, ellipsized when truncated."""
    text = _clean_body(body)
    idx = text.lower().find(needle.lower())
    if idx < 0:
        # The match sat inside a stripped token or spanned a token boundary —
        # show the head of the cleaned body rather than nothing.
        head = text[: 2 * radius]
        return head + "…" if len(text) > len(head) else head
    start = max(0, idx - radius)
    end = min(len(text), idx + len(needle) + radius)
    out = text[start:end]
    if start > 0:
        out = "…" + out
    if end < len(text):
        out = out + "…"
    return out


def _like_pattern(q: str) -> str:
    r"""A `%…%` ILIKE pattern with LIKE metacharacters escaped (escape char = `\`)
    so a user typing `%` or `_` searches for the literal, not a wildcard."""
    esc = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{esc}%"


def search_flags(db: Session, *, q: str, limit: int = 50, user=None) -> list[SearchHit]:
    """Flags whose title OR any comment body contains `q` (case-insensitive
    substring). Portable ILIKE: a pg_trgm GIN index accelerates it on Postgres,
    and the identical query degrades to a `lower() LIKE` seqscan on SQLite / when
    the extension is absent. Newest-first (flag_id DESC), capped at `limit`."""
    q = (q or "").strip()
    if len(q) < 3:
        return []
    limit = max(1, min(limit, 100))
    pattern = _like_pattern(q)
    visible = select(FlagFlag.id).where(seams.visibility_clause(db, user))

    # Comment matches: the first matching comment per flag drives its snippet.
    # Bounded scan (limit*4) — enough matching comments to still cover `limit`
    # distinct newest flags without pulling an unbounded set.
    comment_rows = db.execute(
        select(FlagComment.flag_id, FlagComment.body)
        .where(FlagComment.body.ilike(pattern, escape="\\"))
        .where(FlagComment.flag_id.in_(visible))
        .order_by(FlagComment.flag_id.desc(), FlagComment.id.asc())
        .limit(limit * 4)
    ).all()
    snippet_by_flag: dict[int, str] = {}
    for flag_id, body in comment_rows:
        if flag_id not in snippet_by_flag:
            snippet_by_flag[flag_id] = _snippet(body, q)

    title_ids = {
        fid for (fid,) in db.execute(
            select(FlagFlag.id)
            .where(FlagFlag.title.ilike(pattern, escape="\\"))
            .where(seams.visibility_clause(db, user))
            .order_by(FlagFlag.id.desc())
            .limit(limit)
        ).all()
    }

    hit_ids = sorted(set(snippet_by_flag) | title_ids, reverse=True)[:limit]
    # Batch-load the flag rows for the hits to decorate them (title/status/type)
    # in one query — no per-hit N+1.
    flag_by_id = {
        f.id: f for f in db.execute(
            select(FlagFlag).where(FlagFlag.id.in_(hit_ids))
        ).scalars()
    } if hit_ids else {}
    hits: list[SearchHit] = []
    for fid in hit_ids:
        matched_in: list[str] = []
        if fid in snippet_by_flag:
            matched_in.append("comment")
        if fid in title_ids:
            matched_in.append("title")
        fr = flag_by_id.get(fid)
        hits.append(SearchHit(
            fid, snippet_by_flag.get(fid, ""), matched_in,
            title=getattr(fr, "title", "") or "",
            status=getattr(fr, "status", "") or "",
            type=getattr(fr, "type", "") or "",
        ))
    return hits


def mark_read(db: Session, *, user_id: int, flag_id: int, user=None) -> None:
    get_visible_flag(db, user, flag_id)  # 404 if missing OR hidden
    row = db.execute(select(FlagRead).where(
        FlagRead.user_id == user_id, FlagRead.flag_id == flag_id)).scalar_one_or_none()
    if row is None:
        db.add(FlagRead(user_id=user_id, flag_id=flag_id, last_read_at=datetime.utcnow()))
    else:
        row.last_read_at = datetime.utcnow()
    db.commit()


def summary(db: Session, *, user_id: int, user=None) -> dict:
    # Header-button counts are personal: both the total and the per-type
    # breakdown are scoped to flags assigned to ME (open only). by_type drives
    # the colored chips on FlagsHeaderButton, so it must not leak other users'
    # or unassigned flags into my badge.
    open_states = catalog.OPEN_STATES
    assigned = db.execute(
        select(FlagFlag).where(FlagFlag.assignee_id == user_id, FlagFlag.status.in_(open_states))
        .where(seams.visibility_clause(db, user))
    ).scalars().all()
    by_type: dict[str, int] = {}
    for f in assigned:
        by_type[f.type] = by_type.get(f.type, 0) + 1
    return {"assigned_to_me": len(assigned), "by_type": by_type}


def add_comment(db: Session, *, user, flag_id, body, mention_ids=None,
                event_details=None, commit: bool = True) -> FlagComment:
    """A mention notifies the user and adds them as a watcher. On a private or group task
    it only notifies: a watcher row would outlast their group membership. There, whoever
    cannot already see the task is left out and listed on the returned comment as
    `dropped_mentions` (not stored)."""
    # Only a mention can bring someone in, so only a mention needs the lock.
    flag = (_lock_visible_flag if mention_ids else get_visible_flag)(db, user, flag_id)
    if not permissions.can(user, "comment", flag):
        raise PermissionDeniedError("not allowed to comment")
    if not body or not body.strip():
        raise BadRequestError("comment body required")
    actor_id = getattr(user, "id", None)
    valid = _valid_user_ids(db, mention_ids or [])
    dropped: list[int] = []
    if flag.visibility not in visibility.OPEN_LEVELS:
        dropped = [uid for uid in valid if not _can_already_see(db, uid, flag)]
        valid = [uid for uid in valid if uid not in dropped]
    for uid in valid:
        _require_target_can_view(db, flag.entity_type, flag.entity_id, uid, "mention")
    c = FlagComment(flag_id=flag.id, author_id=actor_id, body=body.strip(),
                    mentions=valid or None)
    db.add(c)
    db.flush()  # populate c.id for attachment linkage
    _link_attachments(db, flag.id, c.id, c.body)
    # A mention loops the user in: add as a watcher (silent, no watcher_added
    # event; dedup against existing participants). Never on a private or group task.
    for uid in (valid if flag.visibility in visibility.OPEN_LEVELS else []):
        exists = db.execute(select(FlagParticipant).where(
            FlagParticipant.flag_id == flag.id,
            FlagParticipant.user_id == uid)).scalar_one_or_none()
        if exists is None:
            db.add(FlagParticipant(flag_id=flag.id, user_id=uid,
                                   role="watcher", added_by=actor_id))
    flag.updated_at = datetime.utcnow()
    # body_excerpt rides the event for notification transports (Slack DMs);
    # markdown-stripped to plain text (image-only comments -> "📎 image").
    details = {"body_excerpt": _excerpt_for_comment(body)}
    if valid:
        details["mentions"] = valid
    if event_details:
        details.update(event_details)
    _audit(db, flag, actor_id, "commented", details=details)
    _commit_and_emit(db, commit=commit)
    db.refresh(c)
    c.dropped_mentions = dropped
    return c


def _clear_ai_request(db: Session, flag: FlagFlag, actor_id) -> None:
    """Turn "AI do it" off, without committing. Does nothing when it is already off."""
    if flag.ai_requested_at is None:
        return
    flag.ai_requested_at = None
    flag.ai_requested_by = None
    _audit(db, flag, actor_id, "ai_request_cleared")


def _set_assignee(db: Session, user, flag: FlagFlag, assignee_id) -> None:
    """Check and write an assignee change, without committing. Pass a flag from
    _lock_visible_flag. Raises before it writes anything. Unassigning, or assigning an
    agent, also ends an AI request, which has no person's AI to work it then; a new
    person's AI takes it over."""
    if not permissions.can_assign(user, flag, in_flag_group=_in_flag_group(db, user, flag)):
        raise PermissionDeniedError("not allowed to assign")
    _require_target_can_view(db, flag.entity_type, flag.entity_id, assignee_id, "assignment")
    actor_id = getattr(user, "id", None)
    prev = flag.assignee_id
    flag.assignee_id = assignee_id
    flag.updated_at = datetime.utcnow()
    if assignee_id is not None:
        exists = db.execute(
            select(FlagParticipant).where(FlagParticipant.flag_id == flag.id,
                                          FlagParticipant.user_id == assignee_id)
        ).scalar_one_or_none()
        if exists is None:
            db.add(FlagParticipant(flag_id=flag.id, user_id=assignee_id, role="watcher", added_by=actor_id))
    _audit(db, flag, actor_id, "assigned" if assignee_id is not None else "unassigned",
           from_value=str(prev) if prev is not None else None,
           to_value=str(assignee_id) if assignee_id is not None else None)
    if assignee_id is None or (flag.ai_requested_at is not None and _is_agent(db, assignee_id)):
        _clear_ai_request(db, flag, actor_id)


def assign(db: Session, *, user, flag_id, assignee_id) -> FlagFlag:
    flag = _lock_visible_flag(db, user, flag_id)
    _set_assignee(db, user, flag, assignee_id)
    _commit_and_emit(db)
    db.refresh(flag)
    return flag


def add_watcher(db: Session, *, user, flag_id, user_id) -> FlagParticipant:
    flag = _lock_visible_flag(db, user, flag_id)
    if not (permissions.can(user, "watch", flag) and permissions.can_share(
            user, flag, in_flag_group=_in_flag_group(db, user, flag))):
        raise PermissionDeniedError("not allowed to add a watcher")
    _require_target_can_view(db, flag.entity_type, flag.entity_id, user_id, "watching")
    existing = db.execute(
        select(FlagParticipant).where(FlagParticipant.flag_id == flag.id,
                                      FlagParticipant.user_id == user_id)
    ).scalar_one_or_none()
    if existing is not None:
        return existing
    p = FlagParticipant(flag_id=flag.id, user_id=user_id, role="watcher",
                        added_by=getattr(user, "id", None))
    db.add(p)
    _audit(db, flag, getattr(user, "id", None), "watcher_added", to_value=str(user_id))
    _commit_and_emit(db)
    db.refresh(p)
    return p


def remove_watcher(db: Session, *, user, flag_id, user_id) -> None:
    """On a private or group task a watcher row is that person's access, so taking someone
    else off follows the rule for bringing them in. Anyone may take themselves off."""
    flag = _lock_visible_flag(db, user, flag_id)
    if not permissions.can(user, "watch", flag):
        raise PermissionDeniedError("not allowed")
    if (flag.visibility not in visibility.OPEN_LEVELS
            and user_id != getattr(user, "id", None)
            and not permissions.can_share(user, flag, in_flag_group=_in_flag_group(db, user, flag))):
        raise PermissionDeniedError("not allowed to remove a watcher")
    row = db.execute(
        select(FlagParticipant).where(FlagParticipant.flag_id == flag.id,
                                      FlagParticipant.user_id == user_id)
    ).scalar_one_or_none()
    if row is not None:
        db.delete(row)
        _audit(db, flag, getattr(user, "id", None), "watcher_removed", from_value=str(user_id))
        _commit_and_emit(db)


def list_watchers(db: Session, flag_id: int) -> list[FlagParticipant]:
    """Watcher participants for a flag, oldest first. 404s on a missing flag."""
    get_flag(db, flag_id)
    return list(db.execute(
        select(FlagParticipant)
        .where(FlagParticipant.flag_id == flag_id,
               FlagParticipant.role == "watcher")
        .order_by(FlagParticipant.added_at.asc(), FlagParticipant.id.asc())
    ).scalars().all())


# --- image attachments (Plan 3) -----------------------------------------
def _sniff_image(data: bytes) -> str:
    """Return the image content-type from magic bytes; raise on non-image.
    Do NOT trust the client's Content-Type header (spec §11)."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    raise BadRequestError("attachment must be a PNG, JPEG, GIF, or WEBP image")


_EXT_FOR_CT = {"image/png": ".png", "image/jpeg": ".jpg",
               "image/gif": ".gif", "image/webp": ".webp"}


def add_attachment(db: Session, *, user, flag_id, data: bytes, filename: str) -> FlagAttachment:
    flag = get_visible_flag(db, user, flag_id)
    if not permissions.can(user, "comment", flag):
        raise PermissionDeniedError("not allowed to attach")
    if not data:
        raise BadRequestError("empty upload")
    if len(data) > MAX_ATTACHMENT_BYTES:
        raise BadRequestError("attachment exceeds 10 MB")
    content_type = _sniff_image(data)
    actor_id = getattr(user, "id", None)
    key = seams.get_attachment_storage().save(str(flag.id), data, f"upload{_EXT_FOR_CT[content_type]}")
    att = FlagAttachment(flag_id=flag.id, comment_id=None, uploaded_by=actor_id,
                         filename=(filename or f"upload{_EXT_FOR_CT[content_type]}")[:255],
                         content_type=content_type, size_bytes=len(data), storage_key=key)
    db.add(att)
    db.flush()  # populate att.id for the event detail
    # attachment_added is analytics+audit (real actor_id). It does NOT bump
    # updated_at — the comment that references it is the unread trigger.
    _audit(db, flag, actor_id, "attachment_added",
           details={"attachment_id": att.id, "body_excerpt": "📎 image"})
    _commit_and_emit(db)
    db.refresh(att)
    return att


def get_attachment(db: Session, attachment_id: int, *, user=None) -> FlagAttachment:
    att = db.get(FlagAttachment, attachment_id)
    if att is None:
        raise NotFoundError(f"attachment {attachment_id} not found")
    try:
        get_visible_flag(db, user, att.flag_id)
    except NotFoundError:
        raise NotFoundError(f"attachment {attachment_id} not found")
    return att


# --- comment emoji reactions (Plan 3) -----------------------------------
CURATED_EMOJI = ("👍", "✅", "👀", "🎉", "❤️", "😂", "🤔", "🚨")


def _load_comment(db: Session, comment_id: int) -> FlagComment:
    c = db.get(FlagComment, comment_id)
    if c is None:
        raise NotFoundError(f"comment {comment_id} not found")
    return c


def aggregate_reactions(db: Session, comment_ids) -> dict[int, list[dict]]:
    """Batch: comment_id -> [{emoji, count, user_ids}]. One query, no N+1."""
    ids = list(comment_ids)
    if not ids:
        return {}
    rows = db.execute(select(FlagCommentReaction).where(
        FlagCommentReaction.comment_id.in_(ids))
        .order_by(FlagCommentReaction.id.asc())).scalars().all()
    by_comment: dict[int, dict[str, list[int]]] = {}
    for r in rows:
        by_comment.setdefault(r.comment_id, {}).setdefault(r.emoji, []).append(r.user_id)
    return {cid: [{"emoji": e, "count": len(us), "user_ids": us}
                  for e, us in emo.items()]
            for cid, emo in by_comment.items()}


def _emit_reaction(db: Session, comment: FlagComment, actor_id, emoji: str, action: str) -> None:
    """Fan a reaction onto the SSE bus WITHOUT an audit row or updated_at bump —
    reactions must not mark a thread unread (spec §6). event_id stays None (no
    flag_events row backs it)."""
    flag = db.get(FlagFlag, comment.flag_id)
    seams.EVENT_SINK.emit({
        "event_type": "comment_reaction", "flag_id": comment.flag_id,
        "comment_id": comment.id, "emoji": emoji, "action": action,
        "actor_id": actor_id, "from_value": None, "to_value": None,
        "details": {}, "event_id": None, "flag": _flag_summary(flag),
        "audience": _audience(db, flag),
    })


def add_reaction(db: Session, *, user, comment_id, emoji) -> list[dict]:
    if emoji not in CURATED_EMOJI:
        raise BadRequestError(f"unsupported emoji {emoji!r}")
    comment = _load_comment(db, comment_id)
    try:
        flag = get_visible_flag(db, user, comment.flag_id)
    except NotFoundError:
        raise NotFoundError(f"comment {comment_id} not found")
    if not permissions.can(user, "comment", flag):
        raise PermissionDeniedError("not allowed to react")
    uid = getattr(user, "id", None)
    existing = db.execute(select(FlagCommentReaction).where(
        FlagCommentReaction.comment_id == comment_id,
        FlagCommentReaction.user_id == uid,
        FlagCommentReaction.emoji == emoji)).scalar_one_or_none()
    if existing is None:
        db.add(FlagCommentReaction(comment_id=comment_id, user_id=uid, emoji=emoji))
        db.commit()
        _emit_reaction(db, comment, uid, emoji, "added")
    return aggregate_reactions(db, [comment_id]).get(comment_id, [])


def remove_reaction(db: Session, *, user, comment_id, emoji) -> list[dict]:
    comment = _load_comment(db, comment_id)
    try:
        get_visible_flag(db, user, comment.flag_id)
    except NotFoundError:
        raise NotFoundError(f"comment {comment_id} not found")
    uid = getattr(user, "id", None)
    row = db.execute(select(FlagCommentReaction).where(
        FlagCommentReaction.comment_id == comment_id,
        FlagCommentReaction.user_id == uid,
        FlagCommentReaction.emoji == emoji)).scalar_one_or_none()
    if row is not None:
        db.delete(row)
        db.commit()
        _emit_reaction(db, comment, uid, emoji, "removed")
    return aggregate_reactions(db, [comment_id]).get(comment_id, [])


def _link_attachments(db: Session, flag_id: int, comment_id: int, body: str) -> None:
    """FK the {attachment:ID} tokens in a saved comment's body back to it, so
    they survive orphan GC. Only unlinked rows on THIS flag are claimed."""
    ids = {int(m) for m in _ATTACHMENT_TOKEN.findall(body or "")}
    if not ids:
        return
    for att in db.execute(select(FlagAttachment).where(
            FlagAttachment.flag_id == flag_id,
            FlagAttachment.id.in_(ids),
            FlagAttachment.comment_id.is_(None))).scalars():
        att.comment_id = comment_id


# --- entity reference links (Phase 2 slice 2) ---------------------------
def add_entity_link(db: Session, *, user, flag_id: int, entity_type: str,
                    entity_id: str, commit: bool = True) -> FlagEntityLink:
    """Attach a navigational 'related item' to a flag. NOT a rollup anchor."""
    flag = _lock_visible_flag(db, user, flag_id)
    if not seams.is_registered(entity_type):
        raise BadRequestError(f"unknown entity_type {entity_type!r}")
    if flag.visibility not in visibility.OPEN_LEVELS and not visibility.is_lab_free(db, entity_type):
        raise BadRequestError(visibility.LAB_TIE_REFUSED)
    if not seams.can_view_entity(db, user, entity_type, str(entity_id)):
        raise NotFoundError(f"{entity_type} {entity_id!r} not found")
    dup = db.execute(select(FlagEntityLink).where(
        FlagEntityLink.flag_id == flag_id,
        FlagEntityLink.entity_type == entity_type,
        FlagEntityLink.entity_id == str(entity_id))).scalar_one_or_none()
    if dup is not None:
        raise BadRequestError("already linked")
    link = FlagEntityLink(flag_id=flag_id, entity_type=entity_type,
                          entity_id=str(entity_id),
                          added_by=getattr(user, "id", None))
    db.add(link)
    _audit(db, flag, getattr(user, "id", None), "entity_link_added",
           to_value=f"{entity_type}:{entity_id}")
    _commit_and_emit(db, commit=commit)
    db.refresh(link)
    return link


def remove_entity_link(db: Session, *, user, flag_id: int, link_id: int) -> None:
    flag = get_visible_flag(db, user, flag_id)
    link = db.get(FlagEntityLink, link_id)
    if link is None or link.flag_id != flag_id:
        raise NotFoundError(f"link {link_id} not found on flag {flag_id}")
    # Gate the link's TARGET like add_entity_link does: a hidden target reads as
    # missing, never as a 403 that confirms it exists.
    if not seams.can_view_entity(db, user, link.entity_type, link.entity_id):
        raise NotFoundError(f"link {link_id} not found on flag {flag_id}")
    db.delete(link)
    _audit(db, flag, getattr(user, "id", None), "entity_link_removed",
           from_value=f"{link.entity_type}:{link.entity_id}")
    _commit_and_emit(db)


def list_entity_links(db: Session, flag_id: int) -> list[FlagEntityLink]:
    return list(db.execute(select(FlagEntityLink)
        .where(FlagEntityLink.flag_id == flag_id)
        .order_by(FlagEntityLink.created_at.asc())).scalars().all())


# --- flag <-> flag links (Phase 2 slice 2) ------------------------------
def add_flag_link(db: Session, *, user, flag_id: int, other_id: int) -> FlagLink:
    """Link two flags 'related'. Stored normalized (lo/hi) so a pair is one row;
    events land on BOTH flags. Symmetric — the link shows in both threads."""
    if flag_id == other_id:
        raise BadRequestError("cannot link a flag to itself")
    flag = get_visible_flag(db, user, flag_id)
    other = get_visible_flag(db, user, other_id)
    lo, hi = sorted((flag_id, other_id))
    dup = db.execute(select(FlagLink).where(
        FlagLink.flag_id == lo, FlagLink.linked_flag_id == hi)).scalar_one_or_none()
    if dup is not None:
        raise BadRequestError("already linked")
    link = FlagLink(flag_id=lo, linked_flag_id=hi, added_by=getattr(user, "id", None))
    db.add(link)
    actor = getattr(user, "id", None)
    for one, two in sorted(((flag, other), (other, flag)), key=lambda pair: pair[0].id):
        _audit(db, one, actor, "flag_link_added", to_value=str(two.id))  # id order: see _refresh_level
    _commit_and_emit(db)
    db.refresh(link)
    return link


def remove_flag_link(db: Session, *, user, flag_id: int, link_id: int) -> None:
    flag = get_visible_flag(db, user, flag_id)
    link = db.get(FlagLink, link_id)
    if link is None or flag_id not in (link.flag_id, link.linked_flag_id):
        raise NotFoundError(f"link {link_id} not found on flag {flag_id}")
    other_id = link.linked_flag_id if link.flag_id == flag_id else link.flag_id
    try:
        other = get_visible_flag(db, user, other_id)
    except NotFoundError:
        raise NotFoundError(f"link {link_id} not found on flag {flag_id}")
    db.delete(link)
    actor = getattr(user, "id", None)
    for one, two in sorted(((flag, other), (other, flag)), key=lambda pair: pair[0].id):
        _audit(db, one, actor, "flag_link_removed", from_value=str(two.id))  # id order: see _refresh_level
    _commit_and_emit(db)


def list_flag_links(db: Session, flag_id: int) -> list[FlagLink]:
    return list(db.execute(select(FlagLink).where(
        or_(FlagLink.flag_id == flag_id, FlagLink.linked_flag_id == flag_id))
        .order_by(FlagLink.created_at.asc())).scalars().all())


def change_status(db: Session, *, user, flag_id, to_status, commit: bool = True,
                  event_details=None) -> FlagFlag:
    from flags.errors import ConflictError
    flag = get_visible_flag(db, user, flag_id)
    if not permissions.can(user, "change_status", flag):
        raise PermissionDeniedError("not allowed to change status")
    if not catalog.is_legal_transition(flag.status, to_status):
        raise ConflictError(f"illegal transition {flag.status} -> {to_status}")
    actor_id = getattr(user, "id", None)
    from_status = flag.status
    flag.status = to_status
    flag.updated_at = datetime.utcnow()
    if to_status == "resolved":
        flag.resolved_at = datetime.utcnow()
        flag.resolved_by = actor_id
    elif to_status in catalog.OPEN_STATES:
        flag.resolved_at = None
        flag.resolved_by = None
    # Before _audit: it snapshots the flag into the event.
    if from_status == "review" and to_status != "review":
        flag.needs_from_you = None
    _audit(db, flag, actor_id, "status_changed", from_value=from_status, to_value=to_status,
           details=event_details)
    if to_status not in catalog.OPEN_STATES:
        _clear_ai_request(db, flag, actor_id)  # finished: nothing left for an AI to do
    _commit_and_emit(db, commit=commit)
    db.refresh(flag)
    return flag


def handback(db: Session, *, user, flag_id: int, comment: str, needs_from_you: str,
             document_code: Optional[str] = None) -> FlagFlag:
    """Finish work on a task and give it to its person for review, with the one thing
    needed from them. All of it lands in one commit, or none of it does."""
    from flags.errors import ConflictError
    flag = _lock_visible_flag(db, user, flag_id)
    if not permissions.can(user, "change_status", flag):
        raise PermissionDeniedError("not allowed to hand back this task")
    if not catalog.is_legal_transition(flag.status, "review"):
        raise ConflictError(f"illegal transition {flag.status} -> review")
    needs = (needs_from_you or "").strip()
    if not needs:
        raise BadRequestError("needs_from_you required")
    if not comment or not comment.strip():
        raise BadRequestError("comment body required")
    code = None
    if document_code is not None:
        code = document_code.strip()
        if (not seams.can_view_entity(db, user, "document", code)
                or seams.resolve_context(db, "document", code) is None):
            raise NotFoundError(f"document {code!r} not found")
    try:
        add_comment(db, user=user, flag_id=flag_id, body=comment, commit=False,
                    event_details={"handback": True})  # Slack skips it: the status change notifies
        if code is not None and not any(
                (link.entity_type, link.entity_id) == ("document", code)
                for link in list_entity_links(db, flag_id)):
            add_entity_link(db, user=user, flag_id=flag_id, entity_type="document",
                            entity_id=code, commit=False)
        # After the link: add_entity_link reloads the row, which drops unflushed changes.
        flag.needs_from_you = needs
        _clear_ai_request(db, flag, getattr(user, "id", None))
        # The event keeps the ask after the task leaves review and the column is cleared.
        return change_status(db, user=user, flag_id=flag_id, to_status="review",
                             event_details={"needs_from_you": needs})
    except Exception:
        db.rollback()  # or the caller's next commit would save the first half
        raise


def retitle(db: Session, *, user, flag_id: int, title: str) -> FlagFlag:
    """Rename a task; no-op if unchanged. Same permission as a status change."""
    flag = _lock_visible_flag(db, user, flag_id)
    if not permissions.can(user, "change_status", flag):
        raise PermissionDeniedError("not allowed to rename this task")
    title = (title or "").strip()
    if not title:
        raise BadRequestError("title required")
    if flag.title == title:
        return flag
    old = flag.title
    flag.title = title
    flag.updated_at = datetime.utcnow()
    _audit(db, flag, getattr(user, "id", None), "retitled", from_value=old, to_value=title)
    _commit_and_emit(db)
    db.refresh(flag)
    return flag


def set_due(db: Session, *, user, flag_id: int,
            due_at: Optional[datetime]) -> FlagFlag:
    """Set/change/clear a flag's due date; no-op if unchanged. Same permission
    tier as status changes (assignee/creator/admin) per spec §5."""
    flag = get_visible_flag(db, user, flag_id)
    if not permissions.can(user, "change_status", flag):
        raise PermissionDeniedError("not allowed to edit this flag")
    if flag.due_at == due_at:
        return flag
    old = flag.due_at
    flag.due_at = due_at
    flag.updated_at = datetime.utcnow()
    event = ("due_set" if old is None else
             "due_cleared" if due_at is None else "due_changed")
    _audit(db, flag, getattr(user, "id", None), event,
           from_value=old.isoformat() if old else None,
           to_value=due_at.isoformat() if due_at else None)
    _commit_and_emit(db)
    db.refresh(flag)
    return flag


def set_ai_request(db: Session, *, user, flag_id: int, on: bool) -> FlagFlag:
    """Turn "AI do it" on or off; no-op if unchanged. The task stays assigned to a person,
    whose AI works it: turning it on for an unassigned task assigns it to the caller,
    under the same rule as assign. Only a person may turn it on, and not on a task
    assigned to an agent."""
    from flags.errors import ConflictError
    flag = _lock_visible_flag(db, user, flag_id)
    if on and getattr(user, "role", None) == "agent":
        raise PermissionDeniedError(_AGENT_ASKS_AI)
    if not permissions.can(user, "change_status", flag):
        raise PermissionDeniedError("not allowed to change the AI request")
    if on and flag.status not in catalog.OPEN_STATES:
        raise ConflictError(f"the task is {flag.status}")
    if on and _is_agent(db, flag.assignee_id):
        raise ConflictError(_AI_NEEDS_A_PERSON)
    if (flag.ai_requested_at is not None) == on:
        return flag
    actor_id = getattr(user, "id", None)
    now = datetime.utcnow()
    if on:
        if flag.assignee_id is None:
            _set_assignee(db, user, flag, actor_id)
        flag.ai_requested_at = now
        flag.ai_requested_by = actor_id
        _audit(db, flag, actor_id, "ai_requested")
    else:
        _clear_ai_request(db, flag, actor_id)
    flag.updated_at = now
    _commit_and_emit(db)
    db.refresh(flag)
    return flag


def set_visibility(db: Session, *, user, flag_id: int, visibility: str,
                   group_id: Optional[int] = None) -> FlagFlag:
    """Change who can see a task; no-op if unchanged. The event goes to the NEW audience:
    people who just lost the task get none and see it gone on their next load."""
    flag = _lock_visible_flag(db, user, flag_id)
    if not permissions.can_change_visibility(
            user, flag, in_flag_group=_in_flag_group(db, user, flag), to_level=visibility,
            to_group_id=group_id):
        raise PermissionDeniedError("not allowed to change who can see this task")
    if (flag.visibility, flag.group_id) == (visibility, group_id):
        return flag
    _check_level(db, user, visibility, group_id, flag.entity_type,
                 link_types={link.entity_type for link in list_entity_links(db, flag.id)})
    old = _level_value(flag)
    flag.visibility = visibility
    flag.group_id = group_id  # None unless the new level is group: _check_level saw to it
    flag.updated_at = datetime.utcnow()
    _audit(db, flag, getattr(user, "id", None), "visibility_changed",
           from_value=old, to_value=_level_value(flag))
    _commit_and_emit(db)
    db.refresh(flag)
    return flag


def _level_value(flag: FlagFlag) -> str:
    return f"group:{flag.group_id}" if flag.visibility == "group" else flag.visibility
