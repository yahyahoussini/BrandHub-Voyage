// What each rule code of the settings endpoints (and of the file upload behind the logo) means, in words.
// The kit already words the general codes (validation, forbidden, not_found, duplicate…); those are not repeated here.
export const fr = {
  'error.bad_logo': 'Le logo doit être une image (PNG, JPEG ou WebP).',
  'error.last_active_branch': "L'agence doit garder au moins une succursale active.",
  'error.head_office': "Cette succursale est le siège. Désignez d'abord une autre succursale comme siège.",
  'error.branch_has_users': "Des utilisateurs actifs travaillent encore dans cette succursale. Rattachez-les d'abord à une autre.",
  'error.branch_inactive': "Cette succursale n'est pas active.",
  'error.cannot_deactivate_self': 'Vous ne pouvez pas désactiver votre propre compte.',
  'error.own_owner_role': 'Vous ne pouvez pas vous retirer le rôle de propriétaire.',
  'error.last_owner': "L'agence doit garder au moins un utilisateur actif qui a le rôle de propriétaire.",
  'error.owner_all_branches': 'Le rôle de propriétaire vaut toujours pour toutes les succursales.',
  'error.own_password': 'Changez votre propre mot de passe depuis votre profil.',
  'error.user_outranks_you': "Cet utilisateur détient des droits que vous n'avez pas. Adressez-vous à un propriétaire.",
  'error.role_beyond_own_rights': "Ce rôle contient des droits que vous n'avez pas vous-même.",
  'error.system_role': 'Les rôles standards ne peuvent être ni modifiés ni supprimés. Créez votre propre rôle.',
  'error.role_in_use': "Des utilisateurs détiennent encore ce rôle. Retirez-le-leur d'abord.",
};

export const ar: typeof fr = {
  'error.bad_logo': 'يجب أن يكون الشعار صورة (PNG أو JPEG أو WebP).',
  'error.last_active_branch': 'يجب أن تحتفظ الوكالة بفرع نشط واحد على الأقل.',
  'error.head_office': 'هذا الفرع هو المقر الرئيسي. عيِّن أولًا فرعًا آخر مقرًّا رئيسيًّا.',
  'error.branch_has_users': 'ما زال مستخدمون نشطون يعملون في هذا الفرع. ألحقهم أولًا بفرع آخر.',
  'error.branch_inactive': 'هذا الفرع غير نشط.',
  'error.cannot_deactivate_self': 'لا يمكنك تعطيل حسابك.',
  'error.own_owner_role': 'لا يمكنك أن تسحب من نفسك دور المالك.',
  'error.last_owner': 'يجب أن تحتفظ الوكالة بمستخدم نشط واحد على الأقل له دور المالك.',
  'error.owner_all_branches': 'دور المالك يشمل دائمًا جميع الفروع.',
  'error.own_password': 'غيِّر كلمة مرورك من ملفك الشخصي.',
  'error.user_outranks_you': 'لهذا المستخدم صلاحيات لا تتوفر عليها. توجَّه إلى أحد المالكين.',
  'error.role_beyond_own_rights': 'يتضمن هذا الدور صلاحيات لا تتوفر عليها أنت.',
  'error.system_role': 'الأدوار الأساسية لا تُعدَّل ولا تُحذف. أنشئ دورًا خاصًّا بك.',
  'error.role_in_use': 'ما زال مستخدمون يحملون هذا الدور. اسحبه منهم أولًا.',
};

export const en: typeof fr = {
  'error.bad_logo': 'The logo must be an image (PNG, JPEG or WebP).',
  'error.last_active_branch': 'The agency must keep at least one active branch.',
  'error.head_office': 'This branch is the head office. Make another branch the head office first.',
  'error.branch_has_users': 'Active users still work in this branch. Move them to another branch first.',
  'error.branch_inactive': 'This branch is not active.',
  'error.cannot_deactivate_self': 'You cannot deactivate your own account.',
  'error.own_owner_role': 'You cannot remove your own owner role.',
  'error.last_owner': 'The agency must keep at least one active user with the owner role.',
  'error.owner_all_branches': 'The owner role is always held for every branch.',
  'error.own_password': 'Change your own password from your profile.',
  'error.user_outranks_you': 'This user holds rights you do not have. Ask an owner.',
  'error.role_beyond_own_rights': 'This role holds rights you do not have yourself.',
  'error.system_role': 'Standard roles cannot be changed or deleted. Create your own role instead.',
  'error.role_in_use': 'Some users still hold this role. Take it from them first.',
};
