import { registerPatientProfileCreateCommand } from './patient-profile.mjs';
import { registerPatientProfileEditCommand } from './patient-profile-edit.mjs';
import { registerPatientProfileArchiveCommand } from './patient-profile-archive.mjs';
import { registerPatientMedicalHistoryCommand } from './patient-medical-history.mjs';
import { registerPatientDentalChartCommand } from './patient-dental-chart.mjs';

export function createCoreCommandRegistry() {
  const registry = new Map();
  registerPatientProfileCreateCommand(registry);
  registerPatientProfileEditCommand(registry);
  registerPatientProfileArchiveCommand(registry);
  registerPatientMedicalHistoryCommand(registry);
  registerPatientDentalChartCommand(registry);
  return registry;
}
