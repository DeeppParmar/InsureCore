import time
from decimal import Decimal
from app.engine import PremiumRequest, calculate_premium

def run_benchmark(iterations: int = 1000) -> None:
    req = PremiumRequest(
        product_code="AUTO-COMP",
        base_annual_rate=Decimal("450.00"),
        coverage_amount=Decimal("125000.00"),
        deductible_amount=Decimal("1000.00"),
        risk_tier="standard",
        term_months=12,
        rule_version="v1.1",
    )
    start = time.perf_counter()
    last = None
    for _ in range(iterations):
        last = calculate_premium(req)
    elapsed_ms = (time.perf_counter() - start) * 1000.0
    print(f"Iterations: {iterations}")
    print(f"Total time: {elapsed_ms:.2f} ms")
    print(f"Avg per calc: {elapsed_ms / iterations:.4f} ms")
    print(f"Sample premium: {last['total_premium']} (rule {last['rule_version']})")

if __name__ == "__main__":
    run_benchmark(1000)
