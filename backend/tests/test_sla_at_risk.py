"""Tests for the pure SLA At Risk engine (``backend/sla_at_risk.py``)."""
from datetime import datetime, time, timedelta

import pytest

from ready_to_publish import FlagIn, FlagTypeIn, SampleIn, TierIn, build_ready_rows
from sla_at_risk import OLD_AFTER, build_at_risk
from sla_engine import BusinessSchedule

SCHEDULE = BusinessSchedule(open_time=time(9, 0), close_time=time(17, 0), timezone="America/Los_Angeles",
                            working_days=frozenset({0, 1, 2, 3, 4}))
NOW = datetime(2026, 9, 10, 18, 0)  # Thu 11:00 lab time
STANDARD = TierIn(id=1, name="Standard", target_minutes=1440, is_default=True, amber_threshold_percent=25)
HOLD_T = FlagTypeIn(slug="h", label="On Hold", color="#64748b")
READY_T = FlagTypeIn(slug="r", label="Ready for Publish", color="#088000")
WAIT_T = FlagTypeIn(slug="waiting_on_customer", label="Waiting on Customer", color="#8b5cf6")

# 16:00 UTC is 9:00 lab time, so elapsed at NOW is 2h plus 8h per working day.
LATE = datetime(2026, 9, 4, 16, 0)     # Fri: 34 bh of 24
AMBER = datetime(2026, 9, 7, 23, 0)    # Mon 16:00: 19 bh of 24, 5 left
FRESH = datetime(2026, 9, 10, 16, 0)   # Thu: 2 bh
VERIFIED = {"HPLC-PUR": "verified"}
PENDING = {"HPLC-PUR": "verified", "STER-PCR": "to_be_verified"}


def sample(pk, sid, received=LATE, order="WP-1", status="sample_received"):
    return SampleIn(pk=pk, sample_id=sid, status=status, date_received=received, order=order, client="Acme")


def rows_for(samples, lines, flags=(), scheduled=None, **kw):
    return build_ready_rows(
        samples=samples, line_states_by_pk=lines, flags=flags, flag_types=(HOLD_T, READY_T), priorities={},
        services_of={}, tiers=(STANDARD,), groups=(), schedule=SCHEDULE, holidays=frozenset(), now=NOW,
        scheduled=scheduled, include_unready=True, **kw)


def flag(id, sid, slug="waiting_on_customer", status="open", title="Confirm lot"):
    return FlagIn(id=id, sample_id=sid, type_slug=slug, status=status, title=title,
                  created_at=datetime(2026, 9, 9, 12, 0))


def run(samples, lines, *, waiting=(), titles=None, **kw):
    return build_at_risk(rows_for(samples, lines, **kw), now=NOW, waiting=waiting, waiting_type=WAIT_T, titles=titles)


def test_lists_late_and_amber_but_not_green_or_unreceived():
    out = run([sample(1, "P-1", AMBER, "WP-2"), sample(2, "P-2", LATE), sample(3, "P-3", FRESH),
               sample(4, "P-4", None)], {i: PENDING for i in range(1, 5)})
    assert [r["sample_id"] for r in out["rows"]] == ["P-2", "P-1"]
    assert out["totals"] == {"late": 1, "at_risk": 1, "orders": 2, "old": 0, "parked": 0}


def test_worst_sample_first_by_remaining_time():
    out = run([sample(1, "P-1", LATE), sample(2, "P-2", datetime(2026, 8, 20, 16, 0))], {1: PENDING, 2: PENDING})
    assert [r["sample_id"] for r in out["rows"]] == ["P-2", "P-1"]


def test_samples_received_over_30_days_ago_get_their_own_list():
    edge = NOW - OLD_AFTER
    out = run([sample(1, "P-1", edge), sample(2, "P-2", edge - timedelta(minutes=1)),
               sample(3, "P-3", edge - timedelta(days=200))], {i: PENDING for i in (1, 2, 3)})
    assert [r["sample_id"] for r in out["rows"]] == ["P-1"]
    assert [r["sample_id"] for r in out["old"]] == ["P-3", "P-2"]
    assert out["totals"] == {"late": 1, "at_risk": 0, "orders": 1, "old": 2, "parked": 0}


def test_old_sample_on_hold_is_parked_not_old():
    out = run([sample(1, "P-1", NOW - timedelta(days=90))], {1: PENDING}, flags=[flag(5, "P-1", "h")])
    assert out["old"] == [] and out["totals"]["parked"] == 1


def test_waiting_on_uses_catalog_names_once_and_falls_back_to_the_keyword():
    lines = {1: {"A": "assigned", "B": "assigned", "C": "to_be_verified", "D": "verified", "E": "rejected"}}
    row = run([sample(1, "P-1")], lines, titles={"A": "Endotoxin", "B": "Endotoxin"})["rows"][0]
    assert row["waiting_on"] == ["Endotoxin", "C"] and row["ready"] is False


def test_native_slot_lines_read_as_their_test_name():
    from lims_analyses.hplc_native import parent_line_state_key as key
    lines = {1: {key("HPLC-PURITY", 45, 1): "assigned", key("HPLC-PURITY", 45, 2): "assigned",
                 key("HPLC-ID", 46, 1): "verified", key("OTHER", 47, 1): "assigned"}}
    row = run([sample(1, "P-1")], lines, titles={"svc:45": "Peptide Purity (HPLC)"})["rows"][0]
    assert row["waiting_on"] == ["Peptide Purity (HPLC)", "Unnamed test"]


def test_ready_only_when_there_are_lines_and_all_are_verified():
    out = run([sample(1, "P-1"), sample(2, "P-2"), sample(3, "P-3")],
              {1: VERIFIED, 2: {}, 3: {"X": "rejected"}})
    assert {r["sample_id"]: (r["ready"], r["waiting_on"]) for r in out["rows"]} == {
        "P-1": (True, []), "P-2": (False, []), "P-3": (False, [])}


def test_partly_published_sample_stays_listed_when_late():
    out = run([sample(1, "P-1", status="waiting_for_addon_results")], {1: PENDING}, delivered_pks=frozenset({1}))
    assert [r["sample_id"] for r in out["rows"]] == ["P-1"]


def test_flags_park_a_sample_whatever_its_colour():
    out = run([sample(1, "P-1"), sample(2, "P-2", FRESH)], {1: PENDING, 2: PENDING},
              flags=[flag(5, "P-1", "h", title="Label mismatch")], waiting=[flag(6, "P-2")])
    assert out["rows"] == [] and out["totals"]["parked"] == 2
    assert {(p["sample_id"], p["label"], p["title"]) for p in out["parked"]} == {
        ("P-1", "On Hold", "Label mismatch"), ("P-2", "Waiting on Customer", "Confirm lot")}


def test_closed_waiting_flag_does_not_park():
    out = run([sample(1, "P-1")], {1: PENDING}, waiting=[flag(6, "P-1", status="resolved")])
    assert out["totals"]["late"] == 1 and out["parked"] == []


def test_two_reasons_give_one_entry_and_hold_wins():
    out = run([sample(1, "P-1")], {1: PENDING}, flags=[flag(9, "P-1", "h")], waiting=[flag(6, "P-1")],
              scheduled={"P-1": {"status": "pending"}})
    assert [p["label"] for p in out["parked"]] == ["On Hold"]


@pytest.mark.parametrize("status,listed", [("pending", 0), ("firing", 0), ("failed", 1)])
def test_scheduled_publish(status, listed):
    out = run([sample(1, "P-1")], {1: VERIFIED}, scheduled={"P-1": {"status": status}})
    assert len(out["rows"]) == listed and out["parked"] == []


def test_test_orders_are_left_out():
    out = run([sample(1, "P-1"), sample(2, "P-2")], {1: PENDING, 2: PENDING},
              excluded_sample_ids=frozenset({"P-2"}))
    assert [r["sample_id"] for r in out["rows"]] == ["P-1"]


def test_samples_without_an_order_number_are_not_one_order():
    out = run([sample(1, "P-1", order=None), sample(2, "P-2", order=None)], {1: PENDING, 2: PENDING})
    assert out["totals"]["orders"] == 2
