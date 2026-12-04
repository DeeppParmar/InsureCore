'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { ConfirmModal, FeedbackBanner, SectionGuide, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatShortDate } from '@/lib/format';

export default function QuotesPage() {
  const { user } = useAuth();
  const qc = useQueryClient();

  const [productId, setProductId] = useState('');
  const [applicantUserId, setApplicantUserId] = useState('');
  const [coverageAmount, setCoverageAmount] = useState('100000');
  const [deductibleAmount, setDeductibleAmount] = useState('1000');
  const [riskTier, setRiskTier] = useState<'low' | 'standard' | 'elevated' | 'high'>('standard');
  const [termMonths, setTermMonths] = useState('12');
  const [ruleVersion, setRuleVersion] = useState('v1.1');
  const [preview, setPreview] = useState<Record<string, unknown> | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const [confirmState, setConfirmState] = useState<
    | { type: 'bind'; quote: Record<string, unknown> }
    | { type: 'underwrite'; quote: Record<string, unknown>; decision: 'approve' | 'decline'; notes: string }
    | null
  >(null);

  const { data: prodData } = useQuery({
    queryKey: ['products'],
    queryFn: () => apiFetch<{ products: Array<Record<string, unknown>> }>('/products'),
  });

  const { data: quoteData, isLoading } = useQuery({
    queryKey: ['quotes', user?.id],
    enabled: Boolean(user),
    queryFn: () =>
      apiFetch<{ quotes: Array<Record<string, unknown>>; applicants: Array<Record<string, unknown>> }>('/quotes'),
  });

  const products = prodData?.products ?? [];
  const quotes = quoteData?.quotes ?? [];
  const applicants = quoteData?.applicants ?? [];

  useEffect(() => {
    if (!productId && products.length > 0) {
      const p = products[0];
      setProductId(String(p.id));
      setCoverageAmount(String(p.min_coverage));
      setDeductibleAmount(String(p.default_deductible));
    }
  }, [productId, products]);

  useEffect(() => {
    if (!applicantUserId && applicants.length > 0) {
      setApplicantUserId(String(applicants[0].id));
    }
  }, [applicantUserId, applicants]);

  const calcMut = useMutation({
    mutationFn: () =>
      apiFetch<{ calculation: Record<string, unknown> }>('/quotes/calculate', {
        method: 'POST',
        body: JSON.stringify({
          productId,
          coverageAmount: Number(coverageAmount),
          deductibleAmount: Number(deductibleAmount),
          riskTier,
          termMonths: Number(termMonths),
          ruleVersion,
        }),
      }),
    onSuccess: (res) => {
      setPreview(res.calculation);
      setFeedback(null);
    },
    onError: (err) => setFeedback({ kind: 'error', message: (err as Error).message }),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch<{ quote: Record<string, unknown> }>('/quotes', {
        method: 'POST',
        body: JSON.stringify({
          productId,
          applicantUserId: user?.role === 'agent' ? applicantUserId : undefined,
          coverageAmount: Number(coverageAmount),
          deductibleAmount: Number(deductibleAmount),
          riskTier,
          termMonths: Number(termMonths),
          ruleVersion,
        }),
      }),
    onSuccess: (res) => {
      setFeedback({
        kind: 'success',
        message: `Quote ${String(res.quote.quote_number)} saved (${String(res.quote.status).replace(/_/g, ' ')}).`,
      });
      void qc.invalidateQueries({ queryKey: ['quotes'] });
    },
    onError: (err) => setFeedback({ kind: 'error', message: (err as Error).message }),
  });

  const bindMut = useMutation({
    mutationFn: (quoteId: string) =>
      apiFetch<{ policy: Record<string, unknown>; invoice: Record<string, unknown> }>(`/quotes/${quoteId}/bind`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (res) => {
      setConfirmState(null);
      setFeedback({
        kind: 'success',
        message: `Policy ${String(res.policy.policy_number)} issued and billing invoice ${String(res.invoice.invoice_number)} created.`,
      });
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      void qc.invalidateQueries({ queryKey: ['policies'] });
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (err) => {
      setConfirmState(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const uwMut = useMutation({
    mutationFn: ({ quoteId, decision, notes }: { quoteId: string; decision: 'approve' | 'decline'; notes: string }) =>
      apiFetch(`/quotes/${quoteId}/underwrite`, {
        method: 'POST',
        body: JSON.stringify({ decision, notes }),
      }),
    onSuccess: () => {
      setConfirmState(null);
      setFeedback({ kind: 'success', message: 'Underwriting decision recorded.' });
      void qc.invalidateQueries({ queryKey: ['quotes'] });
    },
    onError: (err) => {
      setConfirmState(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const canCreate = user?.role === 'policyholder' || user?.role === 'agent';

  return (
    <AppShell>
      <div className="space-y-6">
        <SectionGuide
          title="Quotes & rating engine"
          body="Premium estimates are computed using exact Decimal rules. High-risk or high-limit quotes route automatically to an Underwriter before binding."
        />

        {feedback && (
          <FeedbackBanner kind={feedback.kind} message={feedback.message} onDismiss={() => setFeedback(null)} />
        )}

        {canCreate && (
          <div className="ledger-card p-6">
            <h2 className="text-base font-medium text-ink">Calculate & save a quote</h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="q-product" className="block text-xs font-medium text-ink-secondary">
                  Insurance product
                </label>
                <select
                  id="q-product"
                  value={productId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setProductId(nextId);
                    const p = products.find((item) => String(item.id) === nextId);
                    if (p) {
                      setCoverageAmount(String(p.min_coverage));
                      setDeductibleAmount(String(p.default_deductible));
                    }
                  }}
                  className="ledger-input mt-1.5 w-full"
                >
                  {products.map((p) => (
                    <option key={String(p.id)} value={String(p.id)}>
                      {String(p.name)} ({String(p.code)})
                    </option>
                  ))}
                </select>
              </div>

              {user?.role === 'agent' && (
                <div>
                  <label htmlFor="q-applicant" className="block text-xs font-medium text-ink-secondary">
                    Policyholder client
                  </label>
                  <select
                    id="q-applicant"
                    value={applicantUserId}
                    onChange={(e) => setApplicantUserId(e.target.value)}
                    className="ledger-input mt-1.5 w-full"
                  >
                    {applicants.map((a) => (
                      <option key={String(a.id)} value={String(a.id)}>
                        {String(a.full_name)} ({String(a.email)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label htmlFor="q-cov" className="block text-xs font-medium text-ink-secondary">
                  Coverage limit (USD)
                </label>
                <input
                  id="q-cov"
                  type="number"
                  min={1000}
                  step={1000}
                  value={coverageAmount}
                  onChange={(e) => setCoverageAmount(e.target.value)}
                  className="ledger-input mt-1.5 w-full font-mono tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="q-ded" className="block text-xs font-medium text-ink-secondary">
                  Deductible (USD)
                </label>
                <input
                  id="q-ded"
                  type="number"
                  min={0}
                  step={250}
                  value={deductibleAmount}
                  onChange={(e) => setDeductibleAmount(e.target.value)}
                  className="ledger-input mt-1.5 w-full font-mono tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="q-risk" className="block text-xs font-medium text-ink-secondary">
                  Risk tier
                </label>
                <select
                  id="q-risk"
                  value={riskTier}
                  onChange={(e) => setRiskTier(e.target.value as typeof riskTier)}
                  className="ledger-input mt-1.5 w-full"
                >
                  <option value="low">Low risk (0.88x)</option>
                  <option value="standard">Standard (1.00x)</option>
                  <option value="elevated">Elevated (1.30x)</option>
                  <option value="high">High risk (1.65x · Underwriter required)</option>
                </select>
              </div>

              <div>
                <label htmlFor="q-term" className="block text-xs font-medium text-ink-secondary">
                  Term length (months)
                </label>
                <select
                  id="q-term"
                  value={termMonths}
                  onChange={(e) => setTermMonths(e.target.value)}
                  className="ledger-input mt-1.5 w-full"
                >
                  <option value="6">6 months</option>
                  <option value="12">12 months</option>
                  <option value="24">24 months</option>
                </select>
              </div>

              <div>
                <label htmlFor="q-rule" className="block text-xs font-medium text-ink-secondary">
                  Rating rule version
                </label>
                <select
                  id="q-rule"
                  value={ruleVersion}
                  onChange={(e) => setRuleVersion(e.target.value)}
                  className="ledger-input mt-1.5 w-full font-mono"
                >
                  <option value="v1.1">v1.1 (Current)</option>
                  <option value="v1.0">v1.0 (Legacy)</option>
                </select>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={calcMut.isPending || !productId}
                onClick={() => calcMut.mutate()}
                className="rounded-[8px] border border-[rgba(31,27,22,0.16)] bg-raised px-4 py-2 text-sm font-medium text-ink hover:bg-[#e5ded2] disabled:opacity-50"
              >
                {calcMut.isPending ? 'Calculating…' : 'Preview estimate'}
              </button>
              <button
                type="button"
                disabled={createMut.isPending || !productId}
                onClick={() => createMut.mutate()}
                className="rounded-[8px] bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {createMut.isPending ? 'Saving quote…' : 'Save quote'}
              </button>
            </div>

            {preview && (
              <div className="mt-5 rounded-[10px] border border-[rgba(31,27,22,0.1)] bg-paper p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs text-ink-muted">Estimated total premium</span>
                    <div className="text-2xl font-medium text-ink tabular-nums">
                      {formatCurrency(String(preview.total_premium))}
                    </div>
                  </div>
                  <div className="text-right font-mono text-xs text-ink-muted">
                    <div>Rule {String(preview.rule_version)} · {String(preview.engine_source)}</div>
                    <div className="mt-1 text-ink-secondary">
                      {preview.requires_underwriting ? 'Requires underwriter approval before bind' : 'Eligible for instant bind'}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="ledger-card overflow-hidden">
          <div className="border-b border-[rgba(31,27,22,0.08)] px-6 py-4">
            <h2 className="text-base font-medium text-ink">Quotes ledger</h2>
          </div>
          {isLoading ? (
            <div className="p-6 text-sm text-ink-muted">Loading quotes…</div>
          ) : quotes.length === 0 ? (
            <div className="p-6 text-sm text-ink-muted">No quotes found for your account.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[rgba(31,27,22,0.08)] bg-raised/50 text-xs text-ink-muted">
                  <tr>
                    <th className="px-5 py-3 font-medium">Reference</th>
                    <th className="px-5 py-3 font-medium">Product & applicant</th>
                    <th className="px-5 py-3 font-medium text-right">Limit</th>
                    <th className="px-5 py-3 font-medium text-right">Premium</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">Expires</th>
                    <th className="px-5 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(31,27,22,0.08)]">
                  {quotes.map((q) => {
                    const bindable = canCreate && ['quoted', 'approved'].includes(String(q.status));
                    const canUnderwrite = user?.role === 'underwriter' && q.status === 'pending_underwriting';
                    return (
                      <tr key={String(q.id)} className="hover:bg-raised/30">
                        <td className="px-5 py-3.5 font-mono text-xs text-ink">{String(q.quote_number)}</td>
                        <td className="px-5 py-3.5">
                          <div className="font-medium text-ink">{String(q.product_name)}</div>
                          <div className="text-xs text-ink-muted">{String(q.applicant_name)} · {String(q.risk_tier)} risk</div>
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono tabular-nums">{formatCurrency(String(q.coverage_amount))}</td>
                        <td className="px-5 py-3.5 text-right font-mono font-medium tabular-nums">{formatCurrency(String(q.calculated_premium))}</td>
                        <td className="px-5 py-3.5"><StatusBadge status={String(q.status)} /></td>
                        <td className="px-5 py-3.5 font-mono text-xs text-ink-muted">{formatShortDate(String(q.expires_at))}</td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            {bindable && (
                              <button
                                type="button"
                                onClick={() => setConfirmState({ type: 'bind', quote: q })}
                                className="rounded-[6px] bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                              >
                                Bind policy
                              </button>
                            )}
                            {canUnderwrite && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmState({
                                      type: 'underwrite',
                                      quote: q,
                                      decision: 'approve',
                                      notes: 'Risk profile and coverage limit reviewed and approved.',
                                    })
                                  }
                                  className="rounded-[6px] bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmState({
                                      type: 'underwrite',
                                      quote: q,
                                      decision: 'decline',
                                      notes: 'Declined due to elevated risk above underwriting appetite.',
                                    })
                                  }
                                  className="rounded-[6px] border border-[#e5b8b8] bg-[#fbeaea] px-3 py-1.5 text-xs font-medium text-negative hover:bg-[#f6d9d9]"
                                >
                                  Decline
                                </button>
                              </>
                            )}
                            {!bindable && !canUnderwrite && <span className="text-xs text-ink-muted">—</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={confirmState?.type === 'bind'}
        title="Confirm policy issuance"
        summary="Binding this quote issues an active insurance policy and generates an initial premium invoice in Billing."
        details={
          confirmState?.type === 'bind'
            ? [
                { label: 'Quote reference', value: String(confirmState.quote.quote_number) },
                { label: 'Coverage limit', value: formatCurrency(String(confirmState.quote.coverage_amount)) },
                { label: 'Initial bill due', value: formatCurrency(String(confirmState.quote.calculated_premium)) },
              ]
            : []
        }
        confirmLabel="Issue active policy"
        busy={bindMut.isPending}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => confirmState?.type === 'bind' && bindMut.mutate(String(confirmState.quote.id))}
      />

      <ConfirmModal
        open={confirmState?.type === 'underwrite'}
        title={confirmState?.type === 'underwrite' && confirmState.decision === 'approve' ? 'Approve referred quote' : 'Decline referred quote'}
        summary={
          confirmState?.type === 'underwrite' && confirmState.decision === 'approve'
            ? 'Approving allows the policyholder or agent to bind this quote into an active policy.'
            : 'Declining prevents this quote from being bound.'
        }
        details={
          confirmState?.type === 'underwrite'
            ? [
                { label: 'Quote reference', value: String(confirmState.quote.quote_number) },
                { label: 'Applicant', value: String(confirmState.quote.applicant_name) },
                { label: 'Coverage limit', value: formatCurrency(String(confirmState.quote.coverage_amount)) },
              ]
            : []
        }
        danger={confirmState?.type === 'underwrite' && confirmState.decision === 'decline'}
        confirmLabel={confirmState?.type === 'underwrite' && confirmState.decision === 'approve' ? 'Approve quote' : 'Decline quote'}
        busy={uwMut.isPending}
        onCancel={() => setConfirmState(null)}
        onConfirm={() =>
          confirmState?.type === 'underwrite' &&
          uwMut.mutate({
            quoteId: String(confirmState.quote.id),
            decision: confirmState.decision,
            notes: confirmState.notes,
          })
        }
      />
    </AppShell>
  );
}
