'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { ConfirmModal, FeedbackBanner, SectionGuide, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatShortDate } from '@/lib/format';

export default function PoliciesPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>('');
  const [changeType, setChangeType] = useState<'coverage_increase' | 'coverage_decrease' | 'deductible_change'>('coverage_increase');
  const [covDelta, setCovDelta] = useState('25000');
  const [dedDelta, setDedDelta] = useState('0');
  const [desc, setDesc] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const [confirmState, setConfirmState] = useState<
    | { type: 'endorse_decision'; endorsement: Record<string, unknown>; decision: 'approve' | 'reject' }
    | { type: 'renewal_decision'; renewal: Record<string, unknown>; decision: 'accept' | 'decline' }
    | { type: 'request_renewal'; policy: Record<string, unknown> }
    | null
  >(null);

  const { data, isLoading } = useQuery({
    queryKey: ['policies', user?.id],
    enabled: Boolean(user),
    queryFn: () =>
      apiFetch<{
        policies: Array<Record<string, unknown>>;
        endorsements: Array<Record<string, unknown>>;
        renewals: Array<Record<string, unknown>>;
      }>('/policies'),
  });

  const policies = data?.policies ?? [];
  const endorsements = data?.endorsements ?? [];
  const renewals = data?.renewals ?? [];

  useEffect(() => {
    if (!selectedId && policies.length > 0) {
      setSelectedId(String(policies[0].id));
    }
  }, [selectedId, policies]);

  const { data: detail } = useQuery({
    queryKey: ['policy-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiFetch<{
        policy: Record<string, unknown>;
        coverages: Array<Record<string, unknown>>;
      }>(`/policies/${selectedId}`),
  });

  const endorseMut = useMutation({
    mutationFn: () =>
      apiFetch(`/policies/${selectedId}/endorsements`, {
        method: 'POST',
        body: JSON.stringify({
          changeType,
          description: desc,
          coverageDelta: Number(covDelta),
          deductibleDelta: Number(dedDelta),
        }),
      }),
    onSuccess: () => {
      setDesc('');
      setFeedback({ kind: 'success', message: 'Endorsement request submitted for underwriting review.' });
      void qc.invalidateQueries({ queryKey: ['policies'] });
    },
    onError: (err) => setFeedback({ kind: 'error', message: (err as Error).message }),
  });

  const endorseDecideMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      apiFetch(`/endorsements/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          notes: decision === 'approve' ? 'Endorsement terms verified and applied to schedule.' : 'Declined by underwriting.',
        }),
      }),
    onSuccess: () => {
      setConfirmState(null);
      setFeedback({ kind: 'success', message: 'Endorsement decision saved.' });
      void qc.invalidateQueries({ queryKey: ['policies'] });
      void qc.invalidateQueries({ queryKey: ['policy-detail', selectedId] });
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (err) => {
      setConfirmState(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const reqRenewalMut = useMutation({
    mutationFn: (policyId: string) =>
      apiFetch(`/policies/${policyId}/renewals`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      setConfirmState(null);
      setFeedback({ kind: 'success', message: 'Renewal term prepared using active rating rules.' });
      void qc.invalidateQueries({ queryKey: ['policies'] });
    },
    onError: (err) => {
      setConfirmState(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const decideRenewalMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'accept' | 'decline' }) =>
      apiFetch(`/renewals/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision }) }),
    onSuccess: () => {
      setConfirmState(null);
      setFeedback({ kind: 'success', message: 'Renewal decision applied and billing schedule updated.' });
      void qc.invalidateQueries({ queryKey: ['policies'] });
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (err) => {
      setConfirmState(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const canModify = user?.role === 'policyholder' || user?.role === 'agent';
  const selectedPolicy = policies.find((p) => String(p.id) === selectedId);

  return (
    <AppShell>
      <div className="space-y-6">
        <SectionGuide
          title="Policies, coverage schedules, endorsements & renewals"
          body="Inspect covered perils and exclusions per policy. Endorsements and renewals adjust limits and automatically post any new premium bill."
        />

        {feedback && (
          <FeedbackBanner kind={feedback.kind} message={feedback.message} onDismiss={() => setFeedback(null)} />
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="ledger-card p-5">
            <h2 className="text-base font-medium text-ink">Policies ({policies.length})</h2>
            {isLoading ? (
              <p className="mt-4 text-sm text-ink-muted">Loading policies…</p>
            ) : (
              <div className="mt-4 space-y-2.5">
                {policies.map((p) => {
                  const active = String(p.id) === selectedId;
                  return (
                    <button
                      key={String(p.id)}
                      type="button"
                      onClick={() => setSelectedId(String(p.id))}
                      className={`w-full rounded-[10px] border p-3.5 text-left transition-colors ${
                        active
                          ? 'border-accent bg-accent-soft/60'
                          : 'border-[rgba(31,27,22,0.09)] bg-paper hover:bg-raised/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium text-ink">{String(p.policy_number)}</span>
                        <StatusBadge status={String(p.status)} />
                      </div>
                      <div className="mt-1 text-sm font-medium text-ink">{String(p.product_name)}</div>
                      <div className="mt-1 flex items-center justify-between text-xs text-ink-secondary">
                        <span>{String(p.insured_party_name)}</span>
                        <span className="font-mono tabular-nums">{formatCurrency(String(p.coverage_limit))}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-6 lg:col-span-2">
            {selectedPolicy && detail?.policy && (
              <div className="ledger-card p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="font-mono text-xs text-ink-muted">{String(detail.policy.policy_number)}</div>
                    <h2 className="mt-0.5 text-lg font-medium text-ink">{String(detail.policy.product_name)}</h2>
                    <p className="mt-1 text-xs text-ink-secondary">
                      Insured: {String(detail.policy.insured_party_name)} ({String(detail.policy.insured_party_id_masked)}) · Term{' '}
                      {formatShortDate(String(detail.policy.effective_date))} to {formatShortDate(String(detail.policy.expiry_date))}
                    </p>
                  </div>
                  {canModify && (
                    <button
                      type="button"
                      onClick={() => setConfirmState({ type: 'request_renewal', policy: selectedPolicy })}
                      className="rounded-[8px] border border-[rgba(31,27,22,0.16)] bg-raised px-3.5 py-2 text-xs font-medium text-ink hover:bg-[#e5ded2]"
                    >
                      Prepare renewal offer
                    </button>
                  )}
                </div>

                <div className="mt-5 grid grid-cols-3 gap-3 rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-paper p-3.5 text-sm">
                  <div>
                    <div className="text-xs text-ink-muted">Coverage limit</div>
                    <div className="mt-0.5 font-mono font-medium text-ink tabular-nums">
                      {formatCurrency(String(detail.policy.coverage_limit))}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-ink-muted">Deductible</div>
                    <div className="mt-0.5 font-mono font-medium text-ink tabular-nums">
                      {formatCurrency(String(detail.policy.deductible_amount))}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-ink-muted">Annual premium</div>
                    <div className="mt-0.5 font-mono font-medium text-ink tabular-nums">
                      {formatCurrency(String(detail.policy.annual_premium))}
                    </div>
                  </div>
                </div>

                <h3 className="mt-5 text-sm font-medium text-ink">Covered perils & exclusions</h3>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {detail.coverages.map((c) => (
                    <div
                      key={String(c.id)}
                      className={`flex items-center justify-between rounded-[8px] border px-3 py-2 text-xs ${
                        c.excluded
                          ? 'border-[#e5b8b8] bg-[#fbeaea]/60 text-negative'
                          : 'border-[rgba(31,27,22,0.08)] bg-paper text-ink'
                      }`}
                    >
                      <span className="capitalize">{String(c.peril_name)}</span>
                      <span className="font-mono tabular-nums">
                        {c.excluded ? 'Excluded' : `Up to ${formatCurrency(String(c.sublimit_amount))}`}
                      </span>
                    </div>
                  ))}
                </div>

                {canModify && (
                  <form
                    className="mt-6 border-t border-[rgba(31,27,22,0.08)] pt-5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      endorseMut.mutate();
                    }}
                  >
                    <h3 className="text-sm font-medium text-ink">Request a policy endorsement</h3>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label htmlFor="end-type" className="block text-xs text-ink-secondary">
                          Change type
                        </label>
                        <select
                          id="end-type"
                          value={changeType}
                          onChange={(e) => setChangeType(e.target.value as typeof changeType)}
                          className="ledger-input mt-1 w-full"
                        >
                          <option value="coverage_increase">Increase coverage limit</option>
                          <option value="coverage_decrease">Decrease coverage limit</option>
                          <option value="deductible_change">Adjust deductible</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="end-cov" className="block text-xs text-ink-secondary">
                          Coverage change ($)
                        </label>
                        <input
                          id="end-cov"
                          type="number"
                          value={covDelta}
                          onChange={(e) => setCovDelta(e.target.value)}
                          className="ledger-input mt-1 w-full font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="end-ded" className="block text-xs text-ink-secondary">
                          Deductible change ($)
                        </label>
                        <input
                          id="end-ded"
                          type="number"
                          value={dedDelta}
                          onChange={(e) => setDedDelta(e.target.value)}
                          className="ledger-input mt-1 w-full font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                      <input
                        type="text"
                        required
                        minLength={5}
                        placeholder="Describe reason for policy change"
                        value={desc}
                        onChange={(e) => setDesc(e.target.value)}
                        className="ledger-input flex-1"
                      />
                      <button
                        type="submit"
                        disabled={endorseMut.isPending}
                        className="rounded-[8px] bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                      >
                        {endorseMut.isPending ? 'Submitting…' : 'Submit endorsement'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="ledger-card p-5">
                <h3 className="text-base font-medium text-ink">Endorsements</h3>
                <div className="mt-3 space-y-3">
                  {endorsements.length === 0 ? (
                    <p className="text-xs text-ink-muted">No endorsement requests.</p>
                  ) : (
                    endorsements.map((e) => (
                      <div key={String(e.id)} className="rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-paper p-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-medium text-ink">{String(e.endorsement_number)}</span>
                          <StatusBadge status={String(e.status)} />
                        </div>
                        <p className="mt-1.5 text-ink-secondary">{String(e.description)}</p>
                        <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-ink-muted">
                          <span>{String(e.policy_number)}</span>
                          <span>Premium delta {formatCurrency(String(e.premium_delta))}</span>
                        </div>
                        {user?.role === 'underwriter' && e.status === 'pending' && (
                          <div className="mt-3 flex gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmState({ type: 'endorse_decision', endorsement: e, decision: 'approve' })}
                              className="rounded bg-accent px-2.5 py-1 font-medium text-white hover:bg-accent-hover"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmState({ type: 'endorse_decision', endorsement: e, decision: 'reject' })}
                              className="rounded border border-[#e5b8b8] bg-[#fbeaea] px-2.5 py-1 font-medium text-negative"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="ledger-card p-5">
                <h3 className="text-base font-medium text-ink">Renewals</h3>
                <div className="mt-3 space-y-3">
                  {renewals.length === 0 ? (
                    <p className="text-xs text-ink-muted">No renewal offers yet.</p>
                  ) : (
                    renewals.map((r) => {
                      const canAct =
                        (r.status === 'offered' && canModify) ||
                        (r.status === 'pending_underwriting' && user?.role === 'underwriter');
                      return (
                        <div key={String(r.id)} className="rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-paper p-3 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-medium text-ink">{String(r.renewal_number)}</span>
                            <StatusBadge status={String(r.status)} />
                          </div>
                          <div className="mt-1.5 text-ink-secondary">
                            {String(r.policy_number)} · New term {formatShortDate(String(r.new_effective_date))} to{' '}
                            {formatShortDate(String(r.new_expiry_date))}
                          </div>
                          <div className="mt-1 font-mono text-ink">Proposed premium: {formatCurrency(String(r.proposed_premium))}</div>
                          {canAct && (
                            <div className="mt-3 flex gap-2">
                              <button
                                type="button"
                                onClick={() => setConfirmState({ type: 'renewal_decision', renewal: r, decision: 'accept' })}
                                className="rounded bg-accent px-2.5 py-1 font-medium text-white hover:bg-accent-hover"
                              >
                                Accept renewal
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmState({ type: 'renewal_decision', renewal: r, decision: 'decline' })}
                                className="rounded border border-[rgba(31,27,22,0.16)] bg-raised px-2.5 py-1 font-medium text-ink"
                              >
                                Decline
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={confirmState?.type === 'endorse_decision'}
        title="Confirm endorsement decision"
        summary="Approving updates the policy coverage limits immediately and creates an adjustment invoice if premium increases."
        details={
          confirmState?.type === 'endorse_decision'
            ? [
                { label: 'Endorsement', value: String(confirmState.endorsement.endorsement_number) },
                { label: 'Coverage change', value: formatCurrency(String(confirmState.endorsement.coverage_delta)) },
                { label: 'Premium change', value: formatCurrency(String(confirmState.endorsement.premium_delta)) },
              ]
            : []
        }
        danger={confirmState?.type === 'endorse_decision' && confirmState.decision === 'reject'}
        confirmLabel={confirmState?.type === 'endorse_decision' && confirmState.decision === 'approve' ? 'Approve endorsement' : 'Reject endorsement'}
        busy={endorseDecideMut.isPending}
        onCancel={() => setConfirmState(null)}
        onConfirm={() =>
          confirmState?.type === 'endorse_decision' &&
          endorseDecideMut.mutate({ id: String(confirmState.endorsement.id), decision: confirmState.decision })
        }
      />

      <ConfirmModal
        open={confirmState?.type === 'request_renewal'}
        title="Prepare renewal offer"
        summary="Generates a 12-month renewal quote using current rating rules."
        details={
          confirmState?.type === 'request_renewal'
            ? [{ label: 'Policy', value: String(confirmState.policy.policy_number) }]
            : []
        }
        confirmLabel="Create renewal offer"
        busy={reqRenewalMut.isPending}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => confirmState?.type === 'request_renewal' && reqRenewalMut.mutate(String(confirmState.policy.id))}
      />

      <ConfirmModal
        open={confirmState?.type === 'renewal_decision'}
        title="Confirm renewal decision"
        summary="Accepting extends the policy expiration date by 12 months and generates a renewal invoice in Billing."
        details={
          confirmState?.type === 'renewal_decision'
            ? [
                { label: 'Renewal', value: String(confirmState.renewal.renewal_number) },
                { label: 'Proposed premium', value: formatCurrency(String(confirmState.renewal.proposed_premium)) },
              ]
            : []
        }
        danger={confirmState?.type === 'renewal_decision' && confirmState.decision === 'decline'}
        confirmLabel={confirmState?.type === 'renewal_decision' && confirmState.decision === 'accept' ? 'Accept & renew' : 'Decline renewal'}
        busy={decideRenewalMut.isPending}
        onCancel={() => setConfirmState(null)}
        onConfirm={() =>
          confirmState?.type === 'renewal_decision' &&
          decideRenewalMut.mutate({ id: String(confirmState.renewal.id), decision: confirmState.decision })
        }
      />
    </AppShell>
  );
}
