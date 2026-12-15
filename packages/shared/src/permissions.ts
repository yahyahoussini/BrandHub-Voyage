// What a signed-in user may do. Roles are bundles of these; an agency can edit its own roles.

export const PERMISSIONS = [
  // Agency administration
  'settings.manage', // agency profile, branches, rules, roles
  'users.manage', // create, disable users and give roles
  'audit.read', // read the journal of who did what
  // Customers
  'crm.read',
  'crm.write',
  // Suppliers, hotels, services
  'catalogue.read',
  'catalogue.write',
  // Departures (Umrah groups, organised trips)
  'departures.read',
  'departures.write',
  'departures.costs', // see and edit costs, margins, P&L
  'departures.field', // departure day: meetings, hand-overs, roll calls, Nusuk permit times
  // Bookings
  'bookings.read',
  'bookings.write', // create and edit quotes, options, bookings
  'bookings.confirm',
  'bookings.cancel',
  'bookings.discount',
  // Rooming
  'rooming.read',
  'rooming.write',
  'rooming.override', // place against a rule, with a recorded reason
  'rooming.publish',
  // Documents, visas, passports
  'visa.read',
  'visa.write',
  // Customer money
  'payments.read',
  'payments.collect', // take a payment and issue the receipt
  'payments.void',
  'payments.refund_request',
  'payments.refund_approve',
  'cash.operate', // open and close one's own cash session
  'cash.supervise', // see every session, bank deposits, cheque follow-up
  // Supplier money and expenses
  'finance.read',
  'finance.write',
  // Commissions
  'commissions.read',
  'commissions.manage',
  // Quality
  'quality.read',
  'quality.write',
  // Reports
  'reports.read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_GROUPS: { id: string; permissions: Permission[] }[] = [
  { id: 'admin', permissions: ['settings.manage', 'users.manage', 'audit.read'] },
  { id: 'crm', permissions: ['crm.read', 'crm.write'] },
  { id: 'catalogue', permissions: ['catalogue.read', 'catalogue.write'] },
  { id: 'departures', permissions: ['departures.read', 'departures.write', 'departures.costs', 'departures.field'] },
  { id: 'bookings', permissions: ['bookings.read', 'bookings.write', 'bookings.confirm', 'bookings.cancel', 'bookings.discount'] },
  { id: 'rooming', permissions: ['rooming.read', 'rooming.write', 'rooming.override', 'rooming.publish'] },
  { id: 'visa', permissions: ['visa.read', 'visa.write'] },
  { id: 'payments', permissions: ['payments.read', 'payments.collect', 'payments.void', 'payments.refund_request', 'payments.refund_approve', 'cash.operate', 'cash.supervise'] },
  { id: 'finance', permissions: ['finance.read', 'finance.write'] },
  { id: 'commissions', permissions: ['commissions.read', 'commissions.manage'] },
  { id: 'quality', permissions: ['quality.read', 'quality.write'] },
  { id: 'reports', permissions: ['reports.read'] },
];

const ALL: Permission[] = [...PERMISSIONS];
const READ_ALL: Permission[] = PERMISSIONS.filter((p) => p.endsWith('.read')) as Permission[];

export interface RolePreset {
  code: string;
  name: { fr: string; ar: string; en: string };
  permissions: Permission[];
}

// Created for every new agency. The owner may edit or add roles afterwards.
export const ROLE_PRESETS: RolePreset[] = [
  { code: 'owner', name: { fr: 'Propriétaire', ar: 'المالك', en: 'Owner' }, permissions: ALL },
  { code: 'director', name: { fr: 'Directeur', ar: 'المدير', en: 'Director' }, permissions: ALL.filter((p) => p !== 'settings.manage') },
  {
    code: 'branch_manager',
    name: { fr: "Chef d'agence", ar: 'رئيس الوكالة', en: 'Branch manager' },
    permissions: [
      ...READ_ALL,
      'crm.write', 'departures.write', 'departures.field', 'bookings.write', 'bookings.confirm', 'bookings.cancel', 'bookings.discount',
      'rooming.write', 'rooming.override', 'rooming.publish', 'visa.write',
      'payments.collect', 'payments.void', 'payments.refund_request', 'cash.operate', 'cash.supervise', 'quality.write',
    ],
  },
  {
    code: 'sales_agent',
    name: { fr: 'Agent commercial', ar: 'وكيل المبيعات', en: 'Sales agent' },
    permissions: ['crm.read', 'crm.write', 'catalogue.read', 'departures.read', 'bookings.read', 'bookings.write', 'bookings.confirm', 'rooming.read', 'visa.read', 'payments.read', 'quality.read'],
  },
  {
    code: 'cashier',
    name: { fr: 'Caissier', ar: 'أمين الصندوق', en: 'Cashier' },
    permissions: ['crm.read', 'departures.read', 'bookings.read', 'payments.read', 'payments.collect', 'payments.refund_request', 'cash.operate'],
  },
  {
    code: 'accountant',
    name: { fr: 'Comptable', ar: 'المحاسب', en: 'Accountant' },
    permissions: [
      ...READ_ALL, 'departures.costs', 'payments.collect', 'payments.void', 'payments.refund_request', 'payments.refund_approve',
      'cash.operate', 'cash.supervise', 'finance.write', 'commissions.manage',
    ],
  },
  {
    code: 'operations',
    name: { fr: 'Opérations (rooming, visas)', ar: 'العمليات', en: 'Operations (rooming, visas)' },
    permissions: ['crm.read', 'crm.write', 'catalogue.read', 'catalogue.write', 'departures.read', 'departures.write', 'departures.field', 'bookings.read', 'rooming.read', 'rooming.write', 'rooming.publish', 'visa.read', 'visa.write', 'quality.read', 'quality.write'],
  },
  {
    code: 'guide',
    name: { fr: 'Accompagnateur', ar: 'المرافق', en: 'Guide' },
    permissions: ['departures.read', 'departures.field', 'bookings.read', 'rooming.read', 'visa.read', 'quality.read', 'quality.write'],
  },
  { code: 'viewer', name: { fr: 'Lecture seule', ar: 'قراءة فقط', en: 'Read only' }, permissions: READ_ALL },
];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
