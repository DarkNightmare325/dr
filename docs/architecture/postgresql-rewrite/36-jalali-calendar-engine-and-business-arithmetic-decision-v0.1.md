# 36 — Jalali Calendar Engine and Business Arithmetic Decision v0.1

## Status and decision

This document resolves the technical calendar-engine choice proposed in document 28. It recommends pinning one pure calculation engine in the Host and forbids mixed calendar authorities.

**Recommended proof-of-concept dependency:** npm package jalaali-js, exact version 2.0.1, MIT, with lockfile integrity pinned. This is a technical recommendation for a disposable proof-of-concept; it does not authorize changing the production application or adding the dependency to its package manifest yet.

Evidence reviewed on 2026-11-27:

- npm lists jalaali-js 2.0.1 as the latest release, published 9 August 2026, with TypeScript declarations, ESM/CommonJS exports and zero runtime dependencies: https://www.npmjs.com/package/jalaali-js
- The project documents the Borkowski algorithm, year range -61 through 3177, and an exact agreement with ECMAScript Intl Persian calendar inside Gregorian 1800–2256; it warns of divergence after Gregorian 2256 / Jalali 1634: https://github.com/jalaali/jalaali-js
- The source exports strict date validation, leap-year and month-length functions, Gregorian/Jalali conversion and Julian Day number helpers: https://github.com/jalaali/jalaali-js/blob/master/src/index.ts

No package was installed, no lockfile or application code was changed, and no database function was executed.

## 1. Why this engine is the current recommendation

Compared with using Intl as the business calendar authority, jalaali-js provides explicit Jalali manipulation/validation APIs based on one versioned algorithm. Compared with maintaining the current home-grown leap-year check plus ICU conversion, it removes the multi-authority design.

The audited current utility has more than two calendar paths:
- `isJalaliLeapYear` uses a Borkowski break-year table inside its range and a separate 2820-cycle fallback outside it.
- `jalaliToGregorian` scans dates using ICU `Intl.DateTimeFormat` with the Persian calendar.
- `gregorianToJalali` uses a separate 2820-cycle arithmetic conversion.
- `getCurrentJalaliDate` uses ICU Persian-calendar formatting with Asia/Tehran.

These functions must be replaced or wrapped consistently as one Host-owned business calendar authority. Fixing only the leap-year function would leave the conversion and current-date paths governed by different algorithms. The existing unit tests check a useful set of 1405 examples, but do not prove multi-decade leap boundaries, month clamping, broad round-trip properties or PostgreSQL parity; the golden-vector/property suite in this document is therefore a release requirement.

The current npm release is suitable for a Host proof-of-concept because it:

- is implemented in TypeScript and ships types;
- supports ESM and CommonJS;
- requires Node 20 or newer, compatible with the selected Node 26 LTS Host direction;
- has zero runtime dependencies;
- is MIT-licensed;
- provides isValidJalaaliDate, isLeapJalaaliYear, jalaaliMonthLength, toJalaali, toGregorian, j2d and d2j;
- declares a finite supported Jalali year range, rather than silently relying on whatever ICU data happens to be installed.

This is not a claim that the library is the legal publisher of Iranian annual official holidays. Calendar arithmetic and official holiday data are separate concerns.

## 2. Authority boundaries

### 2.1 Host is the only calendar authority

- The Host owns calendar arithmetic and validation for every business command.
- The renderer may format and preview a date, but it cannot decide whether a date is valid, whether a referral is expired, or whether a contract warning has started.
- The database enforces canonical format/range and a tested validator implementing the same pinned algorithm.
- PostgreSQL must not use a different leap-year rule from Host.
- Intl Persian-calendar output must not be used as a second business calculation engine.

For the current clinic's business date, the Host first obtains Gregorian year/month/day components for the configured IANA timezone (Asia/Tehran by default), then converts those components through the pinned jalaali-js engine. It must not ask a client PC for its local timezone or use the Host machine's unrelated default locale.

### 2.2 Exact dependency and supply-chain controls

Proof-of-concept requirements:

- Install exact version jalaali-js@2.0.1; do not use a caret/range selector.
- Commit the lockfile and package integrity hash.
- Verify the npm tarball, repository tag/source and MIT license before use.
- Include the library in the signed Host bundle; the clinic must not need internet access to calculate dates.
- Record the engine name, exact version, algorithm and supported range in Host/schema release metadata.
- Do not upgrade major/minor/patch version as a routine dependency refresh. Re-run the full golden-vector suite and migration compatibility checks first.
- Keep a small application-owned wrapper around the package. Domain code must not call low-level helpers inconsistently across modules.

## 3. Canonical persisted date range and format

Use canonical four-digit positive Jalali years from 0001 through 3177 inclusive, stored as fixed-width ASCII:

    YYYY-MM-DD

Requirements:

- Year is exactly four ASCII digits; month/day are exactly two ASCII digits.
- Year 0000 and negative years are not accepted in clinic business data.
- Month is 01–12; day must be valid for the exact Jalali month/year under the pinned engine.
- Store no Persian/Arabic-Indic digits or slash separators in PostgreSQL.
- Use VARCHAR(10) with C collation and a reusable jalali_date domain.
- Use B-tree range/equality indexes against the canonical value.
- The lower storage limit of year 0001 is a product data constraint; it does not change the upstream algorithm's internal -61 through 3177 computational range.

The Host parser must check that the year, month and day are integers before calling library validation. The library's month-length helper is a low-level function and trusts month input; the wrapper must reject month values outside 1–12 itself.

## 4. Application-owned arithmetic wrapper

The Host wrapper exposes a deliberately small typed API:

| Operation | Implementation contract |
|---|---|
| parse/format | Strictly parse accepted Persian, Arabic-Indic or Latin input digits; validate integer components; format canonical ASCII YYYY-MM-DD. |
| isValid | Wrapper range/integer checks followed by pinned library isValidJalaaliDate. |
| compare/sort | Compare validated canonical fixed-width values or their Julian Day numbers. |
| addDays | Validate input, convert to JDN with j2d, add an integer number of days, then convert through d2j. |
| subtractDays | Same operation with a negative integer day delta; no millisecond arithmetic. |
| addMonths | Convert to a linear Jalali month index, add the integer month count, derive target year/month, and clamp the day only if the target month is shorter. |
| subtractMonths | addMonths with a negative month count and the same clamp policy. |
| addYears | Preserve month/day where possible; clamp Esfand 30 to Esfand 29 in a non-leap target year. |
| currentClinicDate | Resolve the current Gregorian date in the clinic IANA timezone, then convert its Gregorian components using the pinned library. |
| toGregorian | Convert only at an integration/platform boundary; do not persist a second editable Gregorian business date. |

Do not use JavaScript Date millisecond addition/subtraction to implement Jalali days or months. Do not use Intl Persian calendar leap-year output in arithmetic.

## 5. One-month arithmetic — exact clamp rule

Use this rule for adding or subtracting Jalali calendar months:

1. Preserve the same day number when the target month contains that day.
2. If the target month is shorter, clamp to its last valid day.
3. Do not translate the source date's “last day of month” status into the target month when its original day number is still valid.
4. Perform all operations using the Jalali calendar engine, not 30 days or 31 Gregorian days.

Examples:
- 1403-06-31 plus one month becomes 1403-07-30, because the target month has 30 days.
- 1403-12-29 plus one month becomes 1404-01-29; the day number remains valid in Farvardin.
- 1403-01-31 minus one month is clamped to the last valid day of the previous Esfand.
- A contract expiry default is effective-from Jalali date plus one month under this rule.
- A contract warning begins when the clinic's current Jalali date reaches expiry minus one Jalali calendar month under this rule.

This clamp rule is an engineering recommendation to be approved once and then applied consistently across contract warnings, contract defaults, payroll schedule boundaries and any other “one month” business rule.

## 6. Specific clinic business rules

### Referrals

- Warning date = referral expiry minus 10 Jalali calendar days.
- The referral remains valid through the entire expiry day.
- New treatment using the referral is blocked beginning the next Jalali date.
- Referral is not automatically archived/closed at expiry.
- Cap consumption is based on committed insurer-side treatment/claim events and must be serialized under the Host transaction.

### Insurance contracts

- Keep the contract's effective-from/start Jalali date separate from its system created-at UTC instant.
- Recommended form default: when the Manager enters the contract effective-from date, prefill expiry as effective-from plus one Jalali calendar month.
- The Manager may override the suggested expiry before save to match the signed contract.
- The warning is calculated independently as saved expiry minus one Jalali month.
- Do not derive a contract term from the PC's UTC creation timestamp.
- If there is no effective-from field in the actual workflow, the business registration/issue Jalali date is the explicit fallback date; do not silently use created_at_utc.

The owner's exact request still needs one confirmation: should the one-month value be an editable default or an enforced fixed one-month contract term?

### Payroll and workday

- Month/quarter boundaries use Jalali year/month, not Gregorian calendar quarter or elapsed milliseconds.
- Workday open/close is based on current Host-local Jalali date.
- Any backdated treatment/receipt keeps its explicitly selected business date separate from the current Host timestamp.

## 7. PostgreSQL consistency

The DDL implementation should:

- retain jalali_date as canonical ASCII VARCHAR(10) COLLATE C;
- validate syntax and the 0001–3177 stored year range;
- implement jalali_date_is_valid as an immutable, version-controlled PostgreSQL function port of the same pinned Borkowski algorithm, or keep calendar validity solely in Host only if direct SQL write paths are technically impossible and that exception is explicitly approved;
- ensure the migration role and runtime role cannot bypass date checks;
- add cross-engine golden tests that feed the exact same year/month/day values to Host and PostgreSQL and compare validity, leap status, month length and day arithmetic;
- version the PostgreSQL calendar function in schema_migrations. Never modify it in place in a way that reinterprets saved dates.

A format-only regex is insufficient to reject invalid dates such as Esfand 30 in a non-leap year. Conversely, a PostgreSQL function copied from a different leap-year algorithm would create a second authority and is not acceptable.

## 8. Required golden-vector and property tests

### Fixed vectors

- known Nowruz conversions over multiple decades;
- all 12 month lengths across leap and non-leap years;
- Esfand 29/30 validity and next-day rollover;
- Gregorian-to-Jalali and Jalali-to-Gregorian round trips;
- Persian, Arabic-Indic and Latin digits normalize to the same canonical value;
- invalid integer components, zero values, decimal values and out-of-range years;
- one-month add/subtract at every target-month boundary;
- 10-day warning and next-day expiry blocking across year rollover;
- contract one-month default and warning calculations.

### Property and cross-platform tests

- Every valid date's next day followed by previous day returns the original date.
- Adding N days then subtracting N days returns the original date within supported bounds.
- Compare/sort results equal JDN order.
- Host and PostgreSQL validity/arithmetic outputs match across the entire clinic-supported year range, with dense tests around every leap boundary.
- Run the same vector suite on every supported Windows Host build.
- Test the chosen Asia/Tehran timezone across local midnight, Nowruz and daylight/timezone database updates.
- A UI machine in another timezone cannot change the Host's computed clinic date.

## 9. Calendar engine versus official holidays

Do not embed annual holidays in jalaali-js or infer that a date is non-holiday just because no row exists.

Use a versioned offline dataset with:
- exact covered Jalali years;
- source and publication/approval date;
- dataset version and hash;
- official holiday flag separate from occasion/description;
- update/rollback path independent of the Host calendar algorithm.

The currently audited source dictionary covers 1405 only. The application must include verified coverage for the upcoming Jalali year(s) before those years are used in production. A missing year must show “calendar dataset needs update,” not an empty holiday list.

## 10. Decision and implementation gate

Recommended decision:

1. Use jalaali-js@2.0.1 as the single Host proof-of-concept engine.
2. Keep business dates as canonical Jalali YYYY-MM-DD ASCII.
3. Implement application-owned addMonths/addYears wrappers with the explicit clamp rule above.
4. Port the same algorithm into a versioned PostgreSQL immutable validator and test Host/DB equivalence.
5. Keep official holiday datasets separate and update them annually.
6. Do not use Intl Persian calendar for business validation/arithmetic or mix results with Borkowski.

Before adding the dependency to production, pass the golden-vector suite against current source tests and known official calendar boundaries, review the package source/license and approve the fixed contract default semantics. This document does not authorize code changes, DDL execution or clinic migration.


## 11. Owner clarification and official-calendar alignment addendum — 2026-11-27

This section supersedes any implication in section 9 that the next-year official calendar is not yet published, and adds a stricter owner requirement: DR's visible and business dates must match the current official Iranian Solar Hijri calendar used by the public and administrative institutions. A mathematically consistent library alone is not sufficient evidence of that match.

### 11.1 Separate three independently versioned concerns

1. **Calendar arithmetic engine:** conversion, leap-year/month-length rules, validation, day/month arithmetic. This is bundled locally with the Host; it must work offline and must not require an annual package download.
2. **Official annual calendar dataset:** year boundaries, official holidays and approved occasions. This is maintained separately from the arithmetic package and updated when the competent Iranian calendar authority publishes a new annual calendar or an amendment.
3. **Clinic business policy:** working days/hours, clinic-specific closures and appointment availability. These are clinic settings and must never be confused with national official holidays.

### 11.2 Official source and 1406 publication correction

The primary authority to use is the Calendar Center of the Institute of Geophysics, University of Tehran, with occasions/holidays as approved by the Public Culture Council. Secondary reporting dated 2026-11-11/12 states that the final official 1406 calendar has already been published. It reports the 1406 year transition at 23:54:43 Iran time on 2027-03-20 and 1 Farvardin 1406 on 2027-03-21. References reviewed:
- https://negaheiraniannews.ir/انتشار-نسخه-رسمی-و-نهایی-تقویم-سال-۱۴۰۶-همراه-با-جزئیات-کامل-مناسبت‌ها-و-تعطیلات-رسمی
- https://www.persianweekly.com/2026/11/11/the-calendar-of-events-of-1406-was-published/

These reports are discovery evidence, not a substitute for archiving and verifying the actual official annual calendar document. Before production, obtain the original 1406 publication from the Calendar Center / University of Tehran or an authenticated official distribution, record its publication metadata and SHA-256, and independently transcribe/reconcile its dates. Do not rely on a commercial calendar site as the source of truth.

### 11.3 Mandatory year-by-year conformance gate

For every supported Jalali year, before shipping its calendar dataset:
- archive the original official calendar publication and its source URL, publication date, retrieval date and SHA-256;
- capture official year-start/Nowruz boundary and every Gregorian-to-Jalali day mapping for the complete year;
- compare the selected arithmetic engine against the official annual calendar for every day, not only a handful of Nowruz examples;
- compare weekday placement, month boundaries, leap-year/Esfand length, official holiday flags and occasion text;
- investigate and resolve every mismatch; no silent fallback to Intl, OS locale or a different library is allowed;
- store a machine-readable conformance report and test vectors in the repository.

If Borkowski/jalaali-js does not match the official published year for any supported date, do not ship that engine as the sole authority for that range. Reassess the engine or use a deliberately designed, versioned official-year boundary data model with fully tested date arithmetic. Never silently patch a single displayed date in the UI.

### 11.4 Annual update and offline operation

- Bundle verified official calendar datasets for the current year and at least the next published year in each signed Host release. At this point, 1405 and 1406 are the immediate required coverage targets; 1406 must not be treated as “not yet published.”
- Monitor the official publisher for each next annual publication and amendments. Prepare a signed dataset update independently of the main application release when practical; do not require a full app reinstall solely to update holidays.
- Dataset updates must be authenticated, signed, hash-checked, schema-validated, year-coverage-validated and rollback-capable. Never fetch and trust arbitrary holiday JSON at runtime.
- If the clinic is offline, all bundled supported-year calendar functions and holidays continue to work. If a future year has no verified dataset, show a clear “official calendar data for this year is not installed/verified” state; do not display an empty holiday list or claim that all dates are ordinary workdays.
- A calendar dataset update must not rewrite saved patient, appointment, referral, contract, receipt or payroll dates. It may update holiday/occasion metadata only. Any change to arithmetic semantics requires a separately versioned engine/schema migration and an explicit compatibility review.
- Keep a visible dataset version, covered years, source publication date and verification status in diagnostics/about information for supportability.

### 11.5 Host timezone and public display

The clinic business timezone remains an explicit IANA setting (default Asia/Tehran), not the Windows PC's arbitrary locale/timezone. All clients receive the same canonical clinic date from Host. The UI may localize Persian digits and names, but formatting must not alter the underlying date. The official calendar's date and weekday are the source for public-facing calendar presentation; clinic working-day overrides remain a separate overlay.

### 11.6 Revised implementation gate

The proof of concept must now include a complete official-calendar conformance harness and annual dataset loader/validator before the calendar engine can be accepted. Pinning jalaali-js@2.0.1 is only a candidate experiment, not a final production decision. No production dependency, date schema, PostgreSQL function, live data or SQLite clinic file is changed until the official-year conformance evidence is reviewed.


## 11.7 Primary-source retrieval confirmation — 2026-11-27

The official Center of Calendar website was checked directly on 2026-11-27:

- Official homepage: https://calendar.ut.ac.ir/
- The homepage links directly to the official 1406 calendar PDF: https://calendar.ut.ac.ir/documents/2139738/7092644/Calendar-1406-Edited.pdf/5544e23e-f7e7-50f7-4cbf-48ece1c607a2?t=1794908705458
- The homepage links directly to the official 1405 calendar PDF: https://calendar.ut.ac.ir/documents/2139738/7092644/Calendar-1405.pdf/64228cbb-f4de-dc32-4d2b-57db3c8e322f?t=1761972997587

The 1406 PDF itself is labeled the final version of the official national calendar. Its cover attributes extraction and preparation to the Calendar Center Council of the Institute of Geophysics, University of Tehran, and states that occasions are approved by the Public Culture Council. It records the year-transition instant as 23:54:43 Iran official time on Saturday 29 Esfand 1405 (20 March 2027), with 1 Farvardin 1406 on Sunday 21 March 2027. This is primary-source confirmation, not merely secondary reporting.

The direct official 1405 PDF is also listed on the same official homepage. These two PDFs are now the required source artifacts for the immediate 1405/1406 conformance work. The previous section 11.2 must therefore be read as a discovery/metadata warning, not as a statement that the official PDF cannot be located.

**Acquisition integrity remains a release task:** during the controlled data-ingestion step, download each PDF from the exact official links above, archive the original bytes in the repository's restricted calendar-source archive, record byte length, SHA-256, retrieval timestamp and HTTP metadata, then transcribe and independently review every day/holiday/occasion. The present web inspection verified the official homepage links and the 1406 PDF contents, but did not produce a local byte-for-byte archive or SHA-256. Do not mark source archival or full-year conformance VERIFIED until those artifacts exist.

The official calendar PDF is authoritative for the year-specific public dates and holiday/occasion data. It does not, by itself, prove that jalaali-js or any other arithmetic engine matches every official date; the complete year-by-year conformance harness in section 11.3 remains mandatory.


## 12. Disposable Host POC implementation update — 2026-11-27

A candidate Host-owned Borkowski implementation and PostgreSQL validator have been added on the isolated branch `implementation/postgresql-host-poc-20261127`:

- `host/src/calendar/jalali-date.mjs` implements canonical positive Jalali dates in the product range 0001..3177, conversion via Julian Day numbers, leap/month-length validation, day arithmetic, month arithmetic with the agreed clamp rule, and clinic-time-zone date acquisition. `Intl` is used only to obtain the clinic-local Gregorian civil date; it is not used as a Persian-calendar calculation authority.
- `host/migrations/0007_jalali_date_domain.sql` adds the same Borkowski leap-year calculation and a PostgreSQL `dr.jalali_date` domain. Runtime has only the execute/type privileges needed to validate dates; no patient table is created in this increment.
- The PostgreSQL domain uses `TEXT COLLATE "C"` with an exact ten-byte ASCII validator rather than a bounded `VARCHAR(10)` base type. PostgreSQL explicitly truncates over-length values when explicitly cast to `VARCHAR(n)`; preserving the original input lets the domain reject an overlong value instead of accidentally accepting a valid-looking prefix. See the PostgreSQL character-type casting rule in the official documentation: https://www.postgresql.org/docs/current/datatype-character.html.
- Unit and disposable integration tests compare JavaScript month-boundary decisions with PostgreSQL over boundary years and validate malformed/noncanonical dates, type checks, runtime access and rejection paths.

**Status: implementation committed; owner Windows/PostgreSQL verification pending.** The selected algorithm remains a candidate until the complete date-by-date conformance process against archived official annual calendar publications for 1405 and 1406 is completed. No annual holiday dataset, official PDF byte archive or source SHA-256 is claimed as verified by this code increment. No production application code or clinic data is changed.


## 12. Disposable Host POC implementation update — 2026-11-27

A candidate Host-owned Borkowski implementation and PostgreSQL validator are now committed on the isolated POC branch:

- `host/src/calendar/jalali-date.mjs` implements canonical positive Jalali dates in the product range 0001..3177, conversion via Julian Day numbers, leap/month-length validation, day arithmetic, month arithmetic with the documented clamp rule, and clinic-time-zone date acquisition. `Intl` is used only to obtain the clinic-local Gregorian civil date; it is not used as a Persian-calendar calculation authority.
- `host/migrations/0007_jalali_date_domain.sql` adds the corresponding Borkowski leap-year calculation and a PostgreSQL `dr.jalali_date` domain. Runtime has only the execute/type privileges needed to validate dates; no patient table is created in this increment.
- The PostgreSQL domain uses `TEXT COLLATE "C"` and exact ASCII/byte-length checks so that overlong input cannot be silently truncated by an explicit cast to `VARCHAR(10)`.
- Unit tests include every-day Jalali/Gregorian round trips across selected algorithm-cycle and range-boundary years. The disposable PostgreSQL integration test compares Host and database month-boundary results and exercises malformed date/domain/runtime permission cases.

**Verification status:** the owner's 2026-11-27 run passed syntax/configuration, Windows service-source compilation, and all 76 unit tests (77 discovered, one expected integration skip). The PostgreSQL integration phase initially stopped while parsing migration 0007 with SQLSTATE 42601 near `THEN`. The migration was rewritten cleanly in commit `cf3a088d1976256665eb9593b134dd6a23245456`; this repair has not yet been rerun by the owner.

The engine remains a candidate until complete day-by-day conformance against archived official annual calendar publications for 1405 and 1406 is completed. No official PDF byte archive, source SHA-256 or holiday dataset is claimed as verified. No production application code or clinic data is changed.
