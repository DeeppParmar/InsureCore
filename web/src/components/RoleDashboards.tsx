'use client';

import { ArrowRight, CheckCircle2, FileWarning, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import React from 'react';
import { ClaimLifecycleGraph } from './ClaimLifecycleGraph';
import { LedgerChart } from './LedgerChart';
import { SectionGuide, StatCard, StatusBadge } from './UiPrimitives';
import { formatCurrency, formatShortDate, type UserRole } from '@/lib/format';

interface DashboardData {
  policies?: Array<Record<string, unknown>>;
  quotes?: Array<Record<string, unknown>>;
  invoices?: Array<Record<string, unknown>>;
  claims?: Array<Record<string, unknown>>;
  endorsements?: Array<Record<string, unknown>>;
  renewals?: Array<Record<string, unknown>>;
  analytics?: Record<string, unknown>;
  adminOverview?: {
    users: Array<Record<string, unknown>>;
    auditLogs: Array<Record<string, unknown>>;
    outbox: Array<Record<string, unknown>>;
    metrics: Record<string, unknown>;
  };
}

export function RoleDashboard({ role, data }: { role: UserRole; data: DashboardData }) {
  const policies = data.policies ?? [];
  const quotes = data.quotes ?? [];
  const invoices = data.invoices ?? [];
  const claims = data.claims ?? [];
  const endorsements = data.endorsements ?? [];
  const renewals = data.renewals ?? [];

  if (role === 'policyholder') {
    const unpaid = invoices.filter((i) => i.status === 'unpaid');
    const unpaidTotal = unpaid.reduce((acc, i) => acc + Number(i.amount_due ?? 0), 0);
    const totalCover = policies.reduce((acc, p) => acc + Number(p.coverage_limit ?? 0), 0);
    const latestClaim = claims[0];

    return (
      <div className="space-y-6">
        <SectionGuide
          title="Your protection overview"
          body="Review your active insurance cover, settle any open premium bills, and follow your claim progress step by step."
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Active policies" value={String(policies.length)} context={`Combined limit ${formatCurrency(totalCover)}`} />
          <StatCard label="Bills due" value={formatCurrency(unpaidTotal)} context={`${unpaid.length} unpaid invoice(s)`} />
          <StatCard label="Open claims" value={String(claims.filter((c) => c.status !== 'settled' && c.status !== 'closed').length)} context={`${claims.length} total claims filed`} />
        </div>

        {latestClaim && <ClaimLifecycleGraph currentStatus={String(latestClaim.status)} />}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="ledger-card p-5 lg:col-span-2">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium text-ink">My policies</h2>
              <Link href="/policies" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
                Manage policies <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <div className="mt-4 divide-y divide-[rgba(31,27,22,0.08)]">
              {policies.map((p) => (
                <div key={String(p.id)} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <div className="font-medium text-ink">{String(p.product_name)}</div>
                    <div className="font-mono text-xs text-ink-muted">
                      {String(p.policy_number)} · Valid {formatShortDate(String(p.effective_date))} to {formatShortDate(String(p.expiry_date))}
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-mono text-sm font-medium text-ink tabular-nums">{formatCurrency(String(p.coverage_limit))}</span>
                    <StatusBadge status={String(p.status)} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="ledger-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium text-ink">Upcoming bills</h2>
              <Link href="/billing" className="text-xs font-medium text-accent hover:underline">
                Pay bills
              </Link>
            </div>
            <div className="mt-4 space-y-3">
              {invoices.slice(0, 4).map((inv) => (
                <div key={String(inv.id)} className="rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-raised/50 p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs text-ink-muted">{String(inv.invoice_number)}</span>
                    <StatusBadge status={String(inv.status)} />
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-xs text-ink-secondary">{String(inv.policy_number)}</span>
                    <span className="font-mono text-sm font-medium text-ink tabular-nums">{formatCurrency(String(inv.amount_due))}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (role === 'agent') {
    const bindable = quotes.filter((q) => ['quoted', 'approved'].includes(String(q.status)));
    const referred = quotes.filter((q) => q.status === 'pending_underwriting');
    const unpaidClientBills = invoices.filter((i) => i.status === 'unpaid');

    return (
      <div className="space-y-6">
        <SectionGuide
          title="Agent advisory desk"
          body="Prepare accurate quotes for clients, bind approved policies into active cover, and follow up on pending client payments."
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Quotes ready to bind" value={String(bindable.length)} context={`${referred.length} awaiting underwriter`} />
          <StatCard label="Active client policies" value={String(policies.length)} context={`${renewals.filter((r) => r.status === 'offered').length} renewal offer(s)`} />
          <StatCard label="Unpaid client invoices" value={String(unpaidClientBills.length)} context="Track client policy activation" />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <LedgerChart
              title="Client policy portfolio by limit"
              subtitle="Coverage amount issued per active policy"
              unit="$"
              data={policies.slice(0, 6).map((p, idx) => ({
                label: String(p.policy_number),
                value: Number(p.coverage_limit ?? 0),
                highlight: idx === 0,
              }))}
            />
          </div>
          <div className="ledger-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium text-ink">Recent quotes</h2>
              <Link href="/quotes" className="text-xs font-medium text-accent hover:underline">
                Open builder
              </Link>
            </div>
            <div className="mt-4 space-y-2.5">
              {quotes.slice(0, 5).map((q) => (
                <div key={String(q.id)} className="flex items-center justify-between rounded-[8px] border border-[rgba(31,27,22,0.08)] p-2.5 text-sm">
                  <div>
                    <div className="font-mono text-xs text-ink">{String(q.quote_number)}</div>
                    <div className="text-xs text-ink-muted">{String(q.applicant_name)}</div>
                  </div>
                  <StatusBadge status={String(q.status)} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (role === 'underwriter') {
    const pendingQuotes = quotes.filter((q) => q.status === 'pending_underwriting');
    const pendingEndorsements = endorsements.filter((e) => e.status === 'pending');
    const pendingRenewals = renewals.filter((r) => r.status === 'pending_underwriting');
    const byProd = (data.analytics?.volumes_by_product as Record<string, number> | undefined) ?? {};

    return (
      <div className="space-y-6">
        <SectionGuide
          title="Underwriting referral queue"
          body="Only underwriters can approve or decline high-coverage quotes, policy endorsements, and elevated-risk renewals."
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Referred quotes" value={String(pendingQuotes.length)} context="Exceeds auto-bind threshold" />
          <StatCard label="Pending endorsements" value={String(pendingEndorsements.length)} context="Coverage or deductible edits" />
          <StatCard label="Loss ratio (advisory)" value={`${String(data.analytics?.loss_ratio_pct ?? '0.00')}%`} context={`${pendingRenewals.length} renewal(s) in queue`} />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <LedgerChart
              title="Claims volume by product"
              subtitle="Advisory underwriting exposure monitor from FastAPI analytics"
              data={Object.entries(byProd).map(([label, value], i) => ({
                label,
                value,
                highlight: i === 0,
              }))}
            />
          </div>
          <div className="ledger-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium text-ink">Action needed</h2>
              <Link href="/quotes" className="text-xs font-medium text-accent hover:underline">
                Review all
              </Link>
            </div>
            <div className="mt-4 space-y-3">
              {pendingQuotes.map((q) => (
                <div key={String(q.id)} className="rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-raised/50 p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-medium text-ink">{String(q.quote_number)}</span>
                    <StatusBadge status={String(q.status)} />
                  </div>
                  <div className="mt-1 text-xs text-ink-secondary">
                    {String(q.product_name)} · Limit {formatCurrency(String(q.coverage_amount))}
                  </div>
                </div>
              ))}
              {pendingEndorsements.map((e) => (
                <div key={String(e.id)} className="rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-raised/50 p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-medium text-ink">{String(e.endorsement_number)}</span>
                    <StatusBadge status={String(e.status)} />
                  </div>
                  <div className="mt-1 text-xs text-ink-secondary">{String(e.description)}</div>
                </div>
              ))}
              {pendingQuotes.length === 0 && pendingEndorsements.length === 0 && (
                <div className="flex items-center gap-2 text-sm text-positive">
                  <CheckCircle2 className="h-4 w-4" /> All referrals reviewed
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (role === 'claims_officer') {
    const actionable = claims.filter((c) => ['submitted', 'completeness_check', 'under_review', 'appealed'].includes(String(c.status)));
    const byStatus = (data.analytics?.volumes_by_status as Record<string, number> | undefined) ?? {};

    return (
      <div className="space-y-6">
        <SectionGuide
          title="Claims adjudication workbench"
          body="Verify supporting documents and policy eligibility before approving or rejecting a claim. Financial payouts are separated to Finance Officers."
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Claims awaiting decision" value={String(actionable.length)} context="Includes appeals and evidence checks" />
          <StatCard label="Average processing" value={`${String(data.analytics?.avg_processing_hours ?? 0)}h`} context="Submission to settlement" />
          <StatCard label="Anomaly flags" value={String(data.analytics?.anomaly_count ?? 0)} context="Advisory indicators only" />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <LedgerChart
              title="Claims pipeline by stage"
              subtitle="Live claim distribution across adjudication states"
              data={Object.entries(byStatus).map(([label, value]) => ({
                label: label.replace(/_/g, ' '),
                value,
                highlight: label === 'under_review' || label === 'appealed',
              }))}
            />
          </div>
          <div className="ledger-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium text-ink">Priority review queue</h2>
              <Link href="/claims" className="text-xs font-medium text-accent hover:underline">
                Open workbench
              </Link>
            </div>
            <div className="mt-4 space-y-2.5">
              {actionable.slice(0, 5).map((c) => (
                <Link
                  key={String(c.id)}
                  href="/claims"
                  className="block rounded-[8px] border border-[rgba(31,27,22,0.08)] p-3 text-sm transition-colors hover:bg-raised/60"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-medium text-ink">{String(c.claim_number)}</span>
                    <StatusBadge status={String(c.status)} />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs text-ink-secondary">
                    <span>{String(c.policyholder_name)}</span>
                    <span className="font-mono tabular-nums">{formatCurrency(String(c.claimed_amount))}</span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (role === 'finance_officer') {
    const unpaid = invoices.filter((i) => i.status === 'unpaid');
    const collected = invoices.filter((i) => i.status === 'paid').reduce((s, i) => s + Number(i.amount_paid ?? 0), 0);
    const awaitingPayout = claims.filter((c) => c.status === 'approved');
    const settledTotal = claims.filter((c) => c.status === 'settled').reduce((s, c) => s + Number(c.settled_amount ?? c.approved_amount ?? 0), 0);

    return (
      <div className="space-y-6">
        <SectionGuide
          title="Treasury & settlement control"
          body="Confirm incoming policy premium payments with official receipts and disburse single, idempotent payouts for officer-approved claims."
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Premiums collected" value={formatCurrency(collected)} context={`${unpaid.length} invoice(s) awaiting payment`} />
          <StatCard label="Approved claims to pay" value={String(awaitingPayout.length)} context="Ready for one-time settlement" />
          <StatCard label="Claims paid out" value={formatCurrency(settledTotal)} context="Protected against duplicate payout" />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <LedgerChart
              title="Cash inflows vs claim payouts"
              subtitle="Confirmed premium collections compared to settled claim disbursements"
              unit="$"
              data={[
                { label: 'Premiums paid', value: Math.round(collected), highlight: true },
                { label: 'Bills pending', value: Math.round(unpaid.reduce((s, i) => s + Number(i.amount_due ?? 0), 0)) },
                { label: 'Claims approved', value: Math.round(awaitingPayout.reduce((s, c) => s + Number(c.approved_amount ?? 0), 0)) },
                { label: 'Claims settled', value: Math.round(settledTotal) },
              ]}
            />
          </div>
          <div className="ledger-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium text-ink">Payouts ready</h2>
              <Link href="/claims" className="text-xs font-medium text-accent hover:underline">
                Disburse payouts
              </Link>
            </div>
            <div className="mt-4 space-y-2.5">
              {awaitingPayout.map((c) => (
                <div key={String(c.id)} className="rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-raised/50 p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-medium text-ink">{String(c.claim_number)}</span>
                    <span className="font-mono text-sm font-medium text-accent tabular-nums">{formatCurrency(String(c.approved_amount))}</span>
                  </div>
                  <div className="mt-1 text-xs text-ink-secondary">{String(c.policyholder_name)} · {String(c.policy_number)}</div>
                </div>
              ))}
              {awaitingPayout.length === 0 && (
                <p className="text-xs text-ink-muted">No approved claims waiting for disbursement.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Administrator
  const admin = data.adminOverview;
  const users = admin?.users ?? [];
  const deadLetters = (admin?.outbox ?? []).filter((o) => o.status === 'dead_letter');
  const audits = admin?.auditLogs ?? [];

  return (
    <div className="space-y-6">
      <SectionGuide
        title="System governance & reliability"
        body="Manage user role scopes, inspect the immutable audit ledger, and replay any failed notification deliveries."
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Active platform users" value={String(users.filter((u) => u.active).length)} context={`${users.length} total accounts across 6 roles`} />
        <StatCard label="Failed alerts (DLQ)" value={String(deadLetters.length)} context="Available for one-click replay" />
        <StatCard label="API requests logged" value={String(admin?.metrics?.requestsTotal ?? 0)} context={`Avg latency ${String(admin?.metrics?.avgLatencyMs ?? 0)} ms`} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <LedgerChart
            title="Account distribution by role"
            subtitle="Least-privilege role separation across InsureCore"
            data={Object.entries(
              users.reduce<Record<string, number>>((acc, u) => {
                const r = String(u.role);
                acc[r] = (acc[r] ?? 0) + 1;
                return acc;
              }, {})
            ).map(([label, value], i) => ({
              label: label.replace(/_/g, ' '),
              value,
              highlight: i === 0,
            }))}
          />
        </div>
        <div className="ledger-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-ink">Latest audit trail</h2>
            <Link href="/admin" className="text-xs font-medium text-accent hover:underline">
              Governance console
            </Link>
          </div>
          <div className="mt-4 space-y-2.5">
            {audits.slice(0, 5).map((a) => (
              <div key={String(a.id)} className="rounded-[8px] border border-[rgba(31,27,22,0.08)] p-2.5 text-xs">
                <div className="flex items-center justify-between font-medium text-ink">
                  <span>{String(a.action)}</span>
                  <span className="font-mono text-ink-muted">{String(a.actor_role)}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-ink-muted">{String(a.entity_type)} · {formatShortDate(String(a.created_at))}</div>
              </div>
            ))}
            {deadLetters.length > 0 && (
              <div className="flex items-center gap-2 rounded-[8px] bg-[#fbeaea] p-2.5 text-xs text-negative">
                <FileWarning className="h-4 w-4 shrink-0" />
                <span>{deadLetters.length} failed notification(s) need replay in Admin</span>
              </div>
            )}
            {deadLetters.length === 0 && (
              <div className="flex items-center gap-2 rounded-[8px] bg-[#eaf4ee] p-2.5 text-xs text-positive">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>All notification queues healthy</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
