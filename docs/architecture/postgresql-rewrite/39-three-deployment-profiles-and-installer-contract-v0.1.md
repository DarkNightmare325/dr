# 39 — Three Deployment Profiles and Installer Contract v0.1

## Status

**Owner-confirmed deployment requirement — 2026-11-27.**

This document formalizes the owner's clarification that DR must support exactly three practical deployment profiles using one product architecture and one Client application. It supplements document 30; it does not authorize production cutover, LAN exposure of the current POC, or live-clinic migration.

## 1. Canonical deployment profiles

One clinic installation has exactly one active authoritative Host service and one PostgreSQL database. Any visible Electron UI, including a UI running on the Host computer, is a Client of that Host. No Client connects directly to PostgreSQL.

### Profile A — Standalone (one computer)

A single laptop/PC runs both:
- PostgreSQL service, bound to loopback only;
- DR Host service;
- DR Client desktop application.

The Client talks to the local Host API through loopback HTTPS. The UI and Host are separate processes with separate lifecycle/privileges. Closing the Client window or logging out of the desktop session must not stop the Host, database or scheduled backups. The clinic can operate without a LAN or Internet connection.

No remote Client is enrolled in this profile. If additional computers are later added, the installation is deliberately transitioned to Profile B.

### Profile B — Host + Client on the primary laptop, remote Clients on other computers

The primary laptop runs:
- PostgreSQL service, bound to loopback only;
- DR Host service/API;
- DR Client desktop application for the staff member using the primary laptop.

Every other clinic computer runs only the DR Client application and connects to the primary laptop's Host API over the clinic LAN using authenticated HTTPS and enrolled device identity.

The primary laptop is simultaneously the server and a workstation. Its own Client uses the same API, authentication, authorization, validation and transaction path as all remote Clients. There is no privileged local UI-to-database shortcut.

The primary laptop must remain powered on, awake and connected to the clinic LAN while remote Clients need the system. If it shuts down or its Host service is unavailable, remote Clients must fail closed and show Host unavailable; they must not create local clinic databases or accept offline business writes.

### Profile C — Dedicated Host computer/server, separate Clients

A dedicated server or designated computer runs:
- PostgreSQL service, bound to loopback only;
- DR Host service/API;
- backup, restore, scheduled maintenance and Host diagnostics.

The dedicated Host does not need to have the Electron Client installed or be used as a staff workstation. Clinic workstations run only the DR Client and connect over authenticated HTTPS on the clinic LAN.

Installing an optional administrative Client on the Host machine may be supported later, but it is not required for Profile C and does not create a separate privileged access path.

## 2. Product artifacts and installation choices

There is one Client product, not separate standalone/LAN/server Client codebases.

The installer experience must offer these deliberate roles:

| Installer choice | Installs | Intended profile |
|---|---|---|
| **Complete — this computer only** | PostgreSQL + Host service + Client | Profile A |
| **Complete — primary clinic computer** | PostgreSQL + Host service + Client + LAN Host configuration | Profile B |
| **Host only** | PostgreSQL + Host service + backup/restore operations; no Client UI required | Profile C |
| **Client only** | Electron UI, API adapter and device enrollment; no PostgreSQL, database, Host service, migration identity or business-data fallback | Profiles B and C remote computers |

A unified signed setup wizard may expose these four choices. Internally, Host and Client remain separate installable components so they can be independently installed, updated and repaired.

A Client-only installer must never silently initialize a new clinic database. It must require an explicit trusted Host address/fingerprint or approved discovery/enrollment flow.

## 3. Shared runtime and security invariants

These rules apply to all three profiles:

1. Exactly one active Host service is authoritative for a clinic at a time. Two Hosts must not concurrently accept writes against the same clinic database.
2. PostgreSQL listens only on Host loopback. Only the Host service receives PostgreSQL credentials and opens database connections.
3. Host-local and remote Clients use the same versioned Host API and the same authentication, device-trust, authorization, validation, audit, idempotency and transaction pipeline.
4. The Host API uses HTTPS even for Host-local Client traffic. Remote access additionally requires a trusted Host certificate and an enrolled/revocable device identity.
5. No Client receives database credentials, database files, migration credentials or an independent writable SQLite clinic database.
6. No Internet dependency is introduced. Profile A needs neither LAN nor Internet. Profiles B and C need only the clinic's private LAN for local operations; cloud services are not required for normal clinic use.
7. A network/Host failure never becomes a local writable fallback. Unsaved UI input may be retained transiently, but no mutation is reported successful without a Host commit.
8. Host service lifecycle is independent of Electron windows and interactive desktop login. Closing a Client must not stop PostgreSQL, Host, backup scheduling or recovery operations.
9. Host and Client versions must follow an explicit compatibility contract. An incompatible Client is denied writes with an actionable update message.
10. Stable clinic identity is preserved across profile changes. A mode change is not a new clinic and must not reset patient/treatment/accounting sequences or create duplicate business data.

## 4. Supported profile transitions

### Profile A → Profile B

This is an in-place topology expansion on the same primary computer:
- keep the existing PostgreSQL database, clinic identity, Host service, counters, backups and local Client;
- enable the approved LAN Host listener and firewall scope only after HTTPS certificate trust, device enrollment, session and revocation controls are implemented;
- enroll each additional Client device with explicit Manager approval;
- verify that the Host-local and remote Client use the same API;
- do not move or copy the authoritative database to each Client.

The current loopback-only POC must not be made LAN-accessible by changing its bind address alone. The complete security gate is mandatory.

### Profile B → Profile C

This is a controlled Host replacement/move, not a live dual-Host state:
- stop new writes and place the source Host into a maintenance/cutover state;
- create and verify an encrypted, consistent backup including database, attachments, clinic identity and required secret/recovery material;
- restore to the destination Host in isolation;
- validate schema compatibility, clinic identity, counts, Rial totals, high-water marks, attachments and Host readiness;
- explicitly transfer/renew Host trust and re-enroll or re-trust Clients according to the device-certificate policy;
- enable the destination Host as the only active Host;
- retain the original source intact and recoverable until post-cutover acceptance is complete;
- never run both Hosts as writable authorities for the same clinic.

Profile C → Profile B (or A) is also a controlled Host migration/restore operation; it is not implemented by copying a live PostgreSQL data directory while the service is running.

## 5. Installation and operational acceptance matrix

| Acceptance check | A: Standalone | B: Primary laptop + Clients | C: Dedicated Host |
|---|---:|---:|---:|
| Host and PostgreSQL start without user login | Required | Required | Required |
| Local/remote UI uses same Host API | Local UI | Host UI + remote UIs | Remote UIs |
| PostgreSQL unreachable from other PCs | Required | Required | Required |
| Client-only machine has no PostgreSQL/DB credentials | N/A | Required | Required |
| Internet disconnected, local workflows continue | Required | Required | Required |
| Host service survives Client close/logout | Required | Required | Required |
| Multiple Clients see committed shared data | N/A | Required | Required |
| Host/network failure creates no offline writes | Required | Required | Required |
| Daily backup runs without any Client window | Required | Required | Required |
| Upgrade/restore preserves clinic identity and data | Required | Required | Required |

Additional profile-specific tests:
- **A:** install on a clean Windows 11 laptop with no preinstalled Node.js/PostgreSQL; complete setup and login without Internet; close/reopen Client and reboot Windows while verifying Host/database persistence.
- **B:** use the primary laptop as a working Client while at least two remote Clients perform concurrent actions; disconnect/reconnect LAN during a mutation and verify definitive commit outcome/idempotent retry.
- **C:** install Host-only on a clean Windows 11 server computer with no Electron UI; administer it from remote Client; restore to a replacement Host and prove the source remains intact and cannot continue as a second writable Host.

## 6. Current implementation status

The current disposable POC proves only a localhost-bound Node Host skeleton and a PostgreSQL foundation. It does **not** yet implement:
- Windows service installation/supervision;
- Host/Client installers or profile selection;
- authenticated HTTPS or LAN binding;
- device enrollment, certificate trust or revocation;
- user login/session persistence;
- the typed business command/query API;
- Client API adapter or Electron migration;
- backup/restore and Host profile transition automation.

Therefore no profile is yet verified as an installable product. The first validated target is to implement POC-2 security and API prerequisites without weakening the loopback-only POC safety boundary, then prove the three profiles in disposable clean Windows environments before packaging.

## 7. Owner confirmation

The owner explicitly confirmed these three target profiles on 2026-11-27:
- one laptop with Host + Client;
- one primary laptop with Host + Client plus other computers running Client only;
- a dedicated Host/server with other computers running Client only.

This is a fixed product requirement, not an optional deployment suggestion.
