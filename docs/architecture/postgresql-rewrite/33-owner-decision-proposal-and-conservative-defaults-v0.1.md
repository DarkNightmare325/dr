# 33 — Owner Decision Proposal and Conservative Defaults v0.1

## Status

This document turns the unresolved items in document 25 into a short decision proposal. It separates:

- owner-confirmed behavior that must not be reopened;
- recommended defaults that can be used for the first release unless the owner rejects them;
- choices that genuinely need owner confirmation because they change clinic workflow, data access or recovery obligations;
- technical choices that engineering should settle through a proof of concept rather than asking the owner to choose technologies.

No source code, schema, installer, account, permission grant or clinic data has been changed.

## 1. Confirmed requirements — not open for reconsideration

The following are fixed:

1. PostgreSQL is the target database, with a fully relational business model. The old whole-record JSON storage is not to be retained as the main model or recreated as JSONB.
2. One clinic database belongs to one installation. The database and business writes are owned by one Host service; desktop clients do not connect directly to PostgreSQL.
3. Each meaningful user command has exactly one canonical permission. No hidden page/parent/collection grant or second late permission check.
4. A command's business writes, ledger events, projections, counters, audit and idempotency outcome commit together or roll back together. The UI reports success only after Host commit.
5. Role is a starting preset/label. The Manager can customize assignable command grants per non-Manager account independently of its role label. Applying a new role preset is explicit and previewed.
6. At least one active Manager always remains. An ordinary permission grant cannot create Manager authority.
7. Patient national ID is ordinary patient profile data; there is no special patient-NID permission or redaction. Format and uniqueness remain.
8. Reception must never receive Mode D treatment data through any list, search, count, report, print, document, export or API projection, even if a bad ordinary grant is present.
9. Reception cannot set/change the hidden-from-Reception marker. This is distinct from whether Reception may create a Mode D treatment.
10. Fresh install, upgrade, migration and restore must not seed insurers, contracts, tariff versions or tariff lines. Every clinic creates/imports its own catalogue.
11. An insurer tariff version is a group of tariff lines. One version-level deactivate action makes all its lines unavailable for new treatment selection while preserving all historic snapshots.
12. Jalali business-date semantics, integer Rial amounts, UUID durable IDs, independent transactional human numbers, and immutable-ledger-authoritative balances remain controlling requirements.
13. Ordinary patient overpayment is allowed and becomes patient credit/prepayment. A zero receipt is discount-only and cannot create credit.
14. A Mode D treatment has no patient-side charge from franchise/cap excess; its insurance-side claim/receivable is separate.
15. Daily backup and seven-day local retention remain the baseline. A successful restore must not erase live data before full validation and reversible cutover.

## 2. Recommended role and workflow defaults

These defaults are intentionally conservative. They do not change D-016: any assignable command can still be granted to an individual by the Manager after reviewing its effect.

### 2.1 Reception

| Capability | Proposed initial default | Boundary |
|---|---|---|
| Patient directory/profile | Search, view, create and edit | Patient national ID is included as ordinary profile data. |
| Referrals | View/create | Editing saved insurer, expiry, franchise or cap terms remains off until explicitly granted. |
| Appointments | View/create/edit/cancel/archive/link | Terminal historical appointments cannot be linked by default. |
| Ordinary treatment | Create | No hidden-marker change, financial edit or clinical-history edit. |
| Mode D creation | Off by default | This is separate from ordinary treatment creation and must be explicitly assigned if the owner authorizes it. |
| Patient balance and full receipt history | Off by default | A treatment form may receive only the minimal scoped support data it needs. |
| Ordinary/discount/zero receipt creation | Off by default | These are separate permissions; do not expose a broad “financial access” switch. |
| Installment payment recording | Off by default; may be assigned separately | When explicitly granted, return only the selected due item's amount and the minimum confirmation needed to record payment. Do not reveal all plan details, future schedule, paid history or general installment register. |
| Installment plan creation/edit/void | Off by default | Separate from the ability to record a payment against an existing due item. |
| Insurance claim decision/insurer receipt | Off | Claim review and actual insurer cash receipt belong to separately authorized workflows. |
| Hidden-from-Reception marker | Never assign | Reception is prohibited from changing it regardless of role label. |

This preserves the user's previously described reception workflow without granting broad accounting access merely because Reception creates patient or treatment records.

### 2.2 Doctor

- Default resource scope: patients and appointments assigned to the doctor, with the Manager able to grant broader explicit scope where required.
- Allow clinical treatment creation, clinical treatment history, dental chart view/edit and medical history view.
- Keep Mode D creation off in the initial Doctor preset until the owner confirms it. Doctors are allowed to view Mode D clinical rows; creation is a separate command and must not be inferred from that viewing right.
- Do not grant insurer receipt/reconciliation or clinic-wide accounting permissions by implication.
- Own commission summary may be a separate view limited to that doctor's own records; no access to other doctors' payroll.
- Appointment write access and medical-history edit remain off until separately approved.

### 2.3 Assistant

- Default scope follows one or more assigned doctors and is inspectable by the Manager.
- Start with read-only patient/clinical access and schedule visibility.
- Mode D visibility, dental-chart editing, clinical-note editing, attendance changes and own-payroll visibility remain off until explicitly approved.
- Reception's Mode D prohibition must not automatically be copied to Assistant; however, no Assistant Mode D access is granted by default.

### 2.4 Insurance manager

- Allow insurer/contract/tariff directory and referral workflow commands required for insurance administration.
- Allow claim worklist view, evidence update and batch submission.
- Keep claim review/accepted-rejected decision, actual insurer receipt and reconciliation as separate permissions. They remain off in the initial preset unless the owner assigns them.
- Do not infer full patient medical-history access from the minimum patient/claim projection required for insurance work.

### 2.5 Accountant

- Start with clinic-wide accounting, expenses, insurance receivable, payroll and approved report views/exports as explicit scoped read permissions.
- Do not grant patient clinical/profile access merely because a report contains financial values.
- Keep receipt, installment, insurer receipt, payroll payment, compensation-setting and commission-setting write commands off by default. Manager may assign each separately.
- A print/export command can return the rows in its own declared scope; it does not require a hidden screen-view grant.

### 2.6 Manager, technical administrator and software support

- Manager remains the only ordinary clinic role with full business and account-security administration.
- Technical administrator starts with feature lock/unlock only; Manager can add other assignable commands per D-016.
- Software support has no permanent patient/business permission. Any support session is a separate, time-limited, audited challenge approved by the clinic.
- Fixed security/recovery/device/Manager-management actions are enforced centrally, not granted by ordinary permission checkboxes.

## 3. Remaining permission and scope choices

### R-07 — Per-account resource scopes

**Recommendation: approve independent, inspectable scopes.**

The Manager should be able to set the scope of each account separately from its action grants. Examples:

- doctor: assigned patients/doctors, selected clinic-wide access where explicitly required;
- assistant: one or more assigned doctors;
- insurance manager: selected insurer(s) or all insurers;
- payroll: own employee record or clinic-wide payroll;
- receptionist: selected patient/workflow projections, not general clinical/finance history.

The effective rule is the intersection of a valid action grant and the resource scope. A grant never overrides scope. The role template proposes a starting scope only; it does not create hidden runtime role rules.

Implementation must use resource-specific foreign-key relations (for example, user-to-doctor, user-to-insurer and user-to-patient scope rows), not a generic resource UUID with no FK. If the Manager does not need this level of flexibility at first release, offer a few named, editable scope presets using the same transparent data model.

### R-08 — More than one Manager

**Recommendation: allow more than one independently authenticated Manager.**

Require strong re-authentication for Manager-account creation, removal and high-risk recovery. Every Manager-management event is audited. The Host serializes these operations against a security guard row so two simultaneous changes cannot leave the clinic with zero active Managers. An ordinary account must never be able to grant itself Manager authority.

### A-02 — Concurrent sessions

**Recommendation: allow the same user to have active sessions on multiple enrolled devices.**

Each session is separately bound to a device. The Manager can see/revoke a device and its sessions without disabling unrelated devices. Audit entries record both actor and device. Rate limits and suspicious-login checks are enforced centrally by Host. A clinic may still choose to enforce a stricter one-device policy for selected accounts.

## 4. Recommended financial and clinical workflow defaults

### W-01 — Employee discount and payroll deduction

Keep the discount fact on the receipt separate from the later payroll decision:

1. Record the employee-linked discount on the receipt.
2. Store whether it is eligible/flagged for salary deduction only as an explicit, auditable decision.
3. Do not post a salary deduction merely because the receipt was created or a flag was selected.
4. A later authorized payroll action creates exactly one payroll adjustment linked to that discount.
5. A reversal/correction must compensate the original adjustment; it must not silently create a second deduction.

Keep the separate employee-discount decision command until the owner approves combining it into receipt creation. This preserves the one-command/one-permission rule and prevents duplicate payroll posting.

### W-02 — Claim review versus insurer receipt

**Recommendation: two independent commands and commits.**

- Claim review saves accepted/rejected amounts and the responsibility decision.
- Insurer receipt records actual money received and allocates it against outstanding insurer receivable.

Accepted amount is not proof of cash receipt. If the UI later presents both on one screen, the buttons and success outcomes remain separate. Only a deliberate owner-approved indivisible composite may combine them under one newly named permission.

### W-03 — Linking a patient to an old appointment

**Recommendation: allow linking only for active/non-terminal appointments.**

Done, Cancelled and Archived appointments are historical records. Linking them can change historical search/results and should require a separately designed correction workflow if the clinic later needs it. Normal prospect linking preserves the appointment UUID, creation time, creator, original contact snapshot and schedule.

### W-04 — Treatment correction

Do not expose destructive treatment deletion or a generic archive/reverse permission. Preserve the original clinical event, financial snapshot, claim, referral-cap consumption and commission evidence. Before any treatment correction feature is implemented, design a separate append-only correction/compensation workflow covering:

- clinical correction versus financial correction;
- submitted or accepted insurer claims;
- patient debt/credit and insurer receivable;
- referral cap consumption and refunds;
- doctor commission already accrued or paid;
- audit/print/report history.

Until that policy is approved, block destructive correction of history-bearing treatment rows.

### W-05 — Doctor commission

**Recommended separation of three dates/ideas:**

- Effective rate: select the effective-dated commission terms applicable on the Jalali service/treatment date. A later rate change must not silently rewrite an earlier treatment's rate snapshot.
- Accrual basis: free/franchise commission can accrue from completed eligible treatment; insurance commission should become payable only from actual insurer cash received, not merely from an uncollected or rejected claim. This avoids paying against an amount the clinic did not receive.
- Payout cadence: keep monthly/quarterly settlement as a separate Manager-configurable schedule by commission bucket. The currently described expectation (free/franchise monthly and insurance quarterly) can be the initial preset, but not a hard-coded rule.

The owner must still approve the exact rate/basis treatment for partial insurer receipts, late receipts, claim rejection/revision, backdated treatment, period closure and already-paid corrections. Preserve the current legacy single-rate commission history separately until reconciliation proves it can be mapped to the newer bucket model without double counting.

### W-06 — Installments, downpayment and prepayment

**Recommended initial policy:**

- A new installment plan is created against an existing positive patient debt; do not create an installment liability where no treatment/debt exists.
- A downpayment is an ordinary receipt allocated against that plan/debt in the same transaction.
- A patient may pay more than the current debt; the excess remains general patient credit/prepayment and is not silently converted into an installment plan or future treatment.
- Applying existing credit to a new treatment/plan is an explicit allocation when that obligation exists.
- Keep multiple active plan behavior and early/voluntary installment scheduling as owner-confirmation items if the UI needs them.

This keeps the patient’s money as credit until an actual obligation exists and prevents the same amount being counted once as credit and again as installment debt.

### W-07 — Initial inventory

Create the inventory item and its opening stock movement in the same transaction, under the single item-create permission. Quantity is then derived from opening/inbound/outbound history; it is not a directly editable number.

### W-08 — Staff profile with optional login

Keep staff creation and login-account creation as separate Manager-controlled commands by default. The staff record may remain valid without a login. If the owner insists on one button, model a named atomic composite and validate both parts before any insert; never leave a partially created staff profile after login creation fails.

## 5. Host, network, backup and licensing defaults

### A-01 — Host PC

**Recommendation: reuse an existing suitable clinic PC for the first installation rather than requiring new server hardware**, provided it meets the Host acceptance requirements:

- Windows 11 supported build, SSD and sufficient free disk space;
- reliable wired Ethernet to the clinic LAN;
- UPS or equivalent protection against sudden power loss;
- remains powered on whenever other clinic PCs need access;
- restricted Windows login/service/data directories and routine OS updates.

A dedicated Host PC is a reliability upgrade, not a prerequisite for the architecture. If the Host is off, remote clients cannot write or read live data. The Host PC's own UI continues through loopback when local services are healthy.

### A-03 — Host outage

Keep the v1 rule: no writable offline replica, no local SQLite fallback and no automatic write queue. Clients show Host unavailable and keep unsaved form input only in safe transient UI memory. Do not silently display stale cached clinical or financial data as if it were live.

### A-04 — Backup and recovery

**Recommendation: retain seven daily encrypted local backups and require a second encrypted copy on a physically separate device.**

- The second copy may be an external drive rotated by the clinic; an off-site copy is safer against theft, fire and ransomware.
- Daily backup includes PostgreSQL data, attachments, clinic identity, schema/permission/calendar versions and key-recovery manifest.
- Verify hash and decryptability before reporting success.
- Restore is Manager-approved plus independent recovery/device proof, using isolated staging and reversible cutover.

Proposed first-release service objectives for owner review:
- Recovery Point Objective (RPO): no more than 24 hours of lost writes with the daily schedule. If less loss is required, add a separately tested WAL/incremental recovery design rather than pretending a daily dump meets it.
- Recovery Time Objective (RTO): restore and verify service within four hours on a prepared replacement Host. This is a target to prove in rehearsal, not a guarantee.

Do not keep all seven backup copies on the same physical disk and describe them as disaster recovery.

### Licensing

Recommended v1 model: one paid clinic license bound to stable clinic identity and one Host entitlement, with a configurable number of enrolled client-device slots. Host replacement must be a controlled transfer that preserves clinic identity; do not bind the database recovery key solely to the old hardware fingerprint. Final device/user limits and commercial tiers remain a product decision.

## 6. Technical decisions engineering should settle

These do not need owner preference unless the proof of concept exposes a business trade-off.

### Host runtime and Windows service

The source is TypeScript/JavaScript, so first prove a separate bundled Node Host service before introducing a second business-rule stack in .NET.

As checked on 2026-11-27, Node.js 26 is Active LTS; Node.js 24 is Maintenance LTS; Node.js 27 is Alpha and should not be used for production. Pin a supported patch version in the signed Host package and update through controlled security releases. The Node release schedule is published at https://github.com/nodejs/Release.

WinSW is a candidate service supervisor, not an automatic decision. Its official project currently describes stable 2.x releases and 3.x pre-releases; do not package an unreviewed 3.x pre-release for clinic production. Test a pinned stable build for service recovery, shutdown, log rotation, ACLs, upgrade and uninstall before adoption. References: https://github.com/winsw/winsw and https://winsw.github.io/v2/.

For PostgreSQL on Windows, use the supported official/EDB Windows distribution or a deliberately tested bundled distribution. The PostgreSQL Windows download page lists supported versions and provides graphical/silent installer modes; it identifies the zip binary archive as intended for advanced application bundling. Test the chosen major version on clean Windows 11 rather than treating Windows Server test coverage as proof for clinic desktops. Reference: https://www.postgresql.org/download/windows/.

### PostgreSQL and Host process boundary

- PostgreSQL listens only on Host loopback.
- Only the DR Host service has runtime credentials and a database pool.
- LAN clients use the versioned HTTPS Host API with enrolled device identity.
- The Host PC desktop uses the same API over loopback; no local bypass.
- Use a separate migration identity for DDL and upgrades.
- Start with one Host/one writer. No multi-primary replication or client writable replicas in v1.

### Device security and API

- Manager-approved one-time enrollment challenge, locally generated per-device key, device certificate/fingerprint record and independent user login.
- Prefer mutual TLS per enrolled device, with an explicit certificate renewal/rotation process.
- Discovery only locates a candidate Host; certificate trust and device enrollment authenticate it.
- Host authorizes every command using current DB grants and scope, never a stale permission array from the client.

## 7. Contract end-date default to preserve in the tariff/insurance work

The recent owner request about the contract end date should be represented independently from the one-month warning:

- When the Manager enters a new contract effective-from Jalali date, prefill expiry as that date plus one Jalali calendar month.
- If the existing workflow has no separate effective-from field, use the contract issue/registration Jalali date as the explicit fallback; never use the system created-at UTC timestamp.
- Use the exact day-preserving/clamp rule in document 36, never 30 days.
- Treat this as a form default; let the Manager adjust it before saving if the signed contract has a different actual end date.
- Separately retain the confirmed alert one Jalali calendar month before the saved contract end date.

The exact boundary rule for adding/subtracting one month is specified as an engineering recommendation in document 36; approve it alongside the calendar validator and supported year range before DDL. If the owner intended an immutable fixed one-month contract rather than a prefilled default, that is the only part of this requirement that still needs clarification.

## 8. Compact owner confirmation set

The engineering recommendation is to proceed with the defaults above. Only these choices materially affect policy or release operation:

1. Approve independent per-account resource scopes (R-07), separate from grants?
2. Allow multiple Manager accounts, while enforcing the minimum-one-active-Manager rule?
3. Approve the Reception scope as written, especially limited installment-payment entry without installment-history access?
4. Approve multiple simultaneous sessions for one account on separately enrolled devices?
5. Require a second encrypted backup on a separate physical device, in addition to seven local daily copies?
6. Accept the proposed RPO (≤24 hours) and RTO target (≤4 hours), subject to successful restore rehearsal?
7. Confirm whether new contract expiry is an editable one-Jalali-month default from effective-from/issue date or an enforced fixed one-month term?

All other technical work should proceed using the recommendations unless a test or source trace demonstrates an inconsistency.

## 9. Next engineering sequence

1. Update documents 28, 29 and 32 with the approved contract-date default, exact Jalali arithmetic and final typed relationships.
2. Produce executable PostgreSQL DDL in a disposable development database only; verify domains, constraints, indexes and migration ordering.
3. Create the source-to-target migration field map for every SQLite v26 field and nested path, with explicit issue handling.
4. Create permission/grant migration mapping and role preset data from the approved catalogue.
5. Build disposable PostgreSQL test fixtures and the Host service spike; do not connect to the clinic's live SQLite database.
6. Implement failure injection and concurrency tests from document 31 before implementing broad UI integration.
7. Produce the final sale-readiness/implementation checklist with dependencies, rollback, Windows installer, multi-PC, backup/restore and performance acceptance.
8. Obtain explicit approval for production implementation and a separate approval for any live clinic-data cutover.

## 10. Non-implementation boundary

This proposal records recommendations and open decisions only. No application code, tests, PostgreSQL database, migration, installer, firewall rule, account, permission grant or clinic data has been changed.
