"""Block Kit DM payloads for flag events. Pure — no I/O."""
from __future__ import annotations

from typing import Optional
from urllib.parse import quote

_ENTITY_LABEL = {"sample": "Sample", "sub_sample": "Vial", "worksheet": "Worksheet",
                 "order": "Order"}
_STATUS_LABEL = {"open": "Open", "in_progress": "In progress", "blocked": "Blocked",
                 "review": "Review", "resolved": "Resolved", "closed": "Closed"}

_ACTION = {
    "assigned": "{actor} assigned you a flag",
    "mentioned": "{actor} mentioned you in a flag comment",
    "raised_activity": "{actor} {verb} a flag you raised",
    "watching_activity": "{actor} {verb} a flag you're watching",
    "status_changes": "{actor} changed the status of your flag",
}

_EXCERPT_MAX = 140


def _esc(s: object) -> str:
    """Escape Slack mrkdwn control chars in user-supplied text so a crafted
    flag title / comment / name can't inject a spoofed link or formatting.
    Order matters: & first. URLs (the link target) are NOT escaped."""
    return (str(s).replace("&", "&amp;")
            .replace("<", "&lt;").replace(">", "&gt;"))


def _entity_label(flag: dict) -> str:
    kind = _ENTITY_LABEL.get(flag.get("entity_type"), flag.get("entity_type", ""))
    return f"{kind} {flag.get('entity_id', '')}".strip()


def link_hash_for(deep_link: Optional[dict], flag_id: int) -> str:
    """Hash fragment for the DM's tap-through URL: land on the flagged
    entity's page AND open the flag thread (`?flag=` composes with any
    route). Unresolvable entity → Tasks page fallback, thread still opens."""
    kind = (deep_link or {}).get("kind")
    eid = quote(str((deep_link or {}).get("id", "")), safe="")
    if kind == "sample" and eid:
        return f"#senaite/sample-details?id={eid}&flag={flag_id}"
    if kind == "worksheet" and eid:
        return f"#hplc-analysis/worksheet-detail?id={eid}&flag={flag_id}"
    if kind == "order" and eid:
        return f"#senaite/receive-sample?id={eid}&flag={flag_id}"
    return f"#tasks/overview?flag={flag_id}"


def build_message(event: dict, category: str, actor_label: str,
                  base_url: str,
                  link_hash: Optional[str] = None,
                  *, interactive: bool = False) -> tuple[str, list[dict]]:
    flag = event.get("flag") or {}
    verb = "commented on" if event.get("event_type") == "commented" else "updated"
    # Escape user-supplied text (actor name, title, entity id/type, excerpt)
    # before mrkdwn interpolation — the link target stays raw so its query `&`
    # survives.
    action = _ACTION.get(category, "{actor} updated a flag").format(
        actor=_esc(actor_label), verb=verb)
    if event.get("event_type") == "status_changed" and event.get("to_value"):
        action += f" → {_esc(_STATUS_LABEL.get(event['to_value'], event['to_value']))}"
    title = _esc(flag.get("title", ""))
    status = _STATUS_LABEL.get(flag.get("status"), flag.get("status", ""))
    context = _esc(f"{_entity_label(flag)} · {str(flag.get('type', '')).replace('_', ' ').title()} · {status}")
    link = f"{base_url.rstrip('/')}/{link_hash or link_hash_for(None, flag.get('id'))}"

    text = f"{action}: {title}"
    blocks: list[dict] = [
        {"type": "section",
         "text": {"type": "mrkdwn", "text": f"*{action}*\n<{link}|{title}>"}},
        {"type": "context",
         "elements": [{"type": "mrkdwn", "text": context}]},
    ]
    excerpt = (event.get("details") or {}).get("body_excerpt")
    if excerpt:
        blocks.insert(1, {"type": "section",
                          "text": {"type": "mrkdwn",
                                   "text": f"> {_esc(excerpt[:_EXCERPT_MAX])}"}})
    ask = flag.get("needs_from_you")
    if event.get("to_value") == "review" and ask:
        # Own section: an escaped 500 char ask plus the title could pass
        # Slack's 3000 char section limit.
        blocks.insert(1, {"type": "section",
                          "text": {"type": "mrkdwn", "text": f"Needs from you: {_esc(ask)}"}})
    if interactive:
        # Emitted ONLY when the interactions endpoint is live (signing secret
        # present). All three buttons show on every DM; the endpoint enforces
        # permission on click (declines with a confirmation line).
        fid = flag.get("id")
        blocks.append({
            "type": "actions",
            "block_id": f"flag_{fid}",
            "elements": [
                {"type": "button", "action_id": "flag_assign_me",
                 "text": {"type": "plain_text", "text": "Assign to me"},
                 "value": str(fid)},
                {"type": "button", "action_id": "flag_mark_read",
                 "text": {"type": "plain_text", "text": "Mark read"},
                 "value": str(fid)},
                {"type": "button", "action_id": "flag_resolve", "style": "primary",
                 "text": {"type": "plain_text", "text": "Resolve"},
                 "value": str(fid)},
            ],
        })
    return text, blocks
