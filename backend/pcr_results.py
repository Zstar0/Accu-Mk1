"""PCR results on a worksheet: the plates read from QuantStudio exports (or
started by hand), kept beside the worksheet.

The browser reads the .xls and works out every call and verdict
(src/lib/pcr-results.ts); what is stored here is what was READ, what was changed
by hand and the cutoffs each plate is judged with. Nothing is written to an
analysis row: these results do not reach a COA.

Own table, not worksheets.bench_config: a settings save replaces that whole.
"""
from __future__ import annotations

import json
from contextlib import contextmanager
from datetime import datetime
from typing import Annotated, Literal, Optional, Union

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from auth import get_current_user
from database import get_db
from models import AuditLog, PcrResultPlate, Settings, User, Worksheet, WorksheetItem
from users_display import user_display_name

router = APIRouter(tags=["pcr-results"])

CUTOFFS_KEY = "pcr_result_cutoffs"
# "IPC Ct < 37 = well valid ... target Ct < 37 = Detected" (Dennis, 2026-11-09).
DEFAULT_CUTOFFS = {"targetCt": 37, "ipcCt": 37}
STALE = "Someone else changed these results; they have been reloaded, try again"

Text = Annotated[str, Field(max_length=2000)]
CtNumber = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]
Ct = Optional[Union[CtNumber, Literal["Undetermined"]]]
Cutoff = Annotated[float, Field(gt=0, le=50, allow_inf_nan=False)]


def _id_key(sample_id: str) -> str:
    """Two IDs are the same sample whatever the case or spaces (idKey on the screen)."""
    return sample_id.strip().upper()


class _Strict(BaseModel):
    # An undeclared key is refused, never dropped: a field the screen adds later
    # must be added here too, or it would vanish without a word.
    model_config = ConfigDict(extra="forbid")


class Stamp(_Strict):
    at: Text
    by: Text


class Stamps(_Strict):
    ct: Optional[Stamp] = None
    ipc: Optional[Stamp] = None
    call: Optional[Stamp] = None


class Hand(_Strict):
    ct: Ct = None
    ipc: Ct = None
    call: Optional[Literal["ND", "D", "INV"]] = None
    # Accepted because the screen sends back what it was given; never believed.
    stamps: Optional[Stamps] = None


class Well(_Strict):
    ct: Ct
    ipc: Ct
    pos: Text
    hand: Optional[Hand] = None


Wells = Annotated[list[Well], Field(max_length=96)]


class Entry(_Strict):
    id: Annotated[str, Field(min_length=1, max_length=300)]
    identity: Text = ""
    order: Text = ""
    due: Text = ""
    priority: Text = ""
    bac: Wells
    fun: Wells


class Experiment(_Strict):
    name: Text
    created: Annotated[str, Field(pattern=r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)?$")]
    runEnd: Text
    instrument: Text


class WellCheck(_Strict):
    total: int
    mismatched: int


class Cutoffs(_Strict):
    targetCt: Cutoff
    ipcCt: Cutoff


Entries = Annotated[list[Entry], Field(max_length=200)]


class Plate(_Strict):
    key: Annotated[str, Field(min_length=1, max_length=700)]
    baseKey: Optional[Text] = None
    fileName: Text
    experiment: Experiment
    hasWells: bool
    wellCheck: Optional[WellCheck] = None
    warnings: Annotated[list[Text], Field(max_length=20)]
    controls: Entries
    samples: Entries
    byHand: Optional[bool] = None
    cutoffs: Cutoffs

    @model_validator(mode="after")
    def _one_row_per_sample(self):
        for rows in (self.controls, self.samples):
            if len({_id_key(e.id) for e in rows}) != len(rows):
                raise ValueError("a sample is listed twice")
        return self


class PlateUpdate(_Strict):
    plate: Plate
    # The revision the change was made on: a stale view never overwrites a newer one.
    revision: int


def _now() -> str:
    return datetime.utcnow().isoformat(timespec="milliseconds") + "Z"


def _worksheet(db: Session, query) -> Worksheet:
    ws = db.execute(query).scalar_one_or_none()
    if not ws or ws.status == "staging":
        raise HTTPException(404, "Worksheet not found")
    return ws


@contextmanager
def _open_worksheet(db: Session, worksheet_id: int):
    """Run a write under the worksheet's row lock, which makes two applies of one
    export queue up instead of both storing it. Any error rolls back at once, so
    a refused request never sits on the lock (see main._rollback_on_error)."""
    try:
        ws = _worksheet(db, select(Worksheet).where(Worksheet.id == worksheet_id)
                        .with_for_update().execution_options(populate_existing=True))
        if ws.status == "completed":
            raise HTTPException(409, "Worksheet is completed")
        yield
    except Exception:
        db.rollback()
        raise


def _plate(db: Session, worksheet_id: int, plate_id: int, revision: int) -> PcrResultPlate:
    row = db.get(PcrResultPlate, plate_id, populate_existing=True)
    if not row or row.worksheet_id != worksheet_id or row.removed_at:
        raise HTTPException(404, "These results are no longer on the worksheet")
    if row.revision != revision:
        raise HTTPException(409, STALE)
    return row


def _wells(data: dict):
    """((list, SAMPLE ID, target), index, well) for every well of a stored plate."""
    for group in ("controls", "samples"):
        for e in data[group]:
            for target in ("bac", "fun"):
                for i, well in enumerate(e[target]):
                    yield (group, _id_key(e["id"]), target), i, well


def _stamp_hand(new: dict, old: Optional[dict], who: str) -> None:
    """Who and when belong to the server, one stamp per field: a Ct typed beside
    someone else's call leaves the call in their name. A field keeps its stamp
    when the same value is on file for the same well; anything else is stamped
    now, whatever the request says. The same well, as wellsCarried on the screen
    has it: a sample's only well for that target, else the one at that position
    (a re-export can list the wells in another order)."""
    was = _by_target(old) if old else {}
    now = _now()
    for key, wells in _by_target(new).items():
        before = dict(enumerate(was.get(key, [])))
        single = len(wells) == len(before) == 1
        for i, well in enumerate(wells):
            # Each well on file answers for one well only, even where a file lists
            # two at the same position.
            j = next((j for j, o in before.items() if single or
                      (o["pos"] == well["pos"] and (well["pos"] or i == j))), None)
            same = before.pop(j, None)
            hand = well.pop("hand", None) or {}
            hand.pop("stamps", None)
            if not hand:
                continue
            was_hand = (same or {}).get("hand") or {}
            well["hand"] = {**hand, "stamps": {
                field: was_hand["stamps"][field]
                if field in was_hand and was_hand[field] == value
                else {"at": now, "by": who}
                for field, value in hand.items()}}


def _by_target(data: dict) -> dict[tuple, list]:
    out: dict[tuple, list] = {}
    for key, _, well in _wells(data):
        out.setdefault(key, []).append(well)
    return out


def _changes(old: dict, new: dict) -> dict:
    """What an update changed, for the audit log. Readings too: re-applying a
    corrected export replaces them."""
    before = {(k, i): w for k, i, w in _wells(old)}
    after = {(k, i): w for k, i, w in _wells(new)}
    wells = [
        {"control": k[0] == "controls", "sample": k[1], "target": k[2], "well": i,
         "from": before.get((k, i)), "to": after.get((k, i))}
        for k, i in sorted(before.keys() | after.keys())
        if before.get((k, i)) != after.get((k, i))
    ]
    out: dict = {"wells": wells} if wells else {}
    for name, a, b in (("cutoffs", old["cutoffs"], new["cutoffs"]),
                       ("file", old["fileName"], new["fileName"]),
                       ("run_set_up", old["experiment"]["created"], new["experiment"]["created"])):
        if a != b:
            out[name] = {"from": a, "to": b}
    return out


def refuse_delete_with_results(db: Session, worksheet_id: int) -> None:
    """Deleting a worksheet would take its results along, and with them what
    stands for a sample that was rerun on another worksheet."""
    if db.execute(select(PcrResultPlate.id).where(
            PcrResultPlate.worksheet_id == worksheet_id,
            PcrResultPlate.removed_at.is_(None)).limit(1)).first():
        raise HTTPException(409, "This worksheet holds PCR results. Remove them first, then delete it")


def _audit(db: Session, operation: str, row: PcrResultPlate, user_id: int, **details) -> None:
    db.add(AuditLog(operation=operation, entity_type="worksheet", entity_id=str(row.worksheet_id),
                    details={"user_id": user_id, "plate_id": row.id,
                             "key": row.data["key"], "revision": row.revision, **details}))


def _who(db: Session, user_id: int) -> str:
    user = db.get(User, user_id)
    return (user_display_name(user) if user else None) or f"user {user_id}"


def _wire(row: PcrResultPlate) -> dict:
    return {
        "id": row.id,
        "worksheet_id": row.worksheet_id,
        "revision": row.revision,
        "applied_at": row.applied_at.isoformat(timespec="milliseconds") + "Z",
        "applied_by": row.applied_by,
        "plate": row.data,
    }


def _cutoffs(db: Session) -> dict:
    setting = db.execute(select(Settings).where(Settings.key == CUTOFFS_KEY)).scalar_one_or_none()
    if not setting:
        return dict(DEFAULT_CUTOFFS)
    try:
        saved = json.loads(setting.value)
        return {**Cutoffs(targetCt=saved["targetCt"], ipcCt=saved["ipcCt"]).model_dump(),
                "setAt": str(saved["setAt"]), "setBy": str(saved["setBy"])}
    except (ValueError, TypeError, KeyError):  # pydantic's error is a ValueError
        return dict(DEFAULT_CUTOFFS)


@router.get("/worksheets/{worksheet_id}/pcr-results")
def get_pcr_results(worksheet_id: int, db: Session = Depends(get_db),
                    _current_user=Depends(get_current_user)):
    """This worksheet's plates, and those of other worksheets that hold one of
    its samples: a rerun on a later plate replaces the earlier result, wherever
    it was run."""
    _worksheet(db, select(Worksheet).where(Worksheet.id == worksheet_id))
    # ponytail: "holds one of its samples" goes by worksheet_items, so a sample
    # since removed from the other worksheet is missed there. Index the plates'
    # own sample IDs if that turns up.
    mine = select(WorksheetItem.sample_id).where(WorksheetItem.worksheet_id == worksheet_id)
    related = select(WorksheetItem.worksheet_id).where(WorksheetItem.sample_id.in_(mine))
    rows = db.execute(
        select(PcrResultPlate)
        .where(PcrResultPlate.removed_at.is_(None))
        .where((PcrResultPlate.worksheet_id == worksheet_id) | PcrResultPlate.worksheet_id.in_(related))
        .order_by(PcrResultPlate.id)
    ).scalars()
    return {"plates": [_wire(r) for r in rows], "cutoffs": _cutoffs(db)}


@router.post("/worksheets/{worksheet_id}/pcr-results", status_code=201)
def add_pcr_result_plate(worksheet_id: int, plate: Plate, db: Session = Depends(get_db),
                         current_user=Depends(get_current_user)):
    """Apply an export, or start results by hand."""
    with _open_worksheet(db, worksheet_id):
        active = db.execute(select(PcrResultPlate).where(
            PcrResultPlate.worksheet_id == worksheet_id, PcrResultPlate.removed_at.is_(None))).scalars()
        if any(r.data["key"] == plate.key for r in active):
            raise HTTPException(409, STALE)
        data = plate.model_dump(exclude_unset=True)
        who = _who(db, current_user.id)
        _stamp_hand(data, None, who)
        row = PcrResultPlate(worksheet_id=worksheet_id, data=data, revision=1,
                             applied_at=datetime.utcnow(), applied_by=who,
                             applied_by_user_id=current_user.id)
        db.add(row)
        db.flush()
        _audit(db, "pcr_results_applied", row, current_user.id, file=plate.fileName,
               samples=len(plate.samples), cutoffs=data["cutoffs"])
        db.commit()
        return _wire(row)


@router.put("/worksheets/{worksheet_id}/pcr-results/{plate_id}")
def update_pcr_result_plate(worksheet_id: int, plate_id: int, body: PlateUpdate,
                            db: Session = Depends(get_db),
                            current_user=Depends(get_current_user)):
    """A change by hand, a re-judge with other cutoffs, a corrected run date, or
    the same export applied again with corrected readings."""
    with _open_worksheet(db, worksheet_id):
        row = _plate(db, worksheet_id, plate_id, body.revision)
        old, new = row.data, body.plate.model_dump(exclude_unset=True)
        if new["key"] != old["key"]:
            raise HTTPException(400, "A plate keeps the name it was applied under")
        _stamp_hand(new, old, _who(db, current_user.id))
        row.data = new
        row.revision += 1
        _audit(db, "pcr_results_updated", row, current_user.id, **_changes(old, new))
        db.commit()
        return _wire(row)


@router.delete("/worksheets/{worksheet_id}/pcr-results/{plate_id}")
def remove_pcr_result_plate(worksheet_id: int, plate_id: int, revision: int,
                            db: Session = Depends(get_db),
                            current_user=Depends(get_current_user)):
    """Take a plate's results off the worksheet. The row is kept, marked removed."""
    with _open_worksheet(db, worksheet_id):
        row = _plate(db, worksheet_id, plate_id, revision)
        row.removed_at = datetime.utcnow()
        row.removed_by_user_id = current_user.id
        _audit(db, "pcr_results_removed", row, current_user.id)
        db.commit()
        return {"status": "removed"}


@router.put("/pcr-results/cutoffs")
def set_pcr_cutoffs(data: Cutoffs, db: Session = Depends(get_db),
                    current_user=Depends(get_current_user)):
    """The lab's cutoffs for plates applied from now on. A plate already applied
    keeps the ones it was judged with until someone re-judges it."""
    old = _cutoffs(db)
    value = {**data.model_dump(), "setAt": _now(), "setBy": _who(db, current_user.id)}
    setting = db.execute(select(Settings).where(Settings.key == CUTOFFS_KEY)).scalar_one_or_none()
    if setting:
        setting.value = json.dumps(value)
    else:
        db.add(Settings(key=CUTOFFS_KEY, value=json.dumps(value)))
    db.add(AuditLog(operation="pcr_cutoffs_set", entity_type="settings", entity_id=CUTOFFS_KEY,
                    details={"user_id": current_user.id, "from": old, "to": value}))
    db.commit()
    return value
