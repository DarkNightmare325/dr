# 03 — Financial and treatment workflow: source-level trace

Status: analysis draft; no implementation authorized.
Audit date: 2026-11-26
Source branch inspected: `feature/treatment-picker-per-user-permissions-currentbase-20261125`
Source commit: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`

This document distinguishes (a) behavior directly observed in the current code, (b) architectural implications, and (c) questions that require owner approval. It is not a specification approval.

## 1. End-to-end persistence path

For the treatment/payment/appointment activity collections, the inspected path is:

1. `ClinicContext` performs client-side validation and optimistic React state updates.
2. The renderer queues row-level `activity_changes` patches rather than replacing the entire activity collection.
3. `electron/storage-write-handler.cjs` loads the previous persisted row for each ID, normalizes each upsert through the relevant domain merger, checks referral-cap constraints, then derives authoritative balance deltas from persisted-before vs proposed-after records.
4. Patient updates are merged with those derived deltas; the renderer's balance arithmetic is not treated as the financial authority.
5. `sqlite-store.cjs:setMany` writes the prepared values in one SQLite transaction, enables deferred foreign-key checks, and performs the database foreign-key assertion after the transaction.

This is a useful safety foundation: treatment/payment/claim/plan/patient effects can be written atomically. The UI still updates optimistically before persistence; the exact user-visible recovery behavior after an asynchronous write rejection remains to be traced.

The storage is not yet a fully normalized relational domain model. The SQLite store has indexed projection columns (for example patient file number, treatment date/insurer, payment receipt number/date), while the complete business record is retained in `payload_json`. PostgreSQL migration must define first-class relational columns, FKs, constraints, and transaction services rather than merely copy this payload pattern.

## 2. Treatment amount calculation

Observed in `src/utils/financialCalculations.ts` and `financialValidation.ts`:

Let:
- (G) = actual gross price for the clinical service
- (B) = insurer tariff/claim base
- (F) = referral franchise percent
- (C) = cumulative referral-letter insurer cap
- (U) = insurer share already consumed on that referral

The current calculation is:

1. `franchiseAmount = round(B × F / 100)` (two decimal percentage precision; integer Rial rounding, half-up).
2. `insuranceShareBeforeCap = B − franchiseAmount`.
3. `patientShareBeforeCap = G − insuranceShareBeforeCap`.
4. If a cap exists, `remaining = max(0, C − U)`.
5. `insuranceShare = min(insuranceShareBeforeCap, remaining)`.
6. `patientShare = G − insuranceShare`.
7. If a discount is approved, `netPayable = patientShare − discount`. The discount cannot exceed patient share.

Example: actual service price 12,000,000 Rial; insurance base 10,000,000 Rial; franchise 20%.
- franchise = 2,000,000
- insurer before cap = 8,000,000
- patient share before cap = 4,000,000
- if no cap, these remain the shares.
If the referral cap has only 2,000,000 Rial remaining, insurer share becomes 2,000,000 and patient share becomes 10,000,000. The 6,000,000 Rial overflow is transferred to patient share only after an explicit overrun-confirmation flag is passed.

Core invariants checked in the current validators:
- all monetary amounts are non-negative safe integers (Rial);
- insurance share + patient share = actual gross;
- discount <= patient share;
- net payable = patient share - discount for normal clinical treatments;
- the referral cap snapshot fields are checked in the renderer path and independently recomputed/validated in the Electron main-process write path;
- after the treatment is persisted, referral cap snapshot fields are immutable.

### Separate performed and claim rows

When an insurer and a positive insurer claim base are selected, the current app creates two TreatmentRecord rows:
- a `performed` row representing the actual clinical service and patient-facing financial responsibility;
- an `insurance_claim` child row linked by `parentTreatmentId`, with zero gross/insurance/patient/discount/net values and the insurer tariff base.

A separate InsuranceClaim points to the billing child row:
- `claimedAmount = B` (contract tariff base);
- `expectedInsuranceAmount = insuranceShare` (net insurer amount after franchise and referral cap);
- `grossTreatmentAmount = G`.

The balance engine excludes `serviceRole='insurance_claim'` rows. This avoids counting the same clinical service twice.

### Insurance-only services

For an insurance-only service, current validation requires a valid insurer/referral and claim base, a calculated franchise, zero discount and zero patient payable. Review rejections are forced to `remain_receivable`: rejected amounts remain in the insurer receivable and are not transferred to patient balance. The billing child is still a non-financial claim line.

### Treatment edits and removals

- Non-insurance treatment edits can update general fields and, with both financial-view and financial-edit permissions, gross/discount values. The patient balance delta is recalculated from the new net payable minus the old net payable.
- Financial edits of insurance-backed treatments are blocked in the current UI path to avoid leaving linked claim snapshots inconsistent.
- The normal removal path blocks claim-linked treatments and insurance-related records. The detailed backend merger also protects insurance/claim-related rows from ordinary deletion.
- This means the app currently lacks a general correction workflow for an already billed or submitted insured service. A future design should likely use a controlled reversal/credit/debit adjustment trail rather than silently changing historical figures.

## 3. Insurance claims and insurer receipts

Observed behavior:
- one InsuranceClaim is created for each insurer billing child row; duplicate claims for the same treatmentId are rejected.
- initial claim values are accepted=0 and rejected=0; `submissionStatus='unsubmitted'`, while the separate `status` field is initialized to `'submitted'`. The two fields currently represent different workflows but the naming is confusing and should be clarified.
- submission is one-way in the backend: unsubmitted -> submitted, requires a batch number, and the same batch number cannot be reused for the same insurer.
- claim identity and relation to treatment/patient/insurer cannot be changed after creation.
- accepted + rejected cannot exceed `expectedInsuranceAmount` (or legacy claimedAmount fallback).
- a claim can accumulate multiple partial insurance receipts; receipt totals cannot exceed the due amount.
- insurance receipts are append-only: normal edit/delete is rejected. New receipt rows are checked against claim, billing child, patient, insurer, doctor, amount, method, date, and registering actor.
- current insurer due = accepted + rejected only when rejected remains receivable (including insurance-only, or no decision yet, or `remain_receivable`). If rejection is transferred to patient or discounted, insurer due becomes accepted only.
- decisions:
  - `transfer_to_patient`: rejected amount increases patient debt;
  - `discount`: rejected amount is written off, not collected from patient or insurer;
  - `remain_receivable`: rejected amount remains in insurer receivable.
- Changing a decision or review re-applies the difference between old patient charge and new patient charge to the patient balance.
- claim closure removes it from the insurance worklist but preserves accounting history/receivable. Current close method does not itself require the insurer receivable to be zero.

Potential issue to verify:
- `buildInsuranceReferralPrintRows` groups by insurer ID + referral number when a referral number exists, without including patient/file number in the grouping key. If referral numbers can repeat for different patients under the same insurer, the print report can merge different patients into one row. Confirm whether referral numbers are globally unique per insurer or only unique per patient/clinic.

## 4. Patient receipts, discounts, and advance credit

The current payment validator enforces:
- `grossAmount = netAmount + discount`;
- `cashAmount + cardAmount = netAmount`;
- normal receipts must collect a positive net amount;
- a full-discount zero receipt must have positive discount and zero net/cash/card amounts;
- card receipts require an active configured payment channel and a tracking number;
- discount needs a reason and a discount category; employee discounts need a linked active employee.

The patient balance is reduced by the receipt's gross amount, i.e. `netAmount + discount`, not only by the cash/card collected. Thus the discount is accounted as a reduction/write-off of debt, not cash revenue. A full-discount zero receipt reduces patient debt by the waived amount but does not add cash/card collection.

An ordinary payment can exceed the current debt and result in a negative patient balance (credit). The validator prevents unsafe integer results and prevents discount greater than current positive debt, but does not forbid overpayment.

Ordinary receipt editing:
- edits gross/net/cash/card/method/tracking/date/time/notes only;
- discount category, discount amount/reason, receipt number, patient, and creator are immutable through this path;
- edits adjust patient balance by the difference in receipt gross effect;
- installment-linked receipts and downpayments cannot be edited through this path.

Ordinary receipt deletion reverses its balance effect and keeps audit history. Installment receipt deletion is a special path: it also reduces the installment's paid amount and restores installment balance. Insurance receipts are different: append-only.

Receipt numbering is currently chosen in the renderer from the maximum known number + 1 (or a synchronized SQLite maximum + 1 in packaged mode). For the PostgreSQL target this must be replaced with an atomic server-side sequence/allocation operation in the same transaction that inserts the receipt; the user-facing number remains separate from UUID.

## 5. Installment-plan accounting

The newer combined creation path (`createInstallmentPlanWithDownpayment`) behaves as follows:
- total plan amount must be positive, downpayment non-negative and less than total, with 2–20 positive installments;
- installment amounts sum exactly to total minus downpayment;
- the first due date matches the first installment; later dates are strictly ascending;
- when downpayment > 0, a matching receipt is mandatory; it must equal the downpayment exactly and cannot contain discount;
- the plan total cannot exceed the patient's current positive debt;
- the new plan is marked `balanceTransferred=true`;
- patient normal balance is reduced by the full plan total;
- patient installment balance is increased by the scheduled installments (total minus downpayment);
- downpayment is collected as a receipt and not included in installment balance.

Example: debt 10,000,000 Rial; plan total 10,000,000; downpayment 2,000,000; scheduled installments total 8,000,000.
After creation: normal debt 0; installment balance 8,000,000; cash/card receipt 2,000,000. Total still owed is 8,000,000.

When an installment is paid:
- a linked payment receipt must be created for exactly the same amount as the paidAmount increase;
- normal patient balance does not change (debt had already moved to installment balance);
- installment balance decreases;
- partial payment is allowed, but payment cannot exceed that installment's remaining amount;
- cash or a configured card channel is accepted; card tracking is required.

When a plan is voided:
- paid receipts remain;
- remaining unpaid installment amount returns to normal patient debt;
- installment balance decreases by the same remaining amount;
- a fully paid plan has no outstanding amount and cannot be voided by this workflow.

When an installment receipt is deleted:
- the exact corresponding paidAmount is reversed;
- plan/installment status is recalculated;
- installment balance increases by the deleted amount.

The backend validates the plan, receipt, installment paidAmount, and patient balance delta together in a single write path.

Potential legacy path to trace:
- `addInstallmentPlan` exists separately from `createInstallmentPlanWithDownpayment`. It does not set `balanceTransferred=true` and does not transfer patient balances, while the current backend validation for new plans requires `balanceTransferred=true`. Before calling this a live defect, trace all UI call sites and tests; the function may be retained for legacy-only behavior.

## 6. Doctor commission and payroll observations

- Current patient-side commission base helper sums, by doctor and Jalali month, each performed non-insurance-only treatment's `patientShare - discount`, floored at zero; when a treatment is marked full discount it instead uses the full gross amount.
- Current insurance-side helper sums actual insurance receipts by doctor and Jalali quarter.
- Default legacy doctor commission rate is 50%; the inspected `addDoctorCommissionPayment` calculation uses the single `doctorCommissionRate` property and subtracts the total payment discounts attributed to that doctor from the calculated patient-month commission.
- The type model also contains newer per-bucket rates (free/franchise/insurance), rate history, insurance basis (receipts/services), and separate monthly/quarterly schedules. The inspected settlement method does not apply those fields; additional UI/calculation call sites still need audit before determining whether these are unused or used elsewhere.
- Doctor payroll payments can allocate amounts to free/franchise/insurance buckets and create an expense record. They are not the same data structure as the older doctor commission payment records; consolidation and historical compatibility need design.
- Employee discounts start with `discountDeductFromSalary=false`; a manager/approved payroll operator may later toggle the flag. The actual payroll posting/relationship of this flag to a salary adjustment requires further source tracing.
- Staff payroll profiles include fixed, shift, hourly, fixed+overtime, and percentage models; per-shift and assistant coverage rules require a dedicated audit.

## 7. Questions requiring owner decisions

A. For insured treatment where actual price exceeds the insurer tariff, should the patient always pay the gap plus franchise? Example: actual 12m, insurance base 10m, franchise 20%, insurer pays 8m and patient pays 4m.

B. When the referral cap is exceeded, should the overflow move to patient share only after explicit approval, or should some/all of it be absorbed by clinic discount? Is the current explicit confirmation rule correct?

C. For insurance-only treatment, should every insurer rejection remain receivable from insurer and never become patient debt, as current code does?

D. Can the same service/claim be submitted to insurance in more than one batch, or is one submission batch per claim always final? Do you need re-submission after correction/rejection?

E. Should insurance claim closure be allowed while insurer receivable remains open, as it currently is, or only after the receivable is fully settled/write-off/otherwise resolved?

F. Confirm negative patient balance means patient credit/prepayment that automatically offsets the next treatment; should credit ever expire or require manual application?

G. Should a 100% discount zero receipt reduce patient debt by the full waived amount but not be treated as actual cash/card income, as current code does?

H. For installment plans, is the current accounting intended: move full plan total out of normal balance, recognize downpayment as receipt, and show only post-downpayment scheduled amount in installment balance? Can patients have multiple simultaneous plans, and can a plan be created from a positive-credit balance?

I. When employee discount is flagged as salary-deductible, should this automatically create a payroll deduction posting, or remain a flag that an authorized payroll operator later converts to an adjustment?

J. Are referral-letter numbers unique across all patients under one insurer, or can two patients have the same referral number? This determines the correct report grouping key.

## 8. Follow-up source audit still required

- trace all installment-plan creation call sites and the obsolete/simple helper;
- trace employee-discount-to-payroll posting and reversal;
- trace all commission-rate history/per-bucket/schedule usage and identify the actual authoritative calculation;
- trace write-error handling after optimistic UI state changes;
- inspect every financial test and execute relevant tests only after the code audit, without claiming tests passed before running them;
- inspect insurance tariffs' versioning/effective-date overlap and how used tariff versions are snapshotted;
- define correction/reversal workflows for already submitted claims, refunds, reversed receipts, and reopened claims.
