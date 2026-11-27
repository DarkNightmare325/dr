import { registerPatientProfileCreateCommand } from './patient-profile.mjs';
import { registerPatientProfileEditCommand } from './patient-profile-edit.mjs';
import { registerPatientMedicalHistoryCommand } from './patient-medical-history.mjs';
import { registerPatientDentalChartCommand } from './patient-dental-chart.mjs';
import { registerTreatmentCreateCommand } from './treatment-create.mjs';
import { registerTreatmentClinicalEditCommand } from './treatment-clinical-edit.mjs';
import { registerInsuranceOnlyTreatmentCommand } from './treatment-create.mjs';
import { registerInsuranceCatalogCommands } from './insurance-catalog.mjs';
import { registerFinanceCommands } from './finance-ledger.mjs';
import { registerClinicServiceCommands } from './clinic-service-catalogue.mjs';
import { registerCalendarCommands } from './calendar-dataset.mjs';
import { registerAppointmentCommands } from './appointments.mjs';
import { registerPayrollCommands } from './payroll.mjs';
import { registerDoctorCommissionCommands } from './doctor-commission.mjs';
import { registerDoctorCommissionAccrualCommand } from './doctor-commission-accruals.mjs';
import { registerStaffDirectoryCommand } from './staff-directory.mjs';
import { registerClinicExpenseCommand } from './clinic-expenses.mjs';

export function createCoreCommandRegistry() {
  const registry = new Map();
  registerPatientProfileCreateCommand(registry);
  registerPatientProfileEditCommand(registry);
  registerPatientMedicalHistoryCommand(registry);
  registerPatientDentalChartCommand(registry);
  registerTreatmentCreateCommand(registry);
  registerTreatmentClinicalEditCommand(registry);
  registerInsuranceOnlyTreatmentCommand(registry);
  registerInsuranceCatalogCommands(registry);
  registerFinanceCommands(registry);
  registerClinicServiceCommands(registry);
  registerCalendarCommands(registry);
  registerAppointmentCommands(registry);
  registerPayrollCommands(registry);
  registerDoctorCommissionCommands(registry);
  registerDoctorCommissionAccrualCommand(registry);
  registerStaffDirectoryCommand(registry);
  registerClinicExpenseCommand(registry);
  return registry;
}
