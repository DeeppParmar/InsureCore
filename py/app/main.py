from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import FastAPI

from .analytics import AnalyticsSummaryRequest, compute_claims_analytics
from .engine import EligibilityRequest, PremiumRequest, RULE_VERSIONS, calculate_premium, check_eligibility

app = FastAPI(
    title="InsureCore Python Pricing & Analytics Service",
    version="1.0.0",
    description="Decimal-exact premium rating, policy eligibility checks, and advisory claims analytics.",
)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "insurecore-py",
        "rule_versions": sorted(RULE_VERSIONS.keys()),
    }


@app.post("/calculate-premium")
def api_calculate_premium(req: PremiumRequest) -> dict[str, Any]:
    return calculate_premium(req)


@app.post("/check-eligibility")
def api_check_eligibility(req: EligibilityRequest) -> dict[str, Any]:
    return check_eligibility(req)


@app.post("/analytics/claims-summary")
def api_claims_summary(req: AnalyticsSummaryRequest) -> dict[str, Any]:
    return compute_claims_analytics(req)


@app.get("/sample-io")
def api_sample_io() -> dict[str, Any]:
    sample_path = Path(__file__).resolve().parents[1] / "sample_io.json"
    if sample_path.exists():
        return json.loads(sample_path.read_text(encoding="utf-8"))
    return {"note": "sample_io.json not found"}
