# 28 — Jalali Business-Date Storage and Calendar Consistency Review v0.1

## Status and governing decision

This review is based on the audited application source at commit 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50. It proposes a PostgreSQL storage contract while preserving owner decision D-003: Jalali dates are the primary business-date semantics. It does not silently convert clinic business dates into Gregorian dates.

This is an architecture recommendation, not a production schema migration. The implementation gate remains closed until the full field dictionary, calendar tests and migration rehearsal are approved.

## 1. What the current source does

### 1.1 Date representation is not canonical

- Domain interfaces in src/types/index.ts use strings such as dateJalali, birthDateJalali, registrationDateJalali, dueDateJalali, paidDateJalali, submissionDateJalali and timestampJalali.
- A type example explicitly shows a Jalali date in YYYY/MM/DD format.
- getCurrentJalaliDate() in src/utils/jalali.ts returns Persian digits and uses Asia/Tehran.
- Other code normalizes date strings to English digits before comparisons.
- electron/sqlite-store.cjs has jalaliDateVariants(), which accepts slash or hyphen, one- or two-digit month/day, Persian or Latin digits, then generates four possible forms for one date filter.
- SQLite columns such as appointments.date_jalali, treatments.date_jalali, payments.date_jalali, expenses.date_jalali, shifts.date_jalali and inventory_tx.date_jalali are TEXT. Existing collection payloads can retain a separate copy of those fields.

This means the same business day may be stored in several string forms. Queries compensate by testing variants. The PostgreSQL rewrite must remove this ambiguity instead of copying it.

### 1.2 Calendar calculations have multiple authorities

src/utils/jalali.ts currently combines:
- isJalaliLeapYear(), which uses a break-year algorithm and a 2820-cycle fallback;
- getDaysInJalaliMonth(), which relies on that leap-year function;
- jalaliToGregorian(), which uses Intl.DateTimeFormat with the en-u-ca-persian calendar and scans around a Gregorian anchor date;
- getCurrentJalaliDate(), which uses Intl.DateTimeFormat with Asia/Tehran;
- getCurrentTehranTime(), which also uses Intl.DateTimeFormat with Asia/Tehran.

The code therefore uses a custom leap-year calculation for month validation and the platform ICU Persian calendar for conversion. This is not proof that current dates are wrong, but it is two separate authorities whose boundary behavior must be reconciled before they control expiry, payroll, workday or appointment rules.

The existing jalali.test.ts provides useful tests for dates in 1405, month boundaries, invalid dates and weekdays. It does not currently establish a comprehensive leap-year matrix or prove identical results across supported Windows/Host runtime versions.

### 1.3 Holiday data has limited year coverage

The offline official-holiday dictionary and its metadata in src/utils/jalali.ts cover 1405 only. The metadata records lastUpdateDate as 1404/01/15 and coveredYears as 1405. The calendar must not silently treat future uncovered years as having no official holidays.

## 2. Recommended PostgreSQL representation

### 2.1 Store Jalali dates canonically as Jalali dates

Recommended logical type: a validated JalaliDate domain represented physically as fixed-width ASCII text:

- Format: YYYY-MM-DD, where YYYY/MM/DD are Jalali year/month/day components, not Gregorian.
- Store only Latin digits 0–9 and zero-padded month/day.
- Use a fixed collation (C) for deterministic lexical comparison.
- Apply both format and calendar validity checks in the database using one versioned, tested Jalali validator.
- Do not use PostgreSQL DATE as the canonical business-date column.
- Do not store Persian digits, multiple separators, unpadded numbers or free-form dates in relational columns.

For valid fixed-width Jalali values, lexical ordering equals chronological Jalali ordering. A B-tree index can therefore support equality, range and keyset queries without converting every stored date to Gregorian. The database does not need to pretend that a Jalali date is a Gregorian DATE.

Illustrative column shape (not final DDL):
- business_date_jalali VARCHAR(10) COLLATE "C" NOT NULL
- CHECK (jalali_date_is_valid(business_date_jalali))

Create a shared domain or equivalent reusable constraint only after the exact validator and supported year range are tested. All patient birth dates, appointment dates, treatment dates, referral dates, contract dates, installment due dates, payroll periods, workday dates and other business dates use the same canonical contract where they are true Jalali calendar days.

### 2.2 Keep user formatting outside the database

Input pipeline:
1. Accept Persian digits, Arabic-Indic digits and Latin digits at the UI/API boundary.
2. Parse components explicitly; reject malformed dates.
3. Validate month/day/leap-year through the pinned calendar service.
4. Convert to canonical ASCII YYYY-MM-DD.
5. Send canonical value to Host.
6. Host validates again and stores only canonical form.
7. Renderer formats the saved value as Persian digits and the preferred display separator.

The database should never need a four-variant date query. Migration should rewrite every valid legacy representation to the one canonical form.

### 2.3 Do not store two editable dates

Do not store a Jalali date and a separately editable Gregorian DATE as two sources of truth. That creates a permanent risk that the values drift.

If an integration later requires Gregorian dates, derive them from the canonical Jalali value through the one approved calendar library/service. Do not add a persisted Gregorian shadow column until there is a measured query/integration requirement and a deterministic DB/Host consistency rule. The initial clinic search/report needs can be supported by B-tree indexing on the canonical Jalali text.

### 2.4 Separate calendar days, local wall time and absolute instants

Use three distinct concepts:

- Jalali business date: date selected or assigned by clinic workflow, such as appointment, treatment, referral issue, due date and workday.
- Local wall-clock time: appointment time or shift start/end within the clinic's configured timezone.
- Absolute instant: login, audit event, payment capture, data receipt, session expiry, backup and other security/system timestamps.

Recommended storage:
- business date: JalaliDate domain.
- local appointment/shift time: TIME WITHOUT TIME ZONE, interpreted in the clinic timezone.
- absolute event timestamp: TIMESTAMPTZ, stored/compared as an instant.
- clinic timezone: a required IANA timezone in clinic settings; default to Asia/Tehran for the current clinic workflow.

The Host is the authority for current clinic-local date/time. Client PCs must not independently decide the clinic business day based on their Windows timezone. The Host records the business date explicitly for every business operation; it must not infer a treatment/service date from created_at when backdating or a separate clinical date is allowed.

The current workday structure stores openedAtJalali/closedAtJalali as concatenated Jalali date and time strings. Normalize these to work_date_jalali, opened_at_utc, closed_at_utc, actor IDs and an immutable close snapshot.

## 3. Jalali arithmetic contract

A date service in the Host must provide, at minimum:
- strict parse/format and validity;
- compare and sort;
- add/subtract exact Jalali calendar days;
- add/subtract Jalali calendar months;
- first/last day of Jalali month;
- Jalali month/year boundaries;
- leap-year and Esfand length;
- weekday;
- conversion to Gregorian only for external integrations or platform boundaries.

Business rules must call these operations instead of subtracting milliseconds or adding a fixed number of Gregorian days.

Examples from confirmed business rules:
- referral warning: expiry date minus 10 Jalali calendar days;
- referral remains valid through the expiry day and new treatment is blocked starting the next Jalali day;
- contract warning: one Jalali calendar month before contract expiry, not 30 days;
- payroll periods and monthly/quarterly schedules must use Jalali month/year keys;
- workday close/reopen uses the clinic's current Jalali business date.

One-month arithmetic uses the exact clamp rule specified in document 36: preserve the day number where valid; if the target month is shorter, clamp only to its last valid day. Do not preserve an abstract “end-of-month” status when the original day number still exists, and never approximate a month as 30 days. This is the technical recommendation for owner review.

## 4. Calendar implementation and test requirements

### 4.1 One pinned calendar authority

- Recommended proof-of-concept engine: jalaali-js@2.0.1 using the Borkowski algorithm; see document 36 for range, exact package controls, limitation and validation requirements. Do not add it to production until golden-vector tests pass.
- The Host returns canonical Jalali values and all authoritative computed expiry/warning states.
- Renderer calculations are display previews only.
- Do not let PostgreSQL, Node/ICU, browser ICU and an independent JS helper each make separate leap-year decisions.
- If the chosen algorithm uses a break-year table, store its version and supported year range in release metadata.
- Treat an algorithm/library upgrade that can change historical conversion as a controlled compatibility change, not a routine dependency bump.

### 4.2 Required deterministic calendar tests

Add unit, Host integration and PostgreSQL constraint tests for:
- known Nowruz and year-end mappings over multiple decades;
- leap years and non-leap years, including Esfand 29/30 boundaries;
- month lengths across all 12 months;
- every month boundary and year rollover;
- invalid month 0/13, day 0, day 32, and invalid Esfand 30;
- Persian, Arabic-Indic and Latin digit inputs normalize to one saved value;
- all saved canonical values sort/range-filter identically in PostgreSQL;
- one-month subtraction at target-month boundary, including non-leap Esfand;
- 10-day expiry warning across month and year rollover;
- referral validity through expiry date and block from following Jalali date;
- same input gives the same Host result on all supported Windows builds;
- Tehran-local midnight boundaries and configured timezone behavior;
- workday date, audit instant and local display do not drift across timezones.

The current 1405-only unit test set is a starting point, not adequate acceptance.

### 4.3 Holiday dataset

- Keep official holiday/occasion data in a separate versioned offline dataset, not in the date arithmetic algorithm.
- Each dataset declares source, covered Jalali years, version, published/approved date and content hash.
- Missing future-year coverage must be visible as “calendar data not installed/updated”; it must not mean “no holidays”.
- A release must include the required upcoming year(s) for the clinic's offline use.
- Holiday data updates must be validated, auditable and compatible with the running app; never silently rewrite historical appointments.

The current dictionary covers 1405 only. The next implementation plan must include 1406+ holiday-data coverage before the relevant year is used in production.

## 5. SQLite-to-PostgreSQL date migration

1. Extract raw date text plus source collection, source record ID and source field name.
2. Normalize Persian/Arabic digits and separators in a staging area only.
3. Parse every candidate as a Jalali calendar date under the selected, versioned validator.
4. Convert valid dates to canonical ASCII YYYY-MM-DD; retain the raw source value in the migration issue/audit package, not in operational date columns.
5. Detect null/empty values, malformed dates, impossible Esfand dates, inconsistent duplicate date fields and unexpected time-in-date strings.
6. Produce a report of every invalid/ambiguous row with exact source ID/field. Block cutover until each one is resolved or explicitly quarantined with owner approval.
7. Verify source/target counts and representative ordered date ranges for every business table.
8. Compare workday snapshots, payroll periods, referrals, expiry dates, appointments and treatments across migration.
9. Do not change day/month/year values to “make them valid”; do not convert a Gregorian-looking date into Jalali unless source semantics prove that it is Gregorian.

## 6. Recommendation and decision boundary

Recommended direction:
- preserve D-003 by making JalaliDate the canonical persisted business date;
- represent it as canonical fixed-width ASCII Jalali text with a strict database validator and deterministic B-tree ordering;
- use one pinned Host calendar service for exact Jalali arithmetic;
- keep absolute audit/security instants as TIMESTAMPTZ;
- derive Gregorian values only at integration boundaries;
- store official holidays as versioned offline data.

This is preferable to storing only Gregorian DATE and silently converting the owner's business semantics. It avoids maintaining two independently editable dates and supports indexed Jalali ranges directly.

Before implementation, approve document 36's canonical date format/range, pinned engine, clamp policy and contract effective-date semantics; verify the Host/PostgreSQL golden vectors; confirm clinic timezone and annual holiday dataset update policy. No live schema or data migration is authorized by this document.
