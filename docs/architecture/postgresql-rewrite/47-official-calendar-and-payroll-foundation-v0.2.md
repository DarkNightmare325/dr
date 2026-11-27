# Official Iranian calendar source and payroll foundation v0.2

## Official calendar authority
The primary authority for Iran's official Solar Hijri calendar, leap-year determinations and official holiday/occasion publication is the Calendar Center of the Institute of Geophysics, University of Tehran: https://calendar.ut.ac.ir.

The official 1405 calendar PDF is published at:
https://calendar.ut.ac.ir/documents/2139738/7092644/Calendar-1405.pdf

The Institute of Geophysics' own public announcement identifies the same calendar-center domain and links the 1405 PDF. The official annual PDF is the authoritative source document. Do not treat time.ir, a commercial calendar API, or a third-party GitHub dataset as the authority.

## Refresh and authenticity model
The official center currently exposes annual PDF publications; no supported public JSON API or signed machine-readable feed has been established. Do not point DR_CALENDAR_FEED_URL at the PDF: the Host's signed JSON envelope is a different format and must fail closed on a PDF response.

The supported release workflow is:
1. Retrieve the annual PDF over HTTPS from calendar.ut.ac.ir.
2. Record the exact source URL, year, retrieval time and SHA-256 digest in the release evidence.
3. Extract and normalize dates and events; keep only official holidays and clearly categorized occasions.
4. Independently validate every date against the official leap-year/calendar data and cross-check the published PDF. Reject duplicate events, invalid dates, year mismatches and unclassified events.
5. Generate the Host's canonical JSON payload and sign it with the DR calendar publisher Ed25519 release key. The private key stays outside the application and repository; the application pins only the public key.
6. Publish the signed JSON feed over HTTPS. The Host verifies signature, revision monotonicity and payload constraints before an atomic install. Installed calendar revisions remain available offline.
7. Retain the original official PDF and its SHA-256 in release records for audit. Never silently replace a revision or roll back to an older publication.

This signing step authenticates the curated package as a DR release derived from the official source; it does not claim that the University digitally signed the JSON.

## Payroll schema foundation
Migration 0039 adds effective-dated compensation terms, staff shifts, explicit doctor-to-shift assignments, append-only payroll adjustments, period lifecycle, immutable issued statement snapshots and separately recorded payroll payments. All monetary values are integer Rial. A shift covering multiple doctors has one assignment row per doctor, so per-shift pay units are derived from the assignment count, not trusted from the UI.

An issued statement preserves compensation, attendance, line-item and amount snapshots. Later corrections are new adjustments/revisions; historical issued statements are not edited or deleted. Payments are separate append-only records and must not be mistaken for the gross/net earned amount.


## Payroll command slice — 2026-11-27

The Host command registry now includes two typed payroll operations:

- `payroll.period.create`: creates a unique Jalali-month payroll period, validates both Jalali dates, derives Gregorian storage dates internally, and records the creating user snapshot.
- `payroll.payment.record`: locks the issued statement and its period, totals prior append-only payments, rejects overpayment, and records a partial or final payment with Jalali and internal Gregorian dates.

Both operations are registered in the core command registry and have unit tests covering Persian-digit normalization, date conversion, invalid period boundaries, partial payments, overpayment, and unexpected payload fields.

**Not yet implemented:** payroll calculation and statement issuance. A draft period does not yet generate payslips; monthly/hourly/per-shift calculations, approved attendance corrections, overtime, adjustments, and doctor commission integration must be implemented before this workflow is operational. No tests were executed during this development pass.


## Payroll statement calculation and issuance — 2026-11-27

The Host now has a manager-only `payroll.period.manage` issue operation. It locks a draft period, loads active staff and compensation terms that cover the entire Jalali period, aggregates approved attendance and period adjustments, creates immutable statement snapshots, and changes the period to issued in the same Host transaction.

Supported calculation models in this slice:

- Monthly: the configured monthly base amount.
- Hourly: hourly rate multiplied by approved present/late shift minutes.
- Per shift: configured amount multiplied by paid shift units. A shift assigned to two doctors contributes two units, matching the clinic's two-doctor assistant scenario.
- Overtime: hourly rate × overtime minutes × configured multiplier, using integer Rial arithmetic.
- Additions and deductions: period-scoped append-only adjustment totals.

Safety boundaries:
- Issuance fails closed if an active staff member has no compensation term covering the whole period, if a compensation change occurs during the period, or if deductions exceed gross pay.
- Empty periods are rejected.
- `fixed_plus_commission` is deliberately rejected until commission accrual calculation and reconciliation are implemented; no commission is silently omitted from an issued payslip.
- Compensation terms changing mid-period currently require splitting the period or a later segmented-term calculation; automatic prorating is not yet supported.
- Monthly absence deductions are not inferred automatically; they must be entered as an authorized adjustment until an explicit attendance policy is implemented.
- Only approved shifts count toward worked time and paid shift units.

The calculation and validation tests were added but not executed. Compensation-term, shift-entry/correction, and adjustment command workflows plus commission accrual calculation remain outstanding.


## Payroll data-entry and shift correction commands — 2026-11-27

The payroll command slice now also includes:

- `payroll.compensation.manage`: records effective-dated monthly, hourly, per-shift or fixed-plus-commission terms; rejects overlapping effective ranges and validates IRR values.
- `payroll.adjustment.manage`: records period-scoped additions and deductions as append-only entries.
- `staff.shift.manage`: records approved attendance using Jalali dates, stores Gregorian dates internally, and snapshots the staff/doctor names. A shift can reference multiple doctors; each assignment contributes a paid shift unit for per-shift compensation.
- `staff.shift.correct`: appends an immutable void event instead of editing the original shift. It refuses to void a shift whose date belongs to an issued or closed payroll period. The replacement shift is entered as a new shift record.

Migration `0042_staff_shift_correction_events.sql` adds the void-event ledger. Payroll calculation excludes voided shifts. All these commands are manager-scoped and use the existing catalogue permissions.

Remaining payroll limitations: commission accrual calculation and settlement are not yet implemented; fixed-plus-commission issuance remains blocked. The command/query tests are written but have not been executed. No production data or live clinic database was used.


Migration `0043_staff_compensation_append_only.sql` now enforces the same append-only rule at the database layer for compensation terms. A rate change must be represented by a new effective-dated term; existing historical terms cannot be edited or deleted.


## Doctor commission rate history command — 2026-11-27

A manager-only `payroll.doctor.commission.manage` command is now registered. It creates immutable effective-dated rate records for the three commission buckets (free, franchise, insurance), their individual payout cadences, and the insurance basis. It normalizes Jalali dates, validates percentages to two decimal places without floating-point money arithmetic, locks the doctor row to serialize concurrent edits, and rejects overlapping effective ranges. Tests cover Persian-digit date normalization, exact percentage storage, invalid rates/dates, overlap rejection and Manager scope.

Rate-history administration is now connected to the accrual generator and payment workflow. Each generated accrual snapshots its effective payout cadence; collected-only insurer accruals use the actual settlement allocation month while the rate is selected by treatment service date. The manager-controlled insurance payout basis remains separate from the legacy `insurance_basis` field.


## Doctor commission history read model — 2026-11-27

A Manager-only `payroll.doctor.commission.view` query is now registered. It returns paginated accrual records with calculated net paid/outstanding values, effective-dated rate history, bucket schedules/basis, and payment history. Filters support doctor, Jalali payroll period key and commission bucket. It exposes Jalali dates and integer Rial strings only. Reversal allocations are netted against their original accrual allocations in the paid projection.

The query is a read model only. It does not create accruals or payments. Rate-history period filtering uses lexicographic Jalali date bounds without constructing invalid Jalali month-end dates.


## Doctor commission settlement command — 2026-11-27

The core command registry now exposes manager-only `payroll.doctor.commission.pay`. It records a bucket-allocated payment with a Jalali payment date and derived Gregorian storage date, requires the payment total to equal the explicit accrual allocations, locks each target accrual, and rejects cross-doctor/cross-period allocations or amounts above the remaining accrual balance. The ledger remains append-only; no issued accrual or payment is edited in place. The command relies on the existing Host command transaction for atomic rollback, audit and idempotency.

Payment posting now enforces monthly/manual month matching and quarterly period keys after quarter close, rejects mixed cadence or commission buckets in one payment, prevents overpayment, and locks accrual rows. A Manager-only append-only reversal command supports reasoned partial reversals linked to original allocation rows. Automatic accrual generation is implemented and idempotent; the complete UI, full runtime validation and owner acceptance remain open. Unit tests are written but **not executed**.


## Staff directory command/query slice — 2026-11-27

The Host now registers `staff.directory.manage` for Manager-scoped staff create, profile update, deactivate and reactivate operations, plus `staff.directory.view` for bounded directory search and paging. Profiles include full name, optional normalized Iranian HR national ID, phone/mobile, position, employment dates and notes. Duplicate HR IDs are rejected; dates are normalized as Jalali. Migration 0045 adds the missing profile timestamps/mobile/end-date fields and least-privilege column grants. The query does not expose HR national IDs or banking details.

Tests cover create, ID normalization/duplicate rejection, profile update and directory query validation. They are added to the project checks but have **not been executed**. This is a functional Host backend slice; staff payment/banking details, profile UI, and owner acceptance remain open.


## Reused legacy commission rules — source review on 2026-11-27

Reviewed the existing desktop application's `src/utils/financialCalculations.ts` and its unit tests on the main branch rather than recreating its financial policy from memory. The tested legacy rules are:
- Monthly patient-side commission base excludes insurance-only billing rows; a full-discount treatment contributes its gross value, otherwise the base is `max(0, patientShare - treatmentDiscount)`.
- Quarterly insurance commission base is the sum of actual insurer receipts in the selected Jalali quarter.
- Commission accrual is rounded to the nearest Rial using integer arithmetic; legacy doctors without an explicit rate used 50%.
- Insurance-only lines do not create patient commission. Discounts applied to receipts are separately tracked from treatment discounts.

The Host ledger now stores treatment discount and insurer-share snapshots in `dr.treatment_financial_snapshots`; insurer remittances store clinic-local Jalali dates and can receive append-only date reconciliation events. The current Host mapping is explicit: full-discount non-Mode-D treatments feed the free bucket at gross basis; ordinary non-Mode-D treatments feed the franchise bucket at patient share after discount; Mode-D insurance-only treatments feed only the insurance bucket. Insurance commission policy is independently controlled as `collected_only` (allocated settlement receipts) or `full_claimed` (full insurer receivable). The old `insurance_basis` field is retained for legacy compatibility and is not substituted for the explicit payout policy. Any additional legacy behavior differences remain a final owner-reconciliation item.
\n\n## Clinic expense ledger — 2026-11-27\n\nMigration `0046_clinic_expense_ledger.sql` adds an append-only operating-expense register with a canonical Jalali business date plus internal Gregorian date, user-configurable category label, optional payee, description, exact positive integer Rial amount, payment method/reference and creator snapshot. Runtime access is limited to SELECT and INSERT; a database trigger rejects UPDATE/DELETE. The registered `expense.create` command validates all input, rejects duplicate payment references and records the actor snapshot. `expense.register.view` returns bounded date/category/method filtering, keyset paging and filtered totals. The expense module is independent from patient receivables and insurer settlements. Correction/reversal entries and workday close/reopen accounting are not yet implemented. Tests are written but not executed.\n

## Insurer balance projection clarification — 2026-11-27

The `finance.insurer_receivables.view` projection now exposes three separate exact-Rial aggregates per insurer: `claimedRial` (sum of posted insurer receivables), `collectedRial` (total insurer remittances received, including unapplied credit), and `outstandingRial` (claimed less allocated to claims). The legacy `receivableRial` output remains as an alias of outstanding for compatibility. `allocatedToClaimsRial` separately reports the amount allocated against claims, while `outstandingRial` is claimed less claim allocations. Unapplied settlement credit is reported separately and does not reduce claim outstanding until allocated. Settlement detail now includes recorded/effective Jalali dates, latest reconciliation reason/actor, applied allocation and unapplied credit. This read model and its tests are implemented but not executed.


## Insurer remittance business-date source — 2026-11-27

Migration `0048_insurer_settlement_business_date.sql` adds a paired Jalali business date and Gregorian equivalent to each insurer remittance. New `finance.insurer_payment.record` calls must supply `paymentDateJalali`; the Host normalizes it and derives the Gregorian value. Existing remittances retain NULL dates intentionally because UTC creation timestamps are not a reliable substitute for the clinic-local receipt date. Migration `0053_insurer_settlement_date_reconciliation.sql` adds append-only, reasoned corrections with actor snapshots. A Manager can record or correct the actual business date; the latest event is authoritative. Reconciliation and accrual generation share a transaction advisory lock, and date changes are rejected once a commission accrual references that settlement. Collected-only commission excludes legacy remittances without either a recorded or reconciled date. Unit coverage is added but not run
