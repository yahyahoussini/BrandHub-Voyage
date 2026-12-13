# Screen module `settings`

The agency's own administration. One navigation entry ("Paramètres"); every page shows `SettingsNav`, the links to the pages the user may open (`PAGE_RIGHTS` in `parts.tsx`, the same rules as the routes).
Server: `apps/server/src/modules/settings` (and `files` for the logo). List filters live in the address (`url.ts`).

| Address | Right | Page | Endpoints |
|---|---|---|---|
| `/settings` | `settings.manage`, `users.manage` or `audit.read` | The agency's identity, legal identifiers, logo and rules; editable with `settings.manage`, read-only otherwise | `GET/PATCH /agency`, `POST /attachments?entity_type=agency`, `GET /attachments/:id/download`, `DELETE /attachments/:id` |
| `/settings/branches` | `settings.manage` or `users.manage` | Branches: search, active filter; create, edit, make head office, deactivate (lists who still works there when refused), reactivate (`settings.manage`) | `GET/POST /branches`, `PATCH /branches/:id`, `POST /branches/:id/activate`, `/deactivate` |
| `/settings/users` | `users.manage` | Users: search, active, home branch, role filters; invite (e-mail, name, phone, language, home branch, roles per branch), edit profile, replace roles, reset password, close sessions, deactivate / reactivate. A new account and a reset show the one-time password once. No reset or deactivation of one's own account | `GET/POST /users`, `PATCH /users/:id`, `PUT /users/:id/roles`, `POST /users/:id/reset-password`, `POST /users/:id/revoke-sessions`, `GET /branches`, `GET /roles` |
| `/settings/roles` | `settings.manage` or `users.manage` | Roles with their rights and holders; view the rights of any role; create, duplicate, edit and delete the agency's own roles (`settings.manage`); a right the user does not hold cannot be given | `GET/POST /roles`, `PATCH/DELETE /roles/:id`, `GET /permissions` |
| `/settings/journal` | `audit.read` | The journal, newest first: search in the summaries, user (former colleagues included), area (action prefix), period; `?entity_type=&entity_id=` shows one record's lines; a line opens in full with its recorded detail | `GET /audit-log`, `GET /users/directory?include_inactive=true` |

Rule codes worded in the dictionary (`error.<code>`): `bad_logo`, `last_active_branch`, `head_office`, `branch_has_users`, `branch_inactive`, `cannot_deactivate_self`, `own_owner_role`, `last_owner`, `owner_all_branches`, `own_password`, `user_outranks_you`, `role_beyond_own_rights`, `system_role`, `role_in_use`, `unsupported_file`, `empty_file`, `file_too_large`. A 409 `duplicate` is shown under the field it concerns (branch code, user e-mail, role code).
