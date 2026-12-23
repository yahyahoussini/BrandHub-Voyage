// Lines of the platform journal as GET /console-api/audit-log answers them.
export interface JournalLine {
  id: number;
  at: string;
  admin_id: string | null;
  admin_email: string | null;
  admin_full_name: string | null;
  /** 'agency.suspended', 'plan.updated'… */
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
}

export const JOURNAL_KEY = ['journal'] as const;

/** The families the journal can be filtered by (the server matches an action by its beginning). */
export const ACTION_FAMILIES = ['agency.', 'subscription.', 'plan.', 'admin.'] as const;

/** Every action the server writes; anything else is shown as the server names it. */
export const KNOWN_ACTIONS = [
  'agency.created',
  'agency.updated',
  'agency.activated',
  'agency.suspended',
  'agency.reactivated',
  'agency.closed',
  'agency.owner_password_reset',
  'subscription.created',
  'subscription.updated',
  'plan.created',
  'plan.updated',
  'plan.deactivated',
  'plan.deleted',
  'admin.setup',
  'admin.login',
  'admin.totp_enabled',
  'admin.password_changed',
  'admin.created',
  'admin.deactivated',
  'admin.reactivated',
  'admin.totp_reset',
  'admin.password_reset',
  'admin.locked',
  'admin.unlocked',
  'admin.reopened',
  'admin.unlock_failed',
  'admin.lock_ended',
] as const;
