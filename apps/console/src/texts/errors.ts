// A sentence for every refusal code the back office's API can answer (apps/server/src/core/console.ts and
// apps/server/src/modules/console). The kit already words the general ones (network, validation, bad_status,
// too_many_requests, bad_credentials…); `{placeholders}` are filled from the error's details.
import type { Tri } from './tri';

export const ERRORS_TEXTS: Record<string, Tri> = {
  // Sign-in and account
  'error.totp_required': ["Saisissez le code de votre application d'authentification.", 'أدخل رمز تطبيق المصادقة.', 'Enter the code of your authenticator app.'],
  'error.bad_totp': ["Le code d'authentification n'est pas le bon.", 'رمز المصادقة غير صحيح.', 'The authenticator code is not right.'],
  'error.bad_setup_code': ["Le code d'installation n'est pas le bon.", 'رمز التثبيت غير صحيح.', 'The setup code is not right.'],
  'error.password_change_required': [
    'Remplacez votre mot de passe provisoire avant de travailler dans le back office.',
    'غيّر كلمة المرور المؤقتة قبل العمل في الإدارة الداخلية.',
    'Replace your temporary password before working in the back office.',
  ],
  'error.totp_enrolment_required': [
    "Reliez de nouveau votre application d'authentification avant de travailler dans le back office.",
    'اربط تطبيق المصادقة من جديد قبل العمل في الإدارة الداخلية.',
    'Link your authenticator app again before working in the back office.',
  ],
  'error.same_password': [
    "Choisissez un mot de passe différent de l'actuel.",
    'اختر كلمة مرور مختلفة عن الحالية.',
    'Choose a password different from the current one.',
  ],
  'error.conflict': [
    "Cette action entre en conflit avec l'état actuel. Actualisez la page et réessayez.",
    'يتعارض هذا الإجراء مع الحالة الراهنة. حدّث الصفحة ثم حاول مجددًا.',
    'This action conflicts with the current state. Refresh the page and try again.',
  ],

  // Agencies
  'error.agency_closed': [
    'Le compte de cette agence est clôturé : il ne peut plus être modifié.',
    'حساب هذه الوكالة مغلق: لم يعد من الممكن تعديله.',
    'This agency account is closed: it can no longer be changed.',
  ],
  'error.no_active_owner': [
    "Cette agence n'a aucun gérant actif à réinitialiser.",
    'لا يوجد لهذه الوكالة أي مسيّر نشط لإعادة تعيين كلمة مروره.',
    'This agency has no active owner to reset.',
  ],
  'error.not_active_owner': [
    "Cet utilisateur n'est pas un gérant actif de cette agence.",
    'هذا المستخدم ليس مسيّرًا نشطًا لهذه الوكالة.',
    'This user is not an active owner of this agency.',
  ],
  'error.owner_choice_required': [
    'Cette agence a plusieurs gérants : choisissez lequel réinitialiser.',
    'لهذه الوكالة عدة مسيّرين: اختر من تريد إعادة تعيين كلمة مروره.',
    'This agency has several owners: choose which one to reset.',
  ],

  // Plans and subscriptions
  'error.plan_inactive': ["Cette formule n'est plus proposée.", 'هذا العرض لم يعد متاحًا.', 'This plan is no longer offered.'],
  'error.plan_in_use': [
    'Des agences sont ou ont été sur cette formule : sa périodicité ne peut plus changer. Créez plutôt une nouvelle formule.',
    'توجد وكالات على هذا العرض أو كانت عليه: لم يعد من الممكن تغيير دورية فوترته. أنشئ عرضًا جديدًا بدلًا من ذلك.',
    'Agencies are or were on this plan: its billing period can no longer change. Create a new plan instead.',
  ],
  'error.bad_period': [
    'La date de fin est antérieure à la date de début.',
    'تاريخ النهاية يسبق تاريخ البداية.',
    'The end date is before the start date.',
  ],
  'error.period_overlap': [
    "Ces dates chevauchent une autre période ouverte de cette agence (début le {starts_on}). Modifiez ou annulez d'abord cette période.",
    'تتداخل هذه التواريخ مع فترة مفتوحة أخرى لهذه الوكالة (تبدأ في {starts_on}). عدّل تلك الفترة أو ألغها أولًا.',
    'These dates overlap another open period of this agency (starting {starts_on}). Change or cancel that period first.',
  ],

  // Administrators
  'error.not_yourself': [
    'Vous ne pouvez pas faire cela sur votre propre compte : demandez à un autre administrateur.',
    'لا يمكنك القيام بهذا على حسابك الشخصي: اطلب ذلك من مسؤول آخر.',
    'You cannot do this to your own account: ask another administrator.',
  ],
  'error.last_admin': [
    'Le dernier administrateur actif ne peut pas être désactivé : plus personne ne pourrait se connecter.',
    'لا يمكن تعطيل آخر مسؤول نشط: لن يستطيع أحد تسجيل الدخول بعد ذلك.',
    'The last active administrator cannot be deactivated: nobody could sign in any more.',
  ],
  'error.admin_inactive': [
    "Cet administrateur est désactivé : réactivez d'abord son compte.",
    'هذا المسؤول معطّل: أعد تفعيل حسابه أولًا.',
    'This administrator is deactivated: reactivate the account first.',
  ],
};
