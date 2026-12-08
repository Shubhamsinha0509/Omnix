/**
 * Billing's front door. Everything outside `lib/billing` imports from here.
 *
 * Today that is only which plan a user is on (`plan.ts`). Payments, invoices and credits
 * are Phase 7 (docs/08-roadmap.md) and will land beside it.
 */
export * from "./plan";
