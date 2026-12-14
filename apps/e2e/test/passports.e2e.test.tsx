// Passports against the real server: the strip typed on a customer's papers fills and stores the passport, a
// family's passports are received on a shelf in one hand-over, one of them changes shelf, and the slip of the
// hand-over prints with both. The identity photo is cropped by the browser's own image machinery, which jsdom does
// not have: its screens are tested in apps/web/test/crm-passport.test.tsx, and here only what the server stores.
// People and passports are invented.
import { waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { findToast, makeBooking, makeDeparture, openApp, refusedByServer, signInAs } from '../src/harness';
import { mrzCheckDigit } from '../../web/src/modules/crm/mrz';

function secondLine(parts: { number: string; nationality: string; birth: string; sex: string; expiry: string; personal?: string }): string {
  const number = parts.number.padEnd(9, '<');
  const personal = (parts.personal ?? '').padEnd(14, '<');
  const numberDigit = mrzCheckDigit(number);
  const birthDigit = mrzCheckDigit(parts.birth);
  const expiryDigit = mrzCheckDigit(parts.expiry);
  const personalDigit = mrzCheckDigit(personal);
  const whole = mrzCheckDigit(`${number}${numberDigit}${parts.birth}${birthDigit}${parts.expiry}${expiryDigit}${personal}${personalDigit}`);
  return `${number}${numberDigit}${parts.nationality}${parts.birth}${birthDigit}${parts.sex}${parts.expiry}${expiryDigit}${personal}${personalDigit}${whole}`;
}

/** A day some years from today, as the strip writes it and as the database stores it. */
function dayIn(years: number): { strip: string; iso: string } {
  const year = new Date().getUTCFullYear() + years;
  return { strip: `${String(year % 100).padStart(2, '0')}0430`, iso: `${year}-04-30` };
}

const plain = (element: HTMLElement): string => (element.textContent ?? '').replace(/\s+/g, ' ');

describe('passports, from the typed strip to the shelf and the slip', () => {
  it('stores a passport read from its strip, receives a family on a shelf in one hand-over, moves one and prints the slip', async () => {
    const { agency } = await signInAs('owner');
    expect((await agency.api.patch('/agency', { settings: { passport_storage_places: ['Coffre', 'Armoire A'] } })).status).toBe(200);
    const dep = await makeDeparture(agency, { title: 'Omra Chaabane' });
    const departureId: string = dep.departure.id;
    const file = await makeBooking(agency, dep, [
      { first_name: 'Salma', last_name: 'El Idrissi', sex: 'F', birth_date: '1990-02-15', nationality: 'MAR' },
      { first_name: 'Karim', last_name: 'El Idrissi', sex: 'M', birth_date: '1988-06-03', nationality: 'MAR' },
    ]);
    const salmaId: string = file.travellers[0].person.id;
    const karimId: string = file.travellers[1].person.id;
    const expiry = dayIn(4);
    const line1 = 'P<MAREL<IDRISSI<<SALMA'.padEnd(44, '<');
    const line2 = secondLine({ number: 'AB1234567', nationality: 'MAR', birth: '900215', sex: 'F', expiry: expiry.strip });

    // 1. The two lines typed on Salma's papers are read, checked and fill the passport.
    const app = await openApp(`/customers/${salmaId}`);
    await app.findByRole('heading', { level: 1, name: 'Salma El Idrissi' });
    await app.user.click(app.getByRole('button', { name: 'Ajouter un document' }));
    const dialog = within(await app.findByRole('dialog'));
    await app.user.click(dialog.getByLabelText('Ligne MRZ 1'));
    await app.user.paste(line1);
    await app.user.click(dialog.getByLabelText('Ligne MRZ 2'));
    await app.user.paste(line2);
    const read = within(await dialog.findByRole('region', { name: 'Lu sur la bande du passeport' }));
    expect(read.getByText('Bande vérifiée')).toBeTruthy();
    // The record already says what the passport says: nothing to settle.
    expect(read.queryByRole('checkbox', { name: /Mettre aussi la fiche du client à jour/ })).toBeNull();
    await app.user.click(read.getByRole('button', { name: 'Remplir le formulaire avec la bande' }));
    await app.user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    await findToast('Document ajouté.');

    const stored = await agency.tenant((db) => db.one<{ number: string; expires_on: string; issuing_country: string; surname_latin: string; given_names_latin: string; mrz_line1: string; mrz_line2: string }>("SELECT number, expires_on::text, issuing_country, surname_latin, given_names_latin, mrz_line1, mrz_line2 FROM person_document WHERE person_id = $1 AND kind = 'passport'", [salmaId]));
    expect(stored).toEqual({ number: 'AB1234567', expires_on: expiry.iso, issuing_country: 'MAR', surname_latin: 'EL IDRISSI', given_names_latin: 'SALMA', mrz_line1: line1, mrz_line2: line2 });

    // 2. The departure's passports: both travellers, never handed in; Karim's passport is not on file.
    await app.goto(`/visa/${departureId}/passports`);
    const list = () => within(app.getByRole('table', { name: 'Où est chaque passeport' }));
    const rowOf = (name: string): HTMLElement => list().getByText(name).closest('tr') as HTMLElement;
    await app.findByRole('table', { name: 'Où est chaque passeport' });
    await waitFor(() => expect(list().getAllByText('Jamais remis')).toHaveLength(2));
    expect(within(rowOf('El Idrissi Salma')).getByText('AB1234567')).toBeTruthy();
    expect(within(rowOf('El Idrissi Karim')).getByText('Pas au dossier')).toBeTruthy();

    // 3. The whole file in one click, received on a shelf of the agency's list: one hand-over, one slip.
    await app.user.click(within(rowOf('El Idrissi Salma')).getByRole('button', { name: `Choisir tout le dossier ${file.booking.ref}` }));
    await app.findByText('2 passeports choisis');
    await app.user.click(app.getByRole('button', { name: /Enregistrer un mouvement \(2\)/ }));
    await app.user.click(await app.findByRole('menuitem', { name: 'Recevoir du client' }));
    const receive = within(await app.findByRole('dialog'));
    await app.user.selectOptions(receive.getByRole('combobox', { name: /Emplacement de rangement/ }), 'Armoire A');
    await app.user.click(receive.getByRole('button', { name: 'Recevoir du client' }));
    const slipLink = await app.findByRole('link', { name: 'Imprimer le bordereau' });

    const received = await agency.tenant((db) => db.query<{ person_id: string; action: string; location: string | null; batch_id: string | null }>('SELECT person_id, action, location, batch_id::text FROM passport_custody WHERE person_id = ANY($1::uuid[]) ORDER BY person_id', [[salmaId, karimId]]));
    expect(received).toHaveLength(2);
    expect(received.map((line) => [line.action, line.location])).toEqual([['received_from_customer', 'Armoire A'], ['received_from_customer', 'Armoire A']]);
    const batchId = received[0]?.batch_id as string;
    expect(batchId).toMatch(/^[0-9a-f-]{36}$/);
    expect(received[1]?.batch_id).toBe(batchId);
    expect(slipLink.getAttribute('href')).toBe(`/print/passport-slip?batch=${batchId}`);
    await waitFor(() => expect(list().getAllByText("À l'agence")).toHaveLength(2));
    expect(within(rowOf('El Idrissi Karim')).getByText('Armoire A')).toBeTruthy();

    // 4. Karim's passport goes to the safe: a line of its own, and no slip for a change of shelf.
    await app.user.click(app.getByRole('checkbox', { name: 'Choisir El Idrissi Karim' }));
    await app.user.click(app.getByRole('button', { name: /Enregistrer un mouvement \(1\)/ }));
    await app.user.click(await app.findByRole('menuitem', { name: 'Ranger / changer d’emplacement' }));
    const move = within(await app.findByRole('dialog'));
    await app.user.selectOptions(move.getByRole('combobox', { name: /Emplacement de rangement/ }), 'Coffre');
    await app.user.click(move.getByRole('button', { name: 'Ranger / changer d’emplacement' }));
    await waitFor(() => expect(within(rowOf('El Idrissi Karim')).getByText('Coffre')).toBeTruthy());
    // The list can show the new shelf an instant before the notice of the last movement is replaced.
    await waitFor(() => expect(app.queryByRole('link', { name: 'Imprimer le bordereau' })).toBeNull());
    const now = await agency.tenant((db) => db.query<{ person_id: string; holder: string; location: string | null; last_action: string }>('SELECT person_id, holder, location, last_action FROM v_passport_location WHERE person_id = ANY($1::uuid[])', [[salmaId, karimId]]));
    expect(now.find((line) => line.person_id === karimId)).toMatchObject({ holder: 'agency', location: 'Coffre', last_action: 'stored' });
    expect(now.find((line) => line.person_id === salmaId)).toMatchObject({ holder: 'agency', location: 'Armoire A', last_action: 'received_from_customer' });
    // Every line is in the journal.
    expect(await agency.tenant((db) => db.scalar("SELECT count(*)::int FROM audit_log WHERE action = 'passport.moved'"))).toBe(3);

    // 5. The agency's own view: each shelf with its count, and the hand-over with its slip.
    await app.goto('/visa?tab=passports');
    await app.findByRole('button', { name: 'Armoire A · 1' });
    expect(app.getByRole('button', { name: 'Coffre · 1' })).toBeTruthy();
    const handovers = await app.findByRole('table', { name: 'Dernières remises' });
    expect(plain(handovers)).toContain('Reçu du client');
    expect(within(handovers).getAllByRole('link', { name: 'Bordereau' }).map((link) => link.getAttribute('href'))).toEqual([`/print/passport-slip?batch=${batchId}`]);

    // 6. The slip of the hand-over, in French and Arabic, with both passports, printed again from its address.
    await app.goto(`/print/passport-slip?batch=${batchId}`);
    await app.findByRole('heading', { name: 'Bordereau de remise de passeports · وصل تسليم جوازات السفر' });
    await app.findByText('Nombre de passeports : 2');
    expect(app.getByText('عدد الجوازات: 2')).toBeTruthy();
    expect(app.getByText('Rangés à : Armoire A')).toBeTruthy();
    const slip = app.getByRole('table');
    expect(plain(slip)).toContain('EL IDRISSI Salma');
    expect(plain(slip)).toContain('EL IDRISSI Karim');
    expect(plain(slip)).toContain('AB1234567');
    expect(plain(slip)).toContain(file.booking.ref);

    await app.settle();
    expect(refusedByServer()).toEqual([]);
  });

  it('keeps the traveller’s cropped photo as the person’s photo and shows it on the file', async () => {
    const { agency } = await signInAs('owner');
    const dep = await makeDeparture(agency);
    const file = await makeBooking(agency, dep, [{ first_name: 'Salma', last_name: 'El Idrissi', sex: 'F', birth_date: '1990-02-15', nationality: 'MAR' }]);
    const personId: string = file.travellers[0].person.id;

    // What the crop dialog sends once the browser has drawn the JPEG: the document, the picture, the link between them.
    const created = await agency.api.post(`/persons/${personId}/documents`, { kind: 'photo', number: null, issuing_country: null, issued_on: null, expires_on: null, is_primary: true, notes: null });
    expect(created.status).toBe(200);
    // The first bytes of a JPEG file, then filler: the server looks at what a file is, not at its name.
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]), Buffer.alloc(64, 7), Buffer.from([0xff, 0xd9])]);
    const sentFile = await agency.app.inject({
      method: 'POST',
      url: `/api/attachments?${new URLSearchParams({ entity_type: 'person_document', entity_id: created.body.id, kind: 'scan', file_name: 'photo-id_35x45.jpg' }).toString()}`,
      headers: { 'x-requested-with': 'VoyageApp', cookie: agency.api.cookie, 'content-type': 'image/jpeg' },
      payload: jpeg,
    });
    expect(sentFile.statusCode).toBe(200);
    const attachmentId: string = JSON.parse(sentFile.body).id;
    expect((await agency.api.patch(`/persons/${personId}/documents/${created.body.id}`, { attachment_id: attachmentId })).status).toBe(200);

    const app = await openApp(`/customers/${personId}`);
    await app.findByRole('heading', { level: 1, name: 'Salma El Idrissi' });
    const shown = (await app.findByRole('img', { name: "Photo d'identité de Salma El Idrissi" })) as HTMLImageElement;
    expect(shown.getAttribute('src')).toMatch(/^blob:/);
    expect(app.getByRole('button', { name: 'Remplacer la photo' })).toBeTruthy();
    expect(app.queryByText('Aucune photo pour ce client')).toBeNull();

    // Taking the photo off the file removes the picture and its document.
    await app.user.click(app.getByRole('button', { name: 'Supprimer la photo' }));
    const confirm = within(await app.findByRole('alertdialog', { name: 'Supprimer la photo de Salma El Idrissi ?' }));
    await app.user.click(confirm.getByRole('button', { name: 'Supprimer la photo' }));
    await findToast('Photo supprimée.');
    await app.findByText('Aucune photo pour ce client');
    expect(await agency.tenant((db) => db.scalar("SELECT count(*)::int FROM person_document WHERE person_id = $1 AND kind = 'photo'", [personId]))).toBe(0);
    expect(await agency.tenant((db) => db.scalar('SELECT count(*)::int FROM attachment WHERE id = $1', [attachmentId]))).toBe(0);

    await app.settle();
    expect(refusedByServer()).toEqual([]);
  });
});
