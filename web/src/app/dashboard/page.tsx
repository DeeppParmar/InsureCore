'use client';

import { useQuery } from '@tanstack/react-query';
import React from 'react';
import { AppShell } from '@/components/AppShell';
import { RoleDashboard } from '@/components/RoleDashboards';
import { FeedbackBanner } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function DashboardPage() {
  const { user } = useAuth();

  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboard', user?.id, user?.role],
    enabled: Boolean(user),
    queryFn: async () => {
      const role = user!.role;
      const result: Record<string, unknown> = {};

      if (role === 'policyholder') {
        const [p, b, c] = await Promise.all([
          apiFetch<{ policies: unknown[] }>('/policies'),
          apiFetch<{ invoices: unknown[] }>('/billing/invoices'),
          apiFetch<{ claims: unknown[] }>('/claims'),
        ]);
        result.policies = p.policies;
        result.invoices = b.invoices;
        result.claims = c.claims;
      } else if (role === 'agent') {
        const [q, p, b] = await Promise.all([
          apiFetch<{ quotes: unknown[] }>('/quotes'),
          apiFetch<{ policies: unknown[]; renewals: unknown[] }>('/policies'),
          apiFetch<{ invoices: unknown[] }>('/billing/invoices'),
        ]);
        result.quotes = q.quotes;
        result.policies = p.policies;
        result.renewals = p.renewals;
        result.invoices = b.invoices;
      } else if (role === 'underwriter') {
        const [q, p, a] = await Promise.all([
          apiFetch<{ quotes: unknown[] }>('/quotes'),
          apiFetch<{ policies: unknown[]; endorsements: unknown[]; renewals: unknown[] }>('/policies'),
          apiFetch<{ summary: unknown }>('/analytics/claims-summary'),
        ]);
        result.quotes = q.quotes;
        result.policies = p.policies;
        result.endorsements = p.endorsements;
        result.renewals = p.renewals;
        result.analytics = a.summary;
      } else if (role === 'claims_officer') {
        const [c, a] = await Promise.all([
          apiFetch<{ claims: unknown[] }>('/claims'),
          apiFetch<{ summary: unknown }>('/analytics/claims-summary'),
        ]);
        result.claims = c.claims;
        result.analytics = a.summary;
      } else if (role === 'finance_officer') {
        const [b, c] = await Promise.all([
          apiFetch<{ invoices: unknown[] }>('/billing/invoices'),
          apiFetch<{ claims: unknown[] }>('/claims'),
        ]);
        result.invoices = b.invoices;
        result.claims = c.claims;
      } else if (role === 'administrator') {
        const adminOverview = await apiFetch<Record<string, unknown>>('/admin/overview');
        result.adminOverview = adminOverview;
      }

      return result;
    },
  });

  return (
    <AppShell>
      {error && <FeedbackBanner kind="error" message={(error as Error).message} />}
      {isLoading || !user ? (
        <div className="ledger-card p-8 text-sm text-ink-muted">Loading workspace summary…</div>
      ) : (
        <RoleDashboard role={user.role} data={data ?? {}} />
      )}
    </AppShell>
  );
}
