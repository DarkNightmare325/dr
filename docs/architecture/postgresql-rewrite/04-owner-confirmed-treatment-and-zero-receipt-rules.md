# 04 — Owner-confirmed treatment and zero-receipt rules

Status: captured from owner clarification on 2026-11-26. These are business rules supplied by the product owner. Remaining technical details are explicitly marked unresolved.
Target architecture branch: `architecture/postgresql-relational-rewrite-20261126`
Source code audited: `feature/treatment-picker-per-user-permissions-currentbase-20261125` at `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`.

## 1. Separate three concepts

The future model must not conflate:
1. the real clinical service performed for the patient;
2. the service/code/name printed or submitted on the insurer claim;
3. the financial effect on the patient's account.

An insurer billing line can be different from the actual performed service. An insurance-only workflow can create an insurer claim without creating any patient debt.

## 2. Four owner-confirmed treatment entry modes

### Mode A — Free / non-insurance treatment
- Select the real service performed.
- Calculate the amount from the real service.
- No insurer share, franchise, referral cap, or insurance claim participates.
- Patient-side amount is handled as an ordinary non-insurance service (subject to any separately authorized discount rules).

### Mode B — Insured treatment; real service is also the insurer service
- Select the real performed service.
- The same service is represented in the patient treatment record and on the insurer document.
- Apply the relevant insurer tariff/base, referral franchise, insurer share, patient share, and referral-letter ceiling.
- Any insurer-share amount above the remaining referral cap is added to the amount payable by the patient, after the required confirmation.

### Mode C — Insured treatment; insurer uses a replacement service
- Select the real performed service and separately select the insurer-facing replacement service.
- The real service remains in the patient's clinical history with its own true name/description and actual amount.
- Only the replacement service code/name is shown as the insurer-facing claim line.
- The insurer claim line must retain a durable relationship to the real performed service so later audit/reporting can explain exactly which real service it represents.
- Calculate franchise, insurer share, patient share, tariff difference, and referral cap effect using the actual-service amount and the insurer-facing tariff/base according to the approved financial formula.
- Do not replace or erase the real service in the patient's record with the insurer-facing code.

### Mode D — Insurance-only registration (the “only register in insurance” option)
- The operator generally selects one real service and marks it insurance-only.
- The real performed service remains in the patient's clinical treatment history for the doctor and manager; it is not erased or converted into a claim-only record.
- Reception must not see this service anywhere in its treatment views, patient history, ordinary lists, or search results. Access must be denied at the trusted data/query boundary, not merely hidden in the UI.
- Calculate the contractual franchise using the insurer-facing base and the referral's franchise percentage.
- First calculate the insurer share after franchise: base minus franchise. Then apply the remaining referral-letter ceiling: the claim amount is the lesser of that net insurer share and the remaining cap. Example: a 10,000 Rial base with 10% franchise produces 9,000 Rial before the cap; if only 7,000 Rial remains under the referral ceiling, the insurer claim is 7,000 Rial.
- The franchise portion (1,000 Rial in the example) and any amount above the remaining referral ceiling (2,000 Rial in the example) are discarded for patient/accounting purposes: neither is patient debt, clinic income, a discount, a payment, patient credit, doctor commission, an insurer receivable, or an independent ledger posting. Neither may inflate or reduce any unrelated financial total. Calculation snapshots may be retained for audit, but they have no posting or balance effect.
- Patient responsibility is exactly zero in this mode. The franchise must not be stored or displayed as a positive patient share.
- A later insurer rejection must not transfer any rejected amount to patient debt.
- The rejected amount that was part of the valid capped claim remains an insurer receivable / unresolved insurer-side balance. Amounts excluded before claim creation because of the referral ceiling are not receivables.
- This is distinct from Modes B and C, where patient share and confirmed cap overflow may be payable by the patient.

## 3. Owner-confirmed zero receipt rule

A zero receipt records a discount only; it is not a cash or card collection.

Required invariants:
- received net amount = 0;
- cash amount = 0;
- card amount = 0;
- discount > 0;
- discount must be less than or equal to the patient's current positive debt at the moment the receipt is committed;
- the zero receipt cannot reduce the patient's balance below zero or create credit;
- the discount is an audited debt write-off, not actual cash/POS revenue.

The balance limit must be enforced in the trusted write transaction, not only in the renderer/form validation. In concurrent multi-client operation, the check must happen against the latest patient balance while locking/serializing the affected financial account.

## 4. Current-source comparison (not an implementation approval)

### Existing code that already aligns
- `addTreatment` creates a `performed` row and, for insurer-backed services, a linked `insurance_claim` child row.
- The child row overrides its service code/name with the insurer-facing code/name, while the parent retains the real performed service. This is a structural starting point for Modes C and D.
- The calculation derives franchise from the insurer base, and the claim's `expectedInsuranceAmount` is populated from `insuranceShare`; in the 10,000 / 10% example this is 9,000.
- `isInsuranceOnly` sets `netPayable` to zero; the patient-balance delta engine therefore does not add the treatment to patient debt.
- The backend treatment-list sanitizer and patient-history query both have an explicit `view_insurance_only_treatments` gate; manager access is separately allowed. This is a good starting point for keeping Mode D out of reception views, but every data-loading/export/print path still needs an end-to-end authorization audit.
- For insurance-only claims, both the UI workflow and claim merger force/restrict the rejection decision to `remain_receivable`; rejected amounts are not applied to patient debt.
- The front-end zero-receipt validator checks zero cash/card/net and restricts discount to `Math.max(patientBalance, 0)`.

### Gaps or mismatches found
1. **Mode D visibility needs end-to-end verification.** The owner has confirmed that the clinical treatment must remain visible to the doctor and manager but never to reception. Current backend sanitizer and patient-history query use `view_insurance_only_treatments`, but all alternate data-loading, export, print, reporting, and search paths must be audited before claiming this privacy rule is fully enforced.
2. **Mode D franchise is currently represented as a positive patient share.** `calculateInsuranceSettlement` calculates `patientShare = performedAmount - insuranceShare`; for 10,000 at 10% this is 1,000. The Mode D flag zeroes `netPayable`, so it avoids a balance increase, but the performed row still retains positive `patientShare` and `franchiseAmount`. That is not faithful to the owner's rule that the franchise portion has no patient/accounting effect. New design must represent Mode D with patient responsibility exactly zero and keep any retained franchise figure strictly as non-posting calculation/audit metadata. Verify that commission, reports, exports and summaries exclude it.
3. **Zero-receipt balance limit is not independently enforced in the Electron backend path inspected.** `validatePaymentAmounts` in the renderer checks discount <= current positive balance. However, the backend `mergePayments` validates receipt arithmetic and zero-receipt structure, and `mergePatientUpdates` verifies that the balance delta matches the accepted financial event; the inspected code does not independently reject the zero-receipt discount when it exceeds the persisted positive debt. The PostgreSQL implementation must enforce this inside the transaction using the locked current patient balance.
4. **Tariff-base upper bound:** current calculation and referral-cap backend validator reject an insurer tariff base greater than the actual performed-service amount. Confirm whether business rules always require insurer-base <= actual gross, or whether a replacement tariff is ever allowed to exceed actual service price.
5. **Referral cap interaction with Mode D remains open.** Current backend rejects a Mode D entry when its pre-cap insurer share exceeds the remaining referral ceiling, rather than transferring the excess to the patient. Owner confirmation is still needed on whether the referral ceiling reduces the insurer claim in Mode D and, if so, whether the excess is simply not claimable or follows another insurer-side process.
6. **Mode distinction should become an explicit domain discriminator.** Current implementation spreads the semantics over `insurerId`, `insuranceClaimBaseAmount`, `serviceRole`, and `isInsuranceOnly`. In the new design, treatment-entry mode and insurer-facing claim line should be explicit, validated states; do not infer the workflow from a loose combination of nullable columns/flags.

## 5. Financial formula currently found in source (for reference only)

Let:
- G = actual performed-service amount;
- B = insurer-facing tariff / claim base amount;
- F = franchise percentage;
- C = referral-letter cap;
- U = insurer share already consumed under that referral.

### Current shared calculation in the source
- franchise = rounded (B × F);
- insurer share before cap = B - franchise;
- insurer share after cap = min(B - franchise, max(0, C - U));
- patient share = G - insurer share after cap;
- normal patient payable = patient share - authorized discount.

### Current Mode D mismatch
The source still calculates and persists the positive `patientShare` remainder, while setting `netPayable` to zero. This prevents debt creation but does not satisfy the owner's new rule because the franchise remainder still exists as a positive patient-share value in the treatment record.

### Owner-confirmed Mode D target
- Calculate franchise = rounded (B × F).
- Insurer claim = min(B - franchise, max(0, C - U)).
- Patient responsibility = exactly zero; do not represent the franchise as `patientShare`.
- The franchise and any amount over the remaining referral ceiling are not accounting/ledger transactions and must not affect patient balances, insurer receivables, clinic income, discounts, payments, credit, commissions, or financial totals.
- Example: B = 10,000 Rial and F = 10% gives 9,000 Rial before the referral ceiling. If 7,000 Rial remains under the cap, the final claim is 7,000 Rial; the 1,000 Rial franchise and 2,000 Rial cap excess are both discarded without patient or accounting effect.

The current source validation assumes 0 < B ≤ G for an insurance-backed service. Whether that upper bound is a permanent business rule remains open. Mode D referral-ceiling behavior is confirmed; the current implementation must be changed to match the approved capped-claim rule.

## 6. Decisions still to be confirmed after the remaining source audit

- Can an insurer-facing replacement tariff/base ever exceed the actual performed-service amount?
- None: Mode D referral-cap behavior is confirmed; excess above the remaining cap is not claimable and has no patient or accounting effect.
- When a referral cap is exceeded in Modes B/C, is the whole overrun always added to patient responsibility, or should the manager have an option to discount/absorb some of it? Current behavior only supports patient transfer after confirmation.
- Mode D insurer rejection is never transferred to the patient; this rule is confirmed.
