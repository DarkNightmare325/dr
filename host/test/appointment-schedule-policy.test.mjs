import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  assertAppointmentWithinClinicSchedule,
  normalizeAppointmentSchedulePolicyPayload,
  registerAppointmentSchedulePolicyCommand,
} from '../src/commands/appointment-schedule-policy.mjs';

const USER_ID = '55555555-5555-4555-8555-555555555555';
const EXCEPTION_ID = '66666666-6666-4666-8666-666666666666';

function weeklyPayload() {
  return {
    kind: 'weekly',
    days: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      isOpen: weekday !== 5,
      intervals: weekday === 5 ? [] : [{ opensAt: '09:00', closesAt: '13:00' }, { opensAt: '14:00', closesAt: '18:00' }],
    })),
  };
}

function scheduleClient({ configured = true, dayOpen = true, exception = null, windows = [] } = {}) {
  const calls = [];
  return {
    calls,
    client: {
      async query(sql, params = []) {
        const statement = String(sql);
        calls.push({ statement, params });
        if (statement.includes('pg_advisory_xact_lock_shared')) return { rowCount: 1, rows: [] };
        if (statement.includes('FROM dr.appointment_schedule_policy')) {
          return configured ? { rowCount: 1, rows: [{ is_open: dayOpen }] } : { rowCount: 0, rows: [] };
        }
        if (statement.includes('FROM dr.appointment_schedule_exceptions')) {
          return exception ? { rowCount: 1, rows: [exception] } : { rowCount: 0, rows: [] };
        }
        if (statement.includes('FROM dr.appointment_schedule_exception_hours')
          || statement.includes('FROM dr.appointment_weekly_hours')) {
          return { rowCount: windows.length, rows: windows };
        }
        throw new Error('Unexpected schedule SQL: ' + statement);
      },
    },
  };
}

test('weekly policy requires all seven unique days and non-overlapping intervals', () => {
  const normalized = normalizeAppointmentSchedulePolicyPayload(weeklyPayload());
  assert.equal(normalized.days.length, 7);
  assert.deepEqual(normalized.days[0].intervals.map((row) => row.opensAt), ['09:00:00', '14:00:00']);
  assert.throws(() => normalizeAppointmentSchedulePolicyPayload({
    ...weeklyPayload(), days: weeklyPayload().days.slice(1),
  }), { code: 'INVALID_APPOINTMENT_WEEKLY_SCHEDULE' });
  assert.throws(() => normalizeAppointmentSchedulePolicyPayload({
    kind: 'weekly',
    days: weeklyPayload().days.map((day) => day.weekday === 0
      ? { ...day, intervals: [{ opensAt: '09:00', closesAt: '12:00' }, { opensAt: '11:00', closesAt: '15:00' }] }
      : day),
  }), { code: 'OVERLAPPING_APPOINTMENT_WORKING_INTERVALS' });
});

test('manager schedule update replaces the complete weekly rule set in one command operation', async () => {
  const registry = registerAppointmentSchedulePolicyCommand(new Map());
  const command = registry.get('appointment.schedule_policy.update');
  assert.ok(command);
  assert.equal(command.permissionId, 'appointment.schedule_policy.update');
  assert.equal(await command.assertScope({ actor: { isManager: false } }), false);
  assert.equal(await command.assertScope({ actor: { isManager: true } }), true);
  const insertedDays = [];
  const insertedIntervals = [];
  const client = {
    async query(sql, params = []) {
      const statement = String(sql);
      if (statement.includes('pg_advisory_xact_lock(')) return { rowCount: 1, rows: [] };
      if (statement.includes('INSERT INTO dr.appointment_schedule_policy')) return { rowCount: 1, rows: [] };
      if (statement === 'DELETE FROM dr.appointment_weekly_schedule') return { rowCount: 7, rows: [] };
      if (statement.includes('INSERT INTO dr.appointment_weekly_schedule')) {
        insertedDays.push(params);
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('INSERT INTO dr.appointment_weekly_hours')) {
        insertedIntervals.push(params);
        return { rowCount: 1, rows: [] };
      }
      throw new Error('Unexpected policy update SQL: ' + statement);
    },
  };
  const output = await command.operation({ client, actor: { userId: USER_ID }, payload: weeklyPayload() });
  assert.equal(insertedDays.length, 7);
  assert.equal(insertedIntervals.length, 12);
  assert.equal(output.result.status, 'updated');
  assert.equal(output.auditDetails.configuredWeekdays, 7);
});

test('unconfigured weekly policy fails closed before an appointment can be booked', async () => {
  const { client } = scheduleClient({ configured: false });
  await assert.rejects(() => assertAppointmentWithinClinicSchedule(client, {
    dateGregorian: '2026-03-21', startTime: '10:00:00', durationMinutes: 30,
  }), { code: 'APPOINTMENT_SCHEDULE_NOT_CONFIGURED', status: 503 });
});

test('weekly closed days and out-of-hours times are rejected by the Host policy', async () => {
  const closed = scheduleClient({ dayOpen: false });
  await assert.rejects(() => assertAppointmentWithinClinicSchedule(closed.client, {
    dateGregorian: '2026-03-21', startTime: '10:00:00', durationMinutes: 30,
  }), { code: 'APPOINTMENT_DAY_CLOSED', status: 409 });

  const outside = scheduleClient({
    windows: [
      { opens_at: '09:00:00', closes_at: '12:00:00' },
      { opens_at: '14:00:00', closes_at: '18:00:00' },
    ],
  });
  await assert.rejects(() => assertAppointmentWithinClinicSchedule(outside.client, {
    dateGregorian: '2026-03-21', startTime: '12:00:00', durationMinutes: 30,
  }), { code: 'APPOINTMENT_OUTSIDE_WORKING_HOURS', status: 409 });
});

test('a dated open exception can reopen a normally closed day with its own hours', async () => {
  const { client } = scheduleClient({
    dayOpen: false,
    exception: { id: EXCEPTION_ID, mode: 'open' },
    windows: [{ opens_at: '10:00:00', closes_at: '13:00:00' }],
  });
  const result = await assertAppointmentWithinClinicSchedule(client, {
    dateGregorian: '2026-03-21', startTime: '10:30:00', durationMinutes: 45,
  });
  assert.deepEqual(result, { policyMode: 'exception' });
});

test('a dated closure exception overrides an open weekly day', async () => {
  const { client } = scheduleClient({
    dayOpen: true,
    exception: { id: EXCEPTION_ID, mode: 'closed' },
  });
  await assert.rejects(() => assertAppointmentWithinClinicSchedule(client, {
    dateGregorian: '2026-03-21', startTime: '10:00:00', durationMinutes: 30,
  }), { code: 'APPOINTMENT_EXCEPTION_CLOSED', status: 409 });
});


test('dated exception updates and removals are audited with the supplied reason', async () => {
  const registry = registerAppointmentSchedulePolicyCommand(new Map());
  const command = registry.get('appointment.schedule_policy.update');
  const insertedWindows = [];
  const client = {
    async query(sql, params = []) {
      const statement = String(sql);
      if (statement.includes('pg_advisory_xact_lock(')) return { rowCount: 1, rows: [] };
      if (statement.includes('INSERT INTO dr.appointment_schedule_exceptions')) {
        return { rowCount: 1, rows: [{ id: EXCEPTION_ID }] };
      }
      if (statement.includes('DELETE FROM dr.appointment_schedule_exception_hours')) return { rowCount: 0, rows: [] };
      if (statement.includes('INSERT INTO dr.appointment_schedule_exception_hours')) {
        insertedWindows.push(params);
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('DELETE FROM dr.appointment_schedule_exceptions')) {
        return { rowCount: 1, rows: [{ id: EXCEPTION_ID }] };
      }
      throw new Error('Unexpected exception policy SQL: ' + statement);
    },
  };
  const saved = await command.operation({
    client, actor: { userId: USER_ID },
    payload: {
      kind: 'exception.set', dateJalali: '1405-01-13', mode: 'open',
      reason: 'فعالیت ویژه مطب', intervals: [{ opensAt: '10:00', closesAt: '14:00' }],
    },
  });
  assert.equal(saved.result.entityId, EXCEPTION_ID);
  assert.equal(saved.result.mode, 'open');
  assert.equal(insertedWindows.length, 1);
  assert.deepEqual(saved.auditDetails.intervals, [{ opensAt: '10:00:00', closesAt: '14:00:00' }]);
  assert.equal(saved.auditDetails.reason, 'فعالیت ویژه مطب');

  const removed = await command.operation({
    client, actor: { userId: USER_ID },
    payload: {
      kind: 'exception.remove', dateJalali: '1405-01-13', reason: 'اصلاح تعطیلی ثبت‌شده',
    },
  });
  assert.equal(removed.result.status, 'removed');
  assert.equal(removed.auditDetails.reason, 'اصلاح تعطیلی ثبت‌شده');
});

test('migration creates least-privilege Manager-only appointment workday policy tables', async () => {
  const migration = (await readFile(new URL('../migrations/0066_appointment_workday_policy.sql', import.meta.url), 'utf8'))
    .replace(/\r\n/g, '\n');
  assert.match(migration, /'appointment\.schedule_policy\.update'[\s\S]*?FALSE/);
  for (const table of [
    'appointment_schedule_policy',
    'appointment_weekly_schedule',
    'appointment_weekly_hours',
    'appointment_schedule_exceptions',
    'appointment_schedule_exception_hours',
  ]) assert.match(migration, new RegExp('CREATE TABLE dr\\.' + table));
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON TABLE dr\.appointment_schedule_policy TO dr_host_runtime/);
  assert.match(migration, /ON DELETE CASCADE/);
});
