// Writes docs/SCHEMA.md from a migrated database, so the document cannot drift from the schema.
// What each table is for is written here by hand; columns, keys, closed lists and rights are read from PostgreSQL.
// Run `npm run schema-doc` after any migration; test/core-schema-doc.test.ts fails while the file is out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Query = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

interface Area {
  title: string;
  settles: string;
  tables: ReadonlyArray<readonly [name: string, purpose: string]>;
}

/** The ten areas of the schema, in the order a sale moves through them. A table missing here stops the run. */
export const AREAS: ReadonlyArray<Area> = [
  {
    title: 'Platform and identity',
    settles: 'Who is who, who may do what, what happened, numbering without gaps.',
    tables: [
      ['plan', 'A subscription plan BrandHub offers to agencies: price, billing period, limits on users and branches.'],
      ['agency', 'One travel agency: its names, licence and legal numbers, status, language, time zone and its own rules (`settings`).'],
      ['agency_subscription', 'Which plan an agency is on, since when and until when. The agency reads it; only the back office writes it.'],
      ['platform_admin', "A BrandHub back-office administrator, with the password hash and the authenticator secret. Not an agency's user."],
      ['platform_session', "A back-office administrator's signed-in session. Only a hash of the cookie, and of the key of its launch, is stored."],
      ['platform_audit_log', 'The journal of the back office: every action an administrator took on an agency, a plan or another administrator.'],
      ['data_key_check', 'Which data keys the uploaded files and the stored secrets were sealed with: a sample per key, never the key, so that a server started with the wrong one refuses to run.'],
      ['login_attempt', 'Sign-in attempts, kept to slow down guessing. The e-mail typed may belong to nobody.'],
      ['branch', 'A branch (agence, point de vente) of an agency. Users, cash desks and files can belong to one.'],
      ['app_user', 'A person who signs in to an agency: e-mail, password hash, language, home branch, lock after failed attempts.'],
      ['role', "A named set of permissions inside an agency. The standard roles are created with the agency; an agency may add its own."],
      ['user_role', 'Which user holds which role, everywhere (no branch) or in one branch only.'],
      ['user_session', "An agency user's signed-in session. Only a hash of the cookie, and of the key of its launch, is stored."],
      ['audit_log', "The agency's journal: who did what, to which record, when. Rows are added and read, never changed or removed."],
      ['idempotency_key', 'The stored answer of a request that carried an Idempotency-Key, so a repeated request does not act twice.'],
      ['outbox_event', 'Things to deliver outside the database (messages, exports), written in the same transaction as the change that caused them.'],
      ['sequence_counter', 'The next number per agency, kind of number and year: file references, receipts, invoices. No gaps.'],
      ['attachment', 'A file stored on disk (scan, photo, PDF) and the record it belongs to. The bytes are not in the database.'],
      ['message_log', 'Every message the agency prepared or sent to a customer or a supplier (WhatsApp, SMS, e-mail), with its text.'],
      ['work_item', 'One line of the "À traiter" list: a follow-up somebody has to do, tied to the record it is about.'],
      ['offline_device', 'A browser that keeps working offline, for one user: a code unique in the agency that starts its provisional receipt numbers, and the key it needs to read what it keeps on the disk. Revoked, never deleted.'],
    ],
  },
  {
    title: 'Customers',
    settles: 'One record per person, with documents and family.',
    tables: [
      ['person', 'A person recorded once, who may travel many times: names in both scripts, sex, birth, nationality, CIN, contact, consent.'],
      ['person_document', 'An identity or travel document of a person (passport, CIN, residence card), with its number and its dates.'],
      ['person_relation', 'A family link between two persons (spouse, parent, child, mahram and so on), written in both directions.'],
      ['organisation', 'A company, association or school that buys for a group of people.'],
      ['person_import', 'One list of people brought in from an Excel or CSV file: the file kept, the columns matched, and after confirmation what became of each line.'],
      ['import_mapping', 'What a column title of the agency\'s lists means ("GSM" is the phone), remembered for its next list.'],
      ['lead', 'A prospect before there is a sale: what they asked for, where they came from, who follows them, how it ended.'],
      ['lead_activity', 'One contact with a prospect: a call, a message, a visit, a note.'],
    ],
  },
  {
    title: 'Catalogue',
    settles: 'Who the agency buys from, including the Saudi Umrah company.',
    tables: [
      ['supplier', 'A company the agency buys from: airline, hotel, Saudi Umrah company, transport, visa service and so on.'],
      ['supplier_contract', 'A contract with a supplier for a season: reference, dates, terms. A departure names the one it runs under.'],
      ['hotel', 'A hotel the agency sells nights in: city, category, distance to the Haram, the supplier it is bought through.'],
      ['service_catalog', 'What the agency sells line by line outside a package: a flight, a visa, a transfer, an insurance, with its usual price and cost.'],
    ],
  },
  {
    title: 'Departures',
    settles: 'The product: dates, hotels, flights, price grid, rooms held, costs.',
    tables: [
      ['departure', 'One dated group product, an Umrah group or an organised trip: dates, capacity, status, deposit and cancellation rules, the Saudi side.'],
      ['departure_tier', 'A formula of a departure (hotel level), such as Économique or Confort.'],
      ['departure_stay', 'One hotel stay of the trip: which hotel, from when to when, for which formula (none = every formula).'],
      ['departure_flight', 'A flight of the group: airline, number, airports, times, baggage.'],
      ['departure_price', 'One cell of the price grid: formula × people per room (1 to 6, 0 = no bed) × kind of traveller. A missing cell means "not sold".'],
      ['departure_extra', 'An option sold on top of the package (excursion, extra night, single supplement), with its price and its cost.'],
      ['departure_room_inventory', 'Rooms the agency holds at a hotel for one stay, by size. Rooming may not use more.'],
      ['departure_cost', 'What the departure costs the agency: budget lines first, actual lines as supplier invoices arrive.'],
      ['departure_staff', 'The people who accompany the group (guide, group leader), from the agency or from outside.'],
      ['departure_group', 'A group inside a departure (Groupe A, Groupe B), with its guide; each traveller belongs to one or none. Printed on badges and tags.'],
      ['departure_day', 'One day of the departure\'s programme (day 1 = the departure day): city, title and text in French and Arabic. Printed in the booklet.'],
      ['pack_document', 'The pilgrim\'s pack of a departure (badges, luggage tags, booklet), numbered and kept exactly as it was printed. Never deleted.'],
      ['departure_bus', 'A coach of a departure, for the whole trip or for one stay: name on the lists, company, plate, seats, driver, the guide on board.'],
      ['bus_seat', 'A traveller on a bus, with a seat number or none yet. One bus per traveller and leg of the trip (checked by the application).'],
      ['bus_list_document', 'The printed bus lists of a departure, numbered and kept exactly as they were printed. Never deleted.'],
      ['departure_meeting', 'A meeting with the travellers before the trip (day, time, place), as the agency organises it in its office.'],
      ['meeting_attendance', 'Who came to a meeting before the trip: present, absent or excused, with when and by whom it was marked. No row: not marked yet.'],
      ['field_handover', 'An item handed to a traveller (badge, luggage tags, booklet, e-visa copy, ticket, insurance certificate, kit), with when and by whom. Cancelled, never deleted.'],
      ['roll_call', 'A roll call at the airport, on a bus or at a hotel door, started and closed on the guide\'s phone.'],
      ['roll_call_entry', 'One traveller expected at a roll call (the list is frozen when the call starts): waiting, here or absent, with the time it was marked.'],
      ['nusuk_permit', 'A Nusuk permit slot of one pilgrim (Rawdah or Umrah), copied by hand from Nusuk, in Saudi local time.'],
    ],
  },
  {
    title: 'Bookings',
    settles: 'The file of a sale, its travellers, its lines, its frozen documents.',
    tables: [
      ['partner', 'A reseller or referrer (mandoub, partner agency) who brings customers and earns a commission.'],
      ['booking', 'The file of one sale, of any of the five kinds: customer, status from quote to completed or cancelled, total, discount, dates, version.'],
      ['booking_traveller', 'A traveller on a file: the person, the kind of traveller, the room size paid for, the price, a cancellation with its fee.'],
      ['booking_line', 'Everything the customer is charged for, and what each piece costs the agency.'],
      ['ticket', 'A flight ticket issued for a traveller or a line: number, PNR, airline, fare, status.'],
      ['contract_document', 'A document handed to the customer, kept exactly as it was printed: quote, contract, voucher.'],
    ],
  },
  {
    title: 'Documents and visa',
    settles: 'What each traveller must hand over, the visa, where the passport is.',
    tables: [
      ['document_requirement', "A paper the agency asks of travellers (passport copy, photo, vaccination proof), per kind of sale or per departure."],
      ['document_check', 'Where one required paper of one traveller stands: missing, received, verified or refused, by whom.'],
      ['visa_case', 'The visa of one traveller: application reference, status, visa number, issue and enter-by dates, entry and exit, and the e-visa file once it arrives.'],
      ['visa_appointment', 'An appointment at a visa centre for one visa case: centre, day and hour, papers to bring, and what happened (attended, missed, cancelled).'],
      ['travel_insurance', 'The travel insurance of one traveller: insurer, policy number, days covered, medical cover abroad and the scanned certificate.'],
      ['passport_custody', 'Every time a passport changes hands. The last row of a person says where the passport is now.'],
    ],
  },
  {
    title: 'Rooming',
    settles: 'Who sleeps with whom, per hotel stay, in versions.',
    tables: [
      ['rooming_plan', 'A version of the room plan of one hotel stay: draft, published or replaced, with the exceptions somebody allowed.'],
      ['room', 'A room of a plan: its size (1 to 6 beds), kind and label.'],
      ['room_assignment', 'A traveller placed in a room of a plan.'],
      ['room_share_request', 'A wish that crosses files: two travellers to put together, or to keep apart.'],
    ],
  },
  {
    title: 'Money',
    settles: 'Customer money in, supplier money out, the drawer and the bank.',
    tables: [
      ['payment_schedule', 'The instalments of a file: deposit, balance or any plan agreed with the customer, each with its due date.'],
      ['cash_desk', 'A cash drawer of a branch.'],
      ['cash_session', "A cashier's shift on a desk: opened with a float, closed with a count and, if any, an explained difference."],
      ['bank_account', "A bank account of the agency, where transfers arrive and cheques are deposited."],
      ['payment', 'Money received from a customer. One row is one numbered receipt, with its method and, for a cheque or LCN, where the paper is.'],
      ['payment_allocation', 'Which file, and which instalment, a receipt pays. One receipt may pay several files of a family.'],
      ['refund', 'Money given back to a customer: asked by one person, approved by another, then paid.'],
      ['invoice', 'An invoice or a credit note, numbered without gaps and frozen once issued.'],
      ['bank_deposit', 'A deposit slip: cash or paper taken to the bank on a given day.'],
      ['bank_deposit_item', 'One cheque or LCN of a deposit slip.'],
      ['expense', 'Money the agency spent outside supplier invoices (rent, fuel, small purchases), paid from a drawer or a bank account.'],
      ['cash_movement', "The drawer's journal. Signed amounts: in is positive, out is negative. Expected cash = float + the session's movements."],
      ['fx_rate', 'The rate used to turn a foreign amount into dirhams on a given day.'],
      ['supplier_invoice', 'What a supplier bills the agency, in its currency, with the rate used.'],
      ['supplier_payment', 'A payment to a supplier, in its currency, with the rate used and the reference of the exchange file for payments abroad.'],
    ],
  },
  {
    title: 'Commissions',
    settles: 'What partners and sales staff earn, what suppliers owe the agency, and when.',
    tables: [
      ['commission_rule', 'Who earns, on what and how: a percent of the sale or of the margin, or a fixed amount per traveller or per file.'],
      ['commission_entry', 'One commission on one file: pending at confirmation, earned when the file is paid in full, settled when paid out.'],
      ['commission_settlement', 'A payment of earned commissions to one partner or salesperson, numbered.'],
    ],
  },
  {
    title: 'Quality',
    settles: 'What travellers say after the trip, what went wrong during it, how suppliers performed.',
    tables: [
      ['feedback_invitation', 'A one-time link given to a traveller after the trip. Only a hash of the link is stored.'],
      ['feedback', "A traveller's answers: marks, comment, consent to publish."],
      ['public_review', 'A review the agency chose to publish after reading it, with the consent of its author.'],
      ['incident', 'Something that went wrong during a trip: what, when, how serious, who handles it, how it was closed.'],
      ['supplier_review', "The agency's own rating of a supplier after a departure."],
    ],
  },
];

const VIEWS: Record<string, string> = {
  v_booking_balance:
    'Where a file stands with money. `paid` counts valid receipts (a bounced or returned cheque does not count), `refunded` counts refunds really paid out, `balance` is what the customer still owes (negative: the agency owes the customer).',
  v_schedule_status: 'Each instalment of a file with what has been paid against it.',
  v_departure_summary: 'Head-count, beds and money of a departure, from its live files.',
  v_passport_location: 'Where each passport is now: the last custody row of each person.',
};

interface ColumnRow {
  table: string;
  column: string;
  type: string;
  not_null: boolean;
  default_expr: string | null;
  generated: string;
}
interface ConstraintRow {
  table: string;
  name: string;
  kind: string;
  def: string;
  columns: string[] | null;
  ref_table: string | null;
}
interface TableRow {
  table: string;
  walled: boolean;
  may_read: boolean;
  may_add: boolean;
  may_change: boolean;
  may_change_some: boolean;
  may_delete: boolean;
}

const code = (text: string): string => `\`${text.replace(/\|/g, '\\|')}\``;

/** `CHECK ((x = ANY (ARRAY['a'::text, 'b'::text])))` → ['a', 'b'] when the rule is a closed list on one column. */
function closedList(def: string, column: string): string[] | null {
  const many = new RegExp(`^CHECK \\(\\(\\(?${column}\\)?(?:::text)? = ANY \\(\\(?ARRAY\\[(.+)\\]\\)?(?:::text\\[\\])?\\)\\)\\)$`).exec(def);
  if (!many?.[1]) return null;
  const values = Array.from(many[1].matchAll(/'((?:[^']|'')*)'::(?:text|bpchar|character varying)/g), (found) => found[1] ?? '');
  // Every element must have been a quoted text: otherwise the rule is not a plain list and is shown as written.
  return values.length === many[1].split(', ').length ? values : null;
}

function plainRule(def: string): string {
  const inner = /^CHECK \((.*)\)$/s.exec(def)?.[1] ?? def;
  return inner.replace(/::(?:text|bpchar|character varying)(?:\[\])?/g, '');
}

function rights(table: TableRow): string {
  if (!table.may_read && !table.may_add && !table.may_change && !table.may_change_some && !table.may_delete) return 'The agency side has no access: only the back office and the server itself use this table.';
  const may: string[] = [];
  const never: string[] = [];
  (table.may_read ? may : never).push('read');
  (table.may_add ? may : never).push('add');
  if (table.may_change) may.push('change');
  else if (!table.may_change_some) never.push('change');
  (table.may_delete ? may : never).push('delete');
  const list = (words: string[], joint: string): string => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} ${joint} ${words[words.length - 1] ?? ''}`);
  const some = !table.may_change && table.may_change_some ? ' and change some of their columns' : '';
  return `The agency side may ${list(may, 'and')} rows${some}${never.length > 0 ? `, never ${list(never, 'or')} them` : ''}.`;
}

export async function renderSchemaDoc(query: Query): Promise<string> {
  const tables = (await query(
    `SELECT c.relname AS "table", c.relrowsecurity AS walled,
            has_table_privilege('voyage_tenant', c.oid, 'SELECT') AS may_read,
            has_table_privilege('voyage_tenant', c.oid, 'INSERT') AS may_add,
            has_table_privilege('voyage_tenant', c.oid, 'UPDATE') AS may_change,
            has_any_column_privilege('voyage_tenant', c.oid, 'UPDATE') AS may_change_some,
            has_table_privilege('voyage_tenant', c.oid, 'DELETE') AS may_delete
       FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      ORDER BY c.relname`,
  )) as unknown as TableRow[];
  const columns = (await query(
    `SELECT c.relname AS "table", a.attname AS "column", format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
            pg_get_expr(d.adbin, d.adrelid) AS default_expr, a.attgenerated::text AS generated
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v') AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum`,
  )) as unknown as ColumnRow[];
  const constraints = (await query(
    `SELECT c.relname AS "table", con.conname AS name, con.contype::text AS kind, pg_get_constraintdef(con.oid) AS def, fc.relname AS ref_table,
            (SELECT array_agg(att.attname::text ORDER BY k.ord)
               FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
               JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.attnum) AS columns
       FROM pg_constraint con
       JOIN pg_class c ON c.oid = con.conrelid
       LEFT JOIN pg_class fc ON fc.oid = con.confrelid
      WHERE c.relnamespace = 'public'::regnamespace
      ORDER BY c.relname, pg_get_constraintdef(con.oid), con.conname`,
  )) as unknown as ConstraintRow[];
  const uniqueIndexes = (await query(
    `SELECT c.relname AS "table", pg_get_indexdef(ix.indexrelid) AS def
       FROM pg_index ix
       JOIN pg_class i ON i.oid = ix.indexrelid
       JOIN pg_class c ON c.oid = ix.indrelid
      WHERE c.relnamespace = 'public'::regnamespace AND ix.indisunique AND NOT ix.indisprimary
        AND NOT EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conindid = ix.indexrelid)
      ORDER BY c.relname, i.relname`,
  )) as unknown as Array<{ table: string; def: string }>;
  const views = (await query(`SELECT c.relname AS "view" FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' ORDER BY c.relname`)) as unknown as Array<{ view: string }>;
  const migrations = (await query('SELECT count(*)::int AS n, max(name) AS last FROM schema_migration')) as unknown as Array<{ n: number; last: string }>;

  // Every table of the database is described, and every described table exists: the run stops otherwise.
  const described = new Set(AREAS.flatMap((area) => area.tables.map(([name]) => name)));
  const inDatabase = new Set(tables.map((table) => table.table).filter((name) => name !== 'schema_migration'));
  const undescribed = [...inDatabase].filter((name) => !described.has(name));
  const gone = [...described].filter((name) => !inDatabase.has(name));
  if (undescribed.length > 0) throw new Error(`[schema-doc] say what these tables are for in apps/server/src/tools/schema-doc.ts (AREAS): ${undescribed.join(', ')}`);
  if (gone.length > 0) throw new Error(`[schema-doc] these tables are described in AREAS but are not in the database: ${gone.join(', ')}`);
  const undescribedViews = views.filter((view) => !VIEWS[view.view]).map((view) => view.view);
  if (undescribedViews.length > 0) throw new Error(`[schema-doc] say what these views are for in apps/server/src/tools/schema-doc.ts (VIEWS): ${undescribedViews.join(', ')}`);

  const out: string[] = [];
  const total = inDatabase.size;
  out.push(
    '# BrandHub Voyage: the database',
    '',
    '<!-- Written by `npm run schema-doc` from the database itself. Do not edit by hand: change a migration, or the',
    '     descriptions in apps/server/src/tools/schema-doc.ts, then run the command again. -->',
    '',
    `PostgreSQL 16. ${total} tables in ${AREAS.length} areas, ${views.length} views, ${migrations[0]?.n ?? 0} migration files (the last one: \`${migrations[0]?.last ?? ''}\`).`,
    'This file is written by a command from the database itself, so it says what the schema is, not what it was meant to be.',
    'Why the schema has this shape (how agencies work in Morocco, what was left out on purpose) is in',
    '[build/SCHEMA-AND-DECISIONS.md](build/SCHEMA-AND-DECISIONS.md); the decisions are in [DECISIONS.md](DECISIONS.md).',
    '',
    '## Rules that hold in every table',
    '',
    '- **Ids** are `uuid`, made by the database.',
    '- **Money** is a whole number of centimes in a column named `*_minor`, beside a 3-letter currency. Never a decimal. Percentages are basis points in `*_bp` (100 = 1 %).',
    '- **Dates** without a time are `date`; instants are `timestamp with time zone`.',
    '- **Statuses and kinds** are `text` with a closed list the database enforces (shown as "one of" below). The same lists are in `packages/shared/src/enums.ts`.',
    '- **Nothing that matters is deleted.** A receipt is voided, a file is cancelled, with who, when and why. Where the list below says the agency side may never delete rows, the database itself refuses.',
    '- **`updated_at`** is kept by a trigger on every table that has the column.',
    '',
    '## How agencies are walled off',
    '',
    'Every table of an agency carries `agency_id`. The database, not the application, keeps agencies apart:',
    '',
    '- A request of an agency runs in a transaction under the role `voyage_tenant`, with the agency\'s id set for that transaction only (`app.agency_id`).',
    '- Each such table has row-level security with one policy, `tenant_isolation`: a row is visible and writable only when its `agency_id` is the one set. With none set, nothing is visible.',
    '- The four views run with the rights of the caller (`security_invoker`), so they obey the same wall.',
    '- The role that owns the tables (used by the back office, the sign-in lookup, the timed jobs and the migrations) is not held by the policies and always filters by agency itself.',
    '- A migration that adds a table ends with `SELECT apply_tenant_security();`, which puts the wall, the rights and the `updated_at` trigger on every table that has the columns.',
    '',
    'Tables marked "no agency wall" below belong to BrandHub\'s own side.',
    '',
    '## Changing the schema',
    '',
    'Add a new file in `db/migrations/` (`01NN_<module>_<what>.sql`); never edit a file that was already applied somewhere.',
    'The server applies new files by itself at start, in name order, each in its own transaction (`schema_migration` keeps the list).',
    'Then run `npm run schema-doc` and commit this file with the migration: a test fails while the two disagree.',
    '',
    '## The areas',
    '',
    '| Area | Tables | What it settles |',
    '|---|---|---|',
  );
  for (const area of AREAS) {
    out.push(`| [${area.title}](#${area.title.toLowerCase().replace(/[^a-z ]/g, '').replace(/ /g, '-')}) (${area.tables.length}) | ${area.tables.map(([name]) => name.replace(/_/g, '\\_')).join(', ')} | ${area.settles} |`);
  }
  out.push('', 'One more table, `schema_migration`, is the list of migration files already applied. It holds no business data.', '');

  const tableByName = new Map(tables.map((table) => [table.table, table]));
  for (const area of AREAS) {
    out.push(`## ${area.title}`, '', area.settles, '');
    for (const [name, purpose] of area.tables) {
      const table = tableByName.get(name) as TableRow;
      const own = constraints.filter((constraint) => constraint.table === name);
      const notesFor = new Map<string, string[]>();
      const note = (column: string, text: string): void => {
        notesFor.set(column, [...(notesFor.get(column) ?? []), text]);
      };
      const others: string[] = [];
      for (const constraint of own) {
        const single = constraint.columns?.length === 1 ? (constraint.columns[0] as string) : null;
        if (constraint.kind === 'p') {
          if (single) note(single, 'primary key');
          else others.push(`primary key: (${(constraint.columns ?? []).map(code).join(', ')})`);
        } else if (constraint.kind === 'f') {
          const action = / ON DELETE CASCADE/.test(constraint.def) ? ', removed with it' : / ON DELETE SET NULL/.test(constraint.def) ? ', emptied when it is removed' : '';
          if (single && constraint.ref_table) note(single, `→ ${code(constraint.ref_table)}${action}`);
          else others.push(code(constraint.def));
        } else if (constraint.kind === 'u') {
          if (single) note(single, 'unique');
          else others.push(`unique: (${(constraint.columns ?? []).map(code).join(', ')})`);
        } else if (constraint.kind === 'c') {
          const values = single ? closedList(constraint.def, single) : null;
          if (single && values) note(single, `one of: ${values.join(', ')}`);
          else others.push(`rule: ${code(plainRule(constraint.def))}`);
        } else {
          others.push(code(constraint.def));
        }
      }
      for (const index of uniqueIndexes.filter((candidate) => candidate.table === name)) {
        const shape = /\((.*?)\)(?: WHERE (.*))?$/s.exec(index.def.replace(/^CREATE UNIQUE INDEX \S+ ON \S+ USING btree /, ''));
        others.push(shape ? `unique: (${code(shape[1] ?? '')})${shape[2] ? ` among rows where ${code(plainRule(shape[2]))}` : ''}` : code(index.def));
      }

      out.push(`### ${name}`, '', purpose, '');
      out.push(`${table.walled ? 'Agency wall: yes.' : 'No agency wall.'} ${rights(table)}`, '');
      out.push('| Column | Type | Required | Default | Notes |', '|---|---|---|---|---|');
      for (const column of columns.filter((candidate) => candidate.table === name)) {
        const notes = [...(notesFor.get(column.column) ?? [])];
        if (column.generated !== '') notes.push(`computed by the database: ${code(column.default_expr ?? '')}`);
        const fallback = column.generated === '' && column.default_expr ? code(column.default_expr.replace(/::(?:text|bpchar|character varying)\b/g, '')) : '';
        out.push(`| ${code(column.column)} | ${column.type} | ${column.not_null ? 'yes' : ''} | ${fallback} | ${notes.join('; ')} |`);
      }
      out.push('');
      if (others.length > 0) out.push('Also enforced by the database:', '', ...others.map((line) => `- ${line}`), '');
    }
  }

  out.push('## Views', '', 'Read models several modules share. Each obeys the agency wall of the caller.', '');
  for (const view of views) {
    out.push(`### ${view.view}`, '', VIEWS[view.view] as string, '', `Columns: ${columns.filter((column) => column.table === view.view).map((column) => code(column.column)).join(', ')}.`, '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

const DOC_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../docs/SCHEMA.md');

/** The file as it is in the repository, for the test that compares the two. */
export function readSchemaDoc(): string {
  return readFileSync(DOC_PATH, 'utf8');
}

async function main(): Promise<void> {
  const { default: pg } = await import('pg');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('[schema-doc] set DATABASE_URL to a database that has every migration applied (npm run migrate)');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const text = await renderSchemaDoc(async (sql, params) => (await client.query(sql, params as unknown[] | undefined)).rows as Record<string, unknown>[]);
    writeFileSync(DOC_PATH, text);
    console.log(`[schema-doc] ${DOC_PATH} written (${text.split('\n').length} lines)`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
