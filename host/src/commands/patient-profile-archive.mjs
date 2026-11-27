import { CommandAuthorizationError } from '../security/command-authorization.mjs';

export async function archivePatientProfile() {
  throw new CommandAuthorizationError('PATIENT_FILES_PERMANENT', 409);
}

export function registerPatientProfileArchiveCommand() {
  throw new TypeError('Patient archive/deactivation is permanently disabled.');
}
