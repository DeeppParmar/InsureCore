'use client';

import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import React, { useEffect } from 'react';
import { formatStatusLabel, statusTone } from '@/lib/format';

const TONE_CLASSES: Record<ReturnType<typeof statusTone>, { dot: string; text: string; bg: string }> = {
  positive: { dot: 'bg-positive', text: 'text-positive', bg: 'bg-[#eaf4ee]' },
  warning: { dot: 'bg-warning', text: 'text-warning', bg: 'bg-[#f8efe2]' },
  negative: { dot: 'bg-negative', text: 'text-negative', bg: 'bg-[#fbeaea]' },
  accent: { dot: 'bg-accent', text: 'text-accent', bg: 'bg-accent-soft' },
  neutral: { dot: 'bg-ink-muted', text: 'text-ink-secondary', bg: 'bg-raised' },
};

export function StatusBadge({ status }: { status: string }) {
  const tone = statusTone(status);
  const cls = TONE_CLASSES[tone];
  return (
    <span className={`inline-flex items-center gap-2 rounded-md px-2.5 py-1 text-xs font-medium ${cls.bg} ${cls.text}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${cls.dot}`} aria-hidden="true" />
      {formatStatusLabel(status)}
    </span>
  );
}

export function StatCard({
  label,
  value,
  context,
}: {
  label: string;
  value: string;
  context: string;
}) {
  return (
    <div className="ledger-card flex flex-col justify-between p-5">
      <span className="text-xs font-medium text-ink-muted">{label}</span>
      <div className="mt-2 text-[28px] font-medium leading-none tracking-[-0.02em] text-ink tabular-nums">
        {value}
      </div>
      <span className="mt-2 text-xs text-ink-secondary">{context}</span>
    </div>
  );
}

export function SectionGuide({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex items-start gap-3 rounded-[10px] border border-[rgba(31,27,22,0.09)] bg-raised/60 px-4 py-3 text-sm text-ink-secondary">
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} aria-hidden="true" />
      <div>
        <span className="font-medium text-ink">{title}: </span>
        <span>{body}</span>
      </div>
    </div>
  );
}

export function FeedbackBanner({
  kind,
  message,
  onDismiss,
}: {
  kind: 'success' | 'error';
  message: string;
  onDismiss?: () => void;
}) {
  const isErr = kind === 'error';
  return (
    <div
      role={isErr ? 'alert' : 'status'}
      className={`flex items-center justify-between gap-3 rounded-[10px] border px-4 py-3 text-sm ${
        isErr
          ? 'border-[#e5b8b8] bg-[#fbeaea] text-negative'
          : 'border-[#b8d8c5] bg-[#eaf4ee] text-positive'
      }`}
    >
      <div className="flex items-center gap-2.5">
        {isErr ? (
          <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
        ) : (
          <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.5} />
        )}
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="rounded p-1 hover:bg-black/5"
        >
          <X className="h-4 w-4" strokeWidth={1.5} />
        </button>
      )}
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  summary,
  details,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  summary: string;
  details?: Array<{ label: string; value: string }>;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="ledger-card w-full max-w-md p-6 shadow-lg">
        <h2 id="confirm-modal-title" className="text-lg font-medium text-ink">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-secondary">{summary}</p>

        {details && details.length > 0 && (
          <dl className="mt-4 space-y-2 rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-raised/60 p-3 text-sm">
            {details.map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-4">
                <dt className="text-ink-muted">{row.label}</dt>
                <dd className="font-mono text-xs font-medium text-ink tabular-nums">{row.value}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-[8px] border border-[rgba(31,27,22,0.16)] bg-raised px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-[#e5ded2] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`rounded-[8px] px-4 py-2 text-sm font-medium text-white transition-colors disabled:opacity-50 ${
              danger ? 'bg-negative hover:bg-[#991b1b]' : 'bg-accent hover:bg-accent-hover'
            }`}
          >
            {busy ? 'Processing…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
