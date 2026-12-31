"""Host-resolved permissions for flags (Mk1 role rules).

v1 rules:
  - create / comment / watch / assign  -> any active user
  - change_type / change_status / resolve / close / reopen
        -> the flag's assignee, its raiser (created_by), or an admin
  - assign, or add a watcher, on a private or group task -> narrower, see can_share
  - change visibility -> people only, see can_change_visibility
Internal-only is enforced by the host's auth (all users are staff). User-group
permissions are a future swap of THIS function only (see spec §8).
"""
from __future__ import annotations

from flags.visibility import OPEN_LEVELS

_OPEN_ACTIONS = {"create", "comment", "watch", "assign"}
_LIFECYCLE_ACTIONS = {"change_type", "change_status", "resolve", "close", "reopen"}


def can(user, action: str, flag=None) -> bool:
    if action in _OPEN_ACTIONS:
        return user is not None
    if action in _LIFECYCLE_ACTIONS:
        if getattr(user, "role", None) == "admin":
            return True
        if flag is None:
            return False
        uid = getattr(user, "id", None)
        return uid is not None and uid in (
            getattr(flag, "created_by", None), getattr(flag, "assignee_id", None))
    return False


def can_share(user, flag, *, in_flag_group: bool) -> bool:
    """Who may bring someone into this task, as assignee or watcher. Open on team and
    everyone tasks. On a private or group task it is a person's act: the current assignee,
    plus the creator of a private task or any member of a group task's group (its creator
    may have left). Being added as a watcher is not enough, for an admin either."""
    if flag.visibility in OPEN_LEVELS:
        return user is not None
    uid = getattr(user, "id", None)
    if uid is None or getattr(user, "role", None) == "agent":
        return False
    if flag.visibility == "group":
        return in_flag_group or uid == flag.assignee_id
    return uid in (flag.created_by, flag.assignee_id)


def can_assign(user, flag, *, in_flag_group: bool) -> bool:
    return can(user, "assign", flag) and can_share(user, flag, in_flag_group=in_flag_group)


def can_change_visibility(user, flag, *, in_flag_group: bool, to_level: str,
                          to_group_id=None) -> bool:
    """A person's act, never an agent's. A group task belongs to its group: the assignee
    or any member. A private task: the raiser or the assignee. A team or everyone task:
    the raiser or an admin, plus the assignee between those two levels only. Anyone can
    assign such a task to themselves, so its assignee may not take it private. On top of
    that, only the creator or an admin takes a task from the people who have it: to
    private, or from one group to another."""
    uid = getattr(user, "id", None)
    role = getattr(user, "role", None)
    if uid is None or role == "agent":
        return False
    takes_it_away = (to_level == "private" and flag.visibility != "private") or (
        to_level == "group" and flag.visibility == "group" and to_group_id != flag.group_id)
    if takes_it_away and uid != flag.created_by and role != "admin":
        return False
    if flag.visibility == "group":
        return in_flag_group or uid == flag.assignee_id
    if flag.visibility in OPEN_LEVELS:
        return (uid == flag.created_by or role == "admin"
                or (uid == flag.assignee_id and to_level in OPEN_LEVELS))
    return uid in (flag.created_by, flag.assignee_id)
