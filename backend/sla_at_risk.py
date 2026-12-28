"""SLA At Risk (pure): the Order Dashboard's late and nearly-late samples.

Works on the rows ``ready_to_publish.build_ready_rows`` returns with
``include_unready=True``, so the SLA target, clock and colour are the ones
Ready to Publish shows. Spec:
docs/superpowers/specs/2026-12-28-order-dashboard-attention-design.md
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Iterable, Mapping, Optional

from ready_to_publish import OPEN_FLAG_STATUSES, FlagIn, FlagTypeIn, sort_rows

WAITING_ON_CUSTOMER = "waiting_on_customer"
# Handler ruling 2026-12-28: samples received longer ago than this get their own
# list, so stale ones cannot bury current work. Counted, never dropped.
OLD_AFTER = timedelta(days=30)
# scheduled_publish.PARKED_STATUSES; that module pulls in the ORM.
_SCHEDULE_PARKED = frozenset({"pending", "firing"})


def _parked(row: dict, *, label: str, color: str, title: str, since: Optional[str]) -> dict:
    return {"sample_id": row["sample_id"], "order": row["order"], "client": row["client"],
            "label": label, "color": color, "title": title, "since": since}


def _line_title(key: str, titles: Mapping[str, str]) -> str:
    """Catalog name of a pending line. Native per-slot lines are keyed
    ``svc:<service id>:<slot>`` (hplc_native.parent_line_state_key); the slots
    of one service share its name, so a blend lists each test once."""
    if key.startswith("svc:"):
        key = key.rsplit(":", 1)[0]
        return titles.get(key) or "Unnamed test"
    return titles.get(key) or key


def build_at_risk(
    rows: Iterable[dict],
    *,
    now: datetime,
    waiting: Iterable[FlagIn] = (),
    waiting_type: Optional[FlagTypeIn] = None,
    titles: Optional[Mapping[str, str]] = None,
) -> dict:
    """Split open samples into ``rows`` (red/amber, worst first), ``old`` (the
    same, received more than ``OLD_AFTER`` before ``now``) and ``parked``.
    ``now`` is naive UTC, like ``received_at``. The late, at_risk and orders
    totals describe ``rows`` only.

    A sample lands in at most one list. On Hold wins, then Waiting on
    Customer; a pending or firing scheduled publish is finished work held on
    purpose, so it is in neither. A failed schedule is not parked.
    """
    names = titles or {}
    waiting_by_sample: dict[str, FlagIn] = {}
    for f in waiting:
        if f.status not in OPEN_FLAG_STATUSES:
            continue
        cur = waiting_by_sample.get(f.sample_id)
        if cur is None or f.id < cur.id:  # oldest open flag is the reason
            waiting_by_sample[f.sample_id] = f

    listed: list[dict] = []
    old: list[dict] = []
    parked: list[dict] = []
    for row in rows:
        hold = row["hold"]
        flag = waiting_by_sample.get(row["sample_id"])
        if hold is not None:
            parked.append(_parked(row, label=hold["label"], color=hold["color"],
                                  title=hold["title"], since=hold["since"]))
            continue
        if flag is not None:
            parked.append(_parked(
                row,
                label=waiting_type.label if waiting_type else "Waiting on Customer",
                color=waiting_type.color if waiting_type else "",
                title=flag.title,
                since=flag.created_at.isoformat() if flag.created_at else None,
            ))
            continue
        if (row.get("scheduled") or {}).get("status") in _SCHEDULE_PARKED:
            continue
        if not row["sla"] or row["sla"]["color"] not in ("red", "amber"):
            continue
        lines = row["lines"]
        is_old = datetime.fromisoformat(row["received_at"]) < now - OLD_AFTER
        (old if is_old else listed).append({
            **row,
            "waiting_on": list(dict.fromkeys(_line_title(k, names) for k in lines["pending"])),
            # No live lines is NOT finished: nothing has been recorded yet.
            "ready": lines["total"] > 0 and not lines["pending"],
        })

    listed = sort_rows(listed)
    parked.sort(key=lambda p: (p["since"] or "9999", p["sample_id"]))
    return {
        "rows": listed,
        "old": sort_rows(old),
        "parked": parked,
        "totals": {
            "late": sum(1 for r in listed if r["sla"]["color"] == "red"),
            "at_risk": sum(1 for r in listed if r["sla"]["color"] == "amber"),
            # A sample with no order number counts as its own order.
            "orders": len({r["order"] or r["sample_id"] for r in listed}),
            "old": len(old),
            "parked": len(parked),
        },
    }
