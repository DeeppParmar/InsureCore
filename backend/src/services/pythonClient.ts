import { env } from '../config/env.js';
import { sha256Hex } from '../utils/crypto.js';

export interface PremiumCalcInput {
  product_code: string;
  base_annual_rate: string;
  coverage_amount: string;
  deductible_amount: string;
  risk_tier: 'low' | 'standard' | 'elevated' | 'high';
  term_months: number;
  rule_version: string;
}

export interface PremiumCalcResult {
  rule_version: string;
  input_hash: string;
  requires_underwriting: boolean;
  total_premium: string;
  annual_premium: string;
  breakdown: Record<string, unknown>;
  engine_source: 'python-fastapi' | 'ts-fallback';
}

export interface EligibilityInput {
  policy_status: string;
  effective_date: string;
  expiry_date: string;
  incident_date: string;
  claim_type: string;
  claimed_amount: string;
  coverage_limit: string;
  deductible_amount: string;
  covered_perils: string[];
  exclusions: string[];
  rule_version: string;
}

export interface EligibilityResult {
  eligible: boolean;
  rule_version: string;
  payable_cap: string;
  coverage_limit: string;
  deductible_amount: string;
  reasons: string[];
  engine_source: 'python-fastapi' | 'ts-fallback';
}

async function postPython<T>(path: string, body: unknown): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${env.pyServiceUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function toCents(val: string | number): number {
  return Math.round(Number(val) * 100);
}

function centsToStr(cents: number): string {
  return (Math.max(0, Math.round(cents)) / 100).toFixed(2);
}

const FALLBACK_RULES: Record<
  string,
  { mult: Record<string, number>; covRate: number; dedRate: number; dedCap: number; uwThreshold: number }
> = {
  'v1.0': {
    mult: { low: 0.85, standard: 1.0, elevated: 1.35, high: 1.75 },
    covRate: 3.2,
    dedRate: 0.15,
    dedCap: 0.25,
    uwThreshold: 250000,
  },
  'v1.1': {
    mult: { low: 0.88, standard: 1.0, elevated: 1.3, high: 1.65 },
    covRate: 3.45,
    dedRate: 0.12,
    dedCap: 0.2,
    uwThreshold: 200000,
  },
};

export async function callPremiumEngine(input: PremiumCalcInput): Promise<PremiumCalcResult> {
  const py = await postPython<Omit<PremiumCalcResult, 'engine_source'>>('/calculate-premium', input);
  if (py) return { ...py, engine_source: 'python-fastapi' };

  const rule = FALLBACK_RULES[input.rule_version] ?? FALLBACK_RULES['v1.1'];
  const base = Number(input.base_annual_rate);
  const cov = Number(input.coverage_amount);
  const ded = Number(input.deductible_amount);
  const riskMult = rule.mult[input.risk_tier] ?? 1.0;

  const coverageComponent = Math.round((cov / 1000) * rule.covRate * 100) / 100;
  const grossAnnual = Math.round((base + coverageComponent) * riskMult * 100) / 100;
  const creditFactor = Math.min(rule.dedCap, (ded / cov) * rule.dedRate * 10);
  const deductibleDiscount = Math.round(grossAnnual * creditFactor * 100) / 100;
  const netAnnual = Math.max(50, Math.round((grossAnnual - deductibleDiscount) * 100) / 100);
  const totalPremium = Math.round(netAnnual * (input.term_months / 12) * 100) / 100;
  const requiresUnderwriting =
    input.risk_tier === 'high' ||
    cov > rule.uwThreshold ||
    (input.risk_tier === 'elevated' && cov > 150000);

  return {
    rule_version: input.rule_version,
    input_hash: sha256Hex(JSON.stringify(input)),
    requires_underwriting: requiresUnderwriting,
    total_premium: totalPremium.toFixed(2),
    annual_premium: netAnnual.toFixed(2),
    breakdown: {
      base_annual_rate: base.toFixed(2),
      coverage_component: coverageComponent.toFixed(2),
      risk_multiplier: riskMult.toFixed(2),
      gross_annual: grossAnnual.toFixed(2),
      deductible_discount: deductibleDiscount.toFixed(2),
      term_months: input.term_months,
    },
    engine_source: 'ts-fallback',
  };
}

export async function callEligibilityEngine(input: EligibilityInput): Promise<EligibilityResult> {
  const py = await postPython<Omit<EligibilityResult, 'engine_source'>>('/check-eligibility', input);
  if (py) return { ...py, engine_source: 'python-fastapi' };

  const reasons: string[] = [];
  if (!['active', 'endorsed'].includes(input.policy_status)) {
    reasons.push(`Policy status '${input.policy_status}' is not active for claims`);
  }
  if (input.incident_date < input.effective_date || input.incident_date > input.expiry_date) {
    reasons.push(`Incident date ${input.incident_date} falls outside policy period [${input.effective_date} .. ${input.expiry_date}]`);
  }
  const typeLower = input.claim_type.trim().toLowerCase();
  const exclusions = new Set(input.exclusions.map((e) => e.trim().toLowerCase()));
  const perils = new Set(input.covered_perils.map((p) => p.trim().toLowerCase()));
  if (exclusions.has(typeLower)) {
    reasons.push(`Claim peril '${input.claim_type}' is explicitly excluded by policy schedule`);
  }
  if (perils.size > 0 && !perils.has(typeLower)) {
    reasons.push(`Claim peril '${input.claim_type}' is not listed under covered perils`);
  }

  const claimedCents = toCents(input.claimed_amount);
  const limitCents = toCents(input.coverage_limit);
  const dedCents = toCents(input.deductible_amount);
  const payableCents = Math.max(0, Math.min(claimedCents, limitCents) - dedCents);

  if (payableCents <= 0) {
    reasons.push('Claimed amount does not exceed policy deductible');
  }

  return {
    eligible: reasons.length === 0,
    rule_version: input.rule_version,
    payable_cap: centsToStr(payableCents),
    coverage_limit: centsToStr(limitCents),
    deductible_amount: centsToStr(dedCents),
    reasons: reasons.length > 0 ? reasons : ['Policy active, dates verified, peril covered, within coverage limit'],
    engine_source: 'ts-fallback',
  };
}

export async function callClaimsAnalyticsEngine(payload: {
  claims: Array<Record<string, unknown>>;
  total_earned_premium: string;
}): Promise<Record<string, unknown>> {
  const py = await postPython<Record<string, unknown>>('/analytics/claims-summary', payload);
  if (py) return { ...py, engine_source: 'python-fastapi' };

  const byStatus: Record<string, number> = {};
  const byProduct: Record<string, number> = {};
  let totalClaimed = 0;
  let totalApproved = 0;
  const anomalies: Array<Record<string, unknown>> = [];

  for (const c of payload.claims) {
    const st = String(c.status ?? 'unknown');
    const prod = String(c.product_code ?? 'UNKNOWN');
    byStatus[st] = (byStatus[st] ?? 0) + 1;
    byProduct[prod] = (byProduct[prod] ?? 0) + 1;
    const claimed = Number(c.claimed_amount ?? 0);
    const limit = Number(c.coverage_limit ?? 1);
    totalClaimed += claimed;
    if (c.approved_amount != null && (st === 'approved' || st === 'settled')) {
      totalApproved += Number(c.approved_amount);
    }
    const effMs = Date.parse(String(c.policy_effective_date));
    const incMs = Date.parse(String(c.incident_date));
    if (Number.isFinite(effMs) && Number.isFinite(incMs)) {
      const days = Math.floor((incMs - effMs) / 86400000);
      if (days >= 0 && days <= 2) {
        anomalies.push({
          claim_number: c.claim_number,
          indicator: 'early_inception_claim',
          severity: 'high',
          detail: `Incident occurred ${days} day(s) after policy inception`,
        });
      }
    }
    if (claimed >= limit * 0.9) {
      anomalies.push({
        claim_number: c.claim_number,
        indicator: 'near_limit_claim',
        severity: 'medium',
        detail: `Claimed $${claimed.toFixed(2)} is >= 90% of coverage limit $${limit.toFixed(2)}`,
      });
    }
  }

  const earned = Number(payload.total_earned_premium || 0);
  const lossRatio = earned > 0 ? ((totalApproved / earned) * 100).toFixed(2) : '0.00';

  return {
    advisory_only: true,
    disclaimer: 'Synthetic claims analytics for operational review only; does not automatically make underwriting or payout decisions.',
    total_claims: payload.claims.length,
    volumes_by_status: byStatus,
    volumes_by_product: byProduct,
    total_claimed_amount: totalClaimed.toFixed(2),
    total_approved_amount: totalApproved.toFixed(2),
    loss_ratio_pct: lossRatio,
    avg_processing_hours: 24.0,
    median_processing_hours: 24.0,
    anomaly_count: anomalies.length,
    anomalies,
    engine_source: 'ts-fallback',
  };
}
