"""Who may see a task, by its visibility level.

One rule, in two forms that must agree: `clause` (SQL, for lists) and `can_see`
(one flag). `team` and `everyone` are open to every viewer. Anything else is seen by
the people on the task, plus the group's members for `group`. An admin role grants
nothing. Callers reach this through seams.visibility_clause and
service.get_visible_flag, which also apply the anchor's own visibility.
"""
from __future__ import annotations

from typing import Optional

from sqlalchemy import ColumnElement, Select, and_, or_, select
from sqlalchemy.orm import Session

from flags import seams
from flags.models import FlagFlag, FlagParticipant

LEVELS = ("private", "group", "team", "everyone")
RESTRICTED = ("private", "group")
# An allow list: a level this module does not know stays hidden.
_OPEN = tuple(level for level in LEVELS if level not in RESTRICTED)

# The registered entities a RESTRICTED task may be anchored on or linked to. Lab code
# (publish gates, customer review) reads flags through a lab anchor or link with no
# viewer, so anything not listed here is refused, entities registered later included.
LAB_FREE_ENTITY_TYPES = frozenset({"document"})
LAB_TIE_REFUSED = ("A private or group task can't be tied to a sample, order or worksheet. "
                   "Change it to Lab team first.")
# Anchors only: an unanchored `everyone` task may still link a lab item.
LAB_ANCHOR_TEAM_ONLY = ("A task tied to a sample, order or worksheet is always visible "
                        "to the lab team.")


def is_lab_free(db: Session, entity_type: Optional[str]) -> bool:
    """May a RESTRICTED task carry this anchor or link? No anchor, a pure item kind
    (one that is not also a registered entity) or an allow-listed type."""
    if entity_type is None or entity_type in LAB_FREE_ENTITY_TYPES:
        return True
    return (not seams.is_registered(entity_type)
            and seams.resolve_virtual_kind(db, entity_type) is not None)


def member_flag_ids(user_id: int) -> Select:
    """Flags the user is the assignee/creator/participant of (a Select of ids)."""
    return select(FlagFlag.id).where(or_(
        FlagFlag.assignee_id == user_id,
        FlagFlag.created_by == user_id,
        FlagFlag.id.in_(select(FlagParticipant.flag_id)
                        .where(FlagParticipant.user_id == user_id)),
    ))


def on_task_user_ids(db: Session, flag: FlagFlag) -> list[int]:
    """Creator, assignee and participants of one flag, as sorted unique ids.
    Reads participants from the database: flush participant changes before calling."""
    ids = set(db.execute(select(FlagParticipant.user_id)
                         .where(FlagParticipant.flag_id == flag.id)).scalars())
    ids.update((flag.created_by, flag.assignee_id))
    return sorted(ids - {None})


def clause(db: Session, user) -> ColumnElement[bool]:
    """SQL predicate over FlagFlag, the list form of `can_see`."""
    is_open = FlagFlag.visibility.in_(_OPEN)
    uid = getattr(user, "id", None)
    if uid is None:  # or "assignee_id IS NULL" would match every unassigned task
        return is_open
    group_ids, _ = seams.resolve_membership(db, user)
    return or_(
        is_open,
        FlagFlag.id.in_(member_flag_ids(uid)),
        and_(FlagFlag.visibility == "group", FlagFlag.group_id.in_(group_ids)),
    )


def can_see(db: Session, user, flag: FlagFlag) -> bool:
    """Point form of `clause`."""
    if flag.visibility in _OPEN:
        return True
    uid = getattr(user, "id", None)
    if uid is None:
        return False
    if uid in on_task_user_ids(db, flag):
        return True
    return flag.visibility == "group" and flag.group_id in seams.resolve_membership(db, user)[0]


def audience(db: Session, flag: FlagFlag) -> Optional[dict]:
    """Who a live event on this flag may reach, or None when its level adds no limit.
    `strict` tells the bus that an admin role grants nothing."""
    if flag.visibility in _OPEN:
        return None
    # Production sessions do not autoflush: without this, a watcher added or removed
    # by the current change would be missing from, or still in, the list.
    db.flush()
    aud: dict = {"users": on_task_user_ids(db, flag), "strict": True}
    if flag.visibility == "group":
        aud["groups"] = [] if flag.group_id is None else [flag.group_id]
    return aud
