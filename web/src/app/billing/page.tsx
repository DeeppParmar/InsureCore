'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Receipt } from 'lucide-react';
import React, { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { ConfirmModal, FeedbackBanner, SectionGuide, StatCard, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatShortDate } from '@/lib/format';

export default function BillingPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [selectedInvoice, setSelectedInvoice] = useState<Record<string, unknown> | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'card_sandbox' | 'ach_sandbox' | 'wire_confirmed'>('card_sandbox');
  const [referenceNote, setReferenceNote] = useState('');
  const [receiptInvoice, setReceiptInvoice] = useState<Record<string, unknown> | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['invoices', user?.id],
    enabled: Boolean(user),
    queryFn: () => apiFetch<{ invoices: Array<Record<string, unknown>> }>('/billing/invoices'),
  });

  const payMut = useMutation({
    mutationFn: (invId: string) =>
      apiFetch<{ invoice: Record<string, unknown> }>(`/billing/invoices/${invId}/pay`, {
        method: 'POST',
        body: JSON.stringify({ paymentMethod, referenceNote: referenceNote || undefined }),
      }),
    onSuccess: (res) => {
      setSelectedInvoice(null);
      setReferenceNote('');
      setReceiptInvoice(res.invoice);
      setFeedback({
        kind: 'success',
        message: `Payment confirmed. Official receipt ${String(res.invoice.receipt_code)} issued.`,
      });
      void qc.invalidateQueries({ queryKey: ['invoices'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setSelectedInvoice(null);
      setFeedback({ kind: 'error', message: (err as Error).message });
    },
  });

  const invoices = data?.invoices ?? [];
  const unpaid = invoices.filter((i) => i.status === 'unpaid');
  const paid = invoices.filter((i) => i.status === 'paid');
  const dueSum = unpaid.reduce((s, i) => s + Number(i.amount_due ?? 0), 0);
  const paidSum = paid.reduce((s, i) => s + Number(i.amount_paid ?? 0), 0);

  const canConfirmPayment = ['policyholder', 'agent', 'finance_officer'].includes(user?.role ?? '');

  return (
    <AppShell>
      <div className="space-y-6">
        <SectionGuide
          title="Billing & premium payment confirmations"
          body="Review policy invoices, confirm payments through the payment sandbox, and keep official receipt numbers for audit verification."
        />

        {feedback && (
          <FeedbackBanner kind={feedback.kind} message={feedback.message} onDismiss={() => setFeedback(null)} />
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Amount due" value={formatCurrency(dueSum)} context={`${unpaid.length} unpaid invoice(s)`} />
          <StatCard label="Payments confirmed" value={formatCurrency(paidSum)} context={`${paid.length} settled bill(s)`} />
          <StatCard label="Total invoices" value={String(invoices.length)} context="Policy, endorsement, and renewal bills" />
        </div>

        {receiptInvoice && (
          <div className="ledger-card border-[#b8d8c5] bg-[#eaf4ee]/60 p-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 text-positive" />
                <div>
                  <h2 className="text-sm font-medium text-ink">Payment receipt confirmed</h2>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Invoice <span className="font-mono">{String(receiptInvoice.invoice_number)}</span> settled for{' '}
                    <span className="font-mono font-medium text-ink">{formatCurrency(String(receiptInvoice.amount_paid))}</span>
                  </p>
                  <div className="mt-2 flex flex-wrap gap-4 font-mono text-xs text-ink">
                    <span>Receipt: {String(receiptInvoice.receipt_code)}</span>
                    <span>Sandbox Ref: {String(receiptInvoice.payment_ref)}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReceiptInvoice(null)}
                className="text-xs font-medium text-ink-muted hover:text-ink"
              >
                Close receipt
              </button>
            </div>
          </div>
        )}

        <div className="ledger-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[rgba(31,27,22,0.08)] px-6 py-4">
            <div className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-ink-muted" strokeWidth={1.5} />
              <h2 className="text-base font-medium text-ink">Invoices & receipts</h2>
            </div>

            {canConfirmPayment && (
              <div className="flex items-center gap-2 text-xs">
                <label htmlFor="pay-method" className="text-ink-muted">
                  Payment method
                </label>
                <select
                  id="pay-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                  className="ledger-input py-1.5 text-xs"
                >
                  <option value="card_sandbox">Card Sandbox</option>
                  <option value="ach_sandbox">ACH Bank Sandbox</option>
                  <option value="wire_confirmed">Confirmed Wire Transfer</option>
                </select>
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="p-6 text-sm text-ink-muted">Loading billing ledger…</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[rgba(31,27,22,0.08)] bg-raised/50 text-xs text-ink-muted">
                  <tr>
                    <th className="px-5 py-3 font-medium">Invoice</th>
                    <th className="px-5 py-3 font-medium">Policy & description</th>
                    <th className="px-5 py-3 font-medium">Due date</th>
                    <th className="px-5 py-3 font-medium text-right">Amount</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">Receipt</th>
                    <th className="px-5 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(31,27,22,0.08)]">
                  {invoices.map((inv) => (
                    <tr key={String(inv.id)} className="hover:bg-raised/30">
                      <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs text-ink">{String(inv.invoice_number)}</td>
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-ink">{String(inv.policy_number)}</div>
                        <div className="text-xs text-ink-muted">{String(inv.description)}</div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs text-ink-muted">{formatShortDate(String(inv.due_date))}</td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right font-mono font-medium tabular-nums">{formatCurrency(String(inv.amount_due))}</td>
                      <td className="whitespace-nowrap px-5 py-3.5"><StatusBadge status={String(inv.status)} /></td>
                      <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs text-ink-secondary">
                        {inv.receipt_code ? String(inv.receipt_code) : '—'}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right">
                        {inv.status === 'unpaid' && canConfirmPayment ? (
                          <button
                            type="button"
                            onClick={() => setSelectedInvoice(inv)}
                            className="rounded-[6px] bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                          >
                            Pay & confirm
                          </button>
                        ) : inv.status === 'paid' ? (
                          <button
                            type="button"
                            onClick={() => setReceiptInvoice(inv)}
                            className="rounded-[6px] border border-[rgba(31,27,22,0.14)] bg-raised px-3 py-1.5 text-xs font-medium text-ink hover:bg-[#e5ded2]"
                          >
                            View receipt
                          </button>
                        ) : (
                          <span className="text-xs text-ink-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(selectedInvoice)}
        title="Confirm premium payment"
        summary="This records a confirmed payment against the selected invoice, issues an official receipt number, and sends a confirmation email."
        details={
          selectedInvoice
            ? [
                { label: 'Invoice', value: String(selectedInvoice.invoice_number) },
                { label: 'Policy', value: String(selectedInvoice.policy_number) },
                { label: 'Method', value: paymentMethod.replace(/_/g, ' ') },
                { label: 'Amount to charge', value: formatCurrency(String(selectedInvoice.amount_due)) },
              ]
            : []
        }
        confirmLabel="Confirm & pay now"
        busy={payMut.isPending}
        onCancel={() => setSelectedInvoice(null)}
        onConfirm={() => selectedInvoice && payMut.mutate(String(selectedInvoice.id))}
      />
    </AppShell>
  );
}
