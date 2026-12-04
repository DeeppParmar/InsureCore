from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime
from decimal import Decimal
from statistics import median
from typing import Any

from pydantic import BaseModel, Field

from .engine import q2


class ClaimRecord(BaseModel):
    claim_number: str
    policy_number: str
    policyholder_id: str
    product_code: str
    status: str
    claimed_amount: Decimal = Field(ge=Decimal("0"))
    approved_amount: Decimal | None = None
    coverage_limit: Decimal = Field(gt=Decimal("0"))
    policy_effective_date: date
    incident_date: date
    created_at: datetime
    settled_at: datetime | None = None


class AnalyticsSummaryRequest(BaseModel):
    claims: list[ClaimRecord] = Field(default_factory=list)
    total_earned_premium: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))


def compute_claims_analytics(req: AnalyticsSummaryRequest) -> dict[str, Any]:
    volumes_by_status: Counter[str] = Counter()
    volumes_by_product: Counter[str] = Counter()
    total_claimed = Decimal("0.00")
    total_approved = Decimal("0.00")
    processing_hours: list[float] = []
    anomalies: list[dict[str, Any]] = []
    policy_dates: dict[str, list[date]] = defaultdict(list)

    for c in req.claims:
        volumes_by_status[c.status] += 1
        volumes_by_product[c.product_code] += 1
        total_claimed += c.claimed_amount
        if c.approved_amount is not None and c.status in ("approved", "settled"):
            total_approved += c.approved_amount

        if c.settled_at is not None:
            delta_h = max(0.0, (c.settled_at - c.created_at).total_seconds() / 3600.0)
            processing_hours.append(round(delta_h, 2))

        days_since_inception = (c.incident_date - c.policy_effective_date).days
        if 0 <= days_since_inception <= 2:
            anomalies.append(
                {
                    "claim_number": c.claim_number,
                    "indicator": "early_inception_claim",
                    "severity": "high",
                    "detail": f"Incident occurred {days_since_inception} day(s) after policy inception",
                }
            )

        if c.claimed_amount >= c.coverage_limit * Decimal("0.90"):
            anomalies.append(
                {
                    "claim_number": c.claim_number,
                    "indicator": "near_limit_claim",
                    "severity": "medium",
                    "detail": f"Claimed ${q2(c.claimed_amount)} is >= 90% of coverage limit ${q2(c.coverage_limit)}",
                }
            )

        if c.status not in ("rejected", "closed"):
            policy_dates[c.policy_number].append(c.incident_date)

    for policy_num, dates in policy_dates.items():
        if len(dates) >= 2:
            dates_sorted = sorted(dates)
            for i in range(1, len(dates_sorted)):
                if (dates_sorted[i] - dates_sorted[i - 1]).days <= 30:
                    anomalies.append(
                        {
                            "claim_number": policy_num,
                            "indicator": "repeat_policy_claim_30d",
                            "severity": "medium",
                            "detail": f"Multiple active claims on policy {policy_num} within 30 days",
                        }
                    )
                    break

    avg_hours = round(sum(processing_hours) / len(processing_hours), 2) if processing_hours else 0.0
    med_hours = round(float(median(processing_hours)), 2) if processing_hours else 0.0

    loss_ratio = Decimal("0.00")
    if req.total_earned_premium > Decimal("0"):
        loss_ratio = q2((total_approved / req.total_earned_premium) * Decimal("100"))

    return {
        "advisory_only": True,
        "disclaimer": "Synthetic claims analytics for operational review only; does not automatically make underwriting or payout decisions.",
        "total_claims": len(req.claims),
        "volumes_by_status": dict(volumes_by_status),
        "volumes_by_product": dict(volumes_by_product),
        "total_claimed_amount": str(q2(total_claimed)),
        "total_approved_amount": str(q2(total_approved)),
        "loss_ratio_pct": str(loss_ratio),
        "avg_processing_hours": avg_hours,
        "median_processing_hours": med_hours,
        "anomaly_count": len(anomalies),
        "anomalies": anomalies,
    }
