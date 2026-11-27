import test from 'node:test';
import assert from 'node:assert/strict';
import { archivePatientProfile, registerPatientProfileArchiveCommand } from '../src/commands/patient-profile-archive.mjs';

test('patient records cannot be deactivated through legacy archive entry points', async () => {
  await assert.rejects(
    archivePatientProfile({ client: { query: async () => { throw new Error('Database must not be touched'); } }, payload: {} }),
    (error) => error.code === 'PATIENT_FILES_PERMANENT' && error.status === 409,
  );
  assert.throws(() => registerPatientProfileArchiveCommand(new Map()), /permanently disabled/);
});
