"""Host seams for the flags module.

The module never imports host domain models directly for entity resolution —
the host registers entity types and supplies a user provider + event sink.
Defaults wire Mk1, but the core depends only on these callables.
"""
from __future__ import annotations

import logging
import os
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional, Protocol

from sqlalchemy.orm import Session

log = logging.getLogger(__name__)


@dataclass
class EntitySpec:
    entity_type: str
    label: Callable[[Optional[Session], str], str]
    deep_link: Callable[[str], str]
    can_flag: Callable[[object, str], bool]
    # Optional richer resolvers (Plan 4). `context` returns the serialized
    # entity-context dict (label/sample_id/analyses/lot/deep_link); `descendants`
    # returns the (entity_type, entity_id) pairs that roll up under this entity
    # (e.g. a sample's vials). Both are pure host-domain closures — the module
    # core never learns what a "vial" is.
    context: Optional[Callable[[Session, str], Optional[dict]]] = None
    # Optional BATCH context resolver (perf). Given many ids of this type,
    # returns `{entity_id: ctx}` for the ids that resolve — the SAME raw ctx dict
    # `context` returns per id (unstamped; `resolve_contexts` stamps
    # entity_type/entity_id, exactly like `resolve_context`). Types without it
    # fall back to a per-id `context` loop (identical results). Only the
    # query-heavy types (sample/sub_sample) bother; it kills the list-endpoint
    # N+1 without the core learning any host domain.
    contexts: Optional[Callable[[Session, list], dict]] = None
    descendants: Optional[Callable[[Session, str], list]] = None
    # Optional state resolver (Plan 6 — state-change watches). Returns the
    # entity's current host-domain workflow state (e.g. a sample's status) or
    # None when unresolvable. ONLY entity types that register a `state` closure
    # are watchable; the rest 400 at arm time.
    state: Optional[Callable[[Session, str], Optional[str]]] = None
    # Optional typeahead resolver (Plan 6 follow-up — link pickers). Given a
    # query string, returns up to a handful of `{"entity_id", "label"}` hits for
    # a search-as-you-type picker. Pure host-domain closure; the core never
    # learns how a sample or worksheet is matched.
    search: Optional[Callable[[Session, str], list]] = None
    # Optional creation snapshot. A small JSON dict describing the entity AT THE MOMENT
    # a flag is raised; the core stores it on the 'raised' event and never interprets it.
    # Documents use it to record which revision a thread was opened against: the anchor
    # is the document CODE, which outlives revisions.
    snapshot: Optional[Callable[[Session, str], Optional[dict]]] = None
    # Opt-in existence check. When True, raising a flag on an entity_id whose `context`
    # resolves to None is refused. Off for the legacy types, which accept ids the
    # registry cannot resolve.
    must_exist: bool = False
    # --- visibility seams (planning boards, spec 2026-09-26 §6.2, §14) ---------------
    # can_raise(db, user, entity_id): db-aware replacement for can_flag. When set,
    # create_flag consults it INSTEAD of can_flag. May raise BadRequestError to answer 400.
    can_raise: Optional[Callable[[Session, object, str], bool]] = None
    # can_view(db, user, entity_id): point visibility check. Unset = visible to all staff.
    can_view: Optional[Callable[[Session, object, str], bool]] = None
    # visible_entity_ids(db, user): a Select of the entity_ids (as strings) of this type the
    # user may see, or None meaning "all". Lets list queries stay in SQL.
    visible_entity_ids: Optional[Callable[[Session, object], Optional[object]]] = None
    # search_scoped(db, user, q): typeahead that needs the user; preferred over `search`.
    search_scoped: Optional[Callable[[Session, object, str], list]] = None
    # audience(db, entity_id) -> Optional[dict]: who may receive LIVE events about flags on
    # this entity. None = every staff login; {"groups": [ids]} = members of those groups plus
    # admins. Stamped by the producer (service._audit) so the bus never touches the db.
    audience: Optional[Callable[[Session, str], Optional[dict]]] = None


_REGISTRY: dict[str, EntitySpec] = {}


def register_entity(entity_type: str, *, label, deep_link, can_flag,
                    context=None, contexts=None, descendants=None, state=None,
                    search=None, snapshot=None, must_exist=False,
                    can_raise=None, can_view=None, visible_entity_ids=None,
                    search_scoped=None, audience=None) -> None:
    _REGISTRY[entity_type] = EntitySpec(entity_type, label, deep_link, can_flag,
                                        context=context, contexts=contexts,
                                        descendants=descendants,
                                        state=state, search=search,
                                        snapshot=snapshot, must_exist=must_exist,
                                        can_raise=can_raise, can_view=can_view,
                                        visible_entity_ids=visible_entity_ids,
                                        search_scoped=search_scoped,
                                        audience=audience)


def is_registered(entity_type: str) -> bool:
    return entity_type in _REGISTRY


def get_entity_spec(entity_type: str) -> EntitySpec:
    return _REGISTRY[entity_type]  # raises KeyError if unknown


# --- entity-context resolution (Plan 4) ----------------------------------
def resolve_context(db: Session, entity_type: str, entity_id: str) -> Optional[dict]:
    """Resolve a flag's entity to a serialized context dict, or None.

    Stamps `entity_type`/`entity_id` onto whatever the registered closure
    returns. Returns None when the type is unregistered, has no `context`
    resolver, the row is gone, or the resolver fails — never raises into a
    request (a card without context is fine; a 500 is not).
    """
    spec = _REGISTRY.get(entity_type)
    if spec is None or spec.context is None:
        return None
    try:
        ctx = spec.context(db, str(entity_id))
    except Exception:  # noqa: BLE001 — context is best-effort decoration
        return None
    if ctx is None:
        return None
    return {"entity_type": entity_type, "entity_id": str(entity_id), **ctx}


def resolve_contexts(db: Session, entity_type: str, ids: list) -> dict:
    """Batch form of `resolve_context`: resolve many ids of ONE entity type in
    one shot. Returns `{entity_id: ctx}` for the ids that resolve; ids that
    don't resolve (unregistered type, no resolver, missing/deleted row) are
    simply absent — same None-semantics as `resolve_context`, just expressed as
    an omitted key. Each returned ctx is byte-identical to the per-id path:
    stamped with `entity_type`/`entity_id` around the closure's raw dict.

    Types that register a `contexts` batch closure use it (one `IN (...)` sweep
    instead of N round-trips); the rest fall back to a per-id `resolve_context`
    loop. A batch-closure error falls back to the per-id loop too — correctness
    over efficiency, and it still never raises into a request.
    """
    ids = [str(i) for i in ids]
    spec = _REGISTRY.get(entity_type)
    if spec is None or spec.context is None:
        return {}

    def _per_id() -> dict:
        out: dict = {}
        for eid in ids:
            ctx = resolve_context(db, entity_type, eid)
            if ctx is not None:
                out[eid] = ctx
        return out

    if spec.contexts is None:
        return _per_id()
    try:
        raw = spec.contexts(db, ids)
    except Exception:  # noqa: BLE001 — batch is best-effort; fall back per-id
        return _per_id()
    if raw is None:
        return _per_id()
    return {str(eid): {"entity_type": entity_type, "entity_id": str(eid), **ctx}
            for eid, ctx in raw.items() if ctx is not None}


def has_state_seam(entity_type: str) -> bool:
    """True when the entity type registered a `state` closure (→ watchable).
    Deliberately distinct from `resolve_state` returning None, which can mean
    'unresolvable right now'. Arm-time validation uses THIS."""
    spec = _REGISTRY.get(entity_type)
    return spec is not None and spec.state is not None


def resolve_snapshot(db: Session, entity_type: str, entity_id: str) -> Optional[dict]:
    """The entity's creation snapshot, or None (unregistered, no `snapshot` closure,
    row gone, or resolver error). Best-effort: a snapshot never blocks raising a flag."""
    spec = _REGISTRY.get(entity_type)
    if spec is None or spec.snapshot is None:
        return None
    try:
        return spec.snapshot(db, str(entity_id))
    except Exception:  # noqa: BLE001 - snapshot is best-effort
        return None


def resolve_state(db: Session, entity_type: str, entity_id: str) -> Optional[str]:
    """Current host state for an entity, or None (unregistered, no `state`
    closure, row gone, or resolver error). Best-effort — never raises into the
    poller (a transient None just means 'no match this tick')."""
    spec = _REGISTRY.get(entity_type)
    if spec is None or spec.state is None:
        return None
    try:
        return spec.state(db, str(entity_id))
    except Exception:  # noqa: BLE001 — state read is best-effort
        return None


def resolve_entity_search(db: Session, entity_type: str, q: str, user=None) -> list:
    """Typeahead hits for a registered entity type, as
    `[{"entity_id": str, "label": str}, …]`. A type with `search_scoped` is searched with
    the user (no user -> []); otherwise the legacy `search(db, q)` runs. Returns [] for an
    unregistered type, no resolver, or resolver error : never raises into a request."""
    spec = _REGISTRY.get(entity_type)
    if spec is None:
        return []
    try:
        if spec.search_scoped is not None:
            if user is None:
                return []
            rows = spec.search_scoped(db, user, str(q))
        elif spec.search is not None:
            rows = spec.search(db, str(q))
        else:
            return []
    except Exception:  # noqa: BLE001 : search is best-effort decoration
        return []
    return list(rows or [])


def can_view_entity(db: Session, user, entity_type: str, entity_id) -> bool:
    """Point visibility check. Types without `can_view` are visible to all staff. A raising
    closure hides the entity (fail closed), never shows it."""
    spec = _REGISTRY.get(entity_type)
    if spec is None or spec.can_view is None:
        return True
    try:
        return bool(spec.can_view(db, user, str(entity_id)))
    except Exception:  # noqa: BLE001
        return False


def is_view_scoped(entity_type) -> bool:
    """True when the registered type scopes visibility (has a can_view seam). Legacy types
    and unregistered names are unscoped: every staff login may see them."""
    spec = _REGISTRY.get(entity_type) if entity_type else None
    return spec is not None and spec.can_view is not None


def visibility_clause(db: Session, user):
    """SQL predicate over FlagFlag: the task's own level (flags.visibility.clause) AND, for
    every registered type that scopes visibility, (entity_type IS NULL) OR
    (entity_type != T) OR (entity_id IN <visible ids>). Types without the seam add
    nothing. A closure that raises hides that whole type (fail closed). Slice 2 adds this
    to every list query."""
    from sqlalchemy import and_, or_
    from flags import visibility  # lazy: visibility imports this module
    from flags.models import FlagFlag
    clauses = [visibility.clause(db, user)]
    for spec in list(_REGISTRY.values()):
        if spec.visible_entity_ids is None:
            continue
        not_this_type = or_(FlagFlag.entity_type.is_(None), FlagFlag.entity_type != spec.entity_type)
        try:
            sub = spec.visible_entity_ids(db, user)
        except Exception:  # noqa: BLE001
            clauses.append(not_this_type)
            continue
        if sub is None:
            continue
        clauses.append(or_(not_this_type, FlagFlag.entity_id.in_(sub)))
    return and_(*clauses)


def resolve_audience(db: Session, entity_type, entity_id) -> Optional[dict]:
    """Live-event audience for a flag on (entity_type, entity_id). None = everyone.
    Unset seam = everyone (legacy types). A raising closure fails closed: {"groups": []}
    (admins only)."""
    spec = _REGISTRY.get(entity_type) if entity_type else None
    if spec is None or spec.audience is None:
        return None
    try:
        return spec.audience(db, str(entity_id))
    except Exception:  # noqa: BLE001
        return {"groups": []}


def load_user(db: Session, user_id):
    """Default Mk1 provider: id -> User row or None. Same lazy host import as resolve_user;
    the core needs a user OBJECT to ask can_view about a target (assignee, watcher, mention)."""
    if db is None or user_id is None:
        return None
    from models import User
    return db.get(User, int(user_id))


_MEMBERSHIP_RESOLVER = None


def set_membership_resolver(fn) -> None:
    """Host hook: fn(db, user) -> (frozenset[group_id], is_admin). The SSE stream route
    calls resolve_membership on connect, then about once a minute."""
    global _MEMBERSHIP_RESOLVER
    _MEMBERSHIP_RESOLVER = fn


def resolve_membership(db: Session, user) -> tuple[frozenset, bool]:
    active = bool(getattr(user, "is_active", True))
    if _MEMBERSHIP_RESOLVER is None:
        return frozenset(), active and getattr(user, "role", None) == "admin"
    try:
        gids, adm = _MEMBERSHIP_RESOLVER(db, user)
        return frozenset(gids), bool(adm) and active
    except Exception:  # noqa: BLE001
        log.warning("flags.resolve_membership_failed user_id=%s",
                    getattr(user, "id", None), exc_info=True)
        return frozenset(), False


def resolve_descendants(db: Session, entity_type: str, entity_id: str) -> list:
    """Resolve the (entity_type, entity_id) pairs that roll up under this
    entity (a sample's vials). Returns [] when unregistered, no resolver, or on
    failure — never raises into a request."""
    spec = _REGISTRY.get(entity_type)
    if spec is None or spec.descendants is None:
        return []
    try:
        return list(spec.descendants(db, str(entity_id)) or [])
    except Exception:  # noqa: BLE001 — rollup is best-effort
        return []


# --- virtual item kinds (Phase 2 slice 7) --------------------------------
def resolve_virtual_kind(db: Session, entity_type: str, *, active_only: bool = True):
    """Return the active FlagItemKind row for `entity_type`, or None.
    `active_only=False` also finds a retired kind, for tasks that already sit on it.

    A "virtual kind" is a user-managed category (general_task, purchase_task, …)
    a flag anchors to WITHOUT a registered entity seam and WITHOUT a Mk1 row —
    `entity_id` is NULL. This is the one place the create-flag validation
    consults so a kind slug passes the `is_registered` gate; watches/entity-links
    stay `is_registered`-only, so arming a watch or linking a related item on a
    kind still 400s / returns [] (no deep-link/state/search affordances). Only
    ACTIVE kinds resolve — a deactivated kind can't take new flags. Kept here
    (not in the pure core) so the module still reaches host models only through a
    seam, mirroring resolve_user.

    A registered entity seam WINS the slug: 'order' is both a registered entity
    and a builtin item kind (flag_item_kinds seed), and resolving it as a kind
    made create_flag reject every entity-anchored order flag ("takes no
    entity_id"). A slug in both worlds is an entity here; the kind row remains
    only a picker category/chip."""
    if is_registered(entity_type):
        return None
    from sqlalchemy import select
    from models import FlagItemKind
    stmt = select(FlagItemKind).where(FlagItemKind.slug == entity_type)
    if active_only:
        stmt = stmt.where(FlagItemKind.is_active.is_(True))
    return db.execute(stmt).scalar_one_or_none()


# --- user provider -------------------------------------------------------
def resolve_user(db: Session, user_id: int) -> dict:
    """Default Mk1 provider: id -> {id, display, avatar}. Host-swappable."""
    from models import User
    u = db.get(User, user_id)
    if u is None:
        return {"id": user_id, "display": f"User {user_id}", "avatar": None}
    name = " ".join(x for x in [getattr(u, "first_name", None), getattr(u, "last_name", None)] if x)
    return {"id": u.id, "display": name or u.email, "avatar": None}


# --- event sink ----------------------------------------------------------
class InMemoryEventSink:
    """Default no-network sink. Plan 2 replaces with an SSE-backed sink."""
    def __init__(self) -> None:
        self.events: list[dict] = []

    def emit(self, event: dict) -> None:
        self.events.append(event)


EVENT_SINK: InMemoryEventSink = InMemoryEventSink()


def set_event_sink(sink) -> None:
    global EVENT_SINK
    EVENT_SINK = sink


# --- attachment storage seam (Plan 3) ------------------------------------
# The flags module never imports boto3 or host storage modules. The host wires
# an S3-backed adapter (see main.py) that satisfies this Protocol; the default
# is a local filesystem store so dev/test work with zero config.
class AttachmentNotFound(LookupError):
    """fetch() could not locate a key."""


class AttachmentStorageError(RuntimeError):
    """Any storage-layer failure (bad key, write/read error)."""


class AttachmentStorage(Protocol):
    def save(self, flag_id: str, data: bytes, filename: str) -> str: ...
    def fetch(self, key: str) -> bytes: ...
    def delete(self, key: str) -> None: ...


def _attach_ext(filename: str) -> str:
    ext = Path(filename or "").suffix.lower()
    return ext if ext in {".png", ".jpg", ".jpeg", ".gif", ".webp"} else ".bin"


class InMemoryAttachmentStorage:
    """No-disk store for tests/dev. Key = 'flag_id/uuid.ext'."""
    def __init__(self) -> None:
        self._blobs: dict[str, bytes] = {}

    def save(self, flag_id: str, data: bytes, filename: str) -> str:
        key = f"{flag_id}/{uuid.uuid4().hex}{_attach_ext(filename)}"
        self._blobs[key] = data
        return key

    def fetch(self, key: str) -> bytes:
        if key not in self._blobs:
            raise AttachmentNotFound(key)
        return self._blobs[key]

    def delete(self, key: str) -> None:
        self._blobs.pop(key, None)


class FilesystemAttachmentStorage:
    """Prod default. One file per attachment under {root}/{flag_id}/{uuid}.{ext}."""
    def __init__(self, root: str | None = None) -> None:
        self.root = Path(root or os.environ.get("MK1_FLAG_ATTACH_DIR", "/data/flag_attachments"))
        self.root.mkdir(parents=True, exist_ok=True)

    def save(self, flag_id: str, data: bytes, filename: str) -> str:
        rel = f"{flag_id}/{uuid.uuid4().hex}{_attach_ext(filename)}"
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
        return rel

    def fetch(self, key: str) -> bytes:
        p = self._safe(key)
        if not p.exists():
            raise AttachmentNotFound(key)
        return p.read_bytes()

    def delete(self, key: str) -> None:
        p = self._safe(key)
        if p.exists():
            p.unlink()

    def _safe(self, key: str) -> Path:
        if not key or key.startswith("/") or ".." in key.split("/"):
            raise AttachmentStorageError(f"unsafe key: {key!r}")
        resolved = (self.root / key).resolve()
        try:
            resolved.relative_to(self.root.resolve())
        except ValueError as e:
            raise AttachmentStorageError(f"key escapes root: {key!r}") from e
        return resolved


_ATTACHMENT_STORAGE: "AttachmentStorage | None" = None


def get_attachment_storage() -> "AttachmentStorage":
    global _ATTACHMENT_STORAGE
    if _ATTACHMENT_STORAGE is None:
        _ATTACHMENT_STORAGE = FilesystemAttachmentStorage()
    return _ATTACHMENT_STORAGE


def set_attachment_storage(storage: "AttachmentStorage") -> None:
    global _ATTACHMENT_STORAGE
    _ATTACHMENT_STORAGE = storage


def set_attachment_storage_for_tests(storage: "AttachmentStorage") -> None:
    set_attachment_storage(storage)


# --- Mk1 registrations ---------------------------------------------------
def _ilike_prefix(q: str) -> str:
    r"""An escaped `q%` ILIKE pattern for search-as-you-type. LIKE metacharacters
    are matched literally (escape char `\`), so typing `%`/`_` finds the literal
    rather than a wildcard. Prefix (not substring) — a typeahead over ids/titles
    anchors on the start. Mirrors service._like_pattern's escaping; kept local so
    seams does not depend on the higher service layer."""
    esc = str(q).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"{esc}%"


def register_mk1_entities() -> None:
    """Register the Phase-1 flaggable entity types. Called at startup.

    ALL Mk1-specific knowledge — the human label, the sample↔vial hierarchy,
    which analyses belong to a vial, and how each type deep-links — lives in
    these closures. `service.py`/`routes.py` stay entity-agnostic and reach this
    only via `resolve_context`/`resolve_descendants`.
    """
    def _load_sample(db, eid):
        """Load a LimsSample by pk OR by human sample_id. The frontend has the
        Sample ID string (P-0071); Task-1 tests + the deep-link carry the pk —
        accept both."""
        from models import LimsSample
        row = db.get(LimsSample, int(eid)) if str(eid).isdigit() else None
        if row is None:
            row = db.query(LimsSample).filter(LimsSample.sample_id == str(eid)).first()
        return row

    def _sample_label(db, eid):
        row = _load_sample(db, eid)
        return getattr(row, "sample_id", None) or f"Sample {eid}"

    def _sample_state(db, eid):
        row = _load_sample(db, eid)
        return getattr(row, "status", None)

    def _sub_sample_label(db, eid):
        from models import LimsSubSample
        row = db.get(LimsSubSample, int(eid)) if str(eid).isdigit() else None
        return getattr(row, "sample_id", None) or f"Sub Sample {eid}"

    def _sample_context(db, eid):
        row = _load_sample(db, eid)
        if row is None:
            return None
        return {
            "label": row.sample_id,
            "sample_id": row.sample_id,
            "analyses": [],  # parent-level analyses omitted this round (Plan 4)
            "lot": None,     # deferred — lives only in SENAITE
            "deep_link": {"kind": "sample", "id": row.sample_id},
        }

    def _sample_contexts(db, eids):
        """Batch of `_sample_context`. Mirrors `_load_sample`'s pk-then-human-id
        precedence over an `IN (...)` sweep, keyed by the INPUT id (a flag may
        anchor a sample by pk OR by its human Sample ID, e.g. P-0071)."""
        from sqlalchemy import or_
        from models import LimsSample
        eids = [str(e) for e in eids]
        numeric = [int(e) for e in eids if e.isdigit()]
        conds = [LimsSample.sample_id.in_(eids)]
        if numeric:
            conds.append(LimsSample.id.in_(numeric))
        rows = db.query(LimsSample).filter(or_(*conds)).all()
        by_pk = {r.id: r for r in rows}
        by_sid = {r.sample_id: r for r in rows}
        out = {}
        for e in eids:
            row = by_pk.get(int(e)) if e.isdigit() else None
            if row is None:
                row = by_sid.get(e)
            if row is None:
                continue
            out[e] = {
                "label": row.sample_id,
                "sample_id": row.sample_id,
                "analyses": [],
                "lot": None,
                "deep_link": {"kind": "sample", "id": row.sample_id},
            }
        return out

    def _sample_descendants(db, eid):
        from models import LimsSubSample
        row = _load_sample(db, eid)
        if row is None:
            return []
        vials = db.query(LimsSubSample).filter(
            LimsSubSample.parent_sample_pk == row.id
        ).all()
        return [("sub_sample", str(v.id)) for v in vials]

    def _sub_sample_context(db, eid):
        from models import LimsSubSample, LimsAnalysis
        vial = db.get(LimsSubSample, int(eid)) if str(eid).isdigit() else None
        if vial is None:
            return None
        parent = vial.parent_sample
        parent_sample_id = getattr(parent, "sample_id", None)
        # De-dupe analysis titles, order-stable (first occurrence wins).
        titles, seen = [], set()
        for (title,) in db.query(LimsAnalysis.title).filter(
            LimsAnalysis.lims_sub_sample_pk == vial.id
        ).order_by(LimsAnalysis.id).all():
            if title not in seen:
                seen.add(title)
                titles.append(title)
        # Vials are viewed inside the parent sample page; deep-link there with
        # the parent's human Sample ID (fixes the Plan-3 suppressed-arrow gap).
        deep_link = ({"kind": "sample", "id": parent_sample_id}
                     if parent_sample_id else {"kind": "none", "id": str(eid)})
        return {
            "label": vial.sample_id,
            "sample_id": parent_sample_id,
            "analyses": titles,
            "lot": None,
            "deep_link": deep_link,
        }

    def _sub_sample_contexts(db, eids):
        """Batch of `_sub_sample_context`: one sweep for the vials, one for their
        parents, one for their analyses — three queries for the whole set,
        replacing the per-vial (get + lazy parent + analyses) N+1. Non-digit ids
        never resolve (mirrors the per-id `int(eid)` gate → None)."""
        from models import LimsSubSample, LimsSample, LimsAnalysis
        eids = [str(e) for e in eids]
        numeric = [int(e) for e in eids if e.isdigit()]
        if not numeric:
            return {}
        vials = db.query(LimsSubSample).filter(LimsSubSample.id.in_(numeric)).all()
        by_id = {v.id: v for v in vials}
        parent_pks = {v.parent_sample_pk for v in vials
                      if v.parent_sample_pk is not None}
        parents = {}
        if parent_pks:
            parents = {p.id: p for p in db.query(LimsSample).filter(
                LimsSample.id.in_(parent_pks)).all()}
        # Analyses grouped per vial, ordered by id, de-duped title-wise
        # (first occurrence wins) — identical to the per-id closure.
        titles_by_vial: dict = {}
        if by_id:
            for sub_pk, title in db.query(
                    LimsAnalysis.lims_sub_sample_pk, LimsAnalysis.title).filter(
                    LimsAnalysis.lims_sub_sample_pk.in_(list(by_id))
                    ).order_by(LimsAnalysis.id).all():
                lst = titles_by_vial.setdefault(sub_pk, [])
                if title not in lst:
                    lst.append(title)
        out = {}
        for e in eids:
            if not e.isdigit():
                continue
            vial = by_id.get(int(e))
            if vial is None:
                continue
            parent = parents.get(vial.parent_sample_pk)
            parent_sample_id = getattr(parent, "sample_id", None)
            deep_link = ({"kind": "sample", "id": parent_sample_id}
                         if parent_sample_id else {"kind": "none", "id": str(e)})
            out[e] = {
                "label": vial.sample_id,
                "sample_id": parent_sample_id,
                "analyses": titles_by_vial.get(vial.id, []),
                "lot": None,
                "deep_link": deep_link,
            }
        return out

    def _worksheet_context(db, eid):
        return {
            "label": f"Worksheet {eid}",
            "sample_id": None,
            "analyses": [],
            "lot": None,
            "deep_link": {"kind": "worksheet", "id": str(eid)},
        }

    def _worksheet_contexts(db, eids):
        """Batch of `_worksheet_context`. The per-id resolver is already
        DB-free; batching just keeps the three registered types symmetric so the
        list route never falls back to a per-id loop for a real entity."""
        return {str(e): _worksheet_context(db, str(e)) for e in eids}

    def _order_label(db, eid):
        from models import LimsOrder
        row = (db.query(LimsOrder).filter_by(order_number=eid).first()
               if db is not None else None)
        return f"{eid} · {row.customer_name}" if row and row.customer_name else eid

    def _order_context(db, eid):
        from models import LimsOrder, LimsSample
        row = db.query(LimsOrder).filter_by(order_number=eid).first()
        sample_ids = [s.sample_id for s in
                      db.query(LimsSample).filter_by(client_order_number=eid)]
        if row is None and not sample_ids:
            return None
        return {"label": _order_label(db, eid),
                "customer_name": row.customer_name if row else None,
                "customer_email": row.customer_email if row else None,
                "sample_ids": sample_ids,
                "deep_link": {"kind": "order", "id": eid}}

    def _order_descendants(db, eid):
        from models import LimsSample
        return [("sample", s.sample_id) for s in
                db.query(LimsSample).filter_by(client_order_number=eid)]

    # --- typeahead search closures (link pickers) ------------------------
    # entity_id is per-type to match how each type's context/deep-link
    # resolves and how existing links dedup: sample → human sample_id,
    # sub_sample/worksheet → the pk their resolvers accept.
    def _sample_search(db, q):
        from models import LimsSample
        pattern = _ilike_prefix(q)
        rows = (db.query(LimsSample)
                .filter(LimsSample.sample_id.ilike(pattern, escape="\\"))
                .order_by(LimsSample.sample_id)
                .limit(10).all())
        return [{"entity_id": r.sample_id, "label": r.sample_id} for r in rows]

    def _sub_sample_search(db, q):
        from models import LimsSubSample
        pattern = _ilike_prefix(q)
        rows = (db.query(LimsSubSample)
                .filter(LimsSubSample.sample_id.ilike(pattern, escape="\\"))
                .order_by(LimsSubSample.sample_id)
                .limit(10).all())
        return [{"entity_id": str(r.id), "label": r.sample_id} for r in rows]

    def _worksheet_search(db, q):
        from sqlalchemy import or_
        from models import Worksheet
        cond = Worksheet.title.ilike(_ilike_prefix(q), escape="\\")
        if str(q).isdigit():
            cond = or_(cond, Worksheet.id == int(q))
        rows = (db.query(Worksheet).filter(cond)
                .order_by(Worksheet.id.desc())
                .limit(10).all())
        return [{"entity_id": str(r.id), "label": r.title or f"Worksheet {r.id}"}
                for r in rows]

    # Deep links reconciled against the real frontend useHashNavigation routes
    # (Plan 3 Task 7). Hash format is `#<section>/<subsection>?id=<id>`.
    register_entity("sample",
                    label=_sample_label,
                    deep_link=lambda eid: f"/#senaite/sample-details?id={eid}",
                    can_flag=lambda user, eid: True,
                    context=_sample_context,
                    contexts=_sample_contexts,
                    descendants=_sample_descendants,
                    state=_sample_state,
                    search=_sample_search)
    register_entity("sub_sample",
                    label=_sub_sample_label,
                    deep_link=lambda eid: f"/#senaite/sample-details?id={eid}",
                    can_flag=lambda user, eid: True,
                    context=_sub_sample_context,
                    contexts=_sub_sample_contexts,
                    search=_sub_sample_search)
    register_entity("worksheet",
                    label=lambda db, eid: f"Worksheet {eid}",
                    deep_link=lambda eid: f"/#hplc-analysis/worksheet-detail?id={eid}",
                    can_flag=lambda user, eid: True,
                    context=_worksheet_context,
                    contexts=_worksheet_contexts,
                    search=_worksheet_search)
    register_entity("order",
                    label=_order_label,
                    deep_link=lambda eid: "/#senaite/receive-sample",
                    can_flag=lambda user, eid: True,
                    context=_order_context,
                    descendants=_order_descendants)

    # --- controlled documents (2026-09-18) --------------------------------
    # entity_id is the document CODE ("SOP-0001"), never a revision row id: a
    # thread is about the document and has to survive the revision that answers
    # it. Everything below resolves the LATEST revision of that code.
    def _document_latest(db, code):
        from documents.models import Document
        if db is None or not code:
            return None
        return (db.query(Document)
                # EXACT match on purpose. Codes are always uppercase; accepting
                # "sop-0001" would store a thread under an id the UI never queries.
                .filter(Document.code == str(code).strip())
                .order_by(Document.revision.desc()).first())

    def _document_label(db, eid):
        doc = _document_latest(db, eid)
        return f"{doc.code} \u00b7 {doc.title}" if doc else str(eid)

    def _document_context(db, eid):
        doc = _document_latest(db, eid)
        if doc is None:
            return None
        return {"label": f"{doc.code} \u00b7 {doc.title}",
                "sample_id": None, "analyses": [], "lot": None,
                # the viewer route takes a revision row id; hand it the latest
                "deep_link": {"kind": "document", "id": str(doc.id)}}

    def _document_state(db, eid):
        doc = _document_latest(db, eid)
        return doc.status if doc else None

    def _document_snapshot(db, eid):
        doc = _document_latest(db, eid)
        return {"revision": doc.revision, "status": doc.status} if doc else None

    def _document_search(db, q):
        from sqlalchemy import or_
        from documents.models import Document
        rows = (db.query(Document)
                .filter(or_(Document.code.ilike(_ilike_prefix(q), escape="\\"),
                            Document.title.ilike("%" + _ilike_prefix(q), escape="\\")))
                .order_by(Document.code, Document.revision.desc())
                .limit(60).all())
        out, seen = [], set()
        for r in rows:  # newest revision of each code wins
            if r.code in seen:
                continue
            seen.add(r.code)
            out.append({"entity_id": r.code, "label": f"{r.code} \u00b7 {r.title}"})
            if len(out) == 10:
                break
        return out

    from documents.flag_entity import audience as _document_audience
    from documents.flag_entity import can_raise as _document_can_raise
    from documents.flag_entity import can_view as _document_can_view
    from documents.flag_entity import search_scoped as _document_search_scoped
    from documents.flag_entity import visible_ids as _document_visible_ids
    register_entity("document",
                    label=_document_label,
                    deep_link=lambda eid: "/#reports/documents",
                    can_flag=lambda user, eid: True,   # never consulted: can_raise wins
                    can_raise=_document_can_raise,
                    can_view=_document_can_view,
                    visible_entity_ids=_document_visible_ids,
                    context=_document_context,
                    state=_document_state,
                    search=_document_search,
                    search_scoped=_document_search_scoped,
                    snapshot=_document_snapshot,
                    audience=_document_audience,
                    must_exist=True)

    # --- planning boards (2026-09-26): closures live in boards.flag_entity -----------
    from boards.flag_entity import register_board, register_board_node
    register_board_node()
    register_board()

    # --- Support tickets + CRM items (2026-10-12): closures live in each integration --------
    from support_plain.flag_entity import register_support_ticket
    register_support_ticket()
    from crm_close.flag_entity import register_crm_item
    register_crm_item()

    from groups.access import is_admin, user_group_ids
    set_membership_resolver(lambda db, user: (user_group_ids(db, user), is_admin(user)))
