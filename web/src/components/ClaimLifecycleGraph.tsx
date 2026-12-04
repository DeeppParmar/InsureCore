'use client';

import React from 'react';
import { formatStatusLabel } from '@/lib/format';

interface StageNode {
  id: string;
  label: string;
  hint: string;
}

const STAGES: StageNode[] = [
  { id: 'submitted', label: 'Submitted', hint: 'Policyholder files incident & amount' },
  { id: 'completeness_check', label: 'Evidence check', hint: 'Supporting documents uploaded' },
  { id: 'under_review', label: 'Officer review', hint: 'Claims officer checks eligibility' },
  { id: 'decision', label: 'Decision', hint: 'Approved or rejected with rationale' },
  { id: 'settled', label: 'Paid & settled', hint: 'Finance issues single payout' },
];

function resolveActiveIndex(status: string): number {
  if (status === 'submitted') return 0;
  if (status === 'completeness_check') return 1;
  if (status === 'under_review') return 2;
  if (status === 'approved' || status === 'rejected' || status === 'appealed' || status === 'closed') return 3;
  if (status === 'settled') return 4;
  return 0;
}

/**
 * Clean non-overlapping horizontal claim workflow graph.
 */
export function ClaimLifecycleGraph({ currentStatus }: { currentStatus: string }) {
  const activeIdx = resolveActiveIndex(currentStatus);

  return (
    <div className="ledger-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium text-ink">Claim progress map</h3>
          <p className="mt-0.5 text-xs text-ink-muted">
            Current stage: <span className="font-medium text-ink">{formatStatusLabel(currentStatus)}</span>
          </p>
        </div>
        {currentStatus === 'appealed' && (
          <span className="rounded-md bg-[#f8efe2] px-2.5 py-1 text-xs font-medium text-warning">
            Appeal branch active
          </span>
        )}
      </div>

      <div className="mt-5 overflow-x-auto pb-1">
        <div className="grid min-w-[680px] grid-cols-5 gap-3">
          {STAGES.map((stage, idx) => {
            const isPast = idx < activeIdx;
            const isCurrent = idx === activeIdx;
            const isRejected = isCurrent && (currentStatus === 'rejected' || currentStatus === 'closed');

            const labelText =
              stage.id === 'decision' && isCurrent
                ? formatStatusLabel(currentStatus)
                : stage.label;

            return (
              <div key={stage.id} className="relative flex flex-col">
                <div className="flex items-center">
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-mono font-medium tabular-nums ${
                      isRejected
                        ? 'border-negative bg-[#fbeaea] text-negative'
                        : isCurrent
                        ? 'border-accent bg-accent text-white'
                        : isPast
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-[rgba(31,27,22,0.16)] bg-raised text-ink-muted'
                    }`}
                  >
                    {idx + 1}
                  </div>
                  {idx < STAGES.length - 1 && (
                    <div
                      className={`ml-2 h-[2px] flex-1 ${
                        idx < activeIdx ? 'bg-accent' : 'bg-[rgba(31,27,22,0.12)]'
                      }`}
                    />
                  )}
                </div>
                <div className="mt-2.5 pr-2">
                  <div
                    className={`text-xs font-medium ${
                      isRejected ? 'text-negative' : isCurrent || isPast ? 'text-ink' : 'text-ink-muted'
                    }`}
                  >
                    {labelText}
                  </div>
                  <div className="mt-0.5 text-[11px] leading-snug text-ink-muted">{stage.hint}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
