// The world the browser checks run in: the release as a server would run it, an empty database, the demonstration
// agency, and the few records the demonstration does not have but some screens need (a bus list, a rooming plan, a
// pilgrim's pack, a passport slip, a review link, an imported list). Every person in it is invented.
//
// The records are made through the server's own API, signed in as the owner. Passwords and keys are made up here for
// one run, live in memory and in .world.json (ignored by git), and are never printed: the run's log can be public.
import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const WORLD_FILE = path.join(HERE, '.world.json');
export const OWNER_EMAIL = 'direction@al-manar.example.test';

export const readWorld = () => JSON.parse(fs.readFileSync(WORLD_FILE, 'utf8'));

const secret = () => `${randomBytes(12).toString('base64url')}-aA1`;

/** The six digits an authenticator app would show now (RFC 6238, as apps/server/src/core/security.ts checks them). */
export function totpCode(base32, at = Date.now()) {
  const bits = [...base32.replace(/[\s=]/g, '').toUpperCase()].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 0x0f) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** One signed-in person, seen by the server as a page of the application. */
export class Client {
  constructor(origin, prefix = '/api') {
    this.base = origin + prefix;
    this.cookie = '';
    this.launch = '';
  }

  async send(method, url, body, headers = {}) {
    const bytes = Buffer.isBuffer(body);
    const answer = await fetch(this.base + url, {
      method,
      headers: {
        'X-Requested-With': 'VoyageApp',
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...(this.launch ? { 'X-Voyage-Launch': this.launch } : {}),
        ...(method === 'POST' ? { 'Idempotency-Key': randomBytes(16).toString('hex') } : {}),
        ...(body === undefined ? {} : { 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : bytes ? body : JSON.stringify(body),
    });
    for (const line of answer.headers.getSetCookie()) this.cookie = line.split(';')[0];
    const text = await answer.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not every answer is JSON.
    }
    return { status: answer.status, json };
  }

  async ok(method, url, body, headers) {
    const { status, json } = await this.send(method, url, body, headers);
    // The refusal's code and words, never what was sent: a password could be in it.
    if (status >= 300) throw new Error(`${method} ${url} answered ${status} ${JSON.stringify(json?.error ?? json)?.slice(0, 400)}`);
    return json;
  }

  get = (url) => this.ok('GET', url);
  post = (url, body = {}, headers) => this.ok('POST', url, body, headers);

  async signIn(email, password, more = {}) {
    this.launch = '';
    const answer = await this.ok('POST', '/auth/login', { email, password, ...more }, { 'X-Voyage-Launch': 'new' });
    this.launch = answer.launch_key;
  }
}

function runProgram(release, env, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js', ...args], { cwd: release, env });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`server.js ${args[0]} ended with ${code}:\n${out.split('\n').filter((l) => !/mot de passe|password/i.test(l)).slice(-15).join('\n')}`))));
  });
}

async function waitForServer(origin, child, log) {
  for (let i = 0; i < 150; i += 1) {
    if (child.exitCode !== null) throw new Error(`the server stopped at once:\n${fs.readFileSync(log, 'utf8').slice(-2000)}`);
    if (await fetch(`${origin}/healthz`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the server does not answer:\n${fs.readFileSync(log, 'utf8').slice(-2000)}`);
}

/** Starts everything and returns what the checks need to know, with stop(). */
export async function makeWorld({ release = process.env.RELEASE_DIR, databaseUrl = process.env.DATABASE_URL, port = Number(process.env.CHECK_PORT ?? 18080) } = {}) {
  if (!release || !fs.existsSync(path.join(release, 'server.js'))) throw new Error('RELEASE_DIR must be the folder of a release (npm run release -- --no-archive)');
  if (!databaseUrl) throw new Error('DATABASE_URL must be an empty PostgreSQL database');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-checks-'));
  const setupCode = secret();
  // Two names of this computer, so that the two applications have an address each. A browser gives both the rights of
  // an https site (service worker, encryption), which another plain http address would not get.
  const agency = `http://localhost:${port}`;
  const office = `http://127.0.0.1:${port}`;
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), DATABASE_URL: databaseUrl, AUTO_MIGRATE: '1',
    AGENCY_HOST: 'localhost', CONSOLE_HOST: '127.0.0.1', COOKIE_SECURE: '0', LOG_LEVEL: 'warn', DATA_DIR: path.join(work, 'files'),
    DATA_KEY: randomBytes(32).toString('hex'), CONSOLE_SETUP_CODE: setupCode, SEED_DEMO_ALLOW: '1',
  };
  await runProgram(release, env, ['migrate']);
  const seed = await runProgram(release, env, ['seed-demo']);
  const oneTime = seed.match(/^Mot de passe à usage unique : (\S+)/m)?.[1];
  if (!oneTime) throw new Error('the demonstration agency gave no one-time password: is the database empty?');

  const log = path.join(work, 'server.log');
  const child = spawn(process.execPath, ['server.js'], { cwd: release, env, stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')] });
  const stop = () => {
    child.kill();
    fs.rmSync(work, { recursive: true, force: true });
    fs.rmSync(WORLD_FILE, { force: true });
  };
  try {
    await waitForServer(office, child, log);

    const password = secret();
    const owner = new Client(agency);
    await owner.signIn(OWNER_EMAIL, oneTime);
    await owner.post('/auth/change-password', { current_password: oneTime, new_password: password });
    await owner.signIn(OWNER_EMAIL, password);
    const ids = await fillGaps(owner);

    // The back office: its first administrator, with an authenticator, and one plan.
    const admin = { email: 'admin@brandhub.example.test', password: secret(), totp: '' };
    const console_ = new Client(office, '/console-api');
    await console_.post('/auth/setup', { setup_code: setupCode, email: admin.email, full_name: 'Nadia Essai', password: admin.password });
    await console_.signIn(admin.email, admin.password);
    admin.totp = (await console_.post('/auth/totp/start')).secret;
    await console_.post('/auth/totp/enable', { code: totpCode(admin.totp) });
    const plan = await console_.post('/plans', { code: 'pro', name: 'Pro', price_minor: 49_900, currency: 'MAD', billing_period: 'month' });
    const agencyId = (await console_.get('/agencies')).items[0].id;
    await console_.post(`/agencies/${agencyId}/subscriptions`, { plan_id: plan.id, starts_on: new Date().toISOString().slice(0, 10), price_minor: 49_900, status: 'active' });

    const world = { agency, office, owner: { email: OWNER_EMAIL, password, name: ids.ownerName }, admin, ids: { ...ids, agencyId } };
    fs.writeFileSync(WORLD_FILE, JSON.stringify(world), { mode: 0o600 });
    return { ...world, stop, log };
  } catch (error) {
    stop();
    throw error;
  }
}

/** What some screens show and the demonstration does not have. Returns one record's id for every kind of address. */
async function fillGaps(api) {
  const me = await api.get('/auth/me');
  const departure = (await api.get('/departures?limit=50')).items.find((d) => d.code === 'OMRA-DEMO-01');
  const detail = await api.get(`/departures/${departure.id}`);
  const stay = detail.stays[0];

  // Buses, then their printed list.
  await api.post(`/departures/${departure.id}/buses`, { label: 'Bus 1', label_ar: 'الحافلة 1', stay_id: stay.id, capacity: 40, company: 'Autocars Essai', plate: 'TEST 001' });
  await api.post(`/departures/${departure.id}/buses/fill`, { stay_id: stay.id });
  const busList = await api.post(`/departures/${departure.id}/bus-lists`);

  // Rooms.
  const roomingPlan = (await api.post(`/departures/${departure.id}/rooming/plans`, { stay_id: stay.id })).plan;
  await api.post(`/rooming-plans/${roomingPlan.id}/auto`, { mode: 'all' });

  // The pilgrim's pack: one group, one day of the programme, one issued pack.
  const pack = await api.get(`/departures/${departure.id}/pack`);
  const group = await api.post(`/departures/${departure.id}/groups`, { name: 'Groupe A', name_ar: 'المجموعة أ' });
  await api.post(`/departures/${departure.id}/groups/assign`, { group_id: group.id, traveller_ids: pack.travellers.slice(0, 5).map((t) => t.id) });
  await api.post(`/departures/${departure.id}/days`, { day_no: 1, city: 'Madinah', title: 'Arrivée à Madinah', title_ar: 'الوصول إلى المدينة المنورة', body: 'Accueil à l’aéroport et installation.' });
  const issued = await api.post(`/departures/${departure.id}/packs`);
  const contact = (await api.get(`/departures/${departure.id}/pack`)).contact_path;

  // Passports received in one hand-over.
  const persons = (await api.get('/persons?limit=5')).items;
  const move = await api.post('/passports/moves', { action: 'received_from_customer', traveller_ids: pack.travellers.slice(0, 3).map((t) => t.id) });

  // A list of customers read from a file, left as a draft.
  const csv = Buffer.from('Prénom;Nom;Téléphone;CIN\nHajar;Essai;0661000101;TT100101\nIlyas;Essai;0661000102;TT100102\n', 'utf8');
  const draft = await api.post(`/person-imports?file_name=${encodeURIComponent('clients-essai.csv')}`, csv);

  // A review asked from a customer, and its private link.
  const bookings = (await api.get('/bookings?limit=50')).items;
  const confirmed = bookings.find((b) => b.departure_id === departure.id && b.status === 'confirmed');
  const invitation = await api.post('/feedback-invitations', { booking_id: confirmed.id, sent_via: 'whatsapp' });

  // A cash desk nobody has opened, for the sale journey.
  const desks = await api.get('/cash-desks');
  const branchId = (desks.items ?? desks)[0].branch_id;
  const desk = await api.post('/cash-desks', { name: 'Caisse Essai', branch_id: branchId });

  const first = async (url) => (await api.get(url)).items[0].id;
  const document = await api.post(`/bookings/${confirmed.id}/documents`, { kind: 'contract' });
  return {
    ownerName: me.user.full_name, slug: me.agency.slug, departure: departure.id, departureCode: departure.code, booking: confirmed.id, person: persons[0].id,
    busList: busList.id, roomingPlan: roomingPlan.id, pack: issued.id, contact, passportBatch: move.batch_id, personImport: draft.id, reviewToken: invitation.token, desk: desk.id,
    document: document.id, supplier: await first('/suppliers?limit=1'), organisation: await first('/organisations?limit=1'), lead: await first('/leads?limit=1'),
    receipt: await first('/payments?limit=1'), invoice: await first('/invoices?limit=1'),
  };
}

// node lib/world.mjs: makes the world, says what is in it, and takes it away again.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const world = await makeWorld();
  console.log(Object.entries(world.ids).map(([k, v]) => `${k}: ${v ?? 'MISSING'}`).join('\n').replace(/(reviewToken: ).*/, '$1(made)'));
  world.stop();
}
