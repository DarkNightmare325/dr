# Doctor performance and payroll statement foundation v0.1

## Doctor performance report
The Manager selects an inclusive Jalali start and end date and may select one doctor. The report shows treatment count, service breakdown, per-treatment date and service, patient charge, patient receipts allocated to that treatment, insurer receivable, insurer remittance allocations and outstanding balances. Summary totals cover the complete selected range even when treatment details are paginated.

The UI accepts and displays Jalali dates only. Gregorian dates are derived internally for PostgreSQL date filtering and ordering. Each report range is limited to 367 inclusive days. Money is integer Rial and must be labelled ریال / IRR; no Toman conversion is permitted.

Patient payments count as treatment collection only when allocated to that treatment charge. Unapplied prepayment remains a patient credit and must not be counted as money received for a particular treatment. Insurer collection counts only through insurer settlement allocations. Unposted treatment amounts remain zero; the report must never infer a tariff amount as a received payment.

The query uses the explicit report.doctor.performance.view permission and is Manager-only until doctor resource scopes are fully enforced. The Host exposes no arbitrary SQL.

## Professional payroll statement
A payslip is an immutable period snapshot, not a live recalculation. It should contain clinic branding, employee identity and position, Jalali payroll period, compensation model and effective rate, approved shifts and attendance, normal/overtime units, gross base pay, commissions, bonuses, allowances, additions, deductions, advances, prior balance, paid-to-date and net payable. Every line carries category, explanation, Rial amount and source reference. Corrections are append-only with reason and actor; an issued slip retains its exact calculation inputs and totals. Sensitive bank/card details are excluded from the printed slip. PDF output includes issue date, page number, employee acknowledgement and manager approval fields.

## Separate doctor commission buckets and insurer settlement policy

Doctor commission is tracked independently in three buckets: **free**, **franchise/patient share**, and **insurance**. Each bucket has its own rate and payout cadence; its accrual and payment allocations must remain distinguishable in statements and reports.

For the insurance bucket, the manager selects an effective-dated policy:
- `collected_only`: commission basis is the actual insurer settlement amount allocated to that treatment's insurer receivable.
- `full_claimed`: commission basis is the full insurer receivable posted for the treatment, even while some or all of that receivable remains outstanding.

This policy changes only the doctor's commission basis. It never changes the insurer's actual financial state. Reports must always show insurer claimed/receivable, actually collected, and outstanding amounts separately. The default for new rate records is `collected_only`; changing the policy affects only treatment periods covered by that rate-history record and must not rewrite existing accruals or payments.

The existing `insurance_basis` field remains the basis selector for the legacy/older calculation mode; `insurance_payout_basis` is the explicit manager choice for whether insurance commission waits for actual insurer collection or is calculated on the full claim. They are not interchangeable.


## Treatment financial source snapshots

Migration `0049_treatment_financial_snapshots.sql` adds one immutable, append-only financial snapshot per posted treatment. It preserves gross service value, patient share before and after treatment discount, insurer share, discount amount/category/reason, full-discount status and IRR currency. Database checks enforce gross = patient share before discount + insurer share, and patient share after discount = patient share before discount - treatment discount. Ordinary treatment posting now requires these source values and derives the net patient receivable; a full-discount treatment stores its gross commission basis without creating a patient receivable. Mode D continues to derive its split only from its immutable insurer tariff snapshot and stores a zero-discount financial snapshot. Conflicting caller-supplied net amounts are rejected. This is the required source layer; automatic accrual generation remains a separate next step.


## Automatic commission accrual generation

`payroll.doctor.commission.accrual.generate` is Manager-only and accepts one Jalali month key (`YYYY-MM`). It is safe to rerun: every accrual is keyed by doctor, bucket, period and stable source version, and conflicting repeats are ignored. The three buckets are generated independently:

- **Free:** gross treatment value for a full-discount treatment, using the free rate effective on the service date.
- **Franchise:** patient share after treatment discount, using the franchise rate effective on the service date; full-discount treatments are excluded from this bucket.
- **Insurance — full_claimed:** full posted insurer receivable in the treatment's Jalali month.
- **Insurance — collected_only:** actual insurer settlement allocation in the settlement's Jalali business month. The rate is still selected from the treatment service date's effective rate record; receipt date controls only when the collected commission is recognized.

Rates are converted to integer basis points and commissions are rounded to the nearest Rial using integer arithmetic. The accrual command writes separate immutable rows and returns totals by bucket. Legacy insurer remittances with no reconciled business date are excluded from collected-only accruals until a Manager records a date reconciliation.

## Payout cadence enforcement

Every generated accrual stores the cadence copied from the effective-dated rate record. Monthly and manual payouts allocate only accruals from the exact selected Jalali month; manual cadence removes the schedule restriction but does not permit payment against an unaccrued period. Quarterly payouts use the quarter's first month as `periodKey` (01, 04, 07 or 10), may allocate monthly accruals from all three months of that quarter, and are rejected until the first day of the following quarter. One payment batch cannot mix cadence types or commission buckets; free, franchise and insurance are paid separately. Legacy accrual rows are conservatively marked `manual`; their historical cadence is not guessed.

## Append-only payment reversal

The Manager-only `payroll.doctor.commission.reverse` command reverses all or part of a previously recorded bucket-allocated payment. It requires a reason, a payment date, a return method and exact references to original allocation rows. The Host locks the original payment and allocations, calculates prior reversals, and rejects any amount exceeding the unreversed remainder. It writes a separate `reversal` payment row and append-only allocation rows linked by `reverses_allocation_id`; it never edits or deletes the original payment or accrual. Payment history exposes the reversal model, reason and signed net allocated amount.

## Insurer settlement business-date reconciliation

The Manager-only `finance.insurer_payment.date.reconcile` command records or corrects a settlement's actual clinic-local Jalali business date. Each correction is an append-only event with a required reason and actor snapshot; the latest event is authoritative for commission recognition. Reconciliation and accrual generation serialize on a shared transaction-scoped advisory lock, and a settlement date cannot be changed after an accrual exists for that settlement. The original settlement row is never edited. Collected-only insurance commission uses the reconciled date when present and otherwise the original recorded date; legacy rows with neither date remain excluded.
