// The agency's bank accounts: where transfers and card payments arrive and where cash and cheques are taken.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ruleViolation } from '../../core/errors';
import { route, zCurrency, zIdParams, zListQuery, zQueryBool } from '../../core/http';
import { likePattern } from './common';

const zName = z.string().trim().min(1).max(120);

/** A RIB (24 digits) or an IBAN, typed with or without spaces: stored without spaces, in capitals. '' clears it. */
const zRib = z
  .string()
  .trim()
  .max(60)
  .nullish()
  .transform((v) => (v ? v.replace(/[\s.-]/g, '').toUpperCase() : v === '' ? null : v))
  .refine((v) => v === null || v === undefined || /^[A-Z0-9]{10,34}$/.test(v), 'Expected a RIB (24 digits) or an IBAN');

const accountBody = z.strictObject({ bank_name: zName, label: zName, rib: zRib, currency: zCurrency.optional() });

/** Everything that names a bank account: once any exists, the account's currency is part of history. */
const USED_SQL = `SELECT EXISTS (SELECT 1 FROM payment WHERE bank_account_id = $1)
       OR EXISTS (SELECT 1 FROM refund WHERE bank_account_id = $1)
       OR EXISTS (SELECT 1 FROM bank_deposit WHERE bank_account_id = $1)
       OR EXISTS (SELECT 1 FROM expense WHERE bank_account_id = $1)
       OR EXISTS (SELECT 1 FROM supplier_payment WHERE bank_account_id = $1)`;

export function registerBankAccounts(app: FastifyInstance): void {
  // Read by everyone who records money: the cashier picks the account a transfer arrived on.
  route(app, {
    method: 'GET', url: '/bank-accounts', permission: ['finance.read', 'finance.write', 'payments.read', 'payments.collect', 'cash.supervise'],
    query: zListQuery.extend({ include_inactive: zQueryBool.optional(), currency: zCurrency.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (!query.include_inactive) where += ' AND is_active';
      if (query.currency) { params.push(query.currency); where += ` AND currency = $${params.length}`; }
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(bank_name) LIKE $${params.length} OR lower(label) LIKE $${params.length} OR lower(coalesce(rib, '')) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM bank_account ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`SELECT * FROM bank_account ${where} ORDER BY is_active DESC, bank_name, label LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/bank-accounts/:id', permission: ['finance.read', 'finance.write', 'payments.read', 'payments.collect', 'cash.supervise'], params: zIdParams,
    handler: async (ctx, { params }) => ctx.db.get('bank_account', params.id, 'Bank account'),
  });

  route(app, {
    method: 'POST', url: '/bank-accounts', permission: 'finance.write', body: accountBody,
    handler: async (ctx, { body }) => {
      const account = await ctx.db.insert('bank_account', {
        bank_name: body.bank_name, label: body.label, rib: body.rib ?? null, currency: body.currency ?? ctx.agency.default_currency,
      });
      await ctx.audit('bank_account.created', 'bank_account', account.id, `Compte bancaire « ${account.label} » (${account.bank_name}) créé`, { currency: account.currency });
      return account;
    },
  });

  route(app, {
    method: 'PATCH', url: '/bank-accounts/:id', permission: 'finance.write', params: zIdParams,
    body: accountBody.partial().extend({ is_active: z.boolean().optional() }),
    handler: async (ctx, { params, body }) => {
      const account = await ctx.db.one('SELECT * FROM bank_account WHERE id = $1 FOR UPDATE', [params.id], 'Bank account');
      if (body.currency !== undefined && body.currency !== account.currency && (await ctx.db.scalar<boolean>(USED_SQL, [account.id]))) {
        throw ruleViolation('bank_account_in_use', 'Money was already recorded on this account: its currency can no longer change', { bank_account_id: account.id });
      }
      const updated = await ctx.db.update('bank_account', account.id, body, 'Bank account');
      await ctx.audit('bank_account.updated', 'bank_account', account.id, `Compte bancaire « ${updated.label} » modifié`, { changes: body });
      return updated;
    },
  });
}
