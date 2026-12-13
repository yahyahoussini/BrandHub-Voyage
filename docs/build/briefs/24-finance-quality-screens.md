# Screens: finance and quality
Read docs/build/briefs/20-screens-common.md first; it is binding.
Your modules: finance and quality (new folders apps/web/src/modules/finance and apps/web/src/modules/quality).
- finance: /finance/payables (supplier invoices and what is owed, payments to suppliers the server records), /finance/costs (costs per departure/booking), /finance/fx (exchange rates the agency uses, e.g. SAR/EUR/USD to MAD), /finance/pnl (profit per departure and per period). Server: apps/server/src/modules/finance.
- quality: /quality/feedback (customer reviews after trips), /quality/incidents (incidents during trips: record, follow, close), /quality/supplier-reviews (ratings of hotels, transport, guides). Server: apps/server/src/modules/quality.
Finance first (payables, pnl, costs, fx), then quality.
