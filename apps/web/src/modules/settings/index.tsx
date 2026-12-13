// The settings screens: the agency's identity and rules, its branches, its users, their roles and rights, and the journal
// of who did what. Server side: apps/server/src/modules/settings (the logo goes through the files module).
import { defineModule } from '../../core/module';
import { AgencyPage } from './AgencyPage';
import { BranchesPage } from './BranchesPage';
import { ar, en, fr } from './i18n';
import { PAGE_RIGHTS } from './parts';

export default defineModule({
  id: 'settings',
  // One entry for the five pages: each page links to the others the user may open (SettingsNav).
  nav: [{ to: '/settings', label: 'settings.nav.settings', icon: 'settings', permission: PAGE_RIGHTS.agency, group: 'admin', order: 10 }],
  routes: [
    { path: 'settings', element: <AgencyPage />, permission: PAGE_RIGHTS.agency },
    { path: 'settings/branches', element: <BranchesPage />, permission: PAGE_RIGHTS.branches },
  ],
  i18n: { fr, ar, en },
});
