"""Host-resolved permissions for flags (Mk1 role rules).

v1 rules:
  - create / comment / watch / assign  -> any active user
  - change_type / change_status / resolve / close / reopen
        -> the flag's assignee, its raiser (created_by), or an admin
  - assign on a private or group task -> narrower, see can_assign
  - watch on a private or group task -> not for agents, see service.add_watcher
  - change visibility -> people only, see can_change_visibility
Internal-only is enforced by the host's auth (all users are staff). User-group
permissions are a future swap of THIS function only (see spec §8).
"""
from __future__ import annotations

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


def can_assign(user, flag, *, in_flag_group: bool) -> bool:
    """Open on team and everyone tasks. On a private or group task the assignee may widen
    it, so naming one is a person's act: the current assignee, plus the creator of a
    private task or any member of a group task's group (its creator may have left).
    Being added as a watcher is not enough, for an admin either."""
    if flag.visibility in ("team", "everyone"):
        return can(user, "assign", flag)
    uid = getattr(user, "id", None)
    if uid is None or getattr(user, "role", None) == "agent":
        return False
    if flag.visibility == "group":
        return in_flag_group or uid == flag.assignee_id
    return uid in (flag.created_by, flag.assignee_id)


def can_change_visibility(user, flag, *, in_flag_group: bool) -> bool:
    """A person's act, never an agent's. A group task belongs to its group: the assignee
    or any member. Any other task: the raiser or the assignee, plus an admin when the
    task is open to the whole team anyway."""
    uid = getattr(user, "id", None)
    role = getattr(user, "role", None)
    if uid is None or role == "agent":
        return False
    if flag.visibility == "group":
        return in_flag_group or uid == flag.assignee_id
    if uid in (flag.created_by, flag.assignee_id):
        return True
    return role == "admin" and flag.visibility in ("team", "everyone")
