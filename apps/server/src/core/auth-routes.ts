// /api/auth: sign in, sign out, who am I, change my password, lock and unlock the session.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SESSION_COOKIE, authenticate, cookieOptions, lockSession, login, logout, revokeUserSessions, unlockSession } from './auth';
import { withOwner, withTenant } from './db';
import { AppError, badRequest } from './errors';
import { assertSameSite, clientIp, route } from './http';
import { newLaunch } from './launch';
import { hashPassword, passwordProblem, verifyPassword } from './security';

export function registerAuthRoutes(app: FastifyInstance): void {
  app.post('/auth/login', async (req, reply) => {
    assertSameSite(req);
    const body = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }).safeParse(req.body);
    if (!body.success) throw badRequest('Email and password are required');
    const launch = newLaunch(req);
    const token = await login(body.data.email, body.data.password, clientIp(req), req.headers['user-agent'], launch?.hash ?? null);
    reply.setCookie(SESSION_COOKIE, token, cookieOptions());
    return launch ? { ok: true, launch_key: launch.key } : { ok: true };
  });

  app.post('/auth/logout', async (req, reply) => {
    assertSameSite(req);
    await logout(req, reply);
    return { ok: true };
  });

  // Quick lock: the person steps away. The session stays, but answers nothing until the password is typed again.
  app.post('/auth/lock', async (req) => {
    assertSameSite(req);
    const body = z.object({ reason: z.enum(['manual', 'idle']).default('manual') }).safeParse(req.body ?? {});
    if (!body.success) throw badRequest('Invalid body');
    const session = await authenticate(req, { allowLocked: true });
    await lockSession(session, body.data.reason, clientIp(req));
    return { ok: true };
  });

  app.post('/auth/unlock', async (req, reply) => {
    assertSameSite(req);
    const body = z.object({ password: z.string().min(1).max(200) }).safeParse(req.body);
    if (!body.success) throw badRequest('The password is required');
    const key = await unlockSession(req, reply, body.data.password);
    return key ? { ok: true, launch_key: key } : { ok: true };
  });

  // The browser says, at most once a minute, that someone is at the keyboard: reading a long page is not being away.
  app.post('/auth/alive', async (req) => {
    assertSameSite(req);
    await authenticate(req);
    return { ok: true };
  });

  app.get('/auth/me', async (req) => {
    const s = await authenticate(req);
    const branches = await withTenant(s.agencyId, s.userId, (db) => db.query('SELECT id, code, name, city, is_head_office, is_active FROM branch ORDER BY is_head_office DESC, name'));
    return {
      user: s.user,
      agency: s.agency,
      permissions: [...s.permissions].sort(),
      branch_ids: s.branchIds,
      branches,
      server_time: new Date().toISOString(),
    };
  });

  route(app, {
    method: 'POST',
    url: '/auth/change-password',
    permission: null,
    body: z.object({ current_password: z.string().min(1).max(200), new_password: z.string().min(1).max(200) }),
    handler: async (ctx, { body }, { req }) => {
      const problem = passwordProblem(body.new_password);
      if (problem) throw badRequest(problem);
      const user = await ctx.db.one('SELECT password_hash FROM app_user WHERE id = $1', [ctx.userId]);
      if (!(await verifyPassword(body.current_password, user.password_hash))) throw new AppError(400, 'bad_credentials', 'The current password is not right');
      if (await verifyPassword(body.new_password, user.password_hash)) throw new AppError(400, 'same_password', 'Choose a password different from the current one');
      await ctx.db.exec('UPDATE app_user SET password_hash = $2, must_change_password = false WHERE id = $1', [ctx.userId, await hashPassword(body.new_password)]);
      await ctx.audit('auth.password_changed', 'app_user', ctx.userId, 'Changed own password');
      // Other devices are signed out; this one stays.
      const current = await authenticate(req);
      await revokeUserSessions(ctx.userId, current.sessionId);
      return { ok: true };
    },
  });

  route(app, {
    method: 'PATCH',
    url: '/auth/me',
    permission: null,
    body: z.object({ locale: z.enum(['fr', 'ar', 'en']).optional(), full_name: z.string().trim().min(2).max(120).optional(), phone: z.string().trim().max(40).nullish() }),
    handler: async (ctx, { body }) => {
      const row = await ctx.db.update('app_user', ctx.userId, body);
      return { id: row.id, email: row.email, full_name: row.full_name, locale: row.locale, phone: row.phone };
    },
  });
}

// Kept for callers that need an owner-side check without a request (tests, CLI).
export async function userExists(email: string): Promise<boolean> {
  return (await withOwner((db) => db.maybeOne('SELECT 1 FROM app_user WHERE email = $1', [email.toLowerCase()]))) !== null;
}
