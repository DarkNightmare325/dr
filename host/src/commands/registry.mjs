import { registerPatientProfileCreateCommand } from './patient-profile.mjs';

export function createCoreCommandRegistry() {
  const registry = new Map();
  registerPatientProfileCreateCommand(registry);
  return registry;
}
