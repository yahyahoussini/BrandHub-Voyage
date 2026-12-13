// Area 7 — what happens to a file after it is sold and paid: a traveller withdraws, a file is cancelled and keeps its
// fee, the excess is refunded with two people involved, and a trip that took place is closed.
import { apiOf } from './bookings';
import type { SeedContext } from './context';

export async function seedAfterSales(ctx: SeedContext): Promise<void> {
  const { ids } = ctx;
  const owner = ctx.api;
  const cashier = apiOf(ctx, 'cashier');
  const accountant = apiOf(ctx, 'accountant');
  const sales = apiOf(ctx, 'sales_agent');
  const rabat = apiOf(ctx, 'branch_manager');

  // One of the four men from Settat withdraws on medical advice: his seat is cancelled, the fee of the scale is kept.
  const settat = await owner.get(`/bookings/${ids.get('booking', 'settat')}`);
  const leaver = settat.travellers.find((t: any) => t.person_id === ids.get('person', 'naciri_brahim'));
  if (!leaver) throw new Error('Seed: the Settat file has lost its fourth traveller');
  await owner.post(`/bookings/${settat.id}/travellers/${leaver.id}/cancel`, { reason: 'Contre-indication médicale, certificat fourni', version: settat.version });

  // The traveller in a single room cancels his file. The agency keeps what the departure's scale says and owes him the rest.
  const berrada = await owner.get(`/bookings/${ids.get('booking', 'berrada')}`);
  const cancelled = await owner.post(`/bookings/${berrada.id}/cancel`, { reason: 'Empêchement professionnel, annulation demandée par écrit', version: berrada.version });
  const account = await cashier.get(`/bookings/${cancelled.id}/account`);

  // Asked by the cashier, approved by the accountant (never the same person), paid in cash from the cashier's open session.
  const refund = await cashier.post('/refunds', { booking_id: cancelled.id, amount_minor: account.refundable_minor, reason: 'Annulation du dossier : acompte moins les frais d’annulation', method: 'cash' });
  ids.set('refund', 'berrada', refund.id);
  await accountant.post(`/refunds/${refund.id}/approve`);
  await cashier.post(`/refunds/${refund.id}/pay`, { method: 'cash' });

  // The Dubai stay is over and paid: every supplier had answered, so the lines are marked confirmed, then the file is closed.
  let benkirane = await sales.get(`/bookings/${ids.get('booking', 'benkirane')}`);
  const answered = benkirane.lines.filter((l: any) => l.status === 'pending').map((l: any) => l.id as string);
  for (const lineId of answered) {
    benkirane = await sales.patch(`/bookings/${benkirane.id}/lines/${lineId}`, { status: 'confirmed', version: benkirane.version });
  }
  await sales.post(`/bookings/${benkirane.id}/complete`, { version: benkirane.version });

  // On the Umrah services file the visas and the hotel nights are confirmed by Makkah; the transfer still waits for its answer.
  let guessous = await rabat.get(`/bookings/${ids.get('booking', 'guessous')}`);
  const confirmedByMakkah = guessous.lines.filter((l: any) => l.status === 'pending' && ['visa', 'hotel'].includes(l.kind)).map((l: any) => l.id as string);
  for (const lineId of confirmedByMakkah) {
    guessous = await rabat.patch(`/bookings/${guessous.id}/lines/${lineId}`, { status: 'confirmed', version: guessous.version });
  }

  ctx.log(
    `Après-vente : 1 voyageur annulé avec frais, 1 dossier annulé (frais retenus ${cancelled.cancellation_fee_minor / 100} DH, remboursement ${refund.amount_minor / 100} DH payé), 1 dossier terminé, ${answered.length + confirmedByMakkah.length} prestations confirmées par les fournisseurs.`,
  );
}
