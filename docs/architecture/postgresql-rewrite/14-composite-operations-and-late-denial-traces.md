# 14 — Concrete Composite-Operation and Late-Denial Traces

## Scope and audited revision

Source branch: feature/treatment-picker-per-user-permissions-currentbase-20261125  
Source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50

This report records concrete Context/page paths where one user action spans multiple checks or database records. It is analysis only; no code or clinic data changed.

## 1. Payment edit/delete from the patient record can pass the visible control but fail in Context

In PatientsPage, the patient-record controls are calculated from the patient's record context and edit_payments/delete_payments. They do not additionally check access_payments_page before showing payment edit/delete actions.

The shared Context methods updatePayment and deletePayment independently require both:
- access_payments_page; and
- edit_payments or delete_payments respectively.

Therefore, a user can have access to the patient module, open the patient record, hold edit_payments/delete_payments, and see the payment operation in that context, but the shared operation rejects it because the user does not also have permission to enter the separate Payments page.

The operation itself is an edit/delete of a payment attached to the open patient record. The extra requirement to access the separate module is not explained by the actual patient-record workflow. The new command should authorize the operation by its own business permission plus the patient data scope, not by requiring unrelated page navigation permission.

## 2. Payment creation has optional discount sub-operations

The current addPayment command requires create_payments (or the special installment-payment path). A positive discount additionally requires manage_discounts, except the full-discount zero-receipt path, which requires create_zero_discount_receipts. A zero receipt records a discount and does not represent actual money received.

The current code treats discount authority as a second permission nested inside receipt creation. For the new system, one visible “register receipt with discount” action must not require a hidden AND of receipt-create and discount grants. Define a distinct command/permission for discounted receipt creation if the owner wants that restriction. Ordinary receipt creation remains its own command; full-discount zero receipt remains its own command because it records a discount rather than cash/card money. Each command is preflighted once before writing.

## 3. Treatment creation with discount and insurance-claim side effects

The current treatment-registration command requires create_treatments. If a discount is requested, the Context also requires manage_discounts; that hidden second grant can reject the single submitted form. In the new catalogue, ordinary treatment registration and treatment registration with discount should be separate commands/permission IDs if discount approval is to be restricted. If a linked insurer-facing claim child is created, that is an internal side effect of the treatment command, not another user command.

The future design should treat this as one atomic treatment-registration command:
- authorize the exact treatment-registration command (ordinary or with-discount);
- verify all service, patient, doctor, referral, tariff, expiry, and insurance calculations;
- create the performed clinical row and any linked insurer-facing claim row;
- update patient balance projection when applicable;
- append audit event;
- commit everything together.

No partial state may remain if the claim child, balance projection, or audit event fails. If the UI lets a user choose a discount but their account lacks discount authority, it should communicate that before the user submits the form.

## 4. Insurance review can combine two separate business actions in one form

The Context method updateClaimReview supports both:
- changing the claim's accepted/rejected amounts and decision; and
- optionally recording a real insurer receipt in the same call.

It checks approve_insurance when the review/decision changes. If the user also enters a positive receipt, it separately checks receive_insurance_payments. The same operation then may:
- update claim review and status;
- change patient balance if rejected amounts are transferred to the patient;
- append an insurance receipt;
- update received totals;
- append one or more audit events.

As currently implemented, a single updateClaimReview call can unexpectedly need two permissions. In the new design, the preferred UI separates claim review from receipt recording into two commands with independent permissions and commit results. If the owner wants one indivisible “review and receive” button, define a separate composite command with its own unique permission ID; do not make the user request two grants for that one button. All records within whichever command is chosen still commit atomically.

The permission design should make the two business actions clear. Recommended UX:
- claim decision/review is a separate action requiring claim-review authority;
- insurer receipt is a separate action requiring insurer-receipt authority;
- when the product deliberately offers a combined “review and receive” workflow, the Host exposes a named composite command that checks both grants before writing and commits both effects atomically.

This avoids a form where a user can prepare a decision, then discover only at the end that the optional receipt part requires another grant.

## 5. Installment payment is a composite ledger command

The current payInstallment method:
1. checks the limited installment payment permission and selected-patient scope;
2. validates active plan, installment balance, amount, and payment channel;
3. calls addPayment through a special linked-installment receipt path;
4. updates the installment's paid amount/status and plan status;
5. updates the patient's installment balance;
6. records audit and returns the receipt.

The receipt and installment update are inseparable: storage validation rejects a changed installment without the matching payment receipt, and rejects a receipt without the matching installment delta. This is a good business invariant. In the new Host, “record installment payment” must be one command, one permission contract, and one transaction across payment receipt, installment plan, patient balance projection, and audit. A separate generic create-payment grant should not be demanded for an internal receipt which is inseparable from that installment command.

## 6. Creating an installment plan with down payment is one composite workflow

The current createInstallmentPlanWithDownpayment operation checks installment-management capability, validates plan and down-payment amounts, and then creates:
- the installment plan;
- optional down-payment receipt;
- patient ordinary-balance transfer;
- patient installment-balance projection;
- audit event.

The Context has a specific rule that allows a valid down-payment even when the down-payment exceeds the patient's current ordinary debt; it is constrained by the plan total rather than blocked by the existing patient balance. This aligns with the owner's instruction that a clinic may receive payment before work is performed.

The new Host command should preflight its installment-plan creation contract once, and commit all associated changes atomically. Do not require a generic create-payments permission merely because the plan workflow creates its inseparable down-payment receipt internally. If down-payment is instead offered as an independent receipt command, its permission must be explicitly defined as such.

## 7. Appointment status and deletion are separate actions, but the current editor blurs them

The current Context updateAppointment requires edit_appointments for editable appointment fields and status transitions other than the separate cancellation operation. cancelAppointment requires cancel_appointments plus a reason. deleteAppointment requires delete_appointments and performs a soft deletion (isDeleted=true), preserving history.

The current permission registry also contains approve_appointments, and collection-level authorization includes it as a write candidate. However, in the audited Context path, the general update method uses edit_appointments and the cancellation method uses cancel_appointments; a separate, explicit appointment-approval command was not identified in the inspected page/Context workflow.

The new catalogue should include approve only if the owner-approved appointment workflow contains a distinct approval state/action. Do not keep an approval permission just because an old permission tree or generic collection rule mentions it. Similarly, distinguish cancel (business status change with reason) from archive/remove-from-active-list (soft deletion) in labels and tests.

## 8. Operational principles derived from these traces

1. Permissions belong to named business commands, not generic pages or database collections.
2. Each visible business command has one unique permission ID. If optional inputs change the authority level, expose a clearly named distinct command/permission or a separate action; do not attach an undocumented second grant to the original button.
3. Internal records created to support a command (ledger lines, linked insurance claim rows, balance projections, audit) do not each require unrelated user grants.
4. A compound form should either call one authorized atomic composite command or present separate explicit actions with separate commit boundaries.
5. The client should never show final success based only on local React state; it waits for the Host's post-commit result.
6. A business-rule failure (e.g. closed workday, expired referral, invalid amount, an already-paid installment) is not a permission failure and must use a different typed result.
7. Resource scope (for example, selected patient versus clinic-wide data) is checked in addition to the action permission, not confused with an unrelated page-entry permission.

## Explicit non-scope

No implementation, permission grant, user account, database, or clinic data was changed.
