'use client';

import { Shield } from 'lucide-react';
import { useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { FeedbackBanner } from '@/components/UiPrimitives';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const DEMO_ACCOUNTS = [
  {
    role: 'Policyholder',
    tier: 'Tier 1 · Customer',
    email: 'policyholder@insurecore.demo',
    summary: 'Request quotes, pay policy bills, upload claim documents, and track settlements.',
  },
  {
    role: 'Insurance Agent',
    tier: 'Tier 2 · Advisory',
    email: 'agent@insurecore.demo',
    summary: 'Prepare client quotes, bind approved policies, and initiate renewals.',
  },
  {
    role: 'Underwriter',
    tier: 'Tier 3 · Risk',
    email: 'underwriter@insurecore.demo',
    summary: 'Approve or decline referred high-coverage quotes and policy endorsements.',
  },
  {
    role: 'Claims Officer',
    tier: 'Tier 3 · Claims',
    email: 'claims@insurecore.demo',
    summary: 'Verify evidence completeness, check eligibility rules, and decide claims or appeals.',
  },
  {
    role: 'Finance Officer',
    tier: 'Tier 3 · Treasury',
    email: 'finance@insurecore.demo',
    summary: 'Confirm premium invoices and issue single, idempotent claim payouts.',
  },
  {
    role: 'Administrator',
    tier: 'Tier 4 · Governance',
    email: 'admin@insurecore.demo',
    summary: 'Manage user roles, audit immutable logs, and replay failed notifications.',
  },
];

export default function LoginPage() {
  const { user, login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('policyholder@insurecore.demo');
  const [password, setPassword] = useState('InsureCore2026!');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) router.replace('/dashboard');
  }, [user, router]);

  const submitLogin = async (targetEmail: string, targetPassword: string) => {
    setError('');
    setBusy(true);
    try {
      await login(targetEmail, targetPassword);
      router.replace('/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reach InsureCore API');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper px-4 py-10 md:py-16">
      <div className="mx-auto grid max-w-[1040px] grid-cols-1 gap-8 lg:grid-cols-[420px_1fr]">
        <div className="ledger-card p-7">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-accent text-white">
              <Shield className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <span className="text-lg font-semibold text-ink">InsureCore</span>
          </div>

          <h1 className="mt-6 text-2xl font-medium tracking-[-0.02em] text-ink">
            Sign in to your workspace
          </h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Each role opens a dedicated interface scoped strictly to its responsibilities.
          </p>

          {error && (
            <div className="mt-4">
              <FeedbackBanner kind="error" message={error} onDismiss={() => setError('')} />
            </div>
          )}

          <form
            className="mt-6 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitLogin(email, password);
            }}
          >
            <div>
              <label htmlFor="login-email" className="block text-xs font-medium text-ink-secondary">
                Email address
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="ledger-input mt-1.5 w-full"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-medium text-ink-secondary">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="ledger-input mt-1.5 w-full"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="h-10 w-full rounded-[8px] bg-accent text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>

        <div className="ledger-card p-7">
          <h2 className="text-base font-medium text-ink">Role hierarchy & quick workspace sign-in</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Select any synthetic demonstration account below to inspect its separate interface and permissions.
          </p>

          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {DEMO_ACCOUNTS.map((acct) => (
              <button
                key={acct.email}
                type="button"
                disabled={busy}
                onClick={() => {
                  setEmail(acct.email);
                  void submitLogin(acct.email, 'InsureCore2026!');
                }}
                className="flex flex-col justify-between rounded-[10px] border border-[rgba(31,27,22,0.1)] bg-paper p-4 text-left transition-colors hover:border-accent hover:bg-surface disabled:opacity-50"
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="whitespace-nowrap text-sm font-medium text-ink">{acct.role}</span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-ink-muted">{acct.tier}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">{acct.summary}</p>
                </div>
                <div className="mt-3 font-mono text-[11px] text-accent">{acct.email}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
