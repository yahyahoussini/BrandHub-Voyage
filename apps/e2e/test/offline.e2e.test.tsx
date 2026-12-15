// Working without the connection, against the real server: a cashier who read a file while connected takes cash on
// it once the network is gone, prints a provisional receipt of this device's series, and the payment reaches the
// server with the agency's legal number when the network returns, both numbers kept together. A page loaded again
// in the same window without the network comes back with the device's copy and says so; sign-out deletes what the
// device kept and revokes it. The network is cut where a browser loses it: the page's fetch fails.
// People are invented.
import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { field, makeBooking, makeDeparture, openApp, signInAs, type AgencyUser, type OpenedApp } from '../src/harness';

const realFetch = globalThis.fetch;
let cut = false;

/** The network goes: every request of the page fails as it does in a browser without a connection. */
function goOffline(): void {
  cut = true;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => (cut ? Promise.reject(new TypeError('Failed to fetch')) : realFetch(input, init))) as typeof fetch;
  window.dispatchEvent(new Event('offline'));
}

function goOnline(): void {
  cut = false;
  window.dispatchEvent(new Event('online'));
}

afterEach(() => {
  cut = false;
  globalThis.fetch = realFetch;
});

function engine(): { idle(): Promise<void> } {
  return (globalThis as { __bvOfflineEngine?: { idle(): Promise<void> } }).__bvOfflineEngine as { idle(): Promise<void> };
}

async function shellFor(app: OpenedApp, user: Pick<AgencyUser, 'fullName'>): Promise<void> {
  await app.findByRole('button', { name: `Mon compte : ${user.fullName}` });
  await app.settle();
  await engine().idle();
}

function spaced(text: string): RegExp {
  return new RegExp(`^${text.split(' ').map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}$`);
}

const shown = (): string => (document.body.textContent ?? '').replace(/\s+/g, ' ');

describe('working without the connection', () => {
  it('takes cash offline on a provisional receipt and gets the legal number when the network returns', async () => {
    const { agency, user } = await signInAs('cashier');
    const departure = await makeDeparture(agency, { title: 'Omra Rajab' });
    const { booking } = await makeBooking(agency, departure, [{ first_name: 'Latifa', last_name: 'Essai', cin: 'D401233', phone: '0663778899' }]);
    // The cash desk was opened this morning, while connected.
    const opened = await fetch('/api/cash-sessions/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'VoyageApp' },
      body: JSON.stringify({ cash_desk_id: agency.cashDeskId, opening_float_minor: 0 }),
    });
    expect(opened.status).toBe(200);

    // The file is read once while connected: the device keeps a sealed copy of it.
    const app = await openApp(`/payments/new?booking_id=${booking.id}`);
    await shellFor(app, user);
    await app.findByRole('heading', { name: 'Paiement reçu' });
    await app.settle();
    await engine().idle();
    const device = await agency.tenant((db) => db.maybeOne('SELECT id, code FROM offline_device WHERE user_id = $1 AND revoked_at IS NULL', [user.userId]));
    expect(device?.code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);

    // The network goes. The amount is typed and the cash taken: the page hands over a provisional receipt at once.
    goOffline();
    await app.user.type(field(app, 'Montant reçu'), '1000');
    await app.user.click(await app.findByRole('button', { name: spaced('Encaisser 1 002,50 DH') }));
    await waitFor(() => expect(app.currentPath()).toMatch(/^\/print\/offline-receipts\//));
    const provisional = `${String(device?.code)}-1`;
    await waitFor(() => expect(shown()).toContain(provisional));
    expect(shown()).toContain('Reçu provisoire');
    expect(shown()).toContain('Latifa Essai');
    expect(shown()).toContain(booking.ref);
    expect(shown()).not.toContain('Numéro de reçu légal');
    const before = await agency.tenant((db) => db.maybeOne('SELECT count(*)::int AS n FROM payment_allocation WHERE booking_id = $1', [booking.id]));
    expect(before?.n).toBe(0);

    // The network returns: the payment goes, once, and the receipt shows the legal number beside the provisional one.
    goOnline();
    await waitFor(async () => {
      const row = await agency.tenant((db) => db.maybeOne('SELECT receipt_no, offline_receipt_no, offline_device_id, amount_minor::int AS amount_minor FROM payment WHERE offline_receipt_no = $1', [provisional]));
      expect(row).toMatchObject({ offline_receipt_no: provisional, offline_device_id: device?.id, amount_minor: 100000 });
    }, { timeout: 10_000 });
    const legal = await agency.tenant((db) => db.maybeOne('SELECT receipt_no FROM payment WHERE offline_receipt_no = $1', [provisional]));
    await waitFor(() => expect(shown()).toContain(`Numéro de reçu légal : ${String(legal?.receipt_no)}`));
    const count = await agency.tenant((db) => db.maybeOne('SELECT count(*)::int AS n FROM payment WHERE offline_receipt_no = $1', [provisional]));
    expect(count?.n).toBe(1);
    // The journal says it was taken offline, on which device.
    const line = await agency.tenant((db) => db.maybeOne("SELECT detail FROM audit_log WHERE action = 'payment.created' AND entity_id = (SELECT id FROM payment WHERE offline_receipt_no = $1)", [provisional]));
    expect(line?.detail).toMatchObject({ offline: { device: device?.code } });
  });

  it('comes back in the same window without the network, shows the copy, and forgets everything on sign-out', async () => {
    const { agency, user } = await signInAs('cashier');
    const departure = await makeDeparture(agency, { title: 'Omra Chawwal' });
    const { booking } = await makeBooking(agency, departure, [{ first_name: 'Younes', last_name: 'Essai', cin: 'D401244', phone: '0663770011' }]);
    const app = await openApp(`/bookings/${booking.id}`);
    await shellFor(app, user);
    await app.findByRole('heading', { level: 1, name: booking.ref });
    await app.settle();
    await engine().idle();

    goOffline();
    await app.reload();
    await app.findByRole('heading', { level: 1, name: booking.ref });
    expect(shown()).toContain('Pas de connexion');
    expect(shown()).toContain('Vous voyez la copie enregistrée sur cet appareil le');
    goOnline();
    globalThis.fetch = realFetch;
    await shellFor(app, user);

    await app.user.click(app.getByRole('button', { name: `Mon compte : ${user.fullName}` }));
    await app.user.click(await app.findByRole('menuitem', { name: 'Se déconnecter' }));
    await app.findByRole('heading', { name: 'Connexion' });
    const devices = await agency.tenant((db) => db.maybeOne('SELECT count(*)::int AS live FROM offline_device WHERE user_id = $1 AND revoked_at IS NULL', [user.userId]));
    expect(devices?.live).toBe(0);
    const disk = (globalThis as { __bvOfflineDisk?: Map<string, unknown> }).__bvOfflineDisk;
    expect([...(disk?.keys() ?? [])].filter((name) => name.includes(user.userId))).toEqual([]);
  });
});
