# DR Clinic Host Preview — Windows technical preview

This is a separate, installable desktop preview for the PostgreSQL Host branch. It does not replace the current SQLite application and is not a production clinic application or sales release.

## What the preview lets you test

- Account login over pinned HTTPS to the loopback Host.
- Patient directory search with Host-side resource scoping and cursor-based paging.
- Patient demographic profile viewing and editing through separately permission-checked Host query/command routes with patient resource-scope enforcement.
- First-slice patient creation, including the server-generated file number and Jalali registration date.
- Patient form dropdowns for education, marital status and acquaintance are loaded from PostgreSQL; the Manager can add, reorder, reactivate or deactivate values, while inactive historical values remain preserved.
- Appointment schedule search with bounded Jalali ranges, doctor/status filters and keyset paging.
- Appointment create/edit/status/follow-up/cancel flows, prospect bookings and linking a prospect to a patient; Host-side scope, conflict and event-history checks remain authoritative.
- Duplicate national-ID handling and transaction/audit/idempotency behavior already covered by the PostgreSQL integration suite.

Treatments, insurance, accounting, inventory, payroll, backup/restore UI, LAN enrollment and the complete clinic workflow are not part of this sample yet. Official calendar holidays are displayed as warnings only; approved clinic workday rules, holiday exceptions and server-side eligibility enforcement are still open.

## Safety boundaries

- Installer accepts only a persistent database with a name ending in _poc. It rejects dr_host_integration_poc.
- Database schema changes are forward-only and checksum-protected. Installer does not drop schemas, truncate tables, reset counters or insert sample patients.
- Host service listens only on 127.0.0.1:48321 and uses the restricted dr_host_runtime database role.
- Existing SQLite application, its database and installed release are not changed.
- Patient creation is governed by the exact assignable `patient.profile.create` permission; primary-doctor assignment is additionally checked against the actor's doctor resource scope.
- Patient dropdown lookup requires `patient.form_options.view`; new receptionist/doctor/assistant presets include this read permission. Existing accounts must be granted it explicitly by a Manager. `clinic.options.add` and `clinic.options.edit` are fixed Manager-only commands, and removed option values are retained for existing patient records.
- Use synthetic data only. Do not enter real patient information into the preview database.

## Prerequisites

- Windows 11 x64, Windows PowerShell 5.1 or later, and an elevated terminal.
- Node.js v26.13.1 on PATH.
- Root dependencies installed (Electron 45.2.3 and electron-builder 26.18.1).
- Host dependencies installed in host/node_modules.
- Existing local PostgreSQL 18 POC database and its dr_host_migrator and dr_host_runtime roles.
- The .NET Framework C# compiler used by the existing Host service wrapper.

## Build and install

From the repository root, run:

    .\host\scripts\install-host-preview.ps1 -DatabaseName dr_host_poc

The installer asks for the exact database name and the dr_host_migrator password. On a completely empty POC database, it then runs the first-Manager bootstrap, which asks for a Manager username, display name and password. The existing Host service installer asks separately for the restricted Runtime-role password.

The installer:
1. applies pending migrations only;
2. inspects bootstrap state and creates the first Manager only when all clinic/user tables are empty;
3. builds the separate NSIS Host Preview package;
4. installs or validates the local Host service if it is not already installed and correctly configured for the same POC database;
5. copies the public trust bundle into the current Windows user's device folder only when absent or identical;
6. runs a certificate-pinned HTTPS readiness probe;
7. launches the preview desktop installer.

Run PowerShell elevated as the same Windows user who will use the preview. Do not use a different administrator account, because the device private key is protected by DPAPI CurrentUser.

Device key:
%LOCALAPPDATA%\DR Clinic\Device\device-identity.json

Public trust bundle:
%LOCALAPPDATA%\DR Clinic\Device\host-trust.json

The Host TLS private key and service configuration are separately protected with DPAPI LocalMachine under ProgramData.

## Suggested owner test

1. Log in with the first Manager created during bootstrap.
2. Search the synthetic patient rows already present in dr_host_poc.
3. Create a synthetic patient with a unique ten-digit test value, not a real person's national ID.
4. Verify the returned file number and Jalali registration date.
5. Search by the new file number and verify the row appears exactly once.
6. Try the same national ID again and verify the duplicate warning.
7. In the Manager-only workday panel, configure all seven weekdays with the clinic's actual hours; do not copy the example test hours unless they match the clinic.
8. Add a dated closed exception and verify a synthetic booking on that date is rejected; add an open exception with special hours and verify only an appointment fully inside those hours succeeds.
9. Verify an appointment before/after the allowed interval is rejected by the Host, not merely hidden by the UI.
10. Send feedback about form fields, Persian copy, spacing, list columns and workflow.

The persistent preview data remains in dr_host_poc after closing or uninstalling the preview. The automated integration harness uses a different disposable database.

## Removal

- Remove DR Clinic Host Preview from Windows Settings > Apps.
- From an elevated PowerShell window in the repository, run:

    .\host\scripts\uninstall-host-preview.ps1

This removes only the Windows service registration. ProgramData configuration, Host TLS identity, trust material, device key, logs and PostgreSQL data are deliberately retained for recovery. No SQLite data is touched.
