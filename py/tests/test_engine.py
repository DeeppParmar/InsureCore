from datetime import date, datetime, timezone
from decimal import Decimal
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert "v1.1" in body["rule_versions"]


def test_premium_decimal_precision_and_rule_versions():
    payload = {
        "product_code": "AUTO-COMP",
        "base_annual_rate": "450.00",
        "coverage_amount": "100000.00",
        "deductible_amount": "1000.00",
        "risk_tier": "standard",
        "term_months": 6,
        "rule_version": "v1.1",
    }
    r1 = client.post("/calculate-premium", json=payload)
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["rule_version"] == "v1.1"
    assert "." in b1["total_premium"] and len(b1["total_premium"].split(".")[1]) == 2
    assert b1["requires_underwriting"] is False

    # Same inputs produce identical deterministic hash
    r2 = client.post("/calculate-premium", json=payload)
    assert r2.json()["input_hash"] == b1["input_hash"]

    # High risk + high coverage triggers underwriting
    high_payload = {**payload, "risk_tier": "high", "coverage_amount": "300000.00"}
    r3 = client.post("/calculate-premium", json=high_payload)
    assert r3.status_code == 200
    assert r3.json()["requires_underwriting"] is True


def test_premium_invalid_deductible_rejected():
    res = client.post(
        "/calculate-premium",
        json={
            "product_code": "AUTO-COMP",
            "base_annual_rate": "450.00",
            "coverage_amount": "50000.00",
            "deductible_amount": "50000.00",
            "risk_tier": "low",
            "term_months": 12,
            "rule_version": "v1.1",
        },
    )
    assert res.status_code == 422


def test_eligibility_boundaries_and_exclusions():
    base = {
        "policy_status": "active",
        "effective_date": "2026-01-01",
        "expiry_date": "2026-12-31",
        "incident_date": "2026-05-10",
        "claim_type": "collision",
        "claimed_amount": "15000.00",
        "coverage_limit": "50000.00",
        "deductible_amount": "1000.00",
        "covered_perils": ["collision", "theft"],
        "exclusions": ["racing", "flood"],
        "rule_version": "v1.1",
    }
    ok = client.post("/check-eligibility", json=base)
    assert ok.status_code == 200
    assert ok.json()["eligible"] is True
    assert ok.json()["payable_cap"] == "14000.00"

    # Excluded peril
    excl = client.post("/check-eligibility", json={**base, "claim_type": "racing"})
    assert excl.status_code == 200
    assert excl.json()["eligible"] is False

    # Incident after expiry
    expired_incident = client.post("/check-eligibility", json={**base, "incident_date": "2027-01-02"})
    assert expired_incident.status_code == 200
    assert expired_incident.json()["eligible"] is False

    # Claim below deductible
    small = client.post("/check-eligibility", json={**base, "claimed_amount": "800.00"})
    assert small.status_code == 200
    assert small.json()["eligible"] is False
    assert small.json()["payable_cap"] == "0.00"


def test_claims_analytics_advisory_and_anomalies():
    now = datetime.now(timezone.utc).isoformat()
    payload = {
        "total_earned_premium": "10000.00",
        "claims": [
            {
                "claim_number": "CLM-1",
                "policy_number": "POL-1",
                "policyholder_id": "u1",
                "product_code": "AUTO-COMP",
                "status": "settled",
                "claimed_amount": "46000.00",
                "approved_amount": "45000.00",
                "coverage_limit": "50000.00",
                "policy_effective_date": "2026-01-01",
                "incident_date": "2026-01-02",
                "created_at": "2026-01-02T10:00:00Z",
                "settled_at": "2026-01-03T10:00:00Z",
            },
            {
                "claim_number": "CLM-2",
                "policy_number": "POL-1",
                "policyholder_id": "u1",
                "product_code": "AUTO-COMP",
                "status": "under_review",
                "claimed_amount": "5000.00",
                "approved_amount": None,
                "coverage_limit": "50000.00",
                "policy_effective_date": "2026-01-01",
                "incident_date": "2026-01-15",
                "created_at": now,
                "settled_at": None,
            },
        ],
    }
    res = client.post("/analytics/claims-summary", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["advisory_only"] is True
    assert body["total_claims"] == 2
    indicators = {a["indicator"] for a in body["anomalies"]}
    assert "early_inception_claim" in indicators
    assert "near_limit_claim" in indicators
    assert "repeat_policy_claim_30d" in indicators
