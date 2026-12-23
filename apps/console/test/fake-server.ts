// A stand-in for the server's /console-api, kept in memory: the same addresses, bodies, answers and refusal codes as
// apps/server/src/core/console.ts and apps/server/src/modules/console, so the screens are tested against the
// shapes they will really get. Installed in place of fetch; every call is recorded.
import { vi } from 'vitest';

export const TOTP_OK = '123456';
export const SETUP_CODE = 'setup-code-for-tests';

type Json = Record<string, any>;

export interface FakeAdmin {
  id: string;
  email: string;
  full_name: string;
  password: string;
  totp_secret: string | null;
  totp_enabled: boolean;
  is_active: boolean;
  /** The password was handed over by a colleague (temporary_password_hash = password_hash on the server). */
  temporary: boolean;
  must_enrol_totp: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface FakePlan extends Json {
  id: string;
  code: string;
  name: string;
  price_minor: number;
  currency: string;
  billing_period: 'month' | 'year';
  max_users: number | null;
  max_branches: number | null;
  max_bookings_per_month: number | null;
  features: Json;
  is_active: boolean;
  sort_order: number;
}

export interface FakeUser {
  id: string;
  email: string;
  full_name: string;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
  roles: string[];
  is_owner: boolean;
}

export interface FakeAgency extends Json {
  id: string;
  slug: string;
  legal_name: string;
  trade_name: string;
  status: 'trial' | 'active' | 'suspended' | 'closed';
  suspended_reason: string | null;
  users: FakeUser[];
  bookings_count: number;
  branches_count: number;
}

export interface FakeSubscription extends Json {
  id: string;
  agency_id: string;
  plan_id: string;
  status: 'trial' | 'active' | 'past_due' | 'cancelled' | 'expired';
  starts_on: string;
  ends_on: string | null;
  price_minor: number;
  currency: string;
  notes: string | null;
}

export interface FakeAuditLine {
  id: number;
  at: string;
  admin_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: Json;
  ip: string;
}

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: any;
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const refuse = (status: number, code: string, message: string, details?: unknown): never => {
  throw new Refusal(status, code, message, details);
};
const notFound = (what: string): never => refuse(404, 'not_found', `${what} not found`);
const rule = (code: string, message: string, details?: unknown): never => refuse(422, code, message, details);
const invalid = (path: string, message: string): never => refuse(400, 'validation', 'Invalid body', { issues: [{ path, message }] });

type Handler = (input: { params: Record<string, string>; query: URLSearchParams; body: any }) => unknown;

const OPEN = ['trial', 'active', 'past_due'];
const TODAY = '2027-03-10';
const NOW = '2027-03-10T09:30:00.000Z';

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export class FakeServer {
  admins: FakeAdmin[] = [];
  plans: FakePlan[] = [];
  agencies: FakeAgency[] = [];
  subscriptions: FakeSubscription[] = [];
  audit: FakeAuditLine[] = [];
  calls: Call[] = [];
  /** The signed-in administrator's id, as the session cookie would say. */
  sessionAdminId: string | null = null;
  totpPassed = false;
  /** The back office was closed since the password was typed: this browser no longer holds the key of the launch. */
  launchLost = false;
  /** The session is locked: every address but lock, unlock and logout answers 423. */
  locked = false;
  unlockFailures = 0;
  setupCode = SETUP_CODE;
  /** true: the host or the IP address is not accepted, every address answers a bare 404. */
  closedToThisAddress = false;
  /** Number of failed sign-ins after which the server throttles (8 in production). */
  throttleAfter = 8;
  failedLogins = 0;
  /** Temporary passwords handed out, newest last (what the screen must show exactly once). */
  issuedPasswords: string[] = [];
  /** Code → the refusal to answer on the next call of that "METHOD path", once. */
  private nextRefusals = new Map<string, Refusal>();
  private handlers: { method: string; pattern: RegExp; keys: string[]; handler: Handler }[] = [];
  private counter = 0;

  constructor() {
    this.routes();
  }

  // ── Test set-up ──

  id(): string {
    this.counter += 1;
    return `00000000-0000-4000-8000-${String(this.counter).padStart(12, '0')}`;
  }

  addAdmin(over: Partial<FakeAdmin> = {}): FakeAdmin {
    const admin: FakeAdmin = {
      id: this.id(),
      email: `admin${this.admins.length + 1}@brandhub.test`,
      full_name: 'Nadia Berrada',
      password: 'un-mot-de-passe-solide',
      totp_secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      totp_enabled: true,
      is_active: true,
      temporary: false,
      must_enrol_totp: false,
      last_login_at: null,
      created_at: '2027-01-04T08:00:00.000Z',
      ...over,
    };
    this.admins.push(admin);
    return admin;
  }

  /** Opens a session as if the administrator had signed in (password and authenticator code). */
  signedInAs(admin: FakeAdmin): void {
    this.sessionAdminId = admin.id;
    this.totpPassed = admin.totp_enabled;
  }

  addPlan(over: Partial<FakePlan> = {}): FakePlan {
    const plan: FakePlan = {
      id: this.id(),
      code: `plan-${this.plans.length + 1}`,
      name: 'Essentiel',
      price_minor: 49900,
      currency: 'MAD',
      billing_period: 'month',
      max_users: 5,
      max_branches: 1,
      max_bookings_per_month: 200,
      features: {},
      is_active: true,
      sort_order: 0,
      created_at: NOW,
      updated_at: NOW,
      ...over,
    };
    this.plans.push(plan);
    return plan;
  }

  addAgency(over: Partial<FakeAgency> = {}): FakeAgency {
    const n = this.agencies.length + 1;
    const agency: FakeAgency = {
      id: this.id(),
      slug: `agence-${n}`,
      legal_name: 'Atlas Horizons SARL',
      trade_name: 'Atlas Horizons',
      status: 'active',
      licence_type: 'ODV',
      licence_no: null,
      ice: null,
      rc: null,
      if_no: null,
      patente: null,
      cnss: null,
      city: 'Marrakech',
      address: null,
      phone: null,
      email: null,
      website: null,
      default_currency: 'MAD',
      default_locale: 'fr',
      timezone: 'Africa/Casablanca',
      suspended_reason: null,
      created_at: '2027-02-01T10:00:00.000Z',
      updated_at: '2027-02-01T10:00:00.000Z',
      users: [this.user({ email: `gerant${n}@atlas.test`, full_name: 'Yassine El Amrani', is_owner: true, roles: ['owner'] })],
      bookings_count: 12,
      branches_count: 1,
      ...over,
    };
    this.agencies.push(agency);
    return agency;
  }

  user(over: Partial<FakeUser> = {}): FakeUser {
    return {
      id: this.id(),
      email: 'agent@atlas.test',
      full_name: 'Salma Bennani',
      is_active: true,
      must_change_password: false,
      last_login_at: '2027-03-09T16:20:00.000Z',
      created_at: '2027-02-01T10:00:00.000Z',
      roles: ['agent'],
      is_owner: false,
      ...over,
    };
  }

  addSubscription(agency: FakeAgency, plan: FakePlan, over: Partial<FakeSubscription> = {}): FakeSubscription {
    const subscription: FakeSubscription = {
      id: this.id(),
      agency_id: agency.id,
      plan_id: plan.id,
      status: 'active',
      starts_on: '2027-01-01',
      ends_on: '2027-12-31',
      price_minor: plan.price_minor,
      currency: plan.currency,
      notes: null,
      created_at: NOW,
      updated_at: NOW,
      ...over,
    };
    this.subscriptions.push(subscription);
    return subscription;
  }

  /** The next call of this address is refused with this code, once. */
  refuseNext(method: string, path: string, status: number, code: string, message: string, details?: unknown): void {
    this.nextRefusals.set(`${method} ${path}`, new Refusal(status, code, message, details));
  }

  callsTo(method: string, path: string | RegExp): Call[] {
    return this.calls.filter((call) => call.method === method && (typeof path === 'string' ? call.path === path : path.test(call.path)));
  }

  install(): void {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => this.fetch(String(input), init));
  }

  // ── Transport ──

  private async fetch(address: string, init: RequestInit | undefined): Promise<Response> {
    const url = new URL(address, 'http://console.test');
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    if (!url.pathname.startsWith('/console-api/')) return answer(404, { error: { code: 'not_found', message: 'Not found' } });
    const path = url.pathname.slice('/console-api'.length);
    const body = typeof init?.body === 'string' && init.body !== '' ? JSON.parse(init.body) : undefined;
    this.calls.push({ method, path, query: url.searchParams, body });
    try {
      if (this.closedToThisAddress) notFound('Page');
      if (method !== 'GET' && headers['X-Requested-With'] !== 'VoyageApp') refuse(403, 'csrf', 'Missing X-Requested-With header');
      const planned = this.nextRefusals.get(`${method} ${path}`);
      if (planned) {
        this.nextRefusals.delete(`${method} ${path}`);
        throw planned;
      }
      for (const route of this.handlers) {
        if (route.method !== method) continue;
        const match = route.pattern.exec(path);
        if (!match) continue;
        const params = Object.fromEntries(route.keys.map((key, index) => [key, match[index + 1] as string]));
        const result = route.handler({ params, query: url.searchParams, body: body ?? {} });
        return answer(200, result === undefined || result === null ? { ok: true } : result);
      }
      return answer(404, { error: { code: 'not_found', message: 'Not found' } });
    } catch (error) {
      if (error instanceof Refusal) return answer(error.status, { error: { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) } });
      throw error;
    }
  }

  private on(method: string, path: string, handler: Handler): void {
    const keys: string[] = [];
    const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_all, key: string) => (keys.push(key), '([^/]+)'))}$`);
    this.handlers.push({ method, pattern, keys, handler });
  }

  // ── Who is calling ──

  private sessionAdmin(allowLocked = false): FakeAdmin {
    const admin = this.admins.find((a) => a.id === this.sessionAdminId && a.is_active);
    if (!admin) return refuse(401, 'unauthorized', 'Sign in first');
    if (admin.totp_enabled && !this.totpPassed) refuse(401, 'totp_required', 'Enter your authenticator code');
    if (this.launchLost && !allowLocked) refuse(423, 'session_locked', 'Type your password to carry on.', { launch: true });
    if (this.locked && !allowLocked) refuse(423, 'session_locked', 'The session is locked. Type your password to carry on.');
    return admin;
  }

  /** consoleRoute + the module's account check (adminRoute). */
  private readyAdmin(): FakeAdmin {
    const admin = this.sessionAdmin();
    if (admin.temporary) refuse(403, 'password_change_required', 'Replace your temporary password before working in the back office');
    if (admin.must_enrol_totp && !admin.totp_enabled) refuse(403, 'totp_enrolment_required', 'Link your authenticator app again before working in the back office');
    return admin;
  }

  private log(admin: FakeAdmin, action: string, targetType: string, targetId: string, detail: Json = {}): void {
    this.audit.push({ id: this.audit.length + 1, at: NOW, admin_id: admin.id, action, target_type: targetType, target_id: targetId, detail, ip: '196.12.0.7' });
  }

  private temporaryPassword(): string {
    const password = `Tmp${this.issuedPasswords.length + 1}-k7Qm-x9Vb-R2dw`;
    this.issuedPasswords.push(password);
    return password;
  }

  // ── Rows as the server answers them ──

  private adminRow(admin: FakeAdmin): Json {
    return {
      id: admin.id,
      email: admin.email,
      full_name: admin.full_name,
      totp_enabled: admin.totp_enabled,
      is_active: admin.is_active,
      last_login_at: admin.last_login_at,
      created_at: admin.created_at,
      updated_at: admin.created_at,
      must_change_password: admin.temporary,
      must_enrol_totp: admin.must_enrol_totp && !admin.totp_enabled,
    };
  }

  private effectiveStatus(s: FakeSubscription): string {
    return OPEN.includes(s.status) && s.ends_on !== null && s.ends_on < TODAY ? 'expired' : s.status;
  }

  private currentSubscription(agencyId: string): FakeSubscription | null {
    const own = this.subscriptions.filter((s) => s.agency_id === agencyId);
    const covering = own.find((s) => OPEN.includes(s.status) && s.starts_on <= TODAY && (s.ends_on === null || s.ends_on >= TODAY));
    if (covering) return covering;
    const started = own.filter((s) => s.starts_on <= TODAY).sort((a, b) => b.starts_on.localeCompare(a.starts_on));
    return started[0] ?? own.sort((a, b) => a.starts_on.localeCompare(b.starts_on))[0] ?? null;
  }

  private agencySummary(agency: FakeAgency): Json {
    const { users, bookings_count, branches_count: _branches, ...identity } = agency;
    const current = this.currentSubscription(agency.id);
    const plan = current ? this.plans.find((p) => p.id === current.plan_id) : undefined;
    return {
      ...identity,
      subscription_id: current?.id ?? null,
      plan_id: current?.plan_id ?? null,
      plan_code: plan?.code ?? null,
      plan_name: plan?.name ?? null,
      subscription_status: current ? this.effectiveStatus(current) : null,
      subscription_starts_on: current?.starts_on ?? null,
      subscription_ends_on: current?.ends_on ?? null,
      users_count: users.filter((u) => u.is_active).length,
      bookings_count,
      last_login_at: users.map((u) => u.last_login_at).filter(Boolean).sort().pop() ?? null,
    };
  }

  private subscriptionRow(s: FakeSubscription): Json {
    const plan = this.plans.find((p) => p.id === s.plan_id) as FakePlan;
    const agency = this.agencies.find((a) => a.id === s.agency_id) as FakeAgency;
    return {
      ...s,
      effective_status: this.effectiveStatus(s),
      plan_code: plan.code,
      plan_name: plan.name,
      billing_period: plan.billing_period,
      monthly_price_minor: plan.billing_period === 'year' ? Math.round(s.price_minor / 12) : s.price_minor,
      agency_slug: agency.slug,
      agency_trade_name: agency.trade_name,
      agency_status: agency.status,
    };
  }

  private planRow(plan: FakePlan): Json {
    const periods = this.subscriptions.filter((s) => s.plan_id === plan.id);
    return {
      ...plan,
      monthly_price_minor: plan.billing_period === 'year' ? Math.round(plan.price_minor / 12) : plan.price_minor,
      subscriptions_count: periods.length,
      agencies_count: new Set(periods.filter((s) => OPEN.includes(s.status) && s.starts_on <= TODAY && (s.ends_on === null || s.ends_on >= TODAY)).map((s) => s.agency_id)).size,
    };
  }

  private auditRow(line: FakeAuditLine): Json {
    const admin = this.admins.find((a) => a.id === line.admin_id);
    return { ...line, admin_email: admin?.email ?? null, admin_full_name: admin?.full_name ?? null };
  }

  private page<T>(rows: T[], query: URLSearchParams): { items: T[]; total: number } {
    const limit = Number(query.get('limit') ?? 50);
    const offset = Number(query.get('offset') ?? 0);
    return { items: rows.slice(offset, offset + limit), total: rows.length };
  }

  private agency(id: string): FakeAgency {
    return this.agencies.find((a) => a.id === id) ?? notFound('Agency');
  }

  // ── Endpoints ──

  private routes(): void {
    // Sign-in (apps/server/src/core/console.ts)
    this.on('GET', '/auth/state', () => ({ needs_setup: this.admins.length === 0, setup_enabled: this.setupCode !== '' }));

    this.on('POST', '/auth/setup', ({ body }) => {
      if (!this.setupCode || body.setup_code !== this.setupCode) refuse(403, 'bad_setup_code', 'The setup code is not right');
      if (this.admins.length > 0) refuse(409, 'conflict', 'Setup is already done');
      if (String(body.password).length < 10) refuse(400, 'validation', 'The password needs at least 10 characters');
      const admin = this.addAdmin({ email: String(body.email).toLowerCase(), full_name: body.full_name, password: body.password, totp_enabled: false, totp_secret: null });
      this.log(admin, 'admin.setup', 'platform_admin', admin.id);
      return { ok: true };
    });

    this.on('POST', '/auth/login', ({ body }) => {
      if (this.failedLogins >= this.throttleAfter) refuse(429, 'too_many_requests', 'Too many attempts. Try again later.');
      const admin = this.admins.find((a) => a.email === String(body.email).trim().toLowerCase());
      if (!admin || admin.password !== body.password || !admin.is_active) {
        this.failedLogins += 1;
        return refuse(401, 'bad_credentials', 'Email or password is not right');
      }
      let passed = false;
      if (admin.totp_enabled) {
        if (!body.totp) refuse(401, 'totp_required', 'Enter your authenticator code');
        if (body.totp !== TOTP_OK) {
          this.failedLogins += 1;
          refuse(401, 'bad_totp', 'The authenticator code is not right');
        }
        passed = true;
      }
      this.sessionAdminId = admin.id;
      this.totpPassed = passed;
      this.locked = false;
      this.unlockFailures = 0;
      admin.last_login_at = NOW;
      this.log(admin, 'admin.login', 'platform_admin', admin.id);
      return { ok: true };
    });

    this.on('POST', '/auth/logout', () => {
      this.sessionAdminId = null;
      this.totpPassed = false;
      this.locked = false;
      return { ok: true };
    });

    this.on('GET', '/auth/me', () => {
      const admin = this.sessionAdmin();
      return { admin: { id: admin.id, email: admin.email, full_name: admin.full_name, totp_enabled: admin.totp_enabled }, idle_lock_minutes: 10 };
    });

    // Quick lock (apps/server/src/core/console.ts)
    this.on('POST', '/auth/lock', ({ body }) => {
      const admin = this.sessionAdmin(true);
      if (!this.locked) {
        this.locked = true;
        this.log(admin, 'admin.locked', 'platform_admin', admin.id, { reason: body.reason ?? 'manual' });
      }
      return { ok: true };
    });

    this.on('POST', '/auth/unlock', ({ body }) => {
      const admin = this.sessionAdmin(true);
      if (body.password !== admin.password) {
        this.unlockFailures += 1;
        if (this.unlockFailures >= 5) {
          this.sessionAdminId = null;
          this.locked = false;
          this.log(admin, 'admin.lock_ended', 'platform_admin', admin.id, { failures: this.unlockFailures });
          return refuse(401, 'session_ended', 'Too many wrong passwords. Sign in again.');
        }
        this.log(admin, 'admin.unlock_failed', 'platform_admin', admin.id, { failures: this.unlockFailures });
        return refuse(400, 'bad_credentials', 'The password is not right', { tries_left: 5 - this.unlockFailures });
      }
      const was = this.locked;
      this.locked = false;
      this.launchLost = false;
      this.unlockFailures = 0;
      if (was) this.log(admin, 'admin.unlocked', 'platform_admin', admin.id);
      return { ok: true };
    });

    this.on('POST', '/auth/alive', () => {
      this.sessionAdmin();
      return { ok: true };
    });

    this.on('POST', '/auth/totp/start', () => {
      const admin = this.sessionAdmin();
      if (admin.totp_enabled) refuse(409, 'conflict', 'An authenticator is already linked');
      admin.totp_secret = `KRUGS4ZANFZSAYJA${String(this.calls.length).padStart(4, '2').replace(/[018 9]/g, '7')}ORSXG5BA`.slice(0, 32).padEnd(32, 'A');
      return {
        secret: admin.totp_secret,
        uri: `otpauth://totp/BrandHub%20Voyage:${encodeURIComponent(admin.email)}?secret=${admin.totp_secret}&issuer=BrandHub%20Voyage&algorithm=SHA1&digits=6&period=30`,
      };
    });

    this.on('POST', '/auth/totp/enable', ({ body }) => {
      const admin = this.sessionAdmin();
      if (admin.totp_enabled) refuse(409, 'conflict', 'An authenticator is already linked');
      if (!admin.totp_secret || body.code !== TOTP_OK) refuse(400, 'bad_totp', 'The authenticator code is not right');
      admin.totp_enabled = true;
      this.totpPassed = true;
      this.log(admin, 'admin.totp_enabled', 'platform_admin', admin.id);
      return { ok: true };
    });

    this.on('POST', '/auth/change-password', ({ body }) => {
      const admin = this.sessionAdmin();
      if (String(body.new_password).length < 10) refuse(400, 'validation', 'The password needs at least 10 characters');
      if (body.current_password !== admin.password) refuse(400, 'bad_credentials', 'The current password is not right');
      admin.password = body.new_password;
      admin.temporary = false;
      this.log(admin, 'admin.password_changed', 'platform_admin', admin.id);
      return { ok: true };
    });

    // Numbers (modules/console/stats.ts)
    this.on('GET', '/stats', () => {
      this.readyAdmin();
      const byStatus = { trial: 0, active: 0, suspended: 0, closed: 0 };
      for (const agency of this.agencies) byStatus[agency.status] += 1;
      const running = this.subscriptions.filter((s) => s.status === 'active' && s.starts_on <= TODAY && (s.ends_on === null || s.ends_on >= TODAY) && this.agency(s.agency_id).status !== 'closed');
      const ending = this.subscriptions
        .filter((s) => OPEN.includes(s.status) && s.ends_on !== null && s.ends_on >= TODAY && s.ends_on <= addDays(TODAY, 30) && this.agency(s.agency_id).status !== 'closed')
        .sort((a, b) => String(a.ends_on).localeCompare(String(b.ends_on)))
        .map((s) => {
          const row = this.subscriptionRow(s);
          return {
            id: s.id,
            agency_id: s.agency_id,
            agency_slug: row.agency_slug,
            agency_trade_name: row.agency_trade_name,
            agency_status: row.agency_status,
            plan_id: s.plan_id,
            plan_code: row.plan_code,
            plan_name: row.plan_name,
            status: s.status,
            starts_on: s.starts_on,
            ends_on: s.ends_on,
            price_minor: s.price_minor,
            currency: s.currency,
            days_left: Math.round((Date.parse(`${s.ends_on}T00:00:00Z`) - Date.parse(`${TODAY}T00:00:00Z`)) / 86_400_000),
          };
        });
      return {
        generated_at: NOW,
        agencies: { total: this.agencies.length, by_status: byStatus, created_this_month: this.agencies.filter((a) => String(a.created_at).startsWith(TODAY.slice(0, 7))).length },
        subscriptions: {
          active_count: running.length,
          monthly_total_mad_minor: running.filter((s) => s.currency === 'MAD').reduce((sum, s) => sum + this.subscriptionRow(s).monthly_price_minor, 0),
          monthly_other_currencies: [],
          ending_within_30_days_count: ending.length,
          ending_within_30_days: ending.slice(0, 50),
        },
        most_active_agencies: this.agencies
          .filter((a) => a.bookings_count > 0)
          .sort((a, b) => b.bookings_count - a.bookings_count)
          .slice(0, 10)
          .map((a) => ({ agency_id: a.id, slug: a.slug, trade_name: a.trade_name, status: a.status, bookings_created: a.bookings_count })),
      };
    });

    // Administrators (modules/console/admins.ts)
    this.on('GET', '/admins/me', () => this.adminRow(this.sessionAdmin()));

    this.on('GET', '/admins', ({ query }) => {
      const me = this.readyAdmin();
      const q = (query.get('q') ?? '').toLowerCase();
      const active = query.get('is_active');
      const rows = this.admins
        .filter((a) => (q === '' || a.email.includes(q) || a.full_name.toLowerCase().includes(q)) && (active === null || a.is_active === (active === 'true')))
        .sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.full_name.localeCompare(b.full_name))
        .map((a) => ({ ...this.adminRow(a), is_self: a.id === me.id }));
      return this.page(rows, query);
    });

    this.on('POST', '/admins', ({ body }) => {
      const me = this.readyAdmin();
      const email = String(body.email ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('email', 'Invalid email address');
      if (String(body.full_name ?? '').trim().length < 2) invalid('full_name', 'Too small: expected string to have >=2 characters');
      if (this.admins.some((a) => a.email === email)) refuse(409, 'conflict', 'An administrator with this email already exists');
      const password = this.temporaryPassword();
      const admin = this.addAdmin({ email, full_name: String(body.full_name).trim(), password, temporary: true, totp_enabled: false, totp_secret: null, created_at: NOW });
      this.log(me, 'admin.created', 'platform_admin', admin.id, { email, full_name: admin.full_name });
      return { ...this.adminRow(admin), temporary_password: password };
    });

    const target = (id: string): FakeAdmin => this.admins.find((a) => a.id === id) ?? notFound('Administrator');
    const notSelf = (admin: FakeAdmin, me: FakeAdmin, message: string) => {
      if (admin.id === me.id) rule('not_yourself', message);
    };
    const activeTarget = (id: string): FakeAdmin => {
      const admin = target(id);
      if (!admin.is_active) rule('admin_inactive', 'This administrator is deactivated: reactivate the account first');
      return admin;
    };

    this.on('POST', '/admins/:id/deactivate', ({ params }) => {
      const me = this.readyAdmin();
      const admin = target(params.id as string);
      notSelf(admin, me, 'You cannot deactivate your own account');
      if (!admin.is_active) rule('bad_status', 'This administrator is already deactivated');
      if (!this.admins.some((a) => a.is_active && a.id !== admin.id)) rule('last_admin', 'The last active administrator cannot be deactivated');
      admin.is_active = false;
      this.log(me, 'admin.deactivated', 'platform_admin', admin.id, { email: admin.email, sessions_revoked: 0 });
      return this.adminRow(admin);
    });

    this.on('POST', '/admins/:id/reactivate', ({ params }) => {
      const me = this.readyAdmin();
      const admin = target(params.id as string);
      if (admin.is_active) rule('bad_status', 'This administrator is already active');
      admin.is_active = true;
      this.log(me, 'admin.reactivated', 'platform_admin', admin.id, { email: admin.email });
      return this.adminRow(admin);
    });

    this.on('POST', '/admins/:id/reset-totp', ({ params }) => {
      const me = this.readyAdmin();
      notSelf(target(params.id as string), me, 'Another administrator has to reset your authenticator');
      const admin = activeTarget(params.id as string);
      const wasEnabled = admin.totp_enabled;
      admin.totp_secret = null;
      admin.totp_enabled = false;
      admin.must_enrol_totp = true;
      this.log(me, 'admin.totp_reset', 'platform_admin', admin.id, { email: admin.email, was_enabled: wasEnabled, sessions_revoked: 0 });
      return this.adminRow(admin);
    });

    this.on('POST', '/admins/:id/reset-password', ({ params }) => {
      const me = this.readyAdmin();
      notSelf(target(params.id as string), me, 'Change your own password from your account');
      const admin = activeTarget(params.id as string);
      const password = this.temporaryPassword();
      admin.password = password;
      admin.temporary = true;
      this.log(me, 'admin.password_reset', 'platform_admin', admin.id, { email: admin.email, sessions_revoked: 0 });
      return { ...this.adminRow(admin), temporary_password: password };
    });

    // Plans (modules/console/plans.ts)
    this.on('GET', '/plans', ({ query }) => {
      this.readyAdmin();
      const q = (query.get('q') ?? '').toLowerCase();
      const active = query.get('is_active');
      const rows = this.plans
        .filter((p) => (q === '' || p.code.includes(q) || p.name.toLowerCase().includes(q)) && (active === null || p.is_active === (active === 'true')))
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
        .map((p) => this.planRow(p));
      return this.page(rows, query);
    });

    const codeFree = (code: string, exceptId: string | null) => {
      if (this.plans.some((p) => p.code === code && p.id !== exceptId)) refuse(409, 'conflict', 'A plan with this code already exists', { field: 'code' });
    };

    this.on('POST', '/plans', ({ body }) => {
      const me = this.readyAdmin();
      if (!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(String(body.code ?? ''))) invalid('code', 'Use 2 to 40 lowercase letters, digits, hyphens or underscores');
      codeFree(body.code, null);
      const plan = this.addPlan({ currency: 'MAD', billing_period: 'month', max_users: null, max_branches: null, max_bookings_per_month: null, features: {}, is_active: true, sort_order: 0, ...body });
      this.log(me, 'plan.created', 'plan', plan.id, { code: plan.code, name: plan.name, price_minor: plan.price_minor, currency: plan.currency, billing_period: plan.billing_period });
      return this.planRow(plan);
    });

    const plan = (id: string): FakePlan => this.plans.find((p) => p.id === id) ?? notFound('Plan');

    this.on('PATCH', '/plans/:id', ({ params, body }) => {
      const me = this.readyAdmin();
      const row = plan(params.id as string);
      if (body.code !== undefined) codeFree(body.code, row.id);
      if (body.billing_period !== undefined && body.billing_period !== row.billing_period && this.subscriptions.some((s) => s.plan_id === row.id)) {
        rule('plan_in_use', 'Agencies are or were on this plan: its billing period can no longer change. Create a new plan instead.');
      }
      const changes: Json = {};
      for (const [key, value] of Object.entries(body)) {
        if (row[key] === value) continue;
        changes[key] = { from: row[key], to: value };
        row[key] = value;
      }
      if (Object.keys(changes).length > 0) this.log(me, 'plan.updated', 'plan', row.id, { code: row.code, changes });
      return this.planRow(row);
    });

    this.on('DELETE', '/plans/:id', ({ params }) => {
      const me = this.readyAdmin();
      const row = plan(params.id as string);
      if (this.subscriptions.some((s) => s.plan_id === row.id)) {
        if (row.is_active) {
          row.is_active = false;
          this.log(me, 'plan.deactivated', 'plan', row.id, { code: row.code, reason: 'in_use' });
        }
        return { ok: true, outcome: 'deactivated' };
      }
      this.plans = this.plans.filter((p) => p.id !== row.id);
      this.log(me, 'plan.deleted', 'plan', row.id, { code: row.code });
      return { ok: true, outcome: 'deleted' };
    });

    // Agencies (modules/console/agencies.ts)
    this.on('GET', '/agencies', ({ query }) => {
      this.readyAdmin();
      const q = (query.get('q') ?? '').toLowerCase();
      const status = query.get('status');
      const planId = query.get('plan_id');
      const rows = this.agencies
        .filter((a) => q === '' || a.slug.includes(q) || a.trade_name.toLowerCase().includes(q) || a.legal_name.toLowerCase().includes(q) || String(a.city ?? '').toLowerCase().includes(q))
        .filter((a) => status === null || a.status === status)
        .map((a) => this.agencySummary(a))
        .filter((a) => planId === null || a.plan_id === planId)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return this.page(rows, query);
    });

    this.on('POST', '/agencies', ({ body }) => {
      const me = this.readyAdmin();
      if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(String(body.slug ?? ''))) invalid('slug', 'Use 3 to 50 lowercase letters, digits or hyphens, not starting or ending with a hyphen');
      if (this.agencies.some((a) => a.slug === body.slug)) refuse(409, 'conflict', 'This agency address is already taken', { field: 'slug' });
      if (this.agencies.some((a) => a.users.some((u) => u.email === body.owner_email))) refuse(409, 'conflict', 'This email already signs in to an agency', { field: 'owner_email' });
      let chosen: FakePlan | null = null;
      if (body.plan_id) {
        chosen = plan(body.plan_id);
        if (!chosen.is_active) rule('plan_inactive', 'This plan is no longer offered');
      } else if (body.trial_days !== undefined) {
        refuse(400, 'validation', 'trial_days needs plan_id');
      }
      const trialDays = chosen ? (body.trial_days ?? 14) : null;
      const password = this.temporaryPassword();
      const owner = this.user({ email: body.owner_email, full_name: body.owner_full_name, must_change_password: true, last_login_at: null, created_at: NOW, roles: ['owner'], is_owner: true });
      const agency = this.addAgency({
        slug: body.slug,
        legal_name: body.legal_name,
        trade_name: body.trade_name,
        city: body.city ?? null,
        phone: body.phone ?? null,
        email: body.email ?? null,
        licence_type: body.licence_type ?? null,
        licence_no: body.licence_no ?? null,
        status: trialDays === 0 ? 'active' : 'trial',
        created_at: NOW,
        updated_at: NOW,
        users: [owner],
        bookings_count: 0,
      });
      if (chosen && trialDays !== null) {
        this.addSubscription(agency, chosen, { status: trialDays === 0 ? 'active' : 'trial', starts_on: TODAY, ends_on: trialDays > 0 ? addDays(TODAY, trialDays) : null });
      }
      this.log(me, 'agency.created', 'agency', agency.id, { slug: agency.slug, trade_name: agency.trade_name, owner_user_id: owner.id, owner_email: owner.email, plan_code: chosen?.code ?? null, trial_days: trialDays });
      return { ...this.agencySummary(agency), owner: { id: owner.id, email: owner.email, full_name: owner.full_name, must_change_password: true }, temporary_password: password, sign_in_url: 'https://voyage.example.test/' };
    });

    this.on('GET', '/agencies/:id', ({ params }) => {
      this.readyAdmin();
      const agency = this.agency(params.id as string);
      const months = Array.from({ length: 12 }, (_unused, index) => {
        const date = new Date(Date.UTC(2027, 2 - (11 - index), 1));
        const last = index === 11;
        return { month: date.toISOString().slice(0, 7), bookings_created: last ? agency.bookings_count : 0, customers_created: last ? 7 : 0, sign_ins: last ? 31 : 0 };
      });
      return {
        ...this.agencySummary(agency),
        branches_count: agency.branches_count,
        users: agency.users,
        usage_by_month: months,
        subscriptions: this.subscriptions
          .filter((s) => s.agency_id === agency.id)
          .sort((a, b) => b.starts_on.localeCompare(a.starts_on))
          .map((s) => this.subscriptionRow(s)),
        audit: this.audit
          .filter((line) => (line.target_type === 'agency' && line.target_id === agency.id) || line.detail.agency_id === agency.id)
          .sort((a, b) => b.id - a.id)
          .slice(0, 20)
          .map((line) => this.auditRow(line)),
      };
    });

    const notClosed = (agency: FakeAgency) => {
      if (agency.status === 'closed') rule('agency_closed', 'This agency account is closed: it can no longer be changed');
    };

    this.on('PATCH', '/agencies/:id', ({ params, body }) => {
      const me = this.readyAdmin();
      const agency = this.agency(params.id as string);
      notClosed(agency);
      if (body.slug !== undefined && this.agencies.some((a) => a.slug === body.slug && a.id !== agency.id)) refuse(409, 'conflict', 'This agency address is already taken', { field: 'slug' });
      const changes: Json = {};
      for (const [key, value] of Object.entries(body)) {
        if (agency[key] === value) continue;
        changes[key] = { from: agency[key], to: value };
        agency[key] = value;
      }
      if (Object.keys(changes).length > 0) this.log(me, 'agency.updated', 'agency', agency.id, { changes });
      return this.agencySummary(agency);
    });

    this.on('POST', '/agencies/:id/activate', ({ params }) => {
      const me = this.readyAdmin();
      const agency = this.agency(params.id as string);
      if (agency.status !== 'trial') rule('bad_status', 'Only an agency on trial can be made active', { status: agency.status });
      agency.status = 'active';
      this.log(me, 'agency.activated', 'agency', agency.id, { previous_status: 'trial' });
      return this.agencySummary(agency);
    });

    const reason = (body: any): string => {
      const text = String(body.reason ?? '').trim();
      if (text.length < 3) invalid('reason', 'Too small: expected string to have >=3 characters');
      return text;
    };

    this.on('POST', '/agencies/:id/suspend', ({ params, body }) => {
      const me = this.readyAdmin();
      const agency = this.agency(params.id as string);
      const why = reason(body);
      if (agency.status !== 'trial' && agency.status !== 'active') rule('bad_status', 'Only a trial or active agency can be suspended', { status: agency.status });
      const previous = agency.status;
      agency.status = 'suspended';
      agency.suspended_reason = why;
      this.log(me, 'agency.suspended', 'agency', agency.id, { reason: why, previous_status: previous, sessions_revoked: 2 });
      return this.agencySummary(agency);
    });

    this.on('POST', '/agencies/:id/reactivate', ({ params, body }) => {
      const me = this.readyAdmin();
      const agency = this.agency(params.id as string);
      if (agency.status !== 'suspended') rule('bad_status', 'Only a suspended agency can be reactivated', { status: agency.status });
      const current = this.currentSubscription(agency.id);
      const status = body.status ?? (current && this.effectiveStatus(current) === 'trial' ? 'trial' : 'active');
      this.log(me, 'agency.reactivated', 'agency', agency.id, { status, suspended_reason: agency.suspended_reason });
      agency.status = status;
      agency.suspended_reason = null;
      return this.agencySummary(agency);
    });

    this.on('POST', '/agencies/:id/close', ({ params, body }) => {
      const me = this.readyAdmin();
      const agency = this.agency(params.id as string);
      const why = reason(body);
      if (agency.status === 'closed') rule('bad_status', 'This agency is already closed', { status: agency.status });
      const previous = agency.status;
      agency.status = 'closed';
      agency.suspended_reason = why;
      const cancelled = this.subscriptions.filter((s) => s.agency_id === agency.id && OPEN.includes(s.status) && (s.ends_on === null || s.ends_on >= TODAY));
      for (const s of cancelled) {
        s.status = 'cancelled';
        if (s.starts_on <= TODAY) s.ends_on = TODAY;
      }
      this.log(me, 'agency.closed', 'agency', agency.id, { reason: why, previous_status: previous, sessions_revoked: 2, subscriptions_cancelled: cancelled.map((s) => s.id) });
      return this.agencySummary(agency);
    });

    this.on('POST', '/agencies/:id/reset-owner-password', ({ params, body }) => {
      const me = this.readyAdmin();
      const agency = this.agency(params.id as string);
      notClosed(agency);
      const owners = agency.users.filter((u) => u.is_active && u.is_owner);
      if (owners.length === 0) rule('no_active_owner', 'This agency has no active owner to reset');
      let owner: FakeUser | undefined;
      if (body.user_id) {
        owner = owners.find((o) => o.id === body.user_id);
        if (!owner) rule('not_active_owner', 'This user is not an active owner of this agency');
      } else {
        if (owners.length > 1) rule('owner_choice_required', 'This agency has several owners: choose one', { owners: owners.map((o) => ({ id: o.id, email: o.email, full_name: o.full_name })) });
        owner = owners[0];
      }
      const chosen = owner as FakeUser;
      const password = this.temporaryPassword();
      chosen.must_change_password = true;
      this.log(me, 'agency.owner_password_reset', 'agency', agency.id, { user_id: chosen.id, email: chosen.email, sessions_revoked: 1 });
      return { user: { id: chosen.id, email: chosen.email, full_name: chosen.full_name, must_change_password: true }, temporary_password: password, sign_in_url: 'https://voyage.example.test/' };
    });

    this.on('GET', '/agencies/:id/usage', ({ params }) => {
      this.readyAdmin();
      const agency = this.agency(params.id as string);
      const current = this.currentSubscription(agency.id);
      const currentPlan = current ? this.plans.find((p) => p.id === current.plan_id) : undefined;
      const line = (used: number, limit: number | null) => ({ used, limit, over: limit !== null && used > limit });
      return {
        agency_id: agency.id,
        month: TODAY.slice(0, 7),
        plan_id: current?.plan_id ?? null,
        plan_code: currentPlan?.code ?? null,
        plan_name: currentPlan?.name ?? null,
        subscription_status: current ? this.effectiveStatus(current) : null,
        users: line(agency.users.filter((u) => u.is_active).length, currentPlan?.max_users ?? null),
        branches: line(agency.branches_count, currentPlan?.max_branches ?? null),
        bookings_this_month: line(agency.bookings_count, currentPlan?.max_bookings_per_month ?? null),
        enforced: { users: true, branches: true, bookings_this_month: false },
      };
    });

    // Subscriptions (modules/console/subscriptions.ts)
    this.on('GET', '/subscriptions', ({ query }) => {
      this.readyAdmin();
      const q = (query.get('q') ?? '').toLowerCase();
      const status = query.get('status');
      const before = query.get('ending_before');
      const agencyId = query.get('agency_id');
      const planId = query.get('plan_id');
      const rows = this.subscriptions
        .map((s) => this.subscriptionRow(s))
        .filter((s) => q === '' || s.agency_slug.includes(q) || s.agency_trade_name.toLowerCase().includes(q) || s.plan_name.toLowerCase().includes(q))
        .filter((s) => status === null || s.effective_status === status)
        .filter((s) => before === null || (s.ends_on !== null && s.ends_on < before))
        .filter((s) => agencyId === null || s.agency_id === agencyId)
        .filter((s) => planId === null || s.plan_id === planId)
        .sort((a, b) => (before ? String(a.ends_on).localeCompare(String(b.ends_on)) : b.starts_on.localeCompare(a.starts_on)));
      return this.page(rows, query);
    });

    this.on('GET', '/subscriptions/:id', ({ params }) => {
      this.readyAdmin();
      return this.subscriptionRow(this.subscriptions.find((s) => s.id === params.id) ?? notFound('Subscription'));
    });

    const period = (startsOn: string, endsOn: string | null) => {
      if (endsOn !== null && endsOn < startsOn) rule('bad_period', 'The end date is before the start date', { starts_on: startsOn, ends_on: endsOn });
    };

    this.on('POST', '/agencies/:id/subscriptions', ({ params, body }) => {
      const me = this.readyAdmin();
      const agency = this.agency(params.id as string);
      notClosed(agency);
      const chosen = plan(body.plan_id);
      if (!chosen.is_active) rule('plan_inactive', 'This plan is no longer offered');
      const endsOn: string | null = body.ends_on ?? null;
      period(body.starts_on, endsOn);
      const own = this.subscriptions.filter((s) => s.agency_id === agency.id && OPEN.includes(s.status));
      const inTheWay = own.find((s) => s.starts_on > body.starts_on && (endsOn === null || s.starts_on <= endsOn));
      if (inTheWay) rule('period_overlap', 'Another open period of this agency starts during this one. Change or cancel it first.', { subscription_id: inTheWay.id, starts_on: inTheWay.starts_on, ends_on: inTheWay.ends_on });
      const closed = own.filter((s) => s.starts_on < body.starts_on && (s.ends_on === null || s.ends_on >= body.starts_on));
      for (const s of closed) s.ends_on = addDays(body.starts_on, -1);
      const replaced = own.filter((s) => s.starts_on === body.starts_on);
      for (const s of replaced) s.status = 'cancelled';
      const status = body.status ?? 'active';
      const row = this.addSubscription(agency, chosen, { status, starts_on: body.starts_on, ends_on: endsOn, price_minor: body.price_minor ?? chosen.price_minor, currency: body.currency ?? chosen.currency, notes: body.notes ?? null });
      this.log(me, 'subscription.created', 'agency_subscription', row.id, { agency_id: agency.id, plan_code: chosen.code, status, starts_on: row.starts_on, ends_on: row.ends_on, price_minor: row.price_minor, currency: row.currency });
      let activated = false;
      if (agency.status === 'trial' && status === 'active') {
        agency.status = 'active';
        activated = true;
        this.log(me, 'agency.activated', 'agency', agency.id, { previous_status: 'trial', subscription_id: row.id });
      }
      return { ...this.subscriptionRow(row), closed_subscription_ids: closed.map((s) => s.id), replaced_subscription_ids: replaced.map((s) => s.id), agency_activated: activated };
    });

    this.on('PATCH', '/subscriptions/:id', ({ params, body }) => {
      const me = this.readyAdmin();
      const row = this.subscriptions.find((s) => s.id === params.id) ?? notFound('Subscription');
      notClosed(this.agency(row.agency_id));
      const after = { ...row, ...body };
      period(after.starts_on, after.ends_on ?? null);
      if (OPEN.includes(after.status)) {
        const other = this.subscriptions.find(
          (s) => s.agency_id === row.agency_id && s.id !== row.id && OPEN.includes(s.status) && (after.ends_on === null || s.starts_on <= after.ends_on) && (s.ends_on === null || s.ends_on >= after.starts_on),
        );
        if (other) rule('period_overlap', 'These dates overlap another open period of this agency', { subscription_id: other.id, starts_on: other.starts_on, ends_on: other.ends_on });
      }
      const changes: Json = {};
      for (const [key, value] of Object.entries(body)) {
        if (row[key] === value) continue;
        changes[key] = { from: row[key], to: value };
        row[key] = value;
      }
      if (Object.keys(changes).length > 0) this.log(me, 'subscription.updated', 'agency_subscription', row.id, { agency_id: row.agency_id, changes });
      return this.subscriptionRow(row);
    });

    // Journal (modules/console/audit.ts)
    this.on('GET', '/audit-log', ({ query }) => {
      this.readyAdmin();
      const adminId = query.get('admin_id');
      const action = query.get('action');
      const agencyId = query.get('agency_id');
      const from = query.get('from');
      const to = query.get('to');
      const q = (query.get('q') ?? '').toLowerCase();
      const by = (line: FakeAuditLine) => this.admins.find((a) => a.id === line.admin_id);
      const rows = this.audit
        .filter((line) => q === '' || line.action.includes(q) || (by(line)?.email.includes(q) ?? false) || (by(line)?.full_name.toLowerCase().includes(q) ?? false))
        .filter((line) => adminId === null || line.admin_id === adminId)
        .filter((line) => action === null || line.action.startsWith(action))
        .filter((line) => agencyId === null || (line.target_type === 'agency' && line.target_id === agencyId) || line.detail.agency_id === agencyId)
        .filter((line) => from === null || line.at.slice(0, 10) >= from)
        .filter((line) => to === null || line.at.slice(0, 10) <= to)
        .sort((a, b) => b.id - a.id)
        .map((line) => this.auditRow(line));
      return this.page(rows, query);
    });
  }
}
