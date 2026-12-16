"""What a website order came to, for the sample page.

The order upsert (POST /s2s/orders/upsert) stores the order's totals on
lims_orders.wp_totals and each sample's share on lims_samples. This shapes
them for the two sample-page reads. Display only: nothing in the lab
workflow reads money.
"""
from typing import Optional

from sqlalchemy.orm import Session

from models import LimsOrder, LimsSample


def order_money_payload(db: Session, row: Optional[LimsSample]) -> dict:
    """wc_subtotal / wc_charged_total for the sample and order_totals for its
    order. Every value is None for a sample with no registry row or an order
    placed before the amounts were sent. 0.0 is a real amount (a free order)."""
    out: dict = {"wc_subtotal": None, "wc_charged_total": None, "order_totals": None}
    if row is None:
        return out
    if row.wc_subtotal is not None:
        out["wc_subtotal"] = float(row.wc_subtotal)
    if row.wc_charged_total is not None:
        out["wc_charged_total"] = float(row.wc_charged_total)
    if row.client_order_number:
        totals = (db.query(LimsOrder.wp_totals)
                  .filter(LimsOrder.order_number == row.client_order_number).first())
        if totals is not None and isinstance(totals[0], dict):
            out["order_totals"] = totals[0]
    return out
