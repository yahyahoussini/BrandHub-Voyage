// The crm screens: the people the agency knows (customers and travellers), the organisations that book for groups,
// and the leads being followed. Server side: apps/server/src/modules/crm (scans go through the files module).
import { defineModule } from '../../core/module';
import { CustomerFormPage } from './CustomerFormPage';
import { CustomerPage } from './CustomerPage';
import { CustomersPage } from './CustomersPage';
import { ar, en, fr } from './i18n';
import { ImportPage } from './ImportPage';
import { ImportsPage } from './ImportsPage';
import { LeadPage } from './LeadPage';
import { LeadsPage } from './LeadsPage';
import { OrganisationPage } from './OrganisationPage';
import { OrganisationsPage } from './OrganisationsPage';

export default defineModule({
  id: 'crm',
  nav: [
    { to: '/customers', label: 'crm.nav.customers', icon: 'users', permission: 'crm.read', group: 'sales', order: 10 },
    { to: '/leads', label: 'crm.nav.leads', icon: 'lead', permission: 'crm.read', group: 'sales', order: 20 },
    { to: '/organisations', label: 'crm.nav.organisations', icon: 'organisation', permission: 'crm.read', group: 'sales', order: 30 },
  ],
  routes: [
    { path: 'customers', element: <CustomersPage />, permission: 'crm.read' },
    { path: 'customers/new', element: <CustomerFormPage />, permission: 'crm.write' },
    { path: 'customers/import', element: <ImportsPage />, permission: 'crm.read' },
    { path: 'customers/import/:id', element: <ImportPage />, permission: 'crm.read' },
    { path: 'customers/:id', element: <CustomerPage />, permission: 'crm.read' },
    { path: 'customers/:id/edit', element: <CustomerFormPage />, permission: 'crm.write' },
    { path: 'organisations', element: <OrganisationsPage />, permission: 'crm.read' },
    { path: 'organisations/:id', element: <OrganisationPage />, permission: 'crm.read' },
    { path: 'leads', element: <LeadsPage />, permission: 'crm.read' },
    { path: 'leads/:id', element: <LeadPage />, permission: 'crm.read' },
  ],
  i18n: { fr, ar, en },
});
