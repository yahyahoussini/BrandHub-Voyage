// The shell's own texts (navigation, sign-in, profile, the pages the core owns), side by side in the three
// languages so a missing or drifting translation shows at a glance. Words every screen shares live in the kit's
// common dictionary; a module's texts live in the module.
import type { Dictionaries, Dictionary } from '@voyage/ui';
import type { NavGroup } from './module';

type Tri = readonly [fr: string, ar: string, en: string];

const GROUPS: Record<NavGroup, Tri> = {
  home: ['Accueil', 'الرئيسية', 'Home'],
  sales: ['Ventes', 'المبيعات', 'Sales'],
  operations: ['Opérations', 'العمليات', 'Operations'],
  money: ['Caisse et finances', 'الصندوق والمالية', 'Money'],
  catalogue: ['Catalogue', 'دليل الخدمات', 'Catalogue'],
  quality: ['Qualité', 'الجودة', 'Quality'],
  admin: ['Administration', 'الإدارة', 'Administration'],
};

const WORDS: Record<string, Tri> = {
  // Navigation and header
  'shell.nav.label': ['Navigation principale', 'التنقل الرئيسي', 'Main navigation'],
  'shell.nav.open': ['Ouvrir le menu', 'فتح القائمة', 'Open the menu'],
  'shell.nav.home': ['Accueil', 'الرئيسية', 'Home'],
  'shell.user.menu': ['Mon compte', 'حسابي', 'My account'],
  'shell.user.profile': ['Mon profil', 'ملفي الشخصي', 'My profile'],
  'shell.user.change_password': ['Changer le mot de passe', 'تغيير كلمة المرور', 'Change password'],
  'shell.user.sign_out': ['Se déconnecter', 'تسجيل الخروج', 'Sign out'],
  'shell.back_home': ["Retour à l'accueil", 'العودة إلى الرئيسية', 'Back to home'],
  'shell.lang.not_saved': [
    "La langue a été changée sur cet appareil, mais n'a pas pu être enregistrée dans votre profil.",
    'تم تغيير اللغة على هذا الجهاز، لكن تعذّر حفظها في ملفك الشخصي.',
    'The language was changed on this device but could not be saved to your profile.',
  ],

  // Sign-in
  'shell.signin.title': ['Connexion', 'تسجيل الدخول', 'Sign in'],
  'shell.signin.subtitle': ["Accédez à l'espace de votre agence.", 'ادخل إلى فضاء وكالتك.', "Open your agency's workspace."],
  'shell.signin.email': ['Adresse e-mail', 'البريد الإلكتروني', 'Email address'],
  'shell.signin.password': ['Mot de passe', 'كلمة المرور', 'Password'],
  'shell.signin.submit': ['Se connecter', 'دخول', 'Sign in'],
  'shell.signin.email_required': ['Saisissez votre adresse e-mail.', 'أدخل بريدك الإلكتروني.', 'Enter your email address.'],
  'shell.signin.email_invalid': ['Cette adresse e-mail ne semble pas valide.', 'عنوان البريد الإلكتروني غير صالح.', 'This email address does not look valid.'],
  'shell.signin.password_required': ['Saisissez votre mot de passe.', 'أدخل كلمة المرور.', 'Enter your password.'],
  'shell.signin.expired': [
    'Votre session a expiré. Reconnectez-vous pour reprendre là où vous étiez.',
    'انتهت جلستك. سجّل الدخول من جديد لمتابعة عملك من حيث توقفت.',
    'Your session has expired. Sign in again to carry on where you were.',
  ],
  'shell.signin.signed_out': ['Vous êtes déconnecté.', 'تم تسجيل خروجك.', 'You are signed out.'],
  'shell.signin.help': [
    'Mot de passe oublié ? Demandez au responsable de votre agence de le réinitialiser.',
    'نسيت كلمة المرور؟ اطلب من مسؤول وكالتك إعادة تعيينها.',
    "Forgot your password? Ask your agency's manager to reset it.",
  ],

  // Password
  'shell.password.title': ['Changer le mot de passe', 'تغيير كلمة المرور', 'Change password'],
  'shell.password.subtitle': [
    'Vos autres appareils seront déconnectés ; celui-ci reste connecté.',
    'سيتم تسجيل الخروج من أجهزتك الأخرى، ويبقى هذا الجهاز متصلًا.',
    'Your other devices will be signed out; this one stays signed in.',
  ],
  'shell.password.forced_title': ['Choisissez un nouveau mot de passe', 'اختر كلمة مرور جديدة', 'Choose a new password'],
  'shell.password.forced_text': [
    'Pour protéger votre compte, remplacez le mot de passe provisoire avant de continuer.',
    'لحماية حسابك، غيّر كلمة المرور المؤقتة قبل المتابعة.',
    'To protect your account, replace the temporary password before you continue.',
  ],
  'shell.password.current': ['Mot de passe actuel', 'كلمة المرور الحالية', 'Current password'],
  'shell.password.new': ['Nouveau mot de passe', 'كلمة المرور الجديدة', 'New password'],
  'shell.password.confirm': ['Confirmer le nouveau mot de passe', 'تأكيد كلمة المرور الجديدة', 'Confirm the new password'],
  'shell.password.hint': ['Au moins {min} caractères.', '{min} أحرف على الأقل.', 'At least {min} characters.'],
  'shell.password.current_required': ['Saisissez votre mot de passe actuel.', 'أدخل كلمة المرور الحالية.', 'Enter your current password.'],
  'shell.password.too_short': [
    'Le mot de passe doit contenir au moins {min} caractères.',
    'يجب أن تتكون كلمة المرور من {min} أحرف على الأقل.',
    'The password needs at least {min} characters.',
  ],
  'shell.password.too_long': ['Le mot de passe est trop long.', 'كلمة المرور طويلة جدًا.', 'The password is too long.'],
  'shell.password.mismatch': ['Les deux mots de passe ne sont pas identiques.', 'كلمتا المرور غير متطابقتين.', 'The two passwords do not match.'],
  'shell.password.same': [
    "Le nouveau mot de passe doit être différent de l'actuel.",
    'يجب أن تختلف كلمة المرور الجديدة عن الحالية.',
    'The new password must be different from the current one.',
  ],
  'shell.password.current_wrong': ['Le mot de passe actuel est incorrect.', 'كلمة المرور الحالية غير صحيحة.', 'The current password is not right.'],
  'shell.password.submit': ['Changer le mot de passe', 'تغيير كلمة المرور', 'Change password'],
  'shell.password.done': [
    'Mot de passe modifié. Vos autres appareils ont été déconnectés.',
    'تم تغيير كلمة المرور، وتم تسجيل الخروج من أجهزتك الأخرى.',
    'Password changed. Your other devices have been signed out.',
  ],

  // Profile
  'shell.profile.title': ['Mon profil', 'ملفي الشخصي', 'My profile'],
  'shell.profile.subtitle': ['Vos coordonnées et votre langue de travail.', 'معلوماتك ولغة العمل.', 'Your details and working language.'],
  'shell.profile.details': ['Coordonnées', 'المعلومات الشخصية', 'Your details'],
  'shell.profile.name_invalid': [
    'Le nom doit contenir entre 2 et 120 caractères.',
    'يجب أن يتكون الاسم من 2 إلى 120 حرفًا.',
    'The name needs 2 to 120 characters.',
  ],
  'shell.profile.phone_invalid': [
    'Le téléphone ne doit pas dépasser 40 caractères.',
    'يجب ألا يتجاوز رقم الهاتف 40 حرفًا.',
    'The phone number cannot be longer than 40 characters.',
  ],
  'shell.profile.language_hint': [
    "La langue de l'application pour votre compte, sur tous vos appareils.",
    'لغة التطبيق لحسابك على جميع أجهزتك.',
    'The language of the application for your account, on all your devices.',
  ],
  'shell.profile.account': ['Compte', 'الحساب', 'Account'],
  'shell.profile.agency': ['Agence de voyages', 'وكالة الأسفار', 'Travel agency'],
  'shell.profile.all_branches': ['Toutes les agences', 'جميع الفروع', 'All branches'],
  'shell.profile.branches': ['Agences accessibles', 'الفروع المتاحة', 'Branches you work in'],
  'shell.profile.head_office': ['Siège', 'المقر الرئيسي', 'Head office'],
  'shell.profile.security': ['Sécurité', 'الأمان', 'Security'],
  'shell.profile.password_text': [
    'Changez régulièrement votre mot de passe et ne le communiquez à personne.',
    'غيّر كلمة المرور بانتظام ولا تُطلع عليها أحدًا.',
    'Change your password regularly and never share it.',
  ],

  'shell.profile.phone_unavailable': [
    "Votre numéro de téléphone n'a pas pu être chargé. Rechargez la page avant de le modifier.",
    'تعذّر تحميل رقم هاتفك. أعد تحميل الصفحة قبل تعديله.',
    'Your phone number could not be loaded. Reload the page before changing it.',
  ],

  // Default home
  'shell.home.title': ['Bonjour {name}', 'مرحبًا {name}', 'Hello {name}'],
  'shell.home.subtitle': ["Que souhaitez-vous faire aujourd'hui ?", 'ماذا تريد أن تفعل اليوم؟', 'What would you like to do today?'],
  'shell.home.empty_title': [
    "Aucune rubrique n'est disponible pour votre compte",
    'لا توجد أقسام متاحة لحسابك',
    'No section is available for your account',
  ],
  'shell.home.empty_text': [
    'Demandez au responsable de votre agence de vous attribuer un rôle.',
    'اطلب من مسؤول وكالتك أن يمنحك دورًا.',
    "Ask your agency's manager to give you a role.",
  ],

  // Pages that say no
  'shell.notfound.title': ['Page introuvable', 'الصفحة غير موجودة', 'Page not found'],
  'shell.notfound.text': [
    "L'adresse demandée n'existe pas ou n'existe plus.",
    'العنوان المطلوب غير موجود أو لم يعد متاحًا.',
    'This address does not exist, or no longer does.',
  ],
  'shell.forbidden.title': ['Accès refusé', 'الوصول مرفوض', 'Access denied'],
  'shell.forbidden.text': [
    'Votre rôle ne donne pas accès à cette page. Adressez-vous au responsable de votre agence.',
    'دورك لا يسمح بالوصول إلى هذه الصفحة. راجع مسؤول وكالتك.',
    "Your role does not give access to this page. Talk to your agency's manager.",
  ],
  'shell.blocked.suspended_title': ["Compte de l'agence suspendu", 'حساب الوكالة موقوف', 'Agency account suspended'],
  'shell.blocked.suspended_text': [
    "L'accès à BrandHub Voyage est suspendu pour votre agence. Vos données sont conservées. Pour rétablir l'accès, le responsable de l'agence doit contacter BrandHub.",
    'تم توقيف دخول وكالتك إلى BrandHub Voyage. بياناتكم محفوظة. لاستعادة الدخول، على مسؤول الوكالة الاتصال بـ BrandHub.',
    "Access to BrandHub Voyage is suspended for your agency. Your data is kept. To restore access, the agency's manager must contact BrandHub.",
  ],
  'shell.blocked.closed_title': ["Compte de l'agence clôturé", 'حساب الوكالة مغلق', 'Agency account closed'],
  'shell.blocked.closed_text': [
    'Le compte de votre agence est clôturé. Pour toute question, contactez BrandHub.',
    'تم إغلاق حساب وكالتك. لأي استفسار، المرجو الاتصال بـ BrandHub.',
    "Your agency's account is closed. For any question, contact BrandHub.",
  ],
  'shell.blocked.back': ['Revenir à la connexion', 'العودة إلى صفحة الدخول', 'Back to sign-in'],
  'shell.new_version.title': ['Une nouvelle version est disponible', 'يتوفر إصدار جديد', 'A new version is available'],
  'shell.new_version.text': [
    'Rechargez la page pour continuer votre travail.',
    'أعد تحميل الصفحة لمتابعة عملك.',
    'Reload the page to carry on with your work.',
  ],
  'error.queued_offline': [
    "Enregistré sur cet appareil : ce sera envoyé dès le retour de la connexion.",
    'حُفظ على هذا الجهاز: سيُرسل فور عودة الاتصال.',
    'Saved on this device: it will be sent as soon as the connection returns.',
  ],
  'error.needs_connection': [
    "Cette action a besoin de la connexion : faite sans elle, la même place, le même lit ou le même montant pourrait compter deux fois. Elle sera possible dès le retour de la connexion.",
    'هذا الإجراء يحتاج إلى الاتصال: بدونه قد يُحتسب نفس المقعد أو السرير أو المبلغ مرتين. سيكون ممكنًا فور عودة الاتصال.',
    'This needs the connection: done without it, the same seat, bed or amount could be counted twice. It can be done as soon as the connection returns.',
  ],
  'shell.offline.title': ['Pas de connexion', 'لا يوجد اتصال', 'No connection'],
  'shell.offline.copy': [
    'Vous voyez la copie enregistrée sur cet appareil le {time}.',
    'تشاهد النسخة المحفوظة على هذا الجهاز بتاريخ {time}.',
    'You are seeing the copy saved on this device on {time}.',
  ],
  'shell.offline.work': [
    "Les nouveaux clients, dossiers, modifications et encaissements sont gardés sur l'appareil et envoyés au retour de la connexion. Confirmer une place ou une chambre, publier le rooming et les totaux attendent la connexion.",
    'العملاء والملفات الجديدة والتعديلات والمقبوضات تُحفظ على الجهاز وتُرسل عند عودة الاتصال. تأكيد مقعد أو غرفة ونشر توزيع الغرف والمجاميع تنتظر الاتصال.',
    'New customers, files, edits and payments are kept on the device and sent when the connection returns. Confirming a seat or a room, publishing rooming and totals wait for the connection.',
  ],
  'shell.offline.waiting': ["En attente d'envoi : {count}", 'في انتظار الإرسال: {count}', 'Waiting to be sent: {count}'],
  'shell.offline.review': ['À vérifier : {count}', 'للمراجعة: {count}', 'To review: {count}'],
  'shell.offline.review_text': [
    "Des changements faits hors connexion n'ont pas été acceptés. Ouvrez-les pour décider.",
    'بعض التغييرات التي تمت دون اتصال لم تُقبل. افتحها لتقرر.',
    'Some changes made offline were not accepted. Open them to decide.',
  ],
  'shell.offline.open': ['Voir les changements', 'عرض التغييرات', 'See the changes'],
  'shell.offline.sending': ['Envoi des changements faits hors connexion…', 'جارٍ إرسال التغييرات التي تمت دون اتصال…', 'Sending the changes made offline…'],
  'shell.offline.signout_title': ['Des changements ne sont pas envoyés', 'هناك تغييرات لم تُرسل', 'Some changes are not sent'],
  'shell.offline.signout_text': [
    "Se déconnecter supprime de cet appareil {count} changement(s) non envoyé(s), reçus provisoires compris. Ils seront perdus. Attendez la connexion pour les envoyer.",
    'تسجيل الخروج يحذف من هذا الجهاز {count} تغييرًا غير مرسل، بما فيها الوصولات المؤقتة. ستضيع. انتظر الاتصال لإرسالها.',
    'Signing out deletes {count} unsent change(s) from this device, provisional receipts included. They will be lost. Wait for the connection to send them.',
  ],
  'shell.offline.signout_confirm': ['Se déconnecter et les perdre', 'تسجيل الخروج وفقدانها', 'Sign out and lose them'],
  'shell.unreachable.title': ['Connexion au serveur impossible', 'تعذّر الاتصال بالخادم', 'The server cannot be reached'],
  'shell.unreachable.text': [
    'Vérifiez votre connexion internet, puis réessayez.',
    'تحقق من اتصالك بالإنترنت ثم أعد المحاولة.',
    'Check your internet connection, then try again.',
  ],
};

/** The dictionary key of a navigation group's label. */
export function groupKey(group: NavGroup): string {
  return `shell.group.${group}`;
}

function build(): Required<Dictionaries> {
  const fr: Dictionary = {};
  const ar: Dictionary = {};
  const en: Dictionary = {};
  const put = (key: string, [f, a, e]: Tri) => {
    fr[key] = f;
    ar[key] = a;
    en[key] = e;
  };
  for (const [key, tri] of Object.entries(WORDS)) put(key, tri);
  for (const [group, tri] of Object.entries(GROUPS) as Array<[NavGroup, Tri]>) put(groupKey(group), tri);
  return { fr, ar, en };
}

export const SHELL_DICTIONARY: Required<Dictionaries> = build();
