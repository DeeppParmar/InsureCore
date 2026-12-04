'use client';

import {
  BarChart3,
  Calculator,
  FileText,
  Home,
  LogOut,
  Menu,
  Receipt,
  Settings,
  Shield,
  ShieldAlert,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { ROLE_WORKSPACE, type NavItem } from '@/lib/format';

function NavIcon({ name }: { name: NavItem['iconName'] }) {
  const props = { className: 'h-4 w-4 shrink-0', strokeWidth: 1.5, 'aria-hidden': true as const };
  switch (name) {
    case 'home':
      return <Home {...props} />;
    case 'calculator':
      return <Calculator {...props} />;
    case 'shield':
      return <Shield {...props} />;
    case 'receipt':
      return <Receipt {...props} />;
    case 'file-text':
      return <FileText {...props} />;
    case 'bar-chart':
      return <BarChart3 {...props} />;
    case 'settings':
      return <Settings {...props} />;
  }
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper text-sm text-ink-secondary">
        Loading workspace…
      </div>
    );
  }

  const workspace = ROLE_WORKSPACE[user.role];
  const isRouteAllowed = workspace.allowedRoutes.some((r) => pathname === r || pathname.startsWith(`${r}/`));

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  return (
    <div className="flex min-h-screen bg-paper text-ink">
      {/* Desktop Sidebar (248px) */}
      <aside className="hidden w-[248px] shrink-0 flex-col justify-between border-r border-[rgba(31,27,22,0.09)] bg-sidebar p-4 md:flex">
        <div>
          <div className="flex items-center gap-2.5 px-2 py-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-[6px] bg-accent text-white">
              <Shield className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <span className="text-[17px] font-semibold tracking-[-0.01em] text-ink">InsureCore</span>
          </div>

          <div className="mt-5 px-2">
            <div className="text-xs font-medium text-ink-muted">{workspace.tierLabel}</div>
            <div className="mt-0.5 text-sm font-medium text-ink">{workspace.title}</div>
          </div>

          <nav aria-label="Workspace navigation" className="mt-4 space-y-1">
            {workspace.nav.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex h-9 items-center gap-2.5 rounded-[8px] px-2.5 text-sm transition-colors ${
                    active
                      ? 'border border-[rgba(31,27,22,0.09)] bg-surface font-medium text-ink shadow-sm'
                      : 'text-ink-secondary hover:bg-raised/70 hover:text-ink'
                  }`}
                >
                  <span className="flex h-4 w-4 items-center justify-center text-ink-muted">
                    <NavIcon name={item.iconName} />
                  </span>
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-[rgba(31,27,22,0.09)] pt-4">
          <div className="px-2">
            <div className="truncate text-sm font-medium text-ink">{user.fullName}</div>
            <div className="truncate text-xs text-ink-muted">{user.email}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-3 flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-sm text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
          >
            <LogOut className="h-4 w-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-[rgba(31,27,22,0.09)] bg-surface px-4 md:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="rounded-[8px] border border-[rgba(31,27,22,0.12)] p-1.5 md:hidden"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
            <div>
              <h1 className="text-sm font-medium text-ink">{workspace.title}</h1>
              <p className="hidden text-xs text-ink-muted sm:block">{workspace.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded-md border border-[rgba(31,27,22,0.1)] bg-raised px-2.5 py-1 font-mono text-xs text-ink-secondary">
              {workspace.tierLabel}
            </span>
          </div>
        </header>

        {mobileOpen && (
          <nav className="border-b border-[rgba(31,27,22,0.09)] bg-sidebar p-3 md:hidden">
            <div className="space-y-1">
              {workspace.nav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className="flex h-9 items-center gap-2.5 rounded-[8px] px-2.5 text-sm text-ink hover:bg-surface"
                >
                  <NavIcon name={item.iconName} />
                  <span>{item.label}</span>
                </Link>
              ))}
              <button
                type="button"
                onClick={handleLogout}
                className="flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-sm text-negative hover:bg-surface"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.5} />
                <span>Sign out</span>
              </button>
            </div>
          </nav>
        )}

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-5 md:p-8">
          {isRouteAllowed ? (
            children
          ) : (
            <div className="ledger-card mx-auto mt-12 max-w-lg p-6 text-center">
              <ShieldAlert className="mx-auto h-8 w-8 text-negative" strokeWidth={1.5} />
              <h2 className="mt-3 text-lg font-medium text-ink">Access restricted for your role</h2>
              <p className="mt-1.5 text-sm text-ink-secondary">
                Your current workspace ({workspace.title}) does not permit access to this screen. Permissions are enforced both here and on the server.
              </p>
              <Link
                href="/dashboard"
                className="mt-5 inline-flex items-center rounded-[8px] bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
              >
                Return to my workspace
              </Link>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
