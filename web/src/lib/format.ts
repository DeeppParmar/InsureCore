export type UserRole =
  | 'policyholder'
  | 'agent'
  | 'underwriter'
  | 'claims_officer'
  | 'finance_officer'
  | 'administrator';

export interface NavItem {
  href: string;
  label: string;
  description: string;
  iconName: 'home' | 'calculator' | 'shield' | 'receipt' | 'file-text' | 'bar-chart' | 'settings';
}

export const ROLE_WORKSPACE: Record<
  UserRole,
  {
    title: string;
    subtitle: string;
    tierLabel: string;
    nav: NavItem[];
    allowedRoutes: string[];
  }
> = {
  policyholder: {
    title: 'Policyholder Portal',
    subtitle: 'View your active cover, pay policy bills, and submit or track claims',
    tierLabel: 'Tier 1 · Customer',
    nav: [
      { href: '/dashboard', label: 'My summary', description: 'Policies, bills, and open claims', iconName: 'home' },
      { href: '/quotes', label: 'Get a quote', description: 'Estimate cover and bind a policy', iconName: 'calculator' },
      { href: '/policies', label: 'My policies', description: 'Coverage limits, endorsements, and renewals', iconName: 'shield' },
      { href: '/billing', label: 'Billing & receipts', description: 'Pay premiums and view payment receipts', iconName: 'receipt' },
      { href: '/claims', label: 'Claims & evidence', description: 'File claims, upload documents, or appeal', iconName: 'file-text' },
    ],
    allowedRoutes: ['/dashboard', '/quotes', '/policies', '/billing', '/claims'],
  },
  agent: {
    title: 'Insurance Agent Desk',
    subtitle: 'Prepare client quotes, bind approved policies, and manage renewals',
    tierLabel: 'Tier 2 · Advisory',
    nav: [
      { href: '/dashboard', label: 'Agent desk', description: 'Book of business and pending quotes', iconName: 'home' },
      { href: '/quotes', label: 'Quote builder', description: 'Create and bind client quotes', iconName: 'calculator' },
      { href: '/policies', label: 'Client policies', description: 'Schedules, endorsements, and renewals', iconName: 'shield' },
      { href: '/billing', label: 'Client billing', description: 'Check premium payment status', iconName: 'receipt' },
    ],
    allowedRoutes: ['/dashboard', '/quotes', '/policies', '/billing'],
  },
  underwriter: {
    title: 'Underwriting Workbench',
    subtitle: 'Evaluate referred high-risk quotes, policy changes, and rating rule versions',
    tierLabel: 'Tier 3 · Risk Governance',
    nav: [
      { href: '/dashboard', label: 'Underwriting queue', description: 'Quotes and endorsements awaiting decision', iconName: 'home' },
      { href: '/quotes', label: 'Quote referrals', description: 'Approve or decline high-coverage quotes', iconName: 'calculator' },
      { href: '/policies', label: 'Policy changes', description: 'Review endorsements and renewal terms', iconName: 'shield' },
      { href: '/analytics', label: 'Risk insights', description: 'Advisory claim volumes and loss ratios', iconName: 'bar-chart' },
    ],
    allowedRoutes: ['/dashboard', '/quotes', '/policies', '/analytics'],
  },
  claims_officer: {
    title: 'Claims Review Workbench',
    subtitle: 'Check evidence completeness, verify policy eligibility, and decide claims',
    tierLabel: 'Tier 3 · Adjudication',
    nav: [
      { href: '/dashboard', label: 'Claims queue', description: 'Claims awaiting verification or appeal review', iconName: 'home' },
      { href: '/claims', label: 'Claims & evidence', description: 'Inspect files, verify rules, approve or reject', iconName: 'file-text' },
      { href: '/policies', label: 'Policy schedules', description: 'Read covered perils and exclusions', iconName: 'shield' },
      { href: '/analytics', label: 'Claims insights', description: 'Processing times and anomaly flags', iconName: 'bar-chart' },
    ],
    allowedRoutes: ['/dashboard', '/claims', '/policies', '/analytics'],
  },
  finance_officer: {
    title: 'Treasury & Settlements',
    subtitle: 'Confirm premium invoices and issue single, idempotent claim payouts',
    tierLabel: 'Tier 3 · Treasury',
    nav: [
      { href: '/dashboard', label: 'Treasury ledger', description: 'Premium collections and payouts ready', iconName: 'home' },
      { href: '/billing', label: 'Premium billing', description: 'Confirm payments and issue receipts', iconName: 'receipt' },
      { href: '/claims', label: 'Claim payouts', description: 'Settle approved claims without duplication', iconName: 'file-text' },
      { href: '/analytics', label: 'Loss ratio view', description: 'Claimed vs settled financial totals', iconName: 'bar-chart' },
    ],
    allowedRoutes: ['/dashboard', '/billing', '/claims', '/analytics'],
  },
  administrator: {
    title: 'Platform Governance',
    subtitle: 'Manage role assignments, inspect immutable audit records, and recover failed alerts',
    tierLabel: 'Tier 4 · System Admin',
    nav: [
      { href: '/dashboard', label: 'System overview', description: 'Platform health, queue status, and governance', iconName: 'home' },
      { href: '/analytics', label: 'Portfolio insights', description: 'Advisory claims and anomaly monitoring', iconName: 'bar-chart' },
      { href: '/admin', label: 'Roles, audit & recovery', description: 'User scopes, audit log, and outbox replay', iconName: 'settings' },
    ],
    allowedRoutes: ['/dashboard', '/analytics', '/admin'],
  },
};

export function formatCurrency(value: string | number | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '$0.00';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatShortDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toISOString().slice(0, 10);
}

const STATUS_LABELS: Record<string, string> = {
  quoted: 'Ready to bind',
  pending_underwriting: 'Needs underwriter review',
  approved: 'Approved',
  declined: 'Declined',
  bound: 'Active policy issued',
  active: 'Active',
  endorsed: 'Endorsed',
  expired: 'Expired',
  cancelled: 'Cancelled',
  unpaid: 'Payment due',
  paid: 'Paid',
  void: 'Void',
  submitted: 'Submitted',
  completeness_check: 'Evidence uploaded',
  under_review: 'Under officer review',
  rejected: 'Rejected',
  appealed: 'Appeal in review',
  settled: 'Paid & settled',
  closed: 'Closed',
  offered: 'Offer ready',
  accepted: 'Accepted',
  pending: 'Pending review',
  sent: 'Delivered',
  dead_letter: 'Delivery failed',
};

export function formatStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}

export function statusTone(status: string): 'positive' | 'warning' | 'negative' | 'accent' | 'neutral' {
  if (['active', 'approved', 'paid', 'settled', 'accepted', 'bound', 'sent', 'endorsed'].includes(status)) {
    return 'positive';
  }
  if (['pending_underwriting', 'under_review', 'completeness_check', 'appealed', 'unpaid', 'pending', 'offered', 'quoted'].includes(status)) {
    return 'warning';
  }
  if (['declined', 'rejected', 'dead_letter', 'cancelled', 'expired', 'failed'].includes(status)) {
    return 'negative';
  }
  if (['submitted'].includes(status)) return 'accent';
  return 'neutral';
}
