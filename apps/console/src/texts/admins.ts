// Administrators: BrandHub's own people in the back office.
import type { Tri } from './tri';

export const ADMINS_TEXTS: Record<string, Tri> = {
  'admins.title': ['Administrateurs', 'المسؤولون', 'Administrators'],
  'admins.count#one': ['{count} administrateur', 'مسؤول واحد', '{count} administrator'],
  'admins.count#two': ['{count} administrateurs', 'مسؤولان', '{count} administrators'],
  'admins.count#few': ['{count} administrateurs', '{count} مسؤولين', '{count} administrators'],
  'admins.count#many': ['{count} administrateurs', '{count} مسؤولًا', '{count} administrators'],
  'admins.count#other': ['{count} administrateurs', '{count} مسؤول', '{count} administrators'],
  'admins.new': ['Nouvel administrateur', 'مسؤول جديد', 'New administrator'],
  'admins.search': ['Nom ou adresse e-mail', 'الاسم أو البريد الإلكتروني', 'Name or email address'],
  'admins.filter.state': ['Comptes affichés', 'الحسابات المعروضة', 'Accounts shown'],
  'admins.filter.all': ['Tous', 'الكل', 'All'],
  'admins.filter.active': ['Actifs', 'النشطون', 'Active'],
  'admins.filter.inactive': ['Désactivés', 'المعطّلون', 'Deactivated'],

  'admins.rules.title': ['Deux règles protègent le back office', 'قاعدتان تحميان الإدارة الداخلية', 'Two rules protect the back office'],
  'admins.rules.intro': [
    "Tous les administrateurs ont les mêmes droits. Le serveur refuse pourtant deux choses, quel que soit l'administrateur :",
    'لجميع المسؤولين الصلاحيات نفسها. ومع ذلك يرفض الخادم أمرين أيًّا كان المسؤول:',
    'Every administrator has the same rights. The server still refuses two things, whoever asks:',
  ],
  'admins.rules.self': [
    "Jamais sur soi-même : vous ne pouvez ni désactiver votre propre compte, ni réinitialiser votre propre mot de passe ou votre propre application d'authentification. Un autre administrateur le fait pour vous ; votre mot de passe se change depuis « Compte et sécurité ».",
    'ليس على حسابك أبدًا: لا يمكنك تعطيل حسابك ولا إعادة تعيين كلمة مرورك أو تطبيق المصادقة الخاص بك. يقوم بذلك مسؤول آخر؛ أما كلمة مرورك فتُغيَّر من «الحساب والأمان».',
    'Never yourself: you cannot deactivate your own account, nor reset your own password or your own authenticator app. Another administrator does it for you; your password is changed from "Account and security".',
  ],
  'admins.rules.last': [
    'Jamais le dernier : le dernier administrateur actif ne peut pas être désactivé, sinon plus personne ne pourrait se connecter au back office.',
    'ليس الأخير أبدًا: لا يمكن تعطيل آخر مسؤول نشط، وإلا لن يستطيع أحد الدخول إلى الإدارة الداخلية.',
    'Never the last one: the last active administrator cannot be deactivated, otherwise nobody could sign in to the back office.',
  ],
  'admins.alone.title': ['Vous êtes le seul administrateur actif', 'أنت المسؤول النشط الوحيد', 'You are the only active administrator'],
  'admins.alone.text': [
    "Si vous perdez votre mot de passe ou votre application d'authentification, personne ne pourra vous rendre l'accès. Créez un second administrateur.",
    'إذا فقدت كلمة مرورك أو تطبيق المصادقة فلن يستطيع أحد إعادة الدخول إليك. أنشئ مسؤولًا ثانيًا.',
    'If you lose your password or your authenticator app, nobody can give you access back. Create a second administrator.',
  ],

  'admins.col.admin': ['Administrateur', 'المسؤول', 'Administrator'],
  'admins.col.state': ['Compte', 'الحساب', 'Account'],
  'admins.col.security': ['Sécurité', 'الأمان', 'Security'],
  'admins.col.last_login': ['Dernière connexion', 'آخر دخول', 'Last sign-in'],
  'admins.you': ['Vous', 'أنت', 'You'],
  'admins.state.active': ['Actif', 'نشط', 'Active'],
  'admins.state.inactive': ['Désactivé', 'معطّل', 'Deactivated'],
  'admins.totp.on': ['Authentification reliée', 'المصادقة مربوطة', 'Authenticator linked'],
  'admins.totp.off': ['Authentification à relier', 'المصادقة غير مربوطة بعد', 'Authenticator to link'],
  'admins.password.temporary': ['Mot de passe provisoire', 'كلمة مرور مؤقتة', 'Temporary password'],
  'admins.self_note': [
    'Votre compte : un autre administrateur agit dessus.',
    'حسابك: يتصرف فيه مسؤول آخر.',
    'Your account: another administrator acts on it.',
  ],
  'admins.empty_filtered': [
    'Aucun administrateur ne correspond à cette recherche.',
    'لا يوجد مسؤول يطابق هذا البحث.',
    'No administrator matches this search.',
  ],
  'admins.reset_filters': ['Effacer la recherche', 'مسح البحث', 'Clear the search'],

  'admins.action.deactivate': ['Désactiver', 'تعطيل', 'Deactivate'],
  'admins.action.reactivate': ['Réactiver', 'إعادة التفعيل', 'Reactivate'],
  'admins.action.reset_totp': ["Réinitialiser l'authentification", 'إعادة تعيين المصادقة', 'Reset the authenticator'],
  'admins.action.reset_password': ['Réinitialiser le mot de passe', 'إعادة تعيين كلمة المرور', 'Reset the password'],

  'admins.deactivate.title': ['Désactiver le compte de {name} ?', 'تعطيل حساب {name}؟', 'Deactivate the account of {name}?'],
  'admins.deactivate.text': [
    "Cette personne est déconnectée tout de suite et ne peut plus se connecter au back office. Son compte et ses lignes de journal sont conservés ; vous pourrez réactiver le compte.",
    'يُسجَّل خروج هذا الشخص فورًا ولا يستطيع بعدها الدخول إلى الإدارة الداخلية. يُحتفظ بحسابه وبسطوره في السجل؛ ويمكنك إعادة تفعيل الحساب.',
    'This person is signed out at once and can no longer sign in to the back office. The account and its journal lines are kept; you can reactivate the account.',
  ],
  'admins.deactivate.done': ['Compte de {name} désactivé.', 'تم تعطيل حساب {name}.', 'Account of {name} deactivated.'],
  'admins.reactivate.title': ['Réactiver le compte de {name} ?', 'إعادة تفعيل حساب {name}؟', 'Reactivate the account of {name}?'],
  'admins.reactivate.text': [
    "Cette personne pourra de nouveau se connecter, avec le mot de passe et l'application d'authentification qu'elle avait. Si elle ne les a plus, réinitialisez-les ensuite.",
    'سيتمكن هذا الشخص من الدخول من جديد بكلمة المرور وتطبيق المصادقة اللذين كانا لديه. إن لم يعودا بحوزته فأعد تعيينهما بعد ذلك.',
    'This person can sign in again, with the password and the authenticator app they had. If they no longer have them, reset them afterwards.',
  ],
  'admins.reactivate.done': ['Compte de {name} réactivé.', 'تمت إعادة تفعيل حساب {name}.', 'Account of {name} reactivated.'],
  'admins.reset_totp.title': [
    "Réinitialiser l'authentification de {name} ?",
    'إعادة تعيين مصادقة {name}؟',
    'Reset the authenticator of {name}?',
  ],
  'admins.reset_totp.text': [
    "Son application d'authentification est déliée et cette personne est déconnectée tout de suite. À sa prochaine connexion, son mot de passe suffit, mais elle doit relier une nouvelle application avant de pouvoir travailler.",
    'يُفكّ ربط تطبيق المصادقة ويُسجَّل خروج هذا الشخص فورًا. عند دخوله التالي تكفي كلمة المرور، لكن عليه ربط تطبيق جديد قبل أن يتمكن من العمل.',
    'The authenticator app is unlinked and this person is signed out at once. At the next sign-in the password is enough, but a new app has to be linked before any work.',
  ],
  'admins.reset_totp.done': [
    'Authentification de {name} réinitialisée.',
    'تمت إعادة تعيين مصادقة {name}.',
    'Authenticator of {name} reset.',
  ],
  'admins.reset_password.title': [
    'Réinitialiser le mot de passe de {name} ?',
    'إعادة تعيين كلمة مرور {name}؟',
    'Reset the password of {name}?',
  ],
  'admins.reset_password.text': [
    "Son mot de passe actuel cesse de fonctionner et cette personne est déconnectée tout de suite. Un mot de passe provisoire vous est affiché une seule fois : transmettez-le-lui par un moyen sûr. Elle devra le remplacer dès sa connexion.",
    'تتوقف كلمة المرور الحالية عن العمل ويُسجَّل خروج هذا الشخص فورًا. تُعرض عليك كلمة مرور مؤقتة مرة واحدة فقط: سلّمها له بوسيلة آمنة. وعليه تغييرها فور دخوله.',
    'The current password stops working and this person is signed out at once. A temporary password is shown to you once only: pass it on by a safe means. It has to be replaced at sign-in.',
  ],

  'admins.form.title': ['Nouvel administrateur', 'مسؤول جديد', 'New administrator'],
  'admins.form.intro': [
    "Un mot de passe provisoire sera créé et affiché une seule fois. À sa première connexion, la personne choisit son propre mot de passe puis relie son application d'authentification.",
    'ستُنشأ كلمة مرور مؤقتة وتُعرض مرة واحدة فقط. عند أول دخول يختار الشخص كلمة مروره ثم يربط تطبيق المصادقة.',
    'A temporary password is created and shown once only. At the first sign-in the person chooses their own password, then links their authenticator app.',
  ],
  'admins.form.full_name': ['Nom complet', 'الاسم الكامل', 'Full name'],
  'admins.form.email': ['Adresse e-mail', 'البريد الإلكتروني', 'Email address'],
  'admins.form.email_hint': [
    "Sert d'identifiant de connexion. Elle ne peut pas être changée ensuite.",
    'يُستعمل لتسجيل الدخول. لا يمكن تغييره بعد ذلك.',
    'Used to sign in. It cannot be changed afterwards.',
  ],
  'admins.form.submit': ["Créer l'administrateur", 'إنشاء المسؤول', 'Create the administrator'],
  'admins.error.email_taken': [
    'Un administrateur a déjà cette adresse e-mail.',
    'يوجد مسؤول بهذا البريد الإلكتروني.',
    'An administrator already has this email address.',
  ],
};
