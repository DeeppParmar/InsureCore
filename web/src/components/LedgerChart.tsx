'use client';

import React from 'react';

export interface ChartDatum {
  label: string;
  value: number;
  highlight?: boolean;
  meta?: string;
}

/**
 * Unslopped horizontal/vertical ledger chart with muted grid, mono labels, and one accent bar.
 */
export function LedgerChart({
  title,
  subtitle,
  data,
  unit = '',
}: {
  title: string;
  subtitle: string;
  data: ChartDatum[];
  unit?: string;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));

  return (
    <div className="ledger-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-base font-medium text-ink">{title}</h3>
          <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
        </div>
        <span className="font-mono text-xs text-ink-muted tabular-nums">
          {data.length} series
        </span>
      </div>

      {data.length === 0 ? (
        <div className="mt-6 rounded-lg border border-dashed border-[rgba(31,27,22,0.14)] p-8 text-center text-sm text-ink-muted">
          No chart records available yet
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {data.map((item) => {
            const pct = Math.max(4, Math.round((item.value / max) * 100));
            return (
              <div key={item.label} className="grid grid-cols-[120px_1fr_84px] items-center gap-3 text-sm">
                <span className="truncate text-xs font-medium text-ink-secondary" title={item.label}>
                  {item.label}
                </span>
                <div className="h-3 w-full overflow-hidden rounded-[4px] bg-raised">
                  <div
                    className={`h-full rounded-[4px] transition-[width] duration-300 ease-unslop ${
                      item.highlight ? 'bg-accent' : 'bg-[#b5ac9d]'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="text-right font-mono text-xs font-medium text-ink tabular-nums">
                  {unit === '$' ? `$${item.value.toLocaleString('en-US', { minimumFractionDigits: 0 })}` : `${item.value}${unit}`}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
