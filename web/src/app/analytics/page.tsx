'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import React from 'react';
import { AppShell } from '@/components/AppShell';
import { LedgerChart } from '@/components/LedgerChart';
import { FeedbackBanner, SectionGuide, StatCard } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency } from '@/lib/format';

export default function AnalyticsPage() {
  const { user } = useAuth();
  const { data, isLoading, error } = useQuery({
    queryKey: ['analytics', user?.role],
    enabled: Boolean(user),
    queryFn: () => apiFetch<{ summary: Record<string, unknown> }>('/analytics/claims-summary'),
  });

  const s = data?.summary;
  const byStatus = (s?.volumes_by_status as Record<string, number> | undefined) ?? {};
  const anomalies = (s?.anomalies as Array<Record<string, unknown>> | undefined) ?? [];

  return (
    <AppShell>
      <div className="space-y-6">
        <SectionGuide
          title="Advisory claims analytics (Python FastAPI)"
          body={String(
            s?.disclaimer ??
              'Synthetic operational indicators only; never automatically issues underwriting or payout decisions.'
          )}
        />

        {error && <FeedbackBanner kind="error" message={(error as Error).message} />}

        {isLoading || !s ? (
          <div className="ledger-card p-6 text-sm text-ink-muted">Running FastAPI analytics…</div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <StatCard label="Total claims" value={String(s.total_claims)} context={`Source: ${String(s.engine_source ?? 'python-fastapi')}`} />
              <StatCard label="Total claimed" value={formatCurrency(String(s.total_claimed_amount))} context={`Approved ${formatCurrency(String(s.total_approved_amount))}`} />
              <StatCard label="Loss ratio" value={`${String(s.loss_ratio_pct)}%`} context="Approved claims / earned premium" />
              <StatCard label="Avg turnaround" value={`${String(s.avg_processing_hours)}h`} context={`Median ${String(s.median_processing_hours)}h`} />
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <LedgerChart
                  title="Claim volumes by lifecycle status"
                  subtitle="Computed across synthetic policies and claims"
                  data={Object.entries(byStatus).map(([label, value], i) => ({
                    label: label.replace(/_/g, ' '),
                    value,
                    highlight: i === 0,
                  }))}
                />
              </div>

              <div className="ledger-card p-5">
                <h2 className="text-base font-medium text-ink">Anomaly indicators ({anomalies.length})</h2>
                <p className="mt-0.5 text-xs text-ink-muted">For human claims officer & underwriter inspection</p>
                <div className="mt-4 space-y-2.5">
                  {anomalies.length === 0 ? (
                    <p className="text-xs text-ink-muted">No anomaly flags triggered.</p>
                  ) : (
                    anomalies.map((a, idx) => (
                      <div key={idx} className="rounded-[8px] border border-[rgba(31,27,22,0.09)] bg-paper p-3 text-xs">
                        <div className="flex items-center justify-between font-medium text-ink">
                          <span className="inline-flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                            {String(a.indicator).replace(/_/g, ' ')}
                          </span>
                          <span className="font-mono text-ink-muted">{String(a.claim_number)}</span>
                        </div>
                        <p className="mt-1 text-ink-secondary">{String(a.detail)}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
