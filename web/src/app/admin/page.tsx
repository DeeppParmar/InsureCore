'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import React, { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { ConfirmModal, FeedbackBanner, SectionGuide, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatShortDate, type UserRole } from '@/lib/format';

export default function AdminPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [roleEdit, setRoleEdit] = useState<{ user: Record<string, unknown>; nextRole: UserRole } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-overview'],
    enabled: user?.role === 'administrator',
    queryFn: () =>
      apiFetch<{
        users: Array<Record<string, unknown>>;
        hierarchy: Record<string, { tier: number; label: string; scopeSummary: string }>;
        auditLogs: Array<Record<string, unknown>>;
        outbox: Array<Record<string, unknown>>;
        webhooks: Array<Record<string, unknown>>;
      }>('/admin/overview'),
  });

  const roleMut = useMutation({
    mutationFn: ({ id, role }: { id: string; role: UserRole }) =>
      apiFetch(`/admin/users/${id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    onSuccess: () => {
      setRoleEdit(null);
      setFeedback({ kind: 'success', message: 'User role scope updated and recorded in audit trail.' });
      void qc.invalidateQueries({ queryKey: ['admin-overview'] });
    },
    onError: (err) => {
      setRoleEdit(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const replayMut = useMutation({
    mutationFn: (outboxId: string) => apiFetch(`/admin/outbox/${outboxId}/replay`, { method: 'POST', body: '{}' }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: 'Dead-letter notification replayed and delivered.' });
      void qc.invalidateQueries({ queryKey: ['admin-overview'] });
    },
    onError: (err) => setFeedback({ kind: 'error', message: (err as Error).message }),
  });

  return (
    <AppShell>
      <div className="space-y-6">
        <SectionGuide
          title="Role hierarchy, immutable audit trail & outbox recovery"
          body="Administrators govern role scopes and system recovery without mixing into claim payouts or underwriting decisions."
        />

        {feedback && (
          <FeedbackBanner kind={feedback.kind} message={feedback.message} onDismiss={() => setFeedback(null)} />
        )}

        {isLoading || !data ? (
          <div className="ledger-card p-6 text-sm text-ink-muted">Loading governance console…</div>
        ) : (
          <>
            <div className="ledger-card overflow-hidden">
              <div className="border-b border-[rgba(31,27,22,0.08)] px-6 py-4">
                <h2 className="text-base font-medium text-ink">Users & least-privilege role hierarchy</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[rgba(31,27,22,0.08)] bg-raised/50 text-xs text-ink-muted">
                    <tr>
                      <th className="px-5 py-3 font-medium">User</th>
                      <th className="px-5 py-3 font-medium">Current role</th>
                      <th className="px-5 py-3 font-medium">Scope summary</th>
                      <th className="px-5 py-3 font-medium text-right">Reassign role</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(31,27,22,0.08)]">
                    {data.users.map((u) => {
                      const currentRole = String(u.role) as UserRole;
                      const meta = data.hierarchy[currentRole];
                      return (
                        <tr key={String(u.id)}>
                          <td className="px-5 py-3">
                            <div className="font-medium text-ink">{String(u.full_name)}</div>
                            <div className="font-mono text-xs text-ink-muted">{String(u.email)}</div>
                          </td>
                          <td className="px-5 py-3">
                            <span className="font-medium text-ink">{meta?.label ?? currentRole}</span>
                            <div className="font-mono text-[11px] text-ink-muted">Tier {meta?.tier ?? 1}</div>
                          </td>
                          <td className="px-5 py-3 text-xs text-ink-secondary">{meta?.scopeSummary}</td>
                          <td className="px-5 py-3 text-right">
                            <select
                              aria-label={`Role for ${String(u.full_name)}`}
                              value={currentRole}
                              disabled={String(u.id) === user?.id}
                              onChange={(e) => setRoleEdit({ user: u, nextRole: e.target.value as UserRole })}
                              className="ledger-input py-1.5 text-xs disabled:opacity-50"
                            >
                              {Object.entries(data.hierarchy).map(([roleKey, info]) => (
                                <option key={roleKey} value={roleKey}>
                                  Tier {info.tier} · {info.label}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="ledger-card p-5">
                <h2 className="text-base font-medium text-ink">Notification outbox & dead-letter replay</h2>
                <div className="mt-4 space-y-2.5">
                  {data.outbox.slice(0, 10).map((o) => (
                    <div key={String(o.id)} className="flex items-center justify-between gap-3 rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-paper p-3 text-xs">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-medium text-ink">{String(o.event_type)}</span>
                          <StatusBadge status={String(o.status)} />
                        </div>
                        <div className="mt-1 text-ink-muted">
                          {String(o.channel).toUpperCase()} → {String(o.recipient_email)}
                        </div>
                        {Boolean(o.last_error) && <div className="mt-1 text-negative">{String(o.last_error)}</div>}
                      </div>
                      {o.status === 'dead_letter' && (
                        <button
                          type="button"
                          disabled={replayMut.isPending}
                          onClick={() => replayMut.mutate(String(o.id))}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent-hover"
                        >
                          <RefreshCw className="h-3.5 w-3.5" /> Replay
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="ledger-card p-5">
                <h2 className="text-base font-medium text-ink">Immutable audit trail</h2>
                <div tabIndex={0} aria-label="Immutable audit trail" className="mt-4 max-h-[380px] space-y-2 overflow-y-auto pr-1 focus:outline-2 focus:outline-accent">
                  {data.auditLogs.slice(0, 20).map((a) => (
                    <div key={String(a.id)} className="rounded-[8px] border border-[rgba(31,27,22,0.08)] bg-paper p-2.5 text-xs">
                      <div className="flex items-center justify-between font-medium text-ink">
                        <span>{String(a.action)}</span>
                        <span className="font-mono text-ink-muted">{String(a.actor_role)}</span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-ink-muted">
                        {String(a.entity_type)} · {formatShortDate(String(a.created_at))} · req {String(a.request_id).slice(0, 8)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <ConfirmModal
        open={Boolean(roleEdit)}
        title="Confirm role scope change"
        summary="Changing a user role immediately alters their workspace access and server-side RBAC permissions."
        details={
          roleEdit
            ? [
                { label: 'User', value: String(roleEdit.user.full_name) },
                { label: 'From role', value: String(roleEdit.user.role) },
                { label: 'To role', value: roleEdit.nextRole },
              ]
            : []
        }
        confirmLabel="Update user role"
        busy={roleMut.isPending}
        onCancel={() => setRoleEdit(null)}
        onConfirm={() => roleEdit && roleMut.mutate({ id: String(roleEdit.user.id), role: roleEdit.nextRole })}
      />
    </AppShell>
  );
}
