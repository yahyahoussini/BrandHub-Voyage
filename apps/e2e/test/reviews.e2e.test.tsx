// A review from start to finish against the real server: the agency creates the link, the traveller opens it with no
// account and answers, the agency publishes the review, and anyone reads it on the agency's public page.
import { waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { closeApp, makeBooking, makeDeparture, openApp, refusedByServer, requests, signInAs } from '../src/harness';
import { resetNetwork } from '../src/network';

/** What an element says, with every run of spaces read as one plain space. */
function plain(element: HTMLElement): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ');
}

/** Leaves the agency's session behind: what follows is a traveller's phone, which never signed in. */
function becomeAVisitor(): void {
  closeApp();
  resetNetwork();
}

describe('a traveller’s review, from the link to the public page', () => {
  it('is asked for by the agency, given without an account, published by the agency and read by anyone', async () => {
    const { agency } = await signInAs('owner');
    const departure = await makeDeparture(agency, { title: 'Omra Chaabane' });
    const { booking } = await makeBooking(agency, departure, [{ first_name: 'Nadia', last_name: 'Chraibi', phone: '0661223344' }]);

    // 1. The agency creates the link and gets the message to send by hand.
    let app = await openApp('/quality/feedback?tab=invitations');
    await app.user.click(await app.findByRole('button', { name: 'Inviter un voyageur' }));
    const form = within(await app.findByRole('dialog', { name: 'Inviter un voyageur à donner son avis' }));
    const box = form.getByRole('combobox', { name: /^Dossier/ });
    await app.user.type(box, booking.ref);
    await app.user.click(await app.findByRole('option', { name: new RegExp(booking.ref) }));
    await app.user.click(form.getByRole('button', { name: 'Créer le lien' }));
    const result = await app.findByRole('dialog', { name: 'Liens d’avis créés' });
    expect(plain(result)).toContain('Nadia Chraibi');
    expect(plain(result)).toContain('À envoyer à : 0661223344');
    const address = (result.querySelector('.quality-invite__link')?.textContent ?? '').trim();
    expect(address).toMatch(/^http:\/\/voyage\.test\/avis\/[A-Za-z0-9_-]{20,}$/);
    const linkPath = new URL(address).pathname;
    expect(plain(result)).toContain(`Votre avis sur « Omra Chaabane » nous aide à nous améliorer : ${address}`);
    // The prepared message carries the same address, not the server's placeholder.
    expect(plain(result)).not.toContain('{link}');
    await app.user.click(within(result).getByRole('button', { name: 'J’ai copié les liens' }));
    await app.settle();
    const list = await app.findByRole('table', { name: 'Invitations' });
    expect(plain(list)).toContain('Nadia Chraibi');
    expect(plain(list)).toContain('En attente');
    // The link is gone for good: the list never shows it.
    expect(plain(document.body)).not.toContain(linkPath);

    // 2. The traveller opens the link on a phone that never signed in, and answers.
    becomeAVisitor();
    app = await openApp(linkPath);
    await app.findByRole('heading', { level: 1, name: 'Votre avis' });
    expect(plain(document.body)).toContain('Bonjour Nadia,');
    expect(plain(document.body)).toContain('« Omra Chaabane »');
    // No shell and no sign-in page: the address stays, and the only thing read is the invitation itself.
    expect(app.queryByRole('navigation', { name: 'Navigation principale' })).toBeNull();
    expect(app.queryByRole('button', { name: 'Se connecter' })).toBeNull();
    expect(app.currentPath()).toBe(linkPath);
    expect(requests().filter((exchange) => !exchange.path.startsWith('/api/auth/me')).map((exchange) => exchange.path)).toEqual([`/api/public/feedback/${linkPath.split('/')[2]}`]);

    await app.user.click(within(app.getByRole('radiogroup', { name: /Votre note globale/ })).getByRole('radio', { name: '5 ★' }));
    await app.user.click(within(app.getByRole('radiogroup', { name: /L’hébergement/ })).getByRole('radio', { name: '4 ★' }));
    await app.user.click(within(app.getByRole('radiogroup', { name: /Recommanderiez-vous/ })).getByRole('radio', { name: 'Oui' }));
    await app.user.type(app.getByRole('textbox', { name: /Votre commentaire/ }), 'Très bonne organisation, hôtel proche du Haram.');
    await app.user.click(app.getByRole('checkbox', { name: /J’accepte que mon avis soit publié/ }));
    const shownAs = app.getByRole('textbox', { name: /Nom à afficher/ }) as HTMLInputElement;
    expect(shownAs.value).toBe('Nadia');
    await app.user.clear(shownAs);
    await app.user.type(shownAs, 'Nadia C.');
    await app.user.click(app.getByRole('button', { name: 'Envoyer mon avis' }));
    await app.findByText('Merci, votre avis est bien enregistré');
    expect(plain(document.body)).toContain('le lira avant de le publier');
    // Nothing the traveller did was refused (the page only learnt that nobody is signed in).
    expect(refusedByServer().filter((exchange) => !exchange.path.startsWith('/api/auth/me'))).toEqual([]);

    // The link works once: opened again, it says so and offers no form.
    await app.reload();
    await app.findByText('Ce lien a déjà servi');
    expect(app.queryByRole('button', { name: 'Envoyer mon avis' })).toBeNull();

    // Before the agency publishes it, the public page shows nothing of it.
    const slug = (await agency.tenant((db) => db.one<{ slug: string }>('SELECT slug FROM agency WHERE id = $1', [agency.agencyId]))).slug;
    app = await openApp(`/agences/${slug}/avis`);
    await app.findByText('Aucun avis publié pour l’instant');
    expect(plain(document.body)).not.toContain('Nadia');

    // 3. The agency reads the review, answers it and publishes it.
    closeApp();
    await agency.signInAs('owner');
    app = await openApp('/quality/feedback?tab=reviews');
    expect(plain(await app.findByText('Page publique des avis').then((title) => title.closest('section') ?? document.body))).toContain(`/agences/${slug}/avis`);
    const pending = await app.findByRole('table', { name: 'Avis à publier' });
    await app.user.click(within(pending).getByText('Nadia C.'));
    const drawer = within(await app.findByRole('dialog', { name: 'Avis de Nadia C.' }));
    await app.user.type(await drawer.findByLabelText(/Réponse de l’agence/), 'Merci Nadia, à très bientôt.');
    await app.user.click(drawer.getByRole('button', { name: 'Enregistrer la réponse' }));
    await app.findByText('Réponse enregistrée.');
    await app.user.click(drawer.getByRole('button', { name: 'Publier' }));
    const ask = within(await app.findByRole('alertdialog', { name: 'Publier l’avis de Nadia C. ?' }));
    await app.user.click(ask.getByRole('button', { name: 'Publier' }));
    await app.findByText('Avis publié.');
    await app.settle();

    // The invitation now reads as answered.
    await app.goto('/quality/feedback?tab=invitations');
    const invitations = await app.findByRole('table', { name: 'Invitations' });
    await waitFor(() => expect(plain(invitations)).toContain('Avis reçu'));

    // 4. Anyone with the address reads it, with no account.
    becomeAVisitor();
    app = await openApp(`/agences/${slug}/avis`);
    await app.findByRole('heading', { level: 1, name: `Avis des voyageurs de ${agency.tradeName}` });
    const published = within(await app.findByRole('list', { name: 'Avis publiés' }));
    const review = published.getByRole('listitem');
    expect(plain(review)).toContain('Nadia C.');
    expect(plain(review)).toContain('Très bonne organisation, hôtel proche du Haram.');
    expect(plain(review)).toContain('Omra Chaabane');
    expect(plain(review)).toContain(`Réponse de ${agency.tradeName}`);
    expect(plain(review)).toContain('Merci Nadia, à très bientôt.');
    // Only what the traveller agreed to show: neither the family name, the phone nor the hotel rating.
    expect(plain(document.body)).not.toContain('Chraibi');
    expect(plain(document.body)).not.toContain('0661223344');
    expect(plain(document.body)).toContain('Moyenne de 5 sur 5, d’après 1 avis publié.');
    expect(app.queryByRole('button', { name: 'Se connecter' })).toBeNull();
  });

  it('answers an address that is no invitation with "not found", and still asks for sign-in everywhere else', async () => {
    let app = await openApp('/avis/ceci-nest-pas-un-lien');
    await app.findByText('Lien introuvable');
    expect(app.queryByRole('button', { name: 'Envoyer mon avis' })).toBeNull();

    app = await openApp('/agences/agence-inconnue/avis');
    await app.findByText('Agence introuvable');

    // A page of the application proper is still behind the sign-in form.
    app = await openApp('/quality/feedback');
    await app.findByRole('button', { name: 'Se connecter' });
    expect(app.queryByRole('table')).toBeNull();
  });
});
