import { registerPatientProfileCreateCommand } from './patient-profile.mjs';
import { registerPatientProfileEditCommand } from './patient-profile-edit.mjs';
import { registerPatientProfileArchiveCommand } from './patient-profile-archive.mjs';

export function createCoreCommandRegistry() {
  const registry = new Map();
  registerPatientProfileCreateCommand(registry);
  registerPatientProfileEditCommand(registry);
  registerPatientProfileArchiveCommand(registry);
  return registry;
}
