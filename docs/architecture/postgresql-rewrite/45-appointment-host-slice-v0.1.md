# Appointment scheduling Host slice v0.1

## Data and date contract

Appointments are stored in `dr.appointments`; status/history transitions are append-only in `dr.appointment_events`. The business date is always entered and returned as Jalali. A Gregorian DATE is stored alongside it only for database arithmetic, ordering and schedule-conflict checks.

A booking may reference an existing active patient or remain a prospect with immutable name/phone snapshots. Linking a prospect to a patient sets only the patient FK; it does not overwrite the prospect snapshot or the original creator metadata.

## Commands

- `appointment.create`: create an appointment or prospective booking.
- `appointment.edit`: edit date, local time, doctor, duration, reason, estimated amount, follow-up text and allowed status transitions.
- `appointment.cancel`: cancel with a required reason.
- `appointment.archive`: soft archive without deleting appointment or event history.
- `appointment.patient_link`: attach an active patient to a prospect appointment without recreating it.
- `appointment.schedule_policy.update`: Manager-only replacement of the weekly clinic working schedule and set/removal of dated open/closed exceptions.

Each command uses the same transaction, authorization, audit and idempotency boundary as other Host operations. Events preserve previous/new Jalali date, local time, status and a bounded before/after change snapshot.

## Schedule rules

- Appointment duration is 5 to 1440 minutes.
- Active appointments for the same doctor cannot overlap, including appointments crossing midnight.
- A patient with an existing patient link cannot hold overlapping active appointments with different doctors either; the patient-wide check also includes midnight-crossing intervals.
- Schedule mutations acquire transaction-scoped advisory locks for the doctor and, when linked, the patient. Namespaced lock keys are acquired in a stable sorted order before conflict checks, so simultaneous cross-doctor bookings serialize without a lock-order cycle.
- The Manager defines a clinic-wide weekly work schedule for all seven weekdays, with up to four non-overlapping local-time intervals on each open day. The Host rejects bookings until every weekday has an explicit open/closed setting.
- A dated exception overrides the weekly policy for one Jalali date: `closed` closes the clinic for that date; `open` defines special hours even when the weekly day is normally closed. A reason is required and the action is audited.
- Booking/rescheduling takes a shared transaction-scoped schedule-policy lock before reading day/exception hours; the Manager policy update takes the matching exclusive lock, so the booking cannot race a policy edit. The booking must fit completely inside one approved interval.
- Official calendar holidays are displayed as information only. They do not automatically close the clinic; the Manager must add a dated closure exception when the clinic is actually closed. Initial POC policy is clinic-wide, not doctor-specific; intervals cannot cross midnight.
- Cancelled, no-show, completed and archived appointments do not reserve a slot.
- Status transitions are explicit; completed and no-show are terminal, and cancellation is a separate command with a reason.
- Schedule queries require a Jalali date or range, cap a range at 63 inclusive days, support doctor/patient/status filters and use stable keyset pagination.

## Database access

Runtime receives appointment SELECT/INSERT/UPDATE and appointment-event SELECT/INSERT only. Appointment event UPDATE/DELETE is blocked by a database trigger. The runtime receives only `id`, `full_name` and `status` from staff identity for doctor scheduling; HR and compensation fields remain denied.
