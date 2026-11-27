import { registerPatientProfileCreateCommand } from './patient-profile.mjs';
import { registerPatientProfileEditCommand } from './patient-profile-edit.mjs';

export function createCoreCommandRegistry() {
  const registry = new Map();
  registerPatientProfileCreateCommand(registry);
  registerPatientProfileEditCommand(registry);
  return registry;
}
