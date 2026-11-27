# Doctor performance and payroll statement foundation v0.1

## Doctor performance report
The Manager selects an inclusive Jalali start and end date and may select one doctor. The report shows treatment count, service breakdown, per-treatment date and service, patient charge, patient receipts allocated to that treatment, insurer receivable, insurer remittance allocations and outstanding balances. Summary totals cover the complete selected range even when treatment details are paginated.

The UI accepts and displays Jalali dates only. Gregorian dates are derived internally for PostgreSQL date filtering and ordering. Each report range is limited to 367 inclusive days. Money is integer Rial and must be labelled ریال / IRR; no Toman conversion is permitted.

Patient payments count as treatment collection only when allocated to that treatment charge. Unapplied prepayment remains a patient credit and must not be counted as money received for a particular treatment. Insurer collection counts only through insurer settlement allocations. Unposted treatment amounts remain zero; the report must never infer a tariff amount as a received payment.

The query uses the explicit report.doctor.performance.view permission and is Manager-only until doctor resource scopes are fully enforced. The Host exposes no arbitrary SQL.

## Professional payroll statement
A payslip is an immutable period snapshot, not a live recalculation. It should contain clinic branding, employee identity and position, Jalali payroll period, compensation model and effective rate, approved shifts and attendance, normal/overtime units, gross base pay, commissions, bonuses, allowances, additions, deductions, advances, prior balance, paid-to-date and net payable. Every line carries category, explanation, Rial amount and source reference. Corrections are append-only with reason and actor; an issued slip retains its exact calculation inputs and totals. Sensitive bank/card details are excluded from the printed slip. PDF output includes issue date, page number, employee acknowledgement and manager approval fields.
