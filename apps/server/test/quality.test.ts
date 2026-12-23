// Quality: feedback by one-time link (the public flow end to end), moderation of public reviews, invitations rules.
// Every call to a /public address in this file counts against the public rate brake (60 a minute): keep them few.
import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { sha256 } from '../src/core/security';
import { type TestAgency, makeAgency, makeBooking, makeClient, makeDeparture, uniq } from './helpers';

async function slugOf(a: TestAgency): Promise<string> {
  return (await a.api.get('/auth/me')).body.agency.slug as string;
}

/** A date `days` away from today, as the agency's calendar counts it. */
async function localDate(a: TestAgency, days: number): Promise<string> {
  return a.tenant(async (db) => (await db.scalar<string>(`SELECT ((now() AT TIME ZONE 'Africa/Casablanca')::date + $1::int)::date`, [days])) as string);
}

describe('feedback by one-time link', () => {
  it('runs the public flow end to end: invite, read, submit once, moderate, show publicly', async () => {
    const a = await makeAgency({ tradeName: 'Agence Al Manar' });
    const other = await makeAgency({ tradeName: 'Agence Voisine' });
    const anon = makeClient(a.app);
    const dep = await makeDeparture(a, { title: 'Omra Ramadan' });
    const bk = await makeBooking(a, dep, [{ first_name: 'Salma', last_name: 'Bennani', sex: 'F', phone: '0611223344' }]);

    // ── The agent creates the invitation and receives the token: the only time it exists in clear.
    const created = await a.api.post('/feedback-invitations', { booking_id: bk.booking.id, sent_via: 'whatsapp' });
    expect(created.status).toBe(200);
    const token = created.body.token as string;
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(created.body.link_path).toBe(`/avis/${token}`);
    expect(created.body.state).toBe('sent');
    expect(created.body.token_hash).toBeUndefined();
    expect(created.body.booking_ref).toBe(bk.booking.ref);
    expect(created.body.booking_traveller_id).toBe(bk.travellers[0].id);
    expect(created.body.message).toMatchObject({ channel: 'whatsapp', to_address: '0611223344' });
    expect(created.body.message.body).toContain('{link}');
    const days = (new Date(created.body.expires_at).getTime() - new Date(created.body.sent_at).getTime()) / 86_400_000;
    expect(days).toBe(60);

    // ── Only the hash is stored, and the token appears nowhere else either.
    await a.tenant(async (db) => {
      const row = await db.one('SELECT token_hash FROM feedback_invitation WHERE id = $1', [created.body.id]);
      expect(row.token_hash).toBe(sha256(token));
      expect(row.token_hash).not.toContain(token);
      const log = await db.one(`SELECT * FROM message_log WHERE entity_type = 'feedback_invitation' AND entity_id = $1`, [created.body.id]);
      // Nothing was sent: the line is the text prepared for the agent, never queued for the server to send.
      expect(log).toMatchObject({ channel: 'whatsapp', to_address: '0611223344', status: 'prepared', template: 'feedback_invitation', created_by: a.ownerId, sent_at: null });
      expect(log.body).not.toContain(token);
      const leaks = await db.scalar<number>(
        `SELECT (SELECT count(*) FROM audit_log WHERE detail::text LIKE $1 OR coalesce(summary, '') LIKE $1)
              + (SELECT count(*) FROM message_log WHERE body LIKE $1)
              + (SELECT count(*) FROM feedback_invitation WHERE token_hash = $2)`,
        [`%${token}%`, token],
      );
      expect(Number(leaks)).toBe(0);
      const audit = await db.one(`SELECT user_id FROM audit_log WHERE action = 'feedback_invitation.created' AND entity_id = $1`, [created.body.id]);
      expect(audit.user_id).toBe(a.ownerId);
    });

    // ── The traveller opens the link without signing in.
    const page = await anon.get(`/public/feedback/${token}`);
    expect(page.status).toBe(200);
    expect(page.body).toEqual({
      state: 'open',
      expires_at: created.body.expires_at,
      agency: { trade_name: 'Agence Al Manar', default_locale: 'fr' },
      trip_label: 'Omra Ramadan',
      first_name: 'Salma',
    });
    expect((await anon.get('/public/feedback/not-a-real-token')).status).toBe(404);

    // ── Refusals that leave the link usable.
    const badRating = await anon.post(`/public/feedback/${token}`, { rating_overall: 6 });
    expect(badRating.status).toBe(400);
    const unknownField = await anon.post(`/public/feedback/${token}`, { rating_overall: 5, booking_id: bk.booking.id });
    expect(unknownField.status).toBe(400);
    const tooLong = await anon.post(`/public/feedback/${token}`, { rating_overall: 5, comment: 'x'.repeat(2001) });
    expect(tooLong.status).toBe(400);
    const noName = await anon.post(`/public/feedback/${token}`, { rating_overall: 5, consent_publish: true });
    expect(noName.status).toBe(422);
    expect(noName.body.error.code).toBe('display_name_required');

    // ── One feedback per invitation.
    const answer = {
      rating_overall: 5,
      rating_hotel: 4,
      rating_guide: 5,
      comment: 'Très bonne organisation, hôtel proche du Haram.',
      would_recommend: true,
      consent_publish: true,
      display_name: 'Salma B.',
    };
    const submitted = await anon.post(`/public/feedback/${token}`, answer);
    expect(submitted.status).toBe(200);
    expect(submitted.body).toEqual({ ok: true, state: 'used', review_status: 'pending' });
    expect((await anon.get(`/public/feedback/${token}`)).body.state).toBe('used');
    const second = await anon.post(`/public/feedback/${token}`, answer);
    expect(second.status).toBe(422);
    expect(second.body.error.code).toBe('already_used');

    // ── Staff see the feedback and a review waiting for moderation.
    const feedback = await a.api.get('/feedback');
    expect(feedback.body.total).toBe(1);
    expect(feedback.body.items[0]).toMatchObject({
      booking_id: bk.booking.id,
      departure_id: dep.departure.id,
      person_id: bk.travellers[0].person.id,
      invitation_id: created.body.id,
      rating_overall: 5,
      rating_hotel: 4,
      rating_transport: null,
      rating_guide: 5,
      would_recommend: true,
      consent_publish: true,
      display_name: 'Salma B.',
      booking_ref: bk.booking.ref,
      last_name: 'Bennani',
      review_status: 'pending',
    });
    const invitations = await a.api.get(`/feedback-invitations?booking_id=${bk.booking.id}`);
    expect(invitations.body.total).toBe(1);
    expect(invitations.body.items[0].state).toBe('used');
    expect(invitations.body.items[0].token_hash).toBeUndefined();
    const pending = await a.api.get('/reviews?status=pending');
    expect(pending.body.total).toBe(1);
    const review = pending.body.items[0];
    expect(review).toMatchObject({ display_name: 'Salma B.', rating: 5, body: answer.comment, trip_label: 'Omra Ramadan', status: 'pending', published_at: null });

    // ── Nothing is public before the agency publishes it.
    const slug = await slugOf(a);
    const before = await anon.get(`/public/agencies/${slug}/reviews`);
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ agency: { slug, trade_name: 'Agence Al Manar' }, average: null, count: 0, items: [], total: 0 });

    const published = await a.api.post(`/reviews/${review.id}/publish`);
    expect(published.status).toBe(200);
    expect(published.body).toMatchObject({ status: 'published', moderated_by: a.ownerId });
    expect(published.body.published_at).toBeTruthy();
    const again = await a.api.post(`/reviews/${review.id}/publish`);
    expect(again.status).toBe(422);
    expect(again.body.error.code).toBe('bad_status');
    const replied = await a.api.post(`/reviews/${review.id}/reply`, { agency_reply: 'Merci Salma, à très bientôt.' });
    expect(replied.body.agency_reply).toBe('Merci Salma, à très bientôt.');

    // ── Publicly visible: exactly the chosen name, the rating, the text, the trip, the reply and the month. Nothing else.
    const shown = await anon.get(`/public/agencies/${slug}/reviews?limit=10`);
    expect(shown.body.count).toBe(1);
    expect(shown.body.average).toBe(5);
    expect(shown.body.total).toBe(1);
    expect(shown.body.items).toHaveLength(1);
    expect(Object.keys(shown.body.items[0]).sort()).toEqual(['agency_reply', 'body', 'display_name', 'id', 'month', 'rating', 'trip_label']);
    expect(shown.body.items[0]).toMatchObject({ display_name: 'Salma B.', rating: 5, body: answer.comment, trip_label: 'Omra Ramadan', agency_reply: 'Merci Salma, à très bientôt.' });
    expect(shown.body.items[0].month).toMatch(/^\d{4}-\d{2}$/);
    expect(JSON.stringify(shown.body)).not.toContain('Bennani');
    expect(JSON.stringify(shown.body)).not.toContain(bk.booking.ref);

    // ── Another agency's page shows nothing of it, and an unknown or closed agency has no page.
    const elsewhere = await anon.get(`/public/agencies/${await slugOf(other)}/reviews`);
    expect(elsewhere.body.count).toBe(0);
    expect(elsewhere.body.items).toEqual([]);
    expect((await anon.get('/public/agencies/no-such-agency/reviews')).status).toBe(404);

    // ── Hidden again: gone from the public page; a hidden review can come back.
    const hidden = await a.api.post(`/reviews/${review.id}/hide`);
    expect(hidden.body.status).toBe('hidden');
    expect((await a.api.post(`/reviews/${review.id}/hide`)).body.error.code).toBe('bad_status');
    expect((await anon.get(`/public/agencies/${slug}/reviews`)).body.count).toBe(0);
    expect((await a.api.post(`/reviews/${review.id}/publish`)).body.status).toBe('published');
    await withOwner((db) => db.exec(`UPDATE agency SET status = 'closed' WHERE id = $1`, [a.agencyId]));
    expect((await anon.get(`/public/agencies/${slug}/reviews`)).status).toBe(404);
    expect((await anon.get(`/public/feedback/${token}`)).status).toBe(404);

    const actions = await withOwner((db) => db.query<{ action: string }>(`SELECT action FROM audit_log WHERE agency_id = $1 AND (action LIKE 'review.%' OR action LIKE 'feedback.%') ORDER BY id`, [a.agencyId]));
    expect(actions.map((r) => r.action)).toEqual(['feedback.submitted', 'review.published', 'review.replied', 'review.hidden', 'review.published']);
  });

  it('keeps feedback private without consent and raises a work item on a low rating', async () => {
    const a = await makeAgency();
    const anon = makeClient(a.app);
    const dep = await makeDeparture(a);
    const bk = await makeBooking(a, dep, [{ first_name: 'Youssef' }]);
    const inv = await a.api.post('/feedback-invitations', { booking_id: bk.booking.id });
    expect(inv.body.sent_via).toBeNull();
    expect(inv.body.message.channel).toBe('other');

    const res = await anon.post(`/public/feedback/${inv.body.token}`, { rating_overall: 2, comment: 'Bus en retard à chaque transfert.', would_recommend: false, display_name: 'Youssef' });
    expect(res.status).toBe(200);
    expect(res.body.review_status).toBeNull();
    expect((await a.api.get('/reviews')).body.total).toBe(0);
    expect((await anon.get(`/public/agencies/${await slugOf(a)}/reviews`)).body.count).toBe(0);

    const items = await a.tenant((db) => db.query(`SELECT * FROM work_item WHERE kind = 'low_rating'`));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ entity_type: 'booking', entity_id: bk.booking.id, priority: 'high', status: 'open', branch_id: a.branchId });
    expect(items[0]?.title).toContain(bk.booking.ref);

    const low = await a.api.get('/feedback?rating_max=2');
    expect(low.body.total).toBe(1);
    expect((await a.api.get('/feedback?rating_max=1')).body.total).toBe(0);
    const today = await localDate(a, 0);
    expect((await a.api.get(`/feedback?from=${today}&to=${today}&departure_id=${dep.departure.id}`)).body.total).toBe(1);
    expect((await a.api.get(`/feedback?to=${await localDate(a, -1)}`)).body.total).toBe(0);
    expect((await a.api.get('/feedback?from=12-2026')).status).toBe(400);
  });

  it('replaces a lost link, refuses an expired one, and refuses a second invitation once answered', async () => {
    const a = await makeAgency();
    const anon = makeClient(a.app);
    const dep = await makeDeparture(a);
    const bk = await makeBooking(a, dep, [{ first_name: 'Hind', sex: 'F' }, { first_name: 'Omar' }]);

    const first = await a.api.post('/feedback-invitations', { booking_id: bk.booking.id, sent_via: 'sms' });
    const second = await a.api.post('/feedback-invitations', { booking_id: bk.booking.id, sent_via: 'sms' });
    expect(second.status).toBe(200);
    expect(second.body.token).not.toBe(first.body.token);
    expect((await anon.get(`/public/feedback/${first.body.token}`)).body.state).toBe('expired');
    const lost = await anon.post(`/public/feedback/${first.body.token}`, { rating_overall: 4 });
    expect(lost.status).toBe(422);
    expect(lost.body.error.code).toBe('invitation_expired');
    expect((await a.api.get('/feedback-invitations?state=expired')).body.total).toBe(1);
    expect((await a.api.get('/feedback-invitations?state=sent')).body.total).toBe(1);

    // The second traveller of the same file gets a link of their own.
    const companion = await a.api.post('/feedback-invitations', { booking_id: bk.booking.id, booking_traveller_id: bk.travellers[1].id });
    expect(companion.status).toBe(200);
    expect(companion.body.first_name).toBe('Omar');
    expect((await anon.get(`/public/feedback/${second.body.token}`)).body.state).toBe('open');

    // A link past its date is refused even though nobody used it.
    await a.tenant((db) => db.exec(`UPDATE feedback_invitation SET expires_at = now() - interval '1 minute' WHERE id = $1`, [companion.body.id]));
    const late = await anon.post(`/public/feedback/${companion.body.token}`, { rating_overall: 5 });
    expect(late.body.error.code).toBe('invitation_expired');

    expect((await anon.post(`/public/feedback/${second.body.token}`, { rating_overall: 4 })).status).toBe(200);
    const afterAnswer = await a.api.post('/feedback-invitations', { booking_id: bk.booking.id });
    expect(afterAnswer.status).toBe(422);
    expect(afterAnswer.body.error.code).toBe('already_answered');
  });

  it('refuses invitations that make no sense', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const quote = await makeBooking(a, dep, [{}], { status: 'quote', confirmed_at: null });
    const confirmed = await makeBooking(a, dep, [{}]);
    const elsewhere = await makeBooking(a, dep, [{}]);

    const notConfirmed = await a.api.post('/feedback-invitations', { booking_id: quote.booking.id });
    expect(notConfirmed.status).toBe(422);
    expect(notConfirmed.body.error.code).toBe('booking_not_confirmed');
    const wrongTraveller = await a.api.post('/feedback-invitations', { booking_id: confirmed.booking.id, booking_traveller_id: elsewhere.travellers[0].id });
    expect(wrongTraveller.body.error.code).toBe('traveller_not_in_booking');
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [elsewhere.travellers[0].id]));
    const cancelled = await a.api.post('/feedback-invitations', { booking_id: elsewhere.booking.id, booking_traveller_id: elsewhere.travellers[0].id });
    expect(cancelled.body.error.code).toBe('traveller_cancelled');
    expect((await a.api.post('/feedback-invitations', { booking_id: confirmed.booking.id, sent_via: 'fax' })).status).toBe(400);
    expect((await a.api.post('/feedback-invitations', { booking_id: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
  });

  it('never keeps the token in the stored answer of a request sent with an Idempotency-Key', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const bk = await makeBooking(a, dep, [{ first_name: 'Imane', sex: 'F' }]);
    const key = uniq('idem-');

    const first = await a.api.post('/feedback-invitations', { booking_id: bk.booking.id }, { 'idempotency-key': key });
    expect(first.status).toBe(200);
    const token = first.body.token as string;
    expect(token.length).toBeGreaterThanOrEqual(40);

    // The same request again: no second link, and no token either. It was answered once and is stored nowhere.
    const replay = await a.api.post('/feedback-invitations', { booking_id: bk.booking.id }, { 'idempotency-key': key });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ ok: true });
    expect((await a.api.get(`/feedback-invitations?booking_id=${bk.booking.id}`)).body.total).toBe(1);

    const group = await a.api.post(`/departures/${dep.departure.id}/feedback-invitations`, { force: true }, { 'idempotency-key': uniq('idem-') });
    expect(group.status).toBe(200);
    expect(group.body.skipped).toEqual([{ booking_id: bk.booking.id, booking_ref: bk.booking.ref, reason: 'already_invited' }]);

    await a.tenant(async (db) => {
      const stored = await db.query('SELECT key, response_body FROM idempotency_key');
      expect(stored).toHaveLength(2);
      expect(stored.every((row) => row.response_body === null)).toBe(true);
      const leaks = await db.scalar<number>(`SELECT count(*)::int FROM idempotency_key WHERE coalesce(response_body::text, '') LIKE $1`, [`%${token}%`]);
      expect(leaks).toBe(0);
    });
  });

  it('invites a whole departure once, after the return date unless forced, and summarises what came back', async () => {
    const a = await makeAgency();
    const anon = makeClient(a.app);
    const dep = await makeDeparture(a);
    const b1 = await makeBooking(a, dep, [{ first_name: 'Amina', sex: 'F' }, { first_name: 'Karim' }]);
    const b2 = await makeBooking(a, dep, [{ first_name: 'Rachid' }]);
    const b3 = await makeBooking(a, dep, [{ first_name: 'Nadia', sex: 'F' }], { status: 'completed' });
    await makeBooking(a, dep, [{ first_name: 'Devis' }], { status: 'quote', confirmed_at: null });

    const early = await a.api.post(`/departures/${dep.departure.id}/feedback-invitations`, { sent_via: 'whatsapp' });
    expect(early.status).toBe(422);
    expect(early.body.error.code).toBe('trip_not_finished');

    const forced = await a.api.post(`/departures/${dep.departure.id}/feedback-invitations`, { sent_via: 'whatsapp', force: true });
    expect(forced.status).toBe(200);
    expect(forced.body.total).toBe(3);
    expect(forced.body.skipped).toEqual([]);
    expect(forced.body.items.map((i: any) => i.booking_ref).sort()).toEqual([b1.booking.ref, b2.booking.ref, b3.booking.ref].sort());
    // One per file, for its lead traveller.
    const forB1 = forced.body.items.find((i: any) => i.booking_id === b1.booking.id);
    expect(forB1.booking_traveller_id).toBe(b1.travellers[0].id);
    expect(forB1.first_name).toBe('Amina');
    expect(new Set(forced.body.items.map((i: any) => i.token)).size).toBe(3);

    const repeat = await a.api.post(`/departures/${dep.departure.id}/feedback-invitations`, { force: true });
    expect(repeat.body.total).toBe(0);
    expect(repeat.body.skipped.map((s: any) => s.reason)).toEqual(['already_invited', 'already_invited', 'already_invited']);

    const tokenOf = (bookingId: string) => forced.body.items.find((i: any) => i.booking_id === bookingId).token as string;
    expect((await anon.post(`/public/feedback/${tokenOf(b1.booking.id)}`, { rating_overall: 5, rating_hotel: 4, would_recommend: true })).status).toBe(200);
    expect((await anon.post(`/public/feedback/${tokenOf(b2.booking.id)}`, { rating_overall: 2, rating_hotel: 2, rating_transport: 1, would_recommend: false })).status).toBe(200);

    const summary = await a.api.get(`/departures/${dep.departure.id}/feedback-summary`);
    expect(summary.status).toBe(200);
    expect(summary.body).toEqual({
      departure_id: dep.departure.id,
      departure_code: dep.departure.code,
      departure_title: dep.departure.title,
      departure_title_ar: null,
      count: 2,
      averages: { overall: 3.5, hotel: 3, transport: 1, guide: null, organisation: null },
      rating_distribution: { 1: 0, 2: 1, 3: 0, 4: 0, 5: 1 },
      recommend_answers: 2,
      recommend_yes: 1,
      recommend_rate_bp: 5000,
      invitations: 3,
      responses: 2,
      response_rate_bp: 6667,
    });

    const afterAnswers = await a.api.post(`/departures/${dep.departure.id}/feedback-invitations`, { force: true });
    expect(afterAnswers.body.skipped.map((s: any) => s.reason).sort()).toEqual(['already_answered', 'already_answered', 'already_invited']);
    expect((await a.api.get(`/feedback-invitations?departure_id=${dep.departure.id}&state=used`)).body.total).toBe(2);

    // A group that is back needs no force; a cancelled departure has nothing to review.
    const back = await makeDeparture(a, { departs_on: await localDate(a, -20), returns_on: await localDate(a, -6), status: 'completed' });
    await makeBooking(a, back, [{ first_name: 'Latifa', sex: 'F' }], { status: 'completed' });
    const afterReturn = await a.api.post(`/departures/${back.departure.id}/feedback-invitations`);
    expect(afterReturn.status).toBe(200);
    expect(afterReturn.body.total).toBe(1);
    const returnsToday = await makeDeparture(a, { departs_on: await localDate(a, -14), returns_on: await localDate(a, 0) });
    expect((await a.api.post(`/departures/${returnsToday.departure.id}/feedback-invitations`)).body.error.code).toBe('trip_not_finished');
    const cancelled = await makeDeparture(a, { status: 'cancelled' });
    expect((await a.api.post(`/departures/${cancelled.departure.id}/feedback-invitations`, { force: true })).body.error.code).toBe('departure_cancelled');
    const emptySummary = await a.api.get(`/departures/${cancelled.departure.id}/feedback-summary`);
    expect(emptySummary.body).toMatchObject({ count: 0, invitations: 0, response_rate_bp: null, recommend_rate_bp: null });
    expect(emptySummary.body.averages.overall).toBeNull();
  });

  it('checks permissions and keeps agencies apart', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const dep = await makeDeparture(a);
    const bk = await makeBooking(a, dep, [{}]);
    const inv = await a.api.post('/feedback-invitations', { booking_id: bk.booking.id });
    const anon = makeClient(a.app);
    await anon.post(`/public/feedback/${inv.body.token}`, { rating_overall: 4, consent_publish: true, display_name: 'Client A' });
    const listed = (await a.api.get('/reviews')).body.items[0];
    const reviewId = listed.id as string;

    // One review opens by its id (a link from the to-do list or the journal), with the same fields as in the list.
    const one = await a.api.get(`/reviews/${reviewId}`);
    expect(one.status).toBe(200);
    expect(one.body).toEqual(listed);
    expect(one.body).toMatchObject({ id: reviewId, status: 'pending', display_name: 'Client A', booking_id: bk.booking.id });
    expect((await a.api.get('/reviews/6f0e2d0e-6a3a-4b53-9d0e-3c7f2f4a1b11')).status).toBe(404);
    expect((await a.api.get('/reviews/pas-un-id')).status).toBe(400);

    // The cashier role holds no quality permission; a sales agent may read but not write.
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get(`/reviews/${reviewId}`)).status).toBe(403);
    for (const url of ['/feedback-invitations', '/feedback', '/reviews', `/departures/${dep.departure.id}/feedback-summary`]) {
      expect((await cashier.api.get(url)).status).toBe(403);
    }
    expect((await cashier.api.post('/feedback-invitations', { booking_id: bk.booking.id })).status).toBe(403);
    const sales = await a.userWithRole('sales_agent');
    expect((await sales.api.get('/feedback')).status).toBe(200);
    expect((await sales.api.get('/reviews')).status).toBe(200);
    expect((await sales.api.get(`/reviews/${reviewId}`)).status).toBe(200);
    expect((await sales.api.post('/feedback-invitations', { booking_id: bk.booking.id })).status).toBe(403);
    expect((await sales.api.post(`/reviews/${reviewId}/publish`)).status).toBe(403);
    expect((await sales.api.post(`/departures/${dep.departure.id}/feedback-invitations`, { force: true })).status).toBe(403);
    expect((await makeClient(a.app).get('/feedback')).status).toBe(401);

    // The other agency sees none of it and cannot act on it.
    expect((await b.api.get('/feedback')).body.total).toBe(0);
    expect((await b.api.get('/feedback-invitations')).body.total).toBe(0);
    expect((await b.api.get('/reviews')).body.total).toBe(0);
    expect((await b.api.get(`/reviews/${reviewId}`)).status).toBe(404);
    expect((await b.api.post('/feedback-invitations', { booking_id: bk.booking.id })).status).toBe(404);
    expect((await b.api.post(`/reviews/${reviewId}/publish`)).status).toBe(404);
    expect((await b.api.post(`/reviews/${reviewId}/reply`, { agency_reply: 'x' })).status).toBe(404);
    expect((await b.api.get(`/departures/${dep.departure.id}/feedback-summary`)).status).toBe(404);
    expect((await b.api.post(`/departures/${dep.departure.id}/feedback-invitations`, { force: true })).status).toBe(404);
    expect((await a.api.get('/reviews')).body.items[0].status).toBe('pending');
  });

  it('limits a branch user to the files of their branch', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const otherBranch = await a.tenant((db) => db.insert('branch', { code: 'FES', name: 'Agence Fès', city: 'Fès' }));
    const mine = await makeBooking(a, dep, [{}], { branch_id: otherBranch.id });
    const theirs = await makeBooking(a, dep, [{}]);
    await a.api.post('/feedback-invitations', { booking_id: theirs.booking.id });

    const ops = await a.userWithRole('operations', { branchId: otherBranch.id });
    expect((await ops.api.post('/feedback-invitations', { booking_id: theirs.booking.id })).status).toBe(404);
    expect((await ops.api.post('/feedback-invitations', { booking_id: mine.booking.id })).status).toBe(200);
    const list = await ops.api.get('/feedback-invitations');
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].booking_id).toBe(mine.booking.id);
    expect((await a.api.get('/feedback-invitations')).body.total).toBe(2);

    // The same limit holds for what came back and for the reviews made from it.
    const anon = makeClient(a.app);
    const theirToken = (await a.api.post('/feedback-invitations', { booking_id: theirs.booking.id })).body.token as string;
    const myToken = (await ops.api.post('/feedback-invitations', { booking_id: mine.booking.id })).body.token as string;
    expect((await anon.post(`/public/feedback/${theirToken}`, { rating_overall: 5, consent_publish: true, display_name: 'Client du siège' })).status).toBe(200);
    expect((await anon.post(`/public/feedback/${myToken}`, { rating_overall: 4, consent_publish: true, display_name: 'Client de Fès' })).status).toBe(200);
    expect((await a.api.get('/feedback')).body.total).toBe(2);
    const myFeedback = await ops.api.get('/feedback');
    expect(myFeedback.body.items.map((f: any) => f.booking_id)).toEqual([mine.booking.id]);
    const all = await a.api.get('/reviews');
    expect(all.body.total).toBe(2);
    const theirReview = all.body.items.find((r: any) => r.booking_id === theirs.booking.id);
    const myReviews = await ops.api.get('/reviews');
    expect(myReviews.body.total).toBe(1);
    expect(myReviews.body.items[0].display_name).toBe('Client de Fès');
    expect((await ops.api.get(`/reviews/${theirReview.id}`)).status).toBe(404);
    expect((await ops.api.get(`/reviews/${myReviews.body.items[0].id}`)).body.display_name).toBe('Client de Fès');
    expect((await ops.api.post(`/reviews/${theirReview.id}/publish`)).status).toBe(404);
    expect((await ops.api.post(`/reviews/${theirReview.id}/hide`)).status).toBe(404);
    expect((await ops.api.post(`/reviews/${theirReview.id}/reply`, { agency_reply: 'Merci' })).status).toBe(404);
    expect((await ops.api.post(`/reviews/${myReviews.body.items[0].id}/publish`)).body.status).toBe('published');
    expect((await a.api.get(`/reviews?status=pending`)).body.items.map((r: any) => r.id)).toEqual([theirReview.id]);
  });
});
