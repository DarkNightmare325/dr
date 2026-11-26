# 19 — Dashboard and Cross-Module Summary Authorization Analysis

## Scope and audited revision

Source branch: feature/treatment-picker-per-user-permissions-currentbase-20261125  
Source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50

This is an analysis-only report. No application code, permissions, or clinic data were changed.

## 1. Dashboard is a composition of several data products

The current Dashboard page combines:
- appointment calendar counts and appointment rows;
- today's treatment counts;
- inventory stock summaries;
- today's and monthly financial totals;
- aggregate patient debt;
- shortcuts into the appointments, treatments, payments, patient and inventory modules;
- a latest-backup indicator sourced from audit entries.

It does not have one single data permission that safely covers all of these sources. The renderer currently hides the income card for users without view_accounting and hides the debt card without view_financial_balance, but appointment and treatment queries are issued independently. Inventory summary is read from the exposed Context projection, while backup status is read from audit data.

## 2. Main query policy for dashboard data

The Main handler for the dashboard financial summary always returns a summary object. It includes:
- financial totals only when view_accounting and read permission for payments, insurance receipts and expenses all pass;
- aggregate patient debt only when view_financial_balance and patient collection read both pass.

Otherwise it returns the same-shaped object with the excluded financial/debt values set to zero. That can be safe as an aggregate projection, but the client does not receive an explicit field-level capability/result describing why a value is absent. It must not mistake “not authorized to read” for a real zero balance or zero revenue.

The appointment calendar-count endpoint permits several appointment operation grants (view/create/edit/cancel/delete/approve) as reasons to read aggregate counts. It does not use a single explicit “view appointment schedule/counts” command/query contract. This may be intended so a person who manages appointments can see availability, but it is another case where action permissions are used as read permission.

The dashboard requests appointment rows and treatment counts separately. The relevant Main query handlers have their own policy and may return an empty successful result when the user lacks access. The UI catches errors and shows a zero/empty value. This means users may see an empty dashboard widget rather than a clear “not available under your role” state.

## 3. Authorization design for dashboard

Do not create a broad dashboard permission that unlocks every card. Define independent read/query capabilities for:
- dashboard appointment calendar counts and schedule preview;
- today's treatment count (with the owner-approved visibility filters for hidden and insurance-only treatment rows);
- inventory quantity/low-stock aggregate;
- financial summary (income/expenses/net);
- aggregate patient debt;
- operational backup health/status.

The Dashboard route should be available when the role has at least one approved dashboard query or shortcut. Each card should be rendered only when its query capability is available. A card must not show an unauthorized source as the numeric value zero.

Shortcuts should only navigate to modules for which the user has an appropriate view or command capability. For example, viewing a number of today's appointments does not by itself grant permission to open patient demographics or edit/cancel every appointment.

## 4. Query contract and output semantics

Each dashboard query should return:
- the data values for the requested date range;
- explicit availability/authorization metadata for each section;
- a clear typed error on denied access or an invalid date range;
- a source freshness timestamp (useful for a shared Host and several clients).

A legitimate empty result (zero appointments) must be distinguishable from a section the user is not allowed to see. Financial aggregate access should be a deliberate read permission and must not be inferred from the ability to add or correct a payment.

## 5. Test obligations

- Each widget is visible only when its own query capability exists.
- A dashboard query cannot reveal patient-level rows when only aggregate permission is granted.
- Appointment operation grants do not silently grant an unrelated full appointment directory or patient profile.
- An unavailable financial card is hidden/explicitly marked unavailable, not displayed as zero.
- Hidden and Mode D insurance-only treatment counts do not leak to reception.
- Dashboard shortcuts do not bypass module command/query authorization.
- Host errors distinguish denied, unavailable source, real zero and data-source failure.

## Explicit non-scope

No Dashboard code, query policy or permission was changed.
