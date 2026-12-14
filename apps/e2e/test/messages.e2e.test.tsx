// WhatsApp messages against the real server: from a customer's record an agent reaches the prepared message,
// corrects it for this once and opens WhatsApp with it; the opening is recorded with the text as it left. From
// the departure the same message is ready for each traveller, and goes to the customer of the file for a
// traveller without a number. Last, the agency writes its own wording and the next message uses it.
// Nothing is sent from here: the link is WhatsApp's own address, which this harness does not open.
// People, numbers and the agency are invented.
import { whatsappLink } from '@voyage/shared';
import { waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { findToast, makeBooking, makeDeparture, openApp, refusedByServer, signInAs } from '../src/harness';

interface Opened {
  person_id: string;
  to_address: string;
  template: string;
  body: string;
  status: string;
  locale: string;
  booking_id: string;
  departure_id: string;
}

describe('WhatsApp messages, from the customer to the departure and the agency’s own wording', () => {
  it('prepares a message, records its opening with the corrected text, covers the departure and follows the agency’s wording', async () => {
    const { agency } = await signInAs('owner');
    const dep = await makeDeparture(agency, { title: 'Omra Chaabane' });
    const departureId: string = dep.departure.id;
    const file = await makeBooking(agency, dep, [
      { first_name: 'Salma', last_name: 'El Idrissi', sex: 'F', birth_date: '1990-02-15', nationality: 'MAR', phone: '+212661000001' },
      { first_name: 'Karim', last_name: 'El Idrissi', sex: 'M', birth_date: '1988-06-03', nationality: 'MAR' },
    ]);
    const salmaId: string = file.travellers[0].person.id;
    const karimId: string = file.travellers[1].person.id;
    const opened = () =>
      agency.tenant((db) =>
        db.query<Opened>('SELECT person_id, to_address, template, body, status, locale, booking_id, departure_id FROM message_log WHERE channel = $1 ORDER BY created_at', ['whatsapp']),
      );

    // 1. From Salma's record to her message: the papers she still owes, ready in French, to her own number.
    const app = await openApp(`/customers/${salmaId}`);
    await app.findByRole('heading', { level: 1, name: 'Salma El Idrissi' });
    await app.user.click(app.getByRole('link', { name: 'Message WhatsApp' }));
    await app.findByRole('heading', { name: 'Message WhatsApp · Salma El Idrissi' });
    const box = (await app.findByLabelText('Texte du message')) as HTMLTextAreaElement;
    const prepared = await agency.api.get(`/whatsapp-messages/prepare?kind=missing_documents&person_id=${salmaId}`);
    expect(prepared.status).toBe(200);
    expect(prepared.body.message.recipient).toMatchObject({ digits: '212661000001', own: true });
    expect(box.value).toBe(prepared.body.message.body);
    expect(box.value).toContain('Bonjour Salma, pour votre voyage Omra Chaabane');
    expect(box.value).toContain('il nous manque encore');
    const link = (await app.findByRole('link', { name: 'Ouvrir WhatsApp' })) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(whatsappLink('212661000001', box.value));
    expect(link.getAttribute('target')).toBe('_blank');
    expect(await opened()).toEqual([]);

    // 2. A word added for this once, then WhatsApp is opened: the record keeps the text as it left.
    await app.user.click(box);
    await app.user.type(box, ' Nous sommes ouverts samedi matin.');
    const corrected = box.value;
    expect(corrected.endsWith(' Nous sommes ouverts samedi matin.')).toBe(true);
    const correctedLink = app.getByRole('link', { name: 'Ouvrir WhatsApp' });
    expect(correctedLink.getAttribute('href')).toBe(whatsappLink('212661000001', corrected));
    await app.user.click(correctedLink);
    await findToast('Ouverture notée pour Salma El Idrissi');
    expect(await opened()).toEqual([
      { person_id: salmaId, to_address: '+212661000001', template: 'missing_documents', body: corrected, status: 'prepared', locale: 'fr', booking_id: file.booking.id, departure_id: departureId },
    ]);
    // Opened is not sent: the page says so, offers to open again, and lists the opening.
    await app.findByRole('link', { name: 'Rouvrir WhatsApp' });
    expect(app.getByText(/Ouvert ne veut pas dire envoyé/)).toBeTruthy();
    const history = within(await app.findByRole('table', { name: 'Messages WhatsApp ouverts' }));
    await waitFor(() => expect(history.getAllByRole('row')).toHaveLength(2));
    expect(history.getByText('Pièces manquantes')).toBeTruthy();
    expect(await agency.tenant((db) => db.scalar("SELECT count(*)::int FROM audit_log WHERE action = 'whatsapp.opened'"))).toBe(1);

    // 3. The departure: both travellers are concerned; Karim has no number, so his message goes to Salma, the
    // customer of the file, and still speaks to him.
    await app.goto(`/departures/${departureId}`);
    await app.findByRole('heading', { level: 1, name: 'Omra Chaabane' });
    expect(app.getByRole('link', { name: 'Messages WhatsApp' }).getAttribute('href')).toBe(`/messages/whatsapp/departure/${departureId}?kind=meeting_invitation`);
    await app.goto(`/messages/whatsapp/departure/${departureId}?kind=missing_documents`);
    await app.findByRole('heading', { name: 'Messages WhatsApp · Omra Chaabane' });
    const table = within(await app.findByRole('table', { name: 'Messages WhatsApp du départ' }));
    const rowOf = (name: string): HTMLElement => table.getByText(name).closest('tr') as HTMLElement;
    await waitFor(() => expect(table.getAllByRole('row')).toHaveLength(3));
    expect(app.getByText('Concernés : 2 sur 2')).toBeTruthy();
    expect(app.getByText('Déjà ouverts : 1')).toBeTruthy();
    expect(within(rowOf('Salma El Idrissi')).getByRole('link', { name: 'Ouvrir WhatsApp pour Salma El Idrissi' }).textContent).toBe('Rouvrir WhatsApp');
    const karimRow = within(rowOf('Karim El Idrissi'));
    expect(karimRow.getByText('Par Salma El Idrissi')).toBeTruthy();
    const karimLink = karimRow.getByRole('link', { name: 'Ouvrir WhatsApp pour Karim El Idrissi' });
    expect(karimLink.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/212661000001\?text=Bonjour%20Karim/);
    await app.user.click(karimLink);
    await findToast('Ouverture notée pour Karim El Idrissi');
    const afterKarim = await opened();
    expect(afterKarim).toHaveLength(2);
    expect(afterKarim[1]).toMatchObject({ person_id: karimId, to_address: '+212661000001', template: 'missing_documents', status: 'prepared', booking_id: file.booking.id });
    expect(afterKarim[1]?.body).toContain('Bonjour Karim,');
    await waitFor(() => expect(app.getByText('Déjà ouverts : 2')).toBeTruthy());

    // 4. The agency writes its own balance reminder; a value the message does not know is refused on the page.
    await app.goto('/settings/messages');
    await app.findByRole('heading', { name: 'Textes des messages WhatsApp' });
    await app.user.selectOptions(await app.findByLabelText('Message'), 'balance_due');
    const wording = (await app.findByLabelText('Texte en Français')) as HTMLTextAreaElement;
    await app.user.click(wording);
    await app.user.paste('Salam {prenom}, reste {solde} sur le dossier {dossier}. {numero_visa}');
    await app.user.click(app.getByRole('button', { name: 'Enregistrer' }));
    await app.findByText('Valeur inconnue pour ce message : {numero_visa}');
    expect((await agency.api.get('/agency')).body.settings.whatsapp_templates ?? {}).toEqual({});
    await app.user.clear(wording);
    await app.user.click(wording);
    await app.user.paste('Salam {prenom}, reste {solde} sur le dossier {dossier}. {agence}');
    await app.user.click(app.getByRole('button', { name: 'Enregistrer' }));
    await findToast('Modifications enregistrées');
    expect((await agency.api.get('/agency')).body.settings.whatsapp_templates).toEqual({ balance_due: { fr: 'Salam {prenom}, reste {solde} sur le dossier {dossier}. {agence}' } });

    // 5. The file's own reminder now speaks the agency's words, with the amount left on the file.
    await app.goto(`/bookings/${file.booking.id}`);
    await app.user.click(await app.findByRole('button', { name: 'Autres actions' }));
    await app.user.click(await app.findByRole('menuitem', { name: 'Relance du solde par WhatsApp' }));
    await app.findByRole('heading', { name: 'Message WhatsApp · Salma El Idrissi' });
    const reminder = (await app.findByLabelText('Texte du message')) as HTMLTextAreaElement;
    await waitFor(() => expect(reminder.value).toMatch(/^Salam Salma, reste .+ sur le dossier /));
    expect(reminder.value).toContain(file.booking.ref);
    expect(reminder.value).not.toContain('{');
    expect(((await app.findByLabelText('Message')) as HTMLSelectElement).value).toBe('balance_due');

    await app.settle();
    expect(refusedByServer()).toEqual([]);
  });
});
