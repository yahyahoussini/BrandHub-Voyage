// What GET /console-api/admins answers (apps/server/src/modules/console/admins.ts). Never a password nor a secret.
export interface Administrator {
  id: string;
  email: string;
  full_name: string;
  totp_enabled: boolean;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  /** Signed in with a password a colleague has seen: must choose their own before any work. */
  must_change_password: boolean;
  /** Told to link an authenticator again. */
  must_enrol_totp: boolean;
  /** Only in the list: the signed-in administrator's own line. */
  is_self?: boolean;
}

/** The answer to a creation or a password reset: the row and a password the server never answers again. */
export interface AdministratorWithPassword extends Administrator {
  temporary_password: string;
}

export const ADMINS_KEY = ['admins'] as const;
