'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileCheck2, Upload } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { ClaimLifecycleGraph } from '@/components/ClaimLifecycleGraph';
import { ConfirmModal, FeedbackBanner, SectionGuide, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, getStoredTokens } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatShortDate } from '@/lib/format';

export default function ClaimsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();

  const [selectedId, setSelectedId] = useState('');
  const [policyId, setPolicyId] = useState('');
  const [claimType, setClaimType] = useState('collision');
  const [incidentDate, setIncidentDate] = useState('2026-09-15');
  const [incidentLocation, setIncidentLocation] = useState('Austin, TX');
  const [incidentRef, setIncidentRef] = useState('');
  const [description, setDescription] = useState('');
  const [claimedAmount, setClaimedAmount] = useState('3500');

  const [docCategory, setDocCategory] = useState<'police_report' | 'photo' | 'invoice' | 'medical' | 'identity'>('invoice');
  const [docFileName, setDocFileName] = useState('repair-estimate.pdf');
  const [docBase64, setDocBase64] = useState('');

  const [officerAmount, setOfficerAmount] = useState('');
  const [officerRationale, setOfficerRationale] = useState('');
  const [appealReason, setAppealReason] = useState('');
  const [appealDecisionNotes, setAppealDecisionNotes] = useState('');

  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [confirmState, setConfirmState] = useState<
    | { type: 'assess'; decision: 'approve' | 'reject' | 'request_info' }
    | { type: 'settle' }
    | { type: 'appeal_decision'; appealId: string; decision: 'overturned_approved' | 'upheld_rejection' }
    | null
  >(null);

  const { data: claimsData, isLoading } = useQuery({
    queryKey: ['claims', user?.id, user?.role],
    enabled: Boolean(user),
    queryFn: () => apiFetch<{ claims: Array<Record<string, unknown>> }>('/claims'),
  });

  const { data: polData } = useQuery({
    queryKey: ['policies-for-claim', user?.id],
    enabled: user?.role === 'policyholder',
    queryFn: () => apiFetch<{ policies: Array<Record<string, unknown>> }>('/policies'),
  });

  const claims = claimsData?.claims ?? [];
  const policies = polData?.policies ?? [];

  useEffect(() => {
    if (!selectedId && claims.length > 0) setSelectedId(String(claims[0].id));
  }, [selectedId, claims]);

  useEffect(() => {
    if (!policyId && policies.length > 0) setPolicyId(String(policies[0].id));
  }, [policyId, policies]);

  const { data: detailData } = useQuery({
    queryKey: ['claim-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiFetch<{
        claim: Record<string, unknown>;
        documents: Array<Record<string, unknown>>;
        assessments: Array<Record<string, unknown>>;
        appeals: Array<Record<string, unknown>>;
        settlement: Record<string, unknown> | null;
      }>(`/claims/${selectedId}`),
  });

  const activeClaim = detailData?.claim;

  useEffect(() => {
    if (activeClaim?.calculated_payable_cap != null) {
      setOfficerAmount(String(activeClaim.calculated_payable_cap));
    }
  }, [activeClaim?.id, activeClaim?.calculated_payable_cap]);

  const fileClaimMut = useMutation({
    mutationFn: () =>
      apiFetch<{ claim: Record<string, unknown>; eligibility: { eligible: boolean; payable_cap: string } }>('/claims', {
        method: 'POST',
        body: JSON.stringify({
          policyId,
          claimType,
          incidentDate,
          incidentLocation,
          incidentRef: incidentRef || `INC-${Date.now()}`,
          description,
          claimedAmount: Number(claimedAmount),
        }),
      }),
    onSuccess: (res) => {
      setSelectedId(String(res.claim.id));
      setDescription('');
      setIncidentRef('');
      setFeedback({
        kind: 'success',
        message: `Claim ${String(res.claim.claim_number)} filed. Eligibility check: ${
          res.eligibility.eligible ? `Eligible (max payable ${formatCurrency(res.eligibility.payable_cap)})` : 'Flagged for review'
        }.`,
      });
      void qc.invalidateQueries({ queryKey: ['claims'] });
    },
    onError: (err) => setFeedback({ kind: 'error', message: (err as Error).message }),
  });

  const uploadDocMut = useMutation({
    mutationFn: () => {
      const base64 =
        docBase64 || btoa(`InsureCore Supporting Evidence\nFile: ${docFileName}\nUploaded: ${new Date().toISOString()}`);
      return apiFetch(`/claims/${selectedId}/documents`, {
        method: 'POST',
        body: JSON.stringify({
          fileName: docFileName,
          mimeType: docFileName.endsWith('.png') ? 'image/png' : 'application/pdf',
          docCategory,
          contentBase64: base64,
        }),
      });
    },
    onSuccess: () => {
      setDocBase64('');
      setFeedback({ kind: 'success', message: 'Evidence document uploaded and checksum verified.' });
      void qc.invalidateQueries({ queryKey: ['claims'] });
      void qc.invalidateQueries({ queryKey: ['claim-detail', selectedId] });
    },
    onError: (err) => setFeedback({ kind: 'error', message: (err as Error).message }),
  });

  const assessMut = useMutation({
    mutationFn: (decision: 'approve' | 'reject' | 'request_info') =>
      apiFetch(`/claims/${selectedId}/assess`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          approvedAmount: decision === 'approve' ? Number(officerAmount) : 0,
          rationale: officerRationale || `Claim ${decision.replace(/_/g, ' ')} after reviewing policy and evidence.`,
          expectedVersion: Number(activeClaim?.version ?? 1),
        }),
      }),
    onSuccess: () => {
      setConfirmState(null);
      setOfficerRationale('');
      setFeedback({ kind: 'success', message: 'Claim assessment recorded and policyholder notified.' });
      void qc.invalidateQueries({ queryKey: ['claims'] });
      void qc.invalidateQueries({ queryKey: ['claim-detail', selectedId] });
    },
    onError: (err) => {
      setConfirmState(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const appealMut = useMutation({
    mutationFn: () =>
      apiFetch(`/claims/${selectedId}/appeal`, {
        method: 'POST',
        body: JSON.stringify({ reason: appealReason }),
      }),
    onSuccess: () => {
      setAppealReason('');
      setFeedback({ kind: 'success', message: 'Appeal submitted to Claims Officer queue.' });
      void qc.invalidateQueries({ queryKey: ['claims'] });
      void qc.invalidateQueries({ queryKey: ['claim-detail', selectedId] });
    },
    onError: (err) => setFeedback({ kind: 'error', message: (err as Error).message }),
  });

  const appealDecideMut = useMutation({
    mutationFn: ({ appealId, decision }: { appealId: string; decision: 'overturned_approved' | 'upheld_rejection' }) =>
      apiFetch(`/appeals/${appealId}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          notes: appealDecisionNotes || 'Appeal reviewed against policy schedule and supporting evidence.',
        }),
      }),
    onSuccess: () => {
      setConfirmState(null);
      setAppealDecisionNotes('');
      setFeedback({ kind: 'success', message: 'Appeal decision recorded.' });
      void qc.invalidateQueries({ queryKey: ['claims'] });
      void qc.invalidateQueries({ queryKey: ['claim-detail', selectedId] });
    },
    onError: (err) => {
      setConfirmState(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const settleMut = useMutation({
    mutationFn: () =>
      apiFetch(`/claims/${selectedId}/settle`, {
        method: 'POST',
        body: JSON.stringify({
          payoutAccountMasked: 'ACH-****-9412',
          idempotencyKey: `ui-settle-${selectedId}`,
        }),
      }),
    onSuccess: () => {
      setConfirmState(null);
      setFeedback({ kind: 'success', message: 'Claim settlement payout issued and recorded.' });
      void qc.invalidateQueries({ queryKey: ['claims'] });
      void qc.invalidateQueries({ queryKey: ['claim-detail', selectedId] });
    },
    onError: (err) => {
      setConfirmState(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDocFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      setDocBase64(comma === -1 ? result : result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  };

  const token = getStoredTokens().accessToken ?? '';

  return (
    <AppShell>
      <div className="space-y-6">
        <SectionGuide
          title="Claims lifecycle, evidence & settlement"
          body="Policyholders file claims and upload evidence; Claims Officers verify rules and decide; Finance Officers issue single, duplicate-proof payouts."
        />

        {feedback && (
          <FeedbackBanner kind={feedback.kind} message={feedback.message} onDismiss={() => setFeedback(null)} />
        )}

        {user?.role === 'policyholder' && policies.length > 0 && (
          <form
            className="ledger-card p-6"
            onSubmit={(e) => {
              e.preventDefault();
              fileClaimMut.mutate();
            }}
          >
            <h2 className="text-base font-medium text-ink">File a new claim</h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="c-pol" className="block text-xs font-medium text-ink-secondary">Policy</label>
                <select id="c-pol" value={policyId} onChange={(e) => setPolicyId(e.target.value)} className="ledger-input mt-1 w-full">
                  {policies.map((p) => (
                    <option key={String(p.id)} value={String(p.id)}>
                      {String(p.policy_number)} · {String(p.product_name)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="c-type" className="block text-xs font-medium text-ink-secondary">Incident peril</label>
                <input
                  id="c-type"
                  type="text"
                  required
                  value={claimType}
                  onChange={(e) => setClaimType(e.target.value)}
                  placeholder="collision, theft, windstorm"
                  className="ledger-input mt-1 w-full"
                />
              </div>
              <div>
                <label htmlFor="c-date" className="block text-xs font-medium text-ink-secondary">Incident date</label>
                <input id="c-date" type="date" required value={incidentDate} onChange={(e) => setIncidentDate(e.target.value)} className="ledger-input mt-1 w-full" />
              </div>
              <div>
                <label htmlFor="c-amt" className="block text-xs font-medium text-ink-secondary">Claimed amount ($)</label>
                <input id="c-amt" type="number" min={10} required value={claimedAmount} onChange={(e) => setClaimedAmount(e.target.value)} className="ledger-input mt-1 w-full font-mono tabular-nums" />
              </div>
              <div>
                <label htmlFor="c-loc" className="block text-xs font-medium text-ink-secondary">Location</label>
                <input id="c-loc" type="text" required value={incidentLocation} onChange={(e) => setIncidentLocation(e.target.value)} className="ledger-input mt-1 w-full" />
              </div>
              <div>
                <label htmlFor="c-ref" className="block text-xs font-medium text-ink-secondary">Incident ref (dedup key)</label>
                <input
                  id="c-ref"
                  type="text"
                  value={incidentRef}
                  onChange={(e) => setIncidentRef(e.target.value)}
                  placeholder="e.g. INC-2026-501"
                  className="ledger-input mt-1 w-full font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="c-desc" className="block text-xs font-medium text-ink-secondary">Incident description</label>
                <input
                  id="c-desc"
                  type="text"
                  required
                  minLength={10}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Briefly explain what happened"
                  className="ledger-input mt-1 w-full"
                />
              </div>
            </div>
            <div className="mt-4">
              <button
                type="submit"
                disabled={fileClaimMut.isPending}
                className="rounded-[8px] bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {fileClaimMut.isPending ? 'Submitting claim…' : 'Submit claim'}
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="ledger-card p-5">
            <h2 className="text-base font-medium text-ink">Claims ({claims.length})</h2>
            {isLoading ? (
              <p className="mt-4 text-sm text-ink-muted">Loading claims…</p>
            ) : claims.length === 0 ? (
              <p className="mt-4 text-sm text-ink-muted">No claims in your queue.</p>
            ) : (
              <div className="mt-4 space-y-2.5">
                {claims.map((c) => {
                  const active = String(c.id) === selectedId;
                  return (
                    <button
                      key={String(c.id)}
                      type="button"
                      onClick={() => setSelectedId(String(c.id))}
                      className={`w-full rounded-[10px] border p-3.5 text-left transition-colors ${
                        active ? 'border-accent bg-accent-soft/60' : 'border-[rgba(31,27,22,0.09)] bg-paper hover:bg-raised/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium text-ink">{String(c.claim_number)}</span>
                        <StatusBadge status={String(c.status)} />
                      </div>
                      <div className="mt-1 text-sm font-medium capitalize text-ink">
                        {String(c.claim_type)} · {String(c.policy_number)}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-xs text-ink-secondary">
                        <span>{String(c.policyholder_name)}</span>
                        <span className="font-mono tabular-nums">{formatCurrency(String(c.claimed_amount))}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-6 lg:col-span-2">
            {activeClaim && (
              <>
                <ClaimLifecycleGraph currentStatus={String(activeClaim.status)} />

                <div className="ledger-card p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="font-mono text-xs text-ink-muted">
                        {String(activeClaim.claim_number)} · Policy {String(activeClaim.policy_number)}
                      </div>
                      <h2 className="mt-0.5 text-lg font-medium capitalize text-ink">
                        {String(activeClaim.claim_type)} claim ({String(activeClaim.policyholder_name)})
                      </h2>
                      <p className="mt-1 text-sm text-ink-secondary">{String(activeClaim.description)}</p>
                    </div>
                    <StatusBadge status={String(activeClaim.status)} />
                  </div>

                  <div className="mt-5 grid grid-cols-2 gap-3 rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-paper p-3.5 text-sm sm:grid-cols-4">
                    <div>
                      <div className="text-xs text-ink-muted">Claimed</div>
                      <div className="mt-0.5 font-mono font-medium text-ink tabular-nums">{formatCurrency(String(activeClaim.claimed_amount))}</div>
                    </div>
                    <div>
                      <div className="text-xs text-ink-muted">Payable cap</div>
                      <div className="mt-0.5 font-mono font-medium text-ink tabular-nums">{formatCurrency(String(activeClaim.calculated_payable_cap))}</div>
                    </div>
                    <div>
                      <div className="text-xs text-ink-muted">Approved</div>
                      <div className="mt-0.5 font-mono font-medium text-accent tabular-nums">
                        {activeClaim.approved_amount != null ? formatCurrency(String(activeClaim.approved_amount)) : 'Pending'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-ink-muted">Incident date</div>
                      <div className="mt-0.5 font-mono text-xs text-ink">{formatShortDate(String(activeClaim.incident_date))}</div>
                    </div>
                  </div>

                  {/* Eligibility rule output */}
                  <div className="mt-4 rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-raised/50 p-3 text-xs">
                    <span className="font-medium text-ink">
                      Eligibility rule check ({String(activeClaim.rule_version)}):{' '}
                    </span>
                    <span className={activeClaim.eligibility_passed ? 'text-positive' : 'text-negative'}>
                      {((activeClaim.eligibility_reasons as string[]) ?? []).join('; ')}
                    </span>
                  </div>

                  {/* Evidence Documents */}
                  <div className="mt-6 border-t border-[rgba(31,27,22,0.08)] pt-5">
                    <div className="flex items-center gap-2">
                      <FileCheck2 className="h-4 w-4 text-ink-muted" strokeWidth={1.5} />
                      <h3 className="text-sm font-medium text-ink">Supporting evidence ({detailData?.documents.length ?? 0})</h3>
                    </div>

                    <div className="mt-3 space-y-2">
                      {(detailData?.documents ?? []).map((d) => (
                        <div key={String(d.id)} className="flex items-center justify-between rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-paper px-3 py-2 text-xs">
                          <div>
                            <span className="font-medium text-ink">{String(d.file_name)}</span>
                            <span className="ml-2 font-mono text-ink-muted">{String(d.doc_category)}</span>
                          </div>
                          {['policyholder', 'claims_officer', 'administrator'].includes(user?.role ?? '') && (
                            <a
                              href={`${String(d.downloadPath)}&access_token=${encodeURIComponent(token)}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                            >
                              <Download className="h-3.5 w-3.5" /> View
                            </a>
                          )}
                        </div>
                      ))}
                    </div>

                    {['policyholder', 'claims_officer'].includes(user?.role ?? '') && (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <select
                          value={docCategory}
                          onChange={(e) => setDocCategory(e.target.value as typeof docCategory)}
                          className="ledger-input py-1.5 text-xs"
                        >
                          <option value="invoice">Repair / Medical Invoice</option>
                          <option value="police_report">Police Report</option>
                          <option value="photo">Incident Photo</option>
                          <option value="identity">Identity Proof</option>
                        </select>
                        <input
                          type="file"
                          onChange={handleFilePick}
                          className="text-xs text-ink-secondary file:mr-2 file:rounded-[6px] file:border file:border-[rgba(31,27,22,0.14)] file:bg-raised file:px-2.5 file:py-1 file:text-xs"
                        />
                        <button
                          type="button"
                          disabled={uploadDocMut.isPending}
                          onClick={() => uploadDocMut.mutate()}
                          className="inline-flex items-center gap-1.5 rounded-[8px] border border-[rgba(31,27,22,0.16)] bg-raised px-3 py-1.5 text-xs font-medium text-ink hover:bg-[#e5ded2]"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          {uploadDocMut.isPending ? 'Uploading…' : 'Upload evidence'}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Claims Officer Adjudication Controls */}
                  {user?.role === 'claims_officer' &&
                    ['submitted', 'completeness_check', 'under_review'].includes(String(activeClaim.status)) && (
                      <div className="mt-6 border-t border-[rgba(31,27,22,0.08)] pt-5">
                        <h3 className="text-sm font-medium text-ink">Officer adjudication decision</h3>
                        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label htmlFor="off-amt" className="block text-xs text-ink-secondary">Approved payout ($)</label>
                            <input
                              id="off-amt"
                              type="number"
                              value={officerAmount}
                              onChange={(e) => setOfficerAmount(e.target.value)}
                              className="ledger-input mt-1 w-full font-mono tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label htmlFor="off-rat" className="block text-xs text-ink-secondary">Decision rationale</label>
                            <input
                              id="off-rat"
                              type="text"
                              value={officerRationale}
                              onChange={(e) => setOfficerRationale(e.target.value)}
                              placeholder="Explain verification outcome"
                              className="ledger-input mt-1 w-full"
                            />
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmState({ type: 'assess', decision: 'approve' })}
                            className="rounded-[8px] bg-accent px-3.5 py-2 text-xs font-medium text-white hover:bg-accent-hover"
                          >
                            Approve claim
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmState({ type: 'assess', decision: 'reject' })}
                            className="rounded-[8px] border border-[#e5b8b8] bg-[#fbeaea] px-3.5 py-2 text-xs font-medium text-negative"
                          >
                            Reject claim
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmState({ type: 'assess', decision: 'request_info' })}
                            className="rounded-[8px] border border-[rgba(31,27,22,0.16)] bg-raised px-3.5 py-2 text-xs font-medium text-ink"
                          >
                            Request more info
                          </button>
                        </div>
                      </div>
                    )}

                  {/* Policyholder Appeal Form */}
                  {user?.role === 'policyholder' && activeClaim.status === 'rejected' && (
                    <div className="mt-6 border-t border-[rgba(31,27,22,0.08)] pt-5">
                      <h3 className="text-sm font-medium text-ink">Submit an appeal</h3>
                      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          value={appealReason}
                          onChange={(e) => setAppealReason(e.target.value)}
                          placeholder="Provide additional context for reconsideration"
                          className="ledger-input flex-1"
                        />
                        <button
                          type="button"
                          disabled={appealMut.isPending || appealReason.length < 5}
                          onClick={() => appealMut.mutate()}
                          className="rounded-[8px] bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                        >
                          File appeal
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Appeals History & Officer Decision */}
                  {(detailData?.appeals ?? []).length > 0 && (
                    <div className="mt-6 border-t border-[rgba(31,27,22,0.08)] pt-5">
                      <h3 className="text-sm font-medium text-ink">Appeals</h3>
                      <div className="mt-2 space-y-2">
                        {(detailData?.appeals ?? []).map((ap) => (
                          <div key={String(ap.id)} className="rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-paper p-3 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-mono font-medium text-ink">{String(ap.appeal_number)}</span>
                              <StatusBadge status={String(ap.decision)} />
                            </div>
                            <p className="mt-1 text-ink-secondary">{String(ap.reason)}</p>
                            {user?.role === 'claims_officer' && ap.decision === 'pending' && (
                              <div className="mt-3 flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  value={appealDecisionNotes}
                                  onChange={(e) => setAppealDecisionNotes(e.target.value)}
                                  placeholder="Appeal review notes"
                                  className="ledger-input flex-1 py-1 text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmState({ type: 'appeal_decision', appealId: String(ap.id), decision: 'overturned_approved' })
                                  }
                                  className="rounded bg-accent px-2.5 py-1.5 font-medium text-white"
                                >
                                  Overturn & approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmState({ type: 'appeal_decision', appealId: String(ap.id), decision: 'upheld_rejection' })
                                  }
                                  className="rounded border border-[#e5b8b8] bg-[#fbeaea] px-2.5 py-1.5 font-medium text-negative"
                                >
                                  Uphold rejection
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Finance Officer Payout Settlement */}
                  {user?.role === 'finance_officer' && activeClaim.status === 'approved' && (
                    <div className="mt-6 border-t border-[rgba(31,27,22,0.08)] pt-5">
                      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[10px] border border-accent/30 bg-accent-soft/50 p-4">
                        <div>
                          <div className="text-sm font-medium text-ink">Ready for Finance settlement payout</div>
                          <div className="mt-0.5 text-xs text-ink-secondary">
                            Approved amount <span className="font-mono font-medium text-ink">{formatCurrency(String(activeClaim.approved_amount))}</span> · Protected against duplicate payout
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setConfirmState({ type: 'settle' })}
                          className="rounded-[8px] bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent-hover"
                        >
                          Issue settlement payout
                        </button>
                      </div>
                    </div>
                  )}

                  {detailData?.settlement && (
                    <div className="mt-6 rounded-[10px] border border-[#b8d8c5] bg-[#eaf4ee]/60 p-4 text-xs">
                      <div className="font-medium text-ink">
                        Settlement paid: {String(detailData.settlement.settlement_number)} ({formatCurrency(String(detailData.settlement.amount))})
                      </div>
                      <div className="mt-1 font-mono text-ink-secondary">
                        Payee: {String(detailData.settlement.payee_name)} · {String(detailData.settlement.payout_account_masked)} · Ref{' '}
                        {String(detailData.settlement.payment_provider_ref)}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <ConfirmModal
        open={confirmState?.type === 'assess'}
        title={
          confirmState?.type === 'assess' && confirmState.decision === 'approve'
            ? 'Confirm claim approval'
            : confirmState?.type === 'assess' && confirmState.decision === 'reject'
            ? 'Confirm claim rejection'
            : 'Request additional evidence'
        }
        summary="This records an immutable adjudication decision in the audit trail and queues a policyholder notification."
        details={
          activeClaim && confirmState?.type === 'assess'
            ? [
                { label: 'Claim', value: String(activeClaim.claim_number) },
                { label: 'Decision', value: confirmState.decision.replace(/_/g, ' ') },
                {
                  label: 'Approved payout',
                  value: confirmState.decision === 'approve' ? formatCurrency(officerAmount) : '$0.00',
                },
              ]
            : []
        }
        danger={confirmState?.type === 'assess' && confirmState.decision === 'reject'}
        confirmLabel="Confirm decision"
        busy={assessMut.isPending}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => confirmState?.type === 'assess' && assessMut.mutate(confirmState.decision)}
      />

      <ConfirmModal
        open={confirmState?.type === 'settle'}
        title="Confirm claim settlement payout"
        summary="Disburses a single idempotent payout for this approved claim. Re-submitting or double-paying the same claim is blocked by the database."
        details={
          activeClaim
            ? [
                { label: 'Claim', value: String(activeClaim.claim_number) },
                { label: 'Payee', value: String(activeClaim.policyholder_name) },
                { label: 'Payout account', value: 'ACH-****-9412' },
                { label: 'Payout amount', value: formatCurrency(String(activeClaim.approved_amount)) },
              ]
            : []
        }
        confirmLabel="Disburse payout"
        busy={settleMut.isPending}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => settleMut.mutate()}
      />

      <ConfirmModal
        open={confirmState?.type === 'appeal_decision'}
        title="Confirm appeal decision"
        summary="Updates the appeal status and transitions the claim accordingly."
        confirmLabel="Record appeal decision"
        busy={appealDecideMut.isPending}
        onCancel={() => setConfirmState(null)}
        onConfirm={() =>
          confirmState?.type === 'appeal_decision' &&
          appealDecideMut.mutate({ appealId: confirmState.appealId, decision: confirmState.decision })
        }
      />
    </AppShell>
  );
}
