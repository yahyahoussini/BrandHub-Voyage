// How each right is called on the roles screen, in the three languages of the product.
// Typed by Permission: a right added to @voyage/shared without a label here does not compile.
import { PERMISSION_GROUPS, type Permission } from '@voyage/shared';

export interface Label {
  fr: string;
  ar: string;
  en: string;
}

const GROUP_LABELS: Record<string, Label> = {
  admin: { fr: 'Administration', ar: 'الإدارة', en: 'Administration' },
  crm: { fr: 'Clients', ar: 'الزبناء', en: 'Customers' },
  catalogue: { fr: 'Fournisseurs et catalogue', ar: 'الموردون والخدمات', en: 'Suppliers and catalogue' },
  departures: { fr: 'Départs', ar: 'الرحلات', en: 'Departures' },
  bookings: { fr: 'Dossiers', ar: 'الحجوزات', en: 'Bookings' },
  rooming: { fr: 'Rooming', ar: 'توزيع الغرف', en: 'Rooming' },
  visa: { fr: 'Documents et visas', ar: 'الوثائق والتأشيرات', en: 'Documents and visas' },
  payments: { fr: 'Encaissements et caisse', ar: 'التحصيل والصندوق', en: 'Payments and cash desk' },
  finance: { fr: 'Fournisseurs et dépenses', ar: 'مستحقات الموردين والمصاريف', en: 'Supplier money and expenses' },
  commissions: { fr: 'Commissions', ar: 'العمولات', en: 'Commissions' },
  quality: { fr: 'Qualité', ar: 'الجودة', en: 'Quality' },
  reports: { fr: 'Rapports', ar: 'التقارير', en: 'Reports' },
};

const PERMISSION_LABELS: Record<Permission, Label> = {
  'settings.manage': { fr: "Gérer l'agence, les succursales, les règles et les rôles", ar: 'إدارة الوكالة والفروع والقواعد والأدوار', en: 'Manage the agency, branches, rules and roles' },
  'users.manage': { fr: 'Gérer les utilisateurs et leurs rôles', ar: 'إدارة المستخدمين وأدوارهم', en: 'Manage users and their roles' },
  'audit.read': { fr: 'Consulter le journal des actions', ar: 'الاطلاع على سجل العمليات', en: 'Read the activity journal' },
  'crm.read': { fr: 'Voir les clients et les prospects', ar: 'عرض الزبناء والعملاء المحتملين', en: 'See customers and leads' },
  'crm.write': { fr: 'Créer et modifier les clients et les prospects', ar: 'إنشاء وتعديل الزبناء والعملاء المحتملين', en: 'Create and edit customers and leads' },
  'catalogue.read': { fr: 'Voir les fournisseurs, hôtels et services', ar: 'عرض الموردين والفنادق والخدمات', en: 'See suppliers, hotels and services' },
  'catalogue.write': { fr: 'Modifier les fournisseurs, hôtels et services', ar: 'تعديل الموردين والفنادق والخدمات', en: 'Edit suppliers, hotels and services' },
  'departures.read': { fr: 'Voir les départs', ar: 'عرض الرحلات', en: 'See departures' },
  'departures.write': { fr: 'Créer et modifier les départs', ar: 'إنشاء وتعديل الرحلات', en: 'Create and edit departures' },
  'departures.costs': { fr: 'Voir et modifier les coûts, marges et résultats', ar: 'عرض وتعديل التكاليف والهوامش والنتائج', en: 'See and edit costs, margins and results' },
  'departures.field': { fr: 'Jour du départ : réunions, remises, appels et permis Nusuk', ar: 'يوم السفر: الاجتماعات والتسليم والنداء وتصاريح نسك', en: 'Departure day: meetings, hand-overs, roll calls and Nusuk permits' },
  'bookings.read': { fr: 'Voir les dossiers', ar: 'عرض الحجوزات', en: 'See bookings' },
  'bookings.write': { fr: 'Créer et modifier devis, options et dossiers', ar: 'إنشاء وتعديل العروض والخيارات والحجوزات', en: 'Create and edit quotes, options and bookings' },
  'bookings.confirm': { fr: 'Confirmer un dossier', ar: 'تأكيد الحجز', en: 'Confirm a booking' },
  'bookings.cancel': { fr: 'Annuler un dossier', ar: 'إلغاء الحجز', en: 'Cancel a booking' },
  'bookings.discount': { fr: 'Accorder une remise', ar: 'منح تخفيض', en: 'Give a discount' },
  'rooming.read': { fr: 'Voir le rooming', ar: 'عرض توزيع الغرف', en: 'See the rooming' },
  'rooming.write': { fr: 'Affecter les chambres', ar: 'توزيع الغرف', en: 'Assign rooms' },
  'rooming.override': { fr: 'Placer contre une règle, avec motif', ar: 'التوزيع خلافا لقاعدة مع ذكر السبب', en: 'Place against a rule, with a reason' },
  'rooming.publish': { fr: 'Publier la rooming list', ar: 'نشر لائحة الغرف', en: 'Publish the rooming list' },
  'visa.read': { fr: 'Voir les documents, visas et passeports', ar: 'عرض الوثائق والتأشيرات وجوازات السفر', en: 'See documents, visas and passports' },
  'visa.write': { fr: 'Suivre les documents, visas et passeports', ar: 'تتبع الوثائق والتأشيرات وجوازات السفر', en: 'Follow up documents, visas and passports' },
  'payments.read': { fr: 'Voir les encaissements', ar: 'عرض المدفوعات', en: 'See payments' },
  'payments.collect': { fr: 'Encaisser et délivrer le reçu', ar: 'تحصيل المبالغ وتسليم الوصل', en: 'Take a payment and issue the receipt' },
  'payments.void': { fr: 'Annuler un reçu', ar: 'إلغاء وصل', en: 'Void a receipt' },
  'payments.refund_request': { fr: 'Demander un remboursement', ar: 'طلب استرجاع مبلغ', en: 'Request a refund' },
  'payments.refund_approve': { fr: 'Approuver un remboursement', ar: 'الموافقة على استرجاع مبلغ', en: 'Approve a refund' },
  'cash.operate': { fr: 'Ouvrir et clôturer sa caisse', ar: 'فتح وإغلاق صندوقه', en: 'Open and close their own cash session' },
  'cash.supervise': { fr: 'Superviser les caisses, remises en banque et chèques', ar: 'مراقبة الصناديق والإيداعات البنكية والشيكات', en: 'Supervise cash desks, bank deposits and cheques' },
  'finance.read': { fr: 'Voir les factures fournisseurs et les dépenses', ar: 'عرض فواتير الموردين والمصاريف', en: 'See supplier invoices and expenses' },
  'finance.write': { fr: 'Saisir les factures et paiements fournisseurs, les dépenses', ar: 'تسجيل فواتير وأداءات الموردين والمصاريف', en: 'Record supplier invoices, supplier payments and expenses' },
  'commissions.read': { fr: 'Voir les commissions', ar: 'عرض العمولات', en: 'See commissions' },
  'commissions.manage': { fr: 'Gérer les règles et règlements de commissions', ar: 'إدارة قواعد العمولات وتسويتها', en: 'Manage commission rules and settlements' },
  'quality.read': { fr: 'Voir les avis et incidents', ar: 'عرض الآراء والحوادث', en: 'See feedback and incidents' },
  'quality.write': { fr: 'Traiter les avis et incidents', ar: 'معالجة الآراء والحوادث', en: 'Handle feedback and incidents' },
  'reports.read': { fr: 'Consulter les rapports', ar: 'الاطلاع على التقارير', en: 'Read reports' },
};

export function permissionCatalogue() {
  return PERMISSION_GROUPS.map((group) => ({
    id: group.id,
    label: GROUP_LABELS[group.id] ?? { fr: group.id, ar: group.id, en: group.id },
    permissions: group.permissions.map((code) => ({ code, label: PERMISSION_LABELS[code] })),
  }));
}
