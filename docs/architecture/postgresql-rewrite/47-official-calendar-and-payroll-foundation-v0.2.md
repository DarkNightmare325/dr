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
