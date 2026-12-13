# Screens: visa and commissions
Read docs/build/briefs/20-screens-common.md first; it is binding.
Your modules: visa and commissions (new folders apps/web/src/modules/visa and apps/web/src/modules/commissions).
- visa: /visa — the visa follow-up across departures (what is missing, what is sent, what is back, deadlines); /visa/:departureId — per pilgrim of a departure: passport validity, documents received, status steps the server allows, batch actions the server offers, refusals shown in words. Server: apps/server/src/modules/visa.
- commissions: /commissions — commission rules (agents, sub-agents, sellers) and earned/owed/paid commissions with filters, marking paid when the server allows, totals by beneficiary. Server: apps/server/src/modules/commissions.
Visa first, then commissions.
