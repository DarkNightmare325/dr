# 05 — Tariff versioning, insurance catalogue, and treatment pricing audit

Status: source analysis only; no application code changed.
Source branch audited: `feature/treatment-picker-per-user-permissions-currentbase-20261125`
Source commit audited: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`
Architecture branch: `architecture/postgresql-relational-rewrite-20261126`

## 1. Executive findings

The current system has a useful foundation for tariff history: each tariff row has an identifier and version label, treatment records snapshot the selected performed tariff ID and version, and the trusted Electron write path prevents changing or physically deleting a tariff already used by a treatment.

However, tariff versioning is not yet a complete effective-dated system:

1. `validFromJalali` is stored and validated, but treatment tariff pickers do not use it. They include every active tariff, even when its start date is in the future or an older version is still active.
2. The tariff editor does not let the operator enter or schedule the effective date. A newly created version silently receives today's Jalali date; editing preserves the existing date.
3. There is no `validTo` or explicit supersession relation. The active flag is currently the main switch used by the picker.
4. A treatment stores the exact performed tariff ID, but not the exact ID of a separately selected insurer-facing replacement tariff. Only its code, name, version and base amount are snapshotted.
5. The source repository contains built-in insurer placeholders and a 150-row Iran 1405-V1 tariff data constant, but the owner has explicitly ruled out pre-defined insurers and tariffs. These must not be seeded into fresh installations, reinserted by migrations/upgrades, or silently loaded from application code. Any catalogue import must be an explicit manager action using a validated package.
6. The old D2950 zero-price entry is part of that legacy built-in catalogue, not a default to preserve in the new product. If a clinic later imports such a row, it still needs explicit alias/equivalence rules because the current positive-price treatment flow cannot bill it as an ordinary service.
7. The insurer-level `InsuranceCompany.capAmount` is displayed as a clinic-wide insurer cap, but the treatment calculation inspected uses the patient referral letter's `insuranceCapAmount`. The insurer-level value is not included in the treatment pricing formula.
8. The current Mode D test suite explicitly expects a positive patient share even when net payable is zero. That test must be rewritten to match the owner-confirmed rule: patient responsibility zero, franchise and referral-cap excess non-posting, only the capped net insurer share becomes the claim.
9. The owner confirmed that the insurer-facing tariff/base amount cannot exceed the actual performed-service price; the existing `B <= G` guard is a valid business rule and must remain enforced in the trusted host/domain layer.

These are architecture requirements and implementation findings, not changes made to the current application.

## 2. Existing tariff data model

### Tariff row

`TariffItem` currently stores:
- tariff ID;
- optional insurer ID and `tariffType` (`free` or `insurance`);
- service code and service name;
- free price and insurer contract/base price;
- legacy/static `insuranceShare` and `patientShare` fields;
- a manually entered text `version`;
- `validFromJalali`;
- `isActive`.

It does not store an end-of-validity date, a tariff-book/contract revision identity, an approval state or an insurer-facing replacement tariff relationship to a treatment.

New tariff rows entered through the current UI set `insuranceShare = 0` and `patientShare = 0`; the actual insurance/patient allocation is calculated at treatment time from the patient's referral franchise. Older rows with a full static split are still accepted for compatibility. These static fields should be treated as legacy data, not as the authoritative calculation input for new treatments.

### Insurer row

`InsuranceCompany` stores one current contract number, one validity date, an optional `capAmount`, and active status. It does not keep a history of contract changes or contract-specific tariff-book references.

### Treatment snapshot

A treatment row stores:
- `performedTariffId` for the actual performed tariff;
- `tariffVersion` for the selected performed version;
- the actual service code/name and gross amount;
- insurer base amount, insurer-facing service code/name, and insurer tariff version as separate fields.

The claim-facing tariff does not have its own `insuranceClaimTariffId`. Thus the claim can retain what was submitted, but it cannot directly join back to the precise tariff row used when a replacement service was selected.

## 3. How tariffs are currently created and revised

### Creating a version

The Insurance page asks for tariff type, insurer, service code, service name, version text, free price and (for insurance tariffs) contract price. It does not expose the effective-from date.

On save:
- a missing service code is generated from the service name;
- a new version gets `validFromJalali = current Jalali date`;
- an edited version keeps its existing effective date;
- a new tariff is active only when the user has the relevant approval permission; otherwise it is created inactive;
- new insurance tariffs normally have zero static share fields.

The data layer and Electron backend both validate the Jalali effective date, tariff amounts, insurer reference and uniqueness of insurer/type + service code + version.

### Editing a version already used in a treatment

This protection is a sound part of the current design:
- the UI checks whether a tariff has been used by a treatment;
- the trusted Electron path independently checks the stored treatment history;
- if used, historical fields (insurer/type, code, name, prices, split, version and effective date) cannot be changed;
- physical deletion of tariff rows is rejected; a tariff should be deactivated instead.

A treatment's previously stored price and tariff-version snapshot are therefore not silently recalculated just because someone changes the current tariff catalogue. Keep this protection in the PostgreSQL rewrite, but move it into explicit database/domain rules and audit history.

### Activating and deactivating versions

The active flag is allowed to change even after the version has been used. Deactivation removes the row from the ordinary picker but keeps history. Re-activation is also possible with the appropriate approval permission.

The active flag currently does more than a publication status: it is the main control for whether the version can be picked today. This becomes unsafe when versions have scheduled start dates or overlapping validity periods.

## 4. How treatment registration selects tariffs

The performed-service list is filtered by:
- `isActive !== false`;
- free tariffs, plus insurance tariffs belonging to the selected insurer.

The insurer-facing replacement list is filtered by:
- active status;
- the selected insurer.

Neither list checks `validFromJalali` against the treatment date. The search picker searches service name, code and version; it does not evaluate effective dates.

This produces two risks:
- a future tariff version can be selected before its effective date if it is marked active;
- an older and newer version for the same insurer/service can both be selected if both remain active.

The current UI also does not enforce exactly one valid tariff version per service on the date of treatment. The version string is displayed, but the date interval is not.

## 5. Actual service versus insurer-facing service

The treatment form has two separate selectors:
- the actual performed service;
- an optional insurer-equivalent/replacement service.

When the replacement is selected, the actual service remains on the performed treatment row. The claim child row is created with the insurer-facing code/name, and a relationship to the parent performed treatment is kept. This is a useful structural base for the owner's Mode C rule.

Current snapshot limits:
- performed tariff: stores `performedTariffId`;
- insurer tariff: stores service code, service name, version and base amount, but no exact tariff row ID.

The PostgreSQL target should store both exact references where available:
- `performed_tariff_version_id`;
- `insurance_claim_tariff_version_id`.

It should also snapshot the actual submitted code/name/base amount and financial calculation inputs on the claim line. These snapshots are required even with foreign keys because tariff catalogue rows may later be deactivated, superseded, or imported.

## 6. Built-in tariff catalogue and fresh-install initialization

The source defines `INITIAL_TARIFFS` as a 150-row Iran 1405-V1 catalogue and `INITIAL_INSURERS` as several insurer placeholders. The old source tests validate the static tariff constant, but the product owner has now explicitly rejected this approach.

**Owner decision (D-008):** the rewritten product must not ship with any pre-defined insurer or tariff records. Fresh installations begin with empty insurer and tariff catalogues. The manager creates insurers/contracts and tariff versions manually or explicitly imports a validated, approved base-data package.

This rule applies to:
- application source and compiled bundles;
- first-run/default data initialization;
- PostgreSQL schema migrations and seed scripts;
- upgrades, reinstallers, and recovery/restore flows.

An upgrade must never re-add a deleted/default insurer or tariff, overwrite a clinic's local tariff edits, or silently change the active tariff catalogue. Optional packages must be imported only through an explicit, authorized, audited action. The old built-in catalogue constant and its seed tests are legacy artifacts to remove from production initialization and replace with tests proving that a fresh database has zero insurer/tariff rows.

## 7. Legacy D2950 zero-price catalogue row

The existing source contains a D2950 row with `contractPrice = 0` and a note that it can be calculated/paid using D2951. Because the owner has decided that no built-in insurer/tariff data may ship in application code, this row is not a default catalogue item for the rewritten product.

It remains relevant only if the clinic later imports a catalogue containing this row. In that case:
- it must not be treated as an ordinary positive-price billable tariff;
- an explicit code alias/equivalence model is needed if the performed clinical code and insurer claim code differ;
- the imported row and mapping must have effective dates and audit history.

The exact D2950/D2951 clinical and insurance-document display rules remain unconfirmed and should not be assumed during schema implementation.

## 8. Referral franchise and caps versus insurer-level cap

There are two separate cap-like fields in current code:

1. `PatientReferralLetter.insuranceCapAmount`: entered on each patient referral letter; used by the treatment pricing and cumulative referral-usage calculation.
2. `InsuranceCompany.capAmount`: shown on the insurer record as a clinic-wide ceiling, but the inspected treatment calculation uses only the referral-letter cap. The insurer-level cap is not combined with the referral cap or enforced on claims.

The patient referral letter stores its own franchise percentage and cap. Existing referral identity (insurer, number, date, creation record) is immutable; franchise and cap may be edited. A cap cannot be reduced below the claim amount already used. However, the franchise percentage can be changed even after treatments reference the letter. Each treatment already stores its franchise percentage and amounts, so its saved calculation remains intact, but the referral's current display can differ from the terms applied to older treatments. A versioned/amended referral-terms record would make this history clearer.

The meaning of the insurer-level cap remains unresolved. The UI label calls it a clinic-wide total commitment limit, but the treatment workflow does not apply it. It must not be silently conflated with the patient-specific referral ceiling.

## 9. Base-data package import/export

The current base-data package is version 2 and explicitly marks currency as IRR.

It exports:
- insurer identity/name/active flag, deliberately excluding clinic-specific contract number, validity and cap;
- tariff rows and version data;
- configurable options.

Import maps insurer IDs by insurer name, then tariffs by insurer + service code + version.
- Merge updates/joins rows by that key and preserves local insurer contract details.
- Replace returns only the imported tariff set and options while preserving the clinic's insurer records.

Important trusted-storage constraint: the backend tariff merger rejects physical deletion of any stored tariff row, not just rows already used by a treatment. Therefore a package-level `replace` that omits existing tariff rows can pass the pure in-memory transformation but fail when persisted. This is a deliberate history-preservation barrier, but it is not clearly reflected in the UI's wording that tariffs will be replaced.

The rewritten import workflow must define “replace” as a safe catalog operation, not destructive row replacement. Missing old versions must remain retained; the manager can explicitly deactivate a version as a whole. Imported versions should be upserted by an immutable version/catalog key, and package validation must report conflicts before applying changes.

## 10. Insurer contract and patient referral expiry rules (owner-confirmed)

### Insurer contract

Each insurer needs an explicit contract end date. The system must raise a warning one Jalali calendar month before that end date so the clinic can renew the contract in time.

The target design should not overwrite a contract row in a way that changes the context of old tariff versions and claims. Prefer keeping contract history as separate records, with each tariff version linked to the contract under which it was agreed. The owner has confirmed the warning deadline, but alert recipients, renewal workflow, and the exact contract-history UI still need design confirmation.

### Patient referral letter

Each referral letter must store its own expiry/end date in addition to its issue date, insurer, franchise and cap.

Rules:
- expiry date must be on or after the issue date;
- the system warns 10 calendar days before expiry;
- the referral may be used through its expiry date;
- from the following Jalali date, no new treatment may be registered against that referral;
- already-registered treatments, claim submissions, insurer receipts and outstanding balances must remain available for follow-up;
- expiry is not permission to delete, settle, or silently close a claim.

The owner clarified that the required behavior is limited to the 10-day warning and the block on new treatment after expiry. No automatic referral closure, automatic patient insurance-file closure, or separate mandatory closure/checklist workflow is required. The expiry block must be enforced by the host/domain transaction, not just by disabling the form.

### Alert calculation

Use Jalali calendar arithmetic:
- contract warning: one calendar month before contract end;
- referral warning: ten calendar days before referral end.

Do not approximate one month as 30 days. The system must surface the warning in time for the clinic to renew the insurer contract or manage the referral. Exact recipient roles, display locations, repeat behavior, and acknowledgement behavior remain open; a separate mandatory referral-closure workflow is not required.

## 11. Financial calculation and test gaps relevant to tariff history

Current pricing uses the actual performed amount (G), insurer-facing tariff/base (B), and referral franchise (F). The calculator rejects B > G. The owner has confirmed this as a business rule (D-012); the host/domain transaction must enforce it as well as the UI.

For normal insured Modes B/C, the calculation is currently:
- franchise = rounded(B × F);
- insurer share before referral cap = B - franchise;
- cap applies to the available amount under the referral letter;
- any cap overrun is currently transferred to patient share after confirmation.

Mode D now has owner-confirmed different semantics (recorded in Decision D-006/D-007): insurer claim is capped at the remaining referral amount after franchise; franchise and cap excess have no patient/accounting effect; only the capped amount is a claim/receivable.

Current tests and implementation gaps:
- the Mode D validation test currently expects a positive `patientShare` and explicitly rejects patientShare = 0;
- the shared referral-cap test expects cap overrun to raise patient share; a separate Mode D case must expect no patient share and no receivable for the excluded cap excess;
- there is no test that a future tariff is excluded before its effective date or that a superseded version is automatically excluded;
- the initial data test validates 150 static rows but not the now-required empty insurer/tariff state of a fresh database;
- the picker tests cover search terms and version labels, but not date validity, active-range overlap, or version selection;
- there is no version-level deactivation operation yet; current source only deactivates individual tariff rows;
- there are no durable alert tests for one-month insurer-contract expiry or ten-day referral expiry;
- there is no authoritative server-side test proving that the expired referral is rejected when a client bypasses the form.

## 12. Proposed PostgreSQL tariff model

The normalized target should separate at least:
- insurer;
- insurer contract records/history, each with issue/start/end/renewal dates and status;
- insurer tariff books/versions, grouped and sorted within each insurer and linked to the applicable contract;
- individual tariff service/version rows with immutable prices and effective dates;
- explicit version-level activation/deactivation state;
- code aliases/equivalences for exceptional imported catalogue entries;
- patient referral letters with issue and expiry dates plus versioned financial terms;
- actual performed treatment and separate insurer claim lines;
- immutable calculation snapshots and the tariff/contract/referral versions used.

For each tariff version:
- stable UUID and insurer/contract relationship;
- owner-visible version label, description, effective-from and optional effective-to dates;
- one version-level status controlling whether all contained tariff lines can be selected for new treatments;
- manager-controlled activate/deactivate operation that changes the version and its lines as one transaction;
- an audit event recording actor, time, reason, previous status and new status;
- retained historical lines that are never physically deleted because the version is deactivated.

For each tariff service row:
- stable UUID;
- parent tariff-version UUID;
- normalized service code and name;
- free price and insurer contract/base price as separate named amounts;
- constraint requiring insurer base not to exceed performed-service amount at treatment settlement;
- effective dates/validity inherited from or constrained by the parent version;
- unique service code within the relevant version unless an explicitly modeled alias/variant is allowed.

On treatment creation:
- resolve the one tariff version valid on the treatment's Jalali date;
- reject inactive versions, expired contracts/referrals, ambiguous overlapping effective versions, and insurer base greater than actual performed price;
- snapshot all prices and calculation inputs;
- store both exact performed tariff row ID and exact selected insurer claim tariff row ID;
- keep claim-line display fields immutable even if the catalogue is later changed.

A single per-service `isActive` boolean must not be the only versioning mechanism. The version's lifecycle, its effective date range, and the insurer contract lifecycle are separate concepts.

### Contract and referral expiry data

- Store contract start/end dates as Jalali business dates and retain renewed contracts as distinct historical records rather than overwriting old terms.
- Link each tariff version to the contract it belongs to; a contract nearing expiry triggers a warning one Jalali calendar month before its end.
- Store issue date and expiry date on every referral letter; database/domain constraint: expiry date >= issue date.
- The referral is valid through the expiry date; block new treatment beginning the next Jalali day.
- Show a warning ten Jalali days before referral expiry and preserve all open claims, receipts and receivables after the date passes.
- Alert recipients, display locations, repetition, and acknowledgement behavior require later workflow design; do not add automatic or mandatory manual closure for referrals.

## 13. Owner decisions still needed

1. **Who receives and where are expiry alerts displayed?** Proposed default: manager and users explicitly granted insurer-management permissions see durable alerts on the home/dashboard and insurer/referral worklists. Reception sees referral alerts only when explicitly permitted. Confirm this policy.
2. **Referral-file closure workflow:** No additional workflow is required. The owner confirmed that a 10-day warning and a trusted server-side block on new treatment after expiry are sufficient; do not add automatic or mandatory manual closure.
3. **What is the intended role of the existing insurer-level `capAmount`?** The UI calls it a clinic-wide insurer ceiling but the treatment calculation does not apply it. Is it a separate cumulative limit across the clinic's referrals/claims, informational only, or to be removed?
4. **For a future imported D2950/D2951 mapping, should the clinical record retain D2950 while the insurance document uses D2951?** The source description hints at this, but no owner rule has been confirmed.

## 14. Key source files inspected

- `src/types/index.ts` — `InsuranceCompany`, `TariffItem`, `TreatmentRecord`.
- `src/data/iran-1405-v1-tariffs.ts`, `src/data/initialData.ts`, `src/utils/initialData.test.ts`.
- `src/pages/InsurancePage.tsx` — tariff editor, list, insurer contract fields.
- `src/pages/TreatmentsPage.tsx` — actual/insurance tariff pickers and calculation submission.
- `src/components/treatments/TariffSearchPicker.tsx` and its tests.
- `src/context/ClinicContext.tsx` — tariff initialization, editing safeguards, referral terms, base-data package.
- `src/utils/financialCalculations.ts`, `src/utils/financialValidation.ts` and tests.
- `src/utils/baseDataPackage.ts` and tests.
- `electron/storage-authorization.cjs` — backend tariff validation, historical use checks, and tariff collection sanitizer.
- `electron/storage-write-handler.cjs`, `electron/main.cjs`, `electron/sqlite-store.cjs` — trusted writes and fresh-store initialization.
