# Screens: finish settings and catalogue
Read docs/build/briefs/20-screens-common.md first; it is binding.
Your modules: settings and catalogue, both already part-written by someone who was cut off.
- settings (apps/web/src/modules/settings): /settings and /settings/branches exist and pass. Add /settings/users (invite, edit roles and branches, disable, reset password), /settings/roles (roles and their permissions), /settings/journal (the agency's audit journal, filterable). Server: apps/server/src/modules/settings.
- catalogue (apps/web/src/modules/catalogue): pages SuppliersPage, SupplierPage, HotelsPage, ContractDialog, SupplierDialog exist but there is no index.tsx, so nothing is wired. Read what is there, keep what is right, add index.tsx (defineModule like apps/web/src/modules/crm/index.tsx), the dictionary (fr/ar/en), and the missing pages /services (service catalogue) and /contracts. Server: apps/server/src/modules/catalogue.
Tests in apps/web/test/settings*.test.tsx (one exists; keep it passing) and apps/web/test/catalogue*.test.tsx.
Order: catalogue wiring + suppliers + hotels first, then services, contracts, then users, roles, journal.
