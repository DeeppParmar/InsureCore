from __future__ import annotations

import hashlib
import json
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from pydantic import BaseModel, Field, field_validator

TWO_PLACES = Decimal("0.01")


def q2(value: Decimal) -> Decimal:
    return value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


RULE_VERSIONS: dict[str, dict[str, Any]] = {
    "v1.0": {
        "risk_multipliers": {
            "low": Decimal("0.85"),
            "standard": Decimal("1.00"),
            "elevated": Decimal("1.35"),
            "high": Decimal("1.75"),
        },
        "coverage_rate_per_1000": Decimal("3.20"),
        "deductible_credit_rate": Decimal("0.15"),
        "deductible_credit_cap": Decimal("0.25"),
        "underwriting_threshold": Decimal("250000.00"),
    },
    "v1.1": {
        "risk_multipliers": {
            "low": Decimal("0.88"),
            "standard": Decimal("1.00"),
            "elevated": Decimal("1.30"),
            "high": Decimal("1.65"),
        },
        "coverage_rate_per_1000": Decimal("3.45"),
        "deductible_credit_rate": Decimal("0.12"),
        "deductible_credit_cap": Decimal("0.20"),
        "underwriting_threshold": Decimal("200000.00"),
    },
}


class PremiumRequest(BaseModel):
    product_code: str = Field(min_length=2, max_length=32)
    base_annual_rate: Decimal = Field(gt=Decimal("0"))
    coverage_amount: Decimal = Field(gt=Decimal("0"))
    deductible_amount: Decimal = Field(ge=Decimal("0"))
    risk_tier: str = Field(pattern="^(low|standard|elevated|high)$")
    term_months: int = Field(ge=1, le=36)
    rule_version: str = Field(default="v1.1")

    @field_validator("rule_version")
    @classmethod
    def validate_rule_version(cls, v: str) -> str:
        if v not in RULE_VERSIONS:
            raise ValueError(f"Unsupported rule_version '{v}'. Available: {', '.join(sorted(RULE_VERSIONS))}")
        return v

    @field_validator("deductible_amount")
    @classmethod
    def validate_deductible(cls, v: Decimal, info: Any) -> Decimal:
        cov = info.data.get("coverage_amount")
        if cov is not None and v >= cov:
            raise ValueError("deductible_amount must be strictly less than coverage_amount")
        return v


class EligibilityRequest(BaseModel):
    policy_status: str
    effective_date: date
    expiry_date: date
    incident_date: date
    claim_type: str = Field(min_length=2, max_length=64)
    claimed_amount: Decimal = Field(gt=Decimal("0"))
    coverage_limit: Decimal = Field(gt=Decimal("0"))
    deductible_amount: Decimal = Field(ge=Decimal("0"))
    covered_perils: list[str] = Field(default_factory=list)
    exclusions: list[str] = Field(default_factory=list)
    rule_version: str = Field(default="v1.1")

    @field_validator("rule_version")
    @classmethod
    def validate_rule_version(cls, v: str) -> str:
        if v not in RULE_VERSIONS:
            raise ValueError(f"Unsupported rule_version '{v}'")
        return v


def calculate_premium(req: PremiumRequest) -> dict[str, Any]:
    rules = RULE_VERSIONS[req.rule_version]
    risk_mult: Decimal = rules["risk_multipliers"][req.risk_tier]
    coverage_component = q2((req.coverage_amount / Decimal("1000")) * rules["coverage_rate_per_1000"])
    gross_annual = q2((req.base_annual_rate + coverage_component) * risk_mult)

    deductible_ratio = req.deductible_amount / req.coverage_amount
    credit_factor = min(rules["deductible_credit_cap"], deductible_ratio * rules["deductible_credit_rate"] * Decimal("10"))
    deductible_discount = q2(gross_annual * credit_factor)

    net_annual = q2(max(Decimal("50.00"), gross_annual - deductible_discount))
    term_factor = Decimal(req.term_months) / Decimal("12")
    total_premium = q2(net_annual * term_factor)

    requires_underwriting = (
        req.risk_tier == "high"
        or req.coverage_amount > rules["underwriting_threshold"]
        or (req.risk_tier == "elevated" and req.coverage_amount > Decimal("150000.00"))
    )

    canonical = json.dumps(
        {
            "product_code": req.product_code,
            "base_annual_rate": str(q2(req.base_annual_rate)),
            "coverage_amount": str(q2(req.coverage_amount)),
            "deductible_amount": str(q2(req.deductible_amount)),
            "risk_tier": req.risk_tier,
            "term_months": req.term_months,
            "rule_version": req.rule_version,
        },
        sort_keys=True,
    )
    input_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    return {
        "rule_version": req.rule_version,
        "input_hash": input_hash,
        "requires_underwriting": requires_underwriting,
        "total_premium": str(total_premium),
        "annual_premium": str(net_annual),
        "breakdown": {
            "base_annual_rate": str(q2(req.base_annual_rate)),
            "coverage_component": str(coverage_component),
            "risk_multiplier": str(risk_mult),
            "gross_annual": str(gross_annual),
            "deductible_discount": str(deductible_discount),
            "term_months": req.term_months,
        },
    }


def check_eligibility(req: EligibilityRequest) -> dict[str, Any]:
    reasons: list[str] = []

    if req.policy_status not in ("active", "endorsed"):
        reasons.append(f"Policy status '{req.policy_status}' is not active for claims")

    if req.incident_date < req.effective_date or req.incident_date > req.expiry_date:
        reasons.append(
            f"Incident date {req.incident_date.isoformat()} falls outside policy period "
            f"[{req.effective_date.isoformat()} .. {req.expiry_date.isoformat()}]"
        )

    normalized_type = req.claim_type.strip().lower()
    exclusions_lower = {item.strip().lower() for item in req.exclusions}
    perils_lower = {item.strip().lower() for item in req.covered_perils}

    if normalized_type in exclusions_lower:
        reasons.append(f"Claim peril '{req.claim_type}' is explicitly excluded by policy schedule")

    if perils_lower and normalized_type not in perils_lower:
        reasons.append(f"Claim peril '{req.claim_type}' is not listed under covered perils")

    capped = min(req.claimed_amount, req.coverage_limit)
    payable_cap = q2(max(Decimal("0.00"), capped - req.deductible_amount))

    if payable_cap <= Decimal("0.00"):
        reasons.append("Claimed amount does not exceed policy deductible")

    eligible = len(reasons) == 0
    return {
        "eligible": eligible,
        "rule_version": req.rule_version,
        "payable_cap": str(payable_cap),
        "coverage_limit": str(q2(req.coverage_limit)),
        "deductible_amount": str(q2(req.deductible_amount)),
        "reasons": reasons if reasons else ["Policy active, dates verified, peril covered, within coverage limit"],
    }
