# Analysis 02 — Treatment, Insurance, Tariffs and Financial Records

Status: **Extracted from current source; product rules not yet approved for the rewrite**
Source branch: `feature/treatment-picker-per-user-permissions-currentbase-20261125`
Source commit: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`
Primary source: `src/types/index.ts`

This document describes what the current type model says. It does not assume that every current field or behavior is correct. The owner should correct, add, or remove rules before the final checklist is created.

## 2.1 Treatment record — currently represented fields

A `TreatmentRecord` currently carries:
- patient file number and patient name;
- doctor and optional assistant IDs/names;
- service code/name;
- tooth number and optional surfaces/tooth surface;
- Jalali date and time;
- gross amount, insurance share, patient share, discount, net payable;
- discount reason and full-discount flag;
- fully-settled flag;
- insurer, insurer name and referral-letter ID;
- insurance-only and zero-franchise/free flags;
- `serviceRole`: `performed` or `insurance_claim`;
- `parentTreatmentId` for the insurance claim line relationship;
- performed tariff ID and insurance claim tariff/service snapshot fields;
- franchise percent/amount;
- referral cap snapshot fields and cap-overrun confirmation;
- introduction letter number/date, insurance policy number;
- hidden-from-reception flag;
- tariff version;
- notes, registering user and created date.

### Current model implications
1. A performed clinical service and a non-financial insurance claim line are already distinguished in the type model.
2. An insurance claim line can reference a parent treatment.
3. Referral-letter insurance cap handling uses snapshot fields on the treatment, so later changes to the referral or tariff should not rewrite the historical calculation.
4. The treatment's performing doctor and the user who registered it are distinct identities.
5. Treatment visibility flags are sensitive authorization data and must be enforced by server queries, not just by hiding UI controls.

### Proposed relational decomposition (not yet approved)
- `treatments`: clinical service identity, patient, provider, date/time, status, registering actor.
- `treatment_tooth_surfaces`: if a treatment can involve multiple surfaces and that relationship needs normalization.
- `treatment_financial_snapshots`: immutable amount/rule snapshot for the service at registration.
- `insurance_claim_lines` or a separately typed `treatment_billing_lines`: non-clinical billing/insurance line with parent performed treatment.
- `treatment_audit_events`: corrections, financial edits, visibility changes, and actor/reason.
Do not create these exact tables until all write paths and actual semantics are checked.

## 2.2 Tariff model — current fields

A `TariffItem` currently includes:
- optional insurance ID;
- tariff type: free or insurance;
- service code/name;
- free price and contract price;
- insurance share and patient share;
- version;
- Jalali effective-from date;
- active flag.

The treatment separately stores `tariffVersion` and `performedTariffId`, while the insurance claim may store a separate insurance tariff version and claim service code/name.

### Risks to resolve
- Is tariff version unique per insurer + service code + effective period, or is version text entered manually?
- Can two versions be effective on overlapping dates?
- What happens to an existing treatment if the tariff is edited/deactivated?
- Are price/share components required to sum to contract price, and under which rules?
- Is free tariff a distinct catalog or a tariff type in the same catalog?
- Are tariffs allowed to change after they have been used? Historical values must remain stable.

## 2.3 Referral letter and insurer cap

Current `PatientReferralLetter` includes:
- insurer ID/name;
- referral number and Jalali date;
- patient franchise percent;
- optional insurer cap amount;
- pre-op, post-op and CBCT photo flags;
- creation date.

Treatment records also preserve cap-related calculation snapshots:
- cap amount;
- insurance used before this treatment;
- remaining cap before treatment;
- insurance share before cap;
- excess amount transferred to patient;
- cap overrun confirmation.

### Important relationship
The cap is scoped to a specific referral letter, not merely the patient or insurer. The relational model must therefore calculate cumulative insurer usage by referral letter and serialize concurrent operations that could consume the same remaining cap. The exact rule for reversals, edits, deleted/voided treatment, and insurer payment adjustments remains to be confirmed.

## 2.4 Insurance claim — current fields

An `InsuranceClaim` currently includes:
- patient file number/name and optional national ID/phone snapshots;
- insurer and optional referral letter;
- treatment ID and service name;
- insurance-only flag;
- implant flag and referral/policy details;
- required photo flags;
- submission status/date/actor/batch number;
- expected insurance amount;
- gross performed-treatment amount snapshot;
- claimed amount, accepted amount, rejected amount;
- claim status: submitted/accepted/rejected/paid;
- manager decision: transfer to patient / discount / remain receivable;
- decision date, applied flag and notes;
- closure flag/date/actor.

### Candidate relational relationships
- claim -> insurer;
- claim -> patient;
- claim -> referral letter (optional);
- claim line -> performed treatment or insurance-only service;
- claim -> submission batch;
- claim -> decision history;
- claim -> insurer receipt(s).

Need confirm whether a single performed treatment can have multiple claim lines, whether claim lines can be split across submissions, and whether partial acceptance/receipts are allowed in all current workflows.

## 2.5 Insurance receipt

Current `InsuranceReceiptRecord` links to:
- claim ID;
- treatment ID;
- doctor ID/name;
- patient file number/name;
- insurer ID/name;
- amount, Jalali date, method, tracking number/note;
- registering user.

This suggests an insurer may pay a claim in multiple receipts, but the actual write logic must confirm that. Receipt totals should be reconciled against claim accepted amount and any remaining receivable.

## 2.6 Patient payments and receipts — current fields

A `PaymentRecord` currently includes:
- receipt number and patient file number/name;
- gross amount, discount, discount reason;
- discount category: doctor / clinic / employee;
- optional doctor/employee attribution and employee salary deduction flag;
- special zero-receipt flag for a 100% discount;
- net amount;
- cash and card split;
- payment method and tracking number;
- Jalali date/time and notes;
- optional installment plan and installment IDs;
- installment payment kind: installment or downpayment;
- registering user.

### Required distinctions in the new design
- A payment receipt is not the same entity as a discount decision.
- A receipt is not the same entity as the allocation that settles a treatment/debt/installment.
- A zero receipt from 100% discount is not cash received and must not increase cash/card register totals.
- Cash/card split must reconcile with net received amount according to the current validation rules.
- Employee/doctor discount payroll deductions require explicit links to payroll adjustments; they should not be implicit side effects without audit.

## 2.7 Installment plans — current fields

An `InstallmentPlan` currently includes:
- plan number;
- patient file number/name;
- total amount and downpayment;
- installment count;
- first due date;
- status: active/completed/voided;
- balance-transferred flag;
- notes;
- nested installment items;
- creator and creation date.

Each `InstallmentItem` includes:
- installment index;
- due date;
- amount and paid amount;
- status: unpaid/paid/partial;
- optional paid date.

### Proposed relational structure
- `installment_plans`
- `installments` (one row per scheduled installment)
- `payment_receipts`
- `installment_payment_allocations` (receipt-to-installment relation)
- possibly `patient_credit_allocations` for prepayment/credit behavior

### Rules needing confirmation
- Is plan total the amount before or after downpayment?
- Is downpayment recorded as a normal receipt, and how is it allocated?
- Can a payment cover multiple installments, or can one installment receive multiple partial payments?
- Can a plan be voided after partial payments? What happens to collected money and remaining debt?
- What exactly does `balanceTransferred` mean, and when is it set?
- Can patient credit/prepayment be allocated to a future plan or treatment?
- How should late/overdue status be derived?
- Does a zero-discount receipt affect installment balances or only treatment settlement?

## 2.8 Patient balance — current semantics

Current `Patient.balance` comment states:
- positive = patient owes;
- negative = patient credit;
- zero = settled.

Current `installmentBalance` means the amount of debt assigned to installment plans and still outstanding.

Owner-confirmed decision D-004 is **hybrid**:
- authoritative financial postings/ledger;
- transactionally maintained summary balances for fast patient lookup;
- summary must be rebuildable and reconciled.

### Design constraint
The balance projection must distinguish at minimum:
- total patient receivable;
- installment receivable subset;
- unapplied patient credit/prepayment;
- insurer receivable, which is not the same as patient debt;
- amounts transferred to patient by a finalized insurance decision;
- write-offs/discounts and zero-receipt settlements.

The exact equation and posting rules must be approved after tracing all current financial mutations.

## 2.9 Doctor commission/payroll — current fields

Current model contains:
- doctor commission rate history with free/franchise/insurance rates;
- insurance basis: receipts or services;
- separate monthly/quarterly schedules for each category;
- doctor commission payments by period;
- doctor payroll payments with allocations to free/franchise/insurance buckets.

Current `Staff` also includes legacy single commission rate and nested payroll adjustments/payments/advances.

### Risks to resolve
- Which legacy fields remain authoritative and which are migration-only?
- How are commission bases computed and rounded?
- How are refunds, voided treatments, discounts, insurance rejections, and receipts posted to commission?
- How are payroll adjustments linked to source payments?
- Is an assistant's multiple-doctor shift pay based on `shiftUnits` exactly as current code specifies?

## 2.10 Financial invariants to extract from code before schema freeze

- Gross = tariff basis and whether it is service price or contract price.
- Insurance share + patient share = payable share, and exceptions.
- Discount order relative to insurance/franchise/cap.
- Net payable formula and full discount behavior.
- Referral cap consumption order and concurrency protection.
- Claim amount vs expected insurance amount vs accepted/rejected amount.
- Patient balance and installment balance formulas.
- Receipt number allocation and uniqueness.
- Cash/card reconciliation.
- Partial receipts and partial installment payment behavior.
- Plan voiding and balance-transfer behavior.
- Insurance manager decisions and patient debt transfer.
- Commission basis (service vs receipt), rates, period and rounding.
- Ledger posting and audit event requirements for every mutation.

**Next analysis step:** trace the actual calculation and mutation functions (not just TypeScript interfaces) and present the current equations/workflows to the owner. No final checklist items should be marked complete until those rules are confirmed.


## Host implementation status — contract and tariff administration (2026-11-28)

The current Host branch now implements initial contract terms versioning, optimistic-version contract edits, contract activation/deactivation, dedicated insurer-scoped tariff view, draft-only unused tariff-line edits and tariff-version deactivation. Term versions are append-only; historical treatments retain the tariff snapshots captured when they were created. A database trigger independently blocks tariff-line updates once a version is active or a treatment references the line.

This is not claim workflow completion. Claim creation/worklists, batch submission, evidence state, review decisions (including transfer-to-patient/discount/receivable), insurer receipt allocations and insurer receivable projection/ledger are still separate work. They must be implemented from the clinic's approved current workflow; they must not duplicate the existing insurer-settlement financial ledger.


### Host POC — date-valid contract checks

The PostgreSQL Host treatment path now requires a linked contract to be active on the service date for a contract-bound Mode D tariff. It locks the contract before insurer/version/line rows, and the same parent-first lock order is used by tariff version and referral creation. This closes the gap where a tariff version could remain marked active after its contract validity window ended.