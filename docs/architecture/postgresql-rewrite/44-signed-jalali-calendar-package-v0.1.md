# Signed annual Jalali calendar packages

## User-facing date contract

The clinic application accepts and displays Solar Hijri (Jalali) dates only. Gregorian dates are an internal persistence and computation aid; they must not be returned by user-facing queries or rendered in the UI. The Jalali value remains the authoritative value entered by clinic staff.

The calendar engine is bundled with the application and performs deterministic Jalali/Gregorian conversion locally. Annual holiday and occasion data is separate from that engine, so a new annual calendar can be installed without changing date arithmetic or reinstalling the application.

## Package format

The feed returns one JSON envelope:

```json
{
  "payload": {
    "schemaVersion": 1,
    "calendar": "jalali",
    "year": 1406,
    "revision": "official-1406.1",
    "publishedAt": "2026-11-27T08:00:00.000Z",
    "events": [
      {
        "date": "1406-01-01",
        "title": "نوروز",
        "type": "official_holiday"
      }
    ]
  },
  "signature": "<Ed25519 signature encoded as base64url>"
}
```

Allowed event types are `official_holiday`, `occasion`, and `school_holiday`. Every event date must be a valid Jalali date in the envelope year. Event titles are limited to 180 characters and duplicate date/title pairs are rejected.

The signature is Ed25519 over the UTF-8 bytes of the canonical JSON serialization of `payload`: object keys sorted lexicographically at every level, arrays kept in their original order, and JSON string/number/boolean/null serialization. The signature is not over the complete envelope.

## Host configuration

Configure these environment variables for the Host service:

- `DR_CALENDAR_FEED_URL`: HTTPS URL template containing exactly a `{year}` placeholder, for example `https://calendar.example.invalid/api/jalali/{year}`.
- `DR_CALENDAR_PUBLIC_KEY_PEM`: pinned Ed25519 public key in PEM SubjectPublicKeyInfo format. This key is provisioned with the trusted Host deployment, not downloaded from the feed.

The example domain above is a placeholder, not a live provider. The Host deliberately has no untrusted default feed or embedded third-party holiday source. Until the clinic deployment is configured with its chosen authoritative calendar publisher and pinned public key, refresh fails closed with `CALENDAR_UPDATES_NOT_CONFIGURED`.

## Refresh and query

- Manager-authorized command: `calendar.dataset.refresh`, payload `{ "year": 1406 }`. Omit `year` to refresh the current clinic-local Jalali year.
- Read permission/query: `calendar.events.view`, criteria `{ "year": 1406 }`.
- Downloads require HTTPS, reject redirects, cap the response at 2 MiB, validate the JSON schema, and verify the Ed25519 signature before any database write.
- Installed datasets are versioned by year/revision. A partial unique index permits one active revision per year. Event rows are immutable and retain both Jalali and Gregorian dates.
- The preview UI offers download/update and read-from-database actions. The renderer receives Jalali dates only.

## Legacy date migration

The Host performs a repeatable, transactional backfill before listening for requests. It fills only missing Gregorian equivalents and never rewrites Jalali source dates. Existing rows are left nullable in the schema until this backfill has completed across deployed databases; tightening equality/NOT NULL constraints is a later migration step.
