// The settings screens: the agency's identity and rules, its branches, its users, their roles and rights, and the journal
// of who did what. Server side: apps/server/src/modules/settings (the logo goes through the files module).
import { defineModule, lazyPage } from '../../core/module';
import { ar, en, fr } from './i18n';
import { PAGE_RIGHTS } from './parts';

// Each page is a file of its own, fetched when it is first opened.
const AgencyPage = lazyPage(() => import('./AgencyPage'), 'AgencyPage');
const BranchesPage = lazyPage(() => import('./BranchesPage'), 'BranchesPage');
const JournalPage = lazyPage(() => import('./JournalPage'), 'JournalPage');
const MessagesPage = lazyPage(() => import('./MessagesPage'), 'MessagesPage');
const RolesPage = lazyPage(() => import('./RolesPage'), 'RolesPage');
const UsersPage = lazyPage(() => import('./UsersPage'), 'UsersPage');

export default defineModule({
  id: 'settings',
  // One entry for the six pages: each page links to the others the user may open (SettingsNav).
  nav: [{ to: '/settings', label: 'settings.nav.settings', icon: 'settings', permission: PAGE_RIGHTS.agency, group: 'admin', order: 10 }],
  routes: [
    { path: 'settings', element: <AgencyPage />, permission: PAGE_RIGHTS.agency },
    { path: 'settings/branches', element: <BranchesPage />, permission: PAGE_RIGHTS.branches },
    { path: 'settings/users', element: <UsersPage />, permission: PAGE_RIGHTS.users },
    { path: 'settings/roles', element: <RolesPage />, permission: PAGE_RIGHTS.roles },
    { path: 'settings/messages', element: <MessagesPage />, permission: PAGE_RIGHTS.messages },
    { path: 'settings/journal', element: <JournalPage />, permission: PAGE_RIGHTS.journal },
  ],
  i18n: { fr, ar, en },
});
