import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { registerPatientDirectoryQuery } from './patient-directory.mjs';
import { registerPatientProfileQuery } from './patient-profile.mjs';
import { registerPatientFormOptionsQuery } from './patient-form-options.mjs';
import { registerPatientMedicalHistoryQuery } from './patient-medical-history.mjs';
import { registerPatientDentalChartQuery } from './patient-dental-chart.mjs';
import { registerTreatmentPatientHistoryQuery } from './treatment-patient-history.mjs';
import { registerInsuranceDirectoryQuery, registerPatientInsuranceReferralQuery } from './insurance-catalog.mjs';
import { registerInsuranceTariffQuery } from './insurance-tariff.mjs';
import { registerPatientFinanceQuery, registerInsurerReceivablesQuery } from './patient-finance.mjs';
import { registerClinicServiceDirectoryQuery } from './clinic-service-catalogue.mjs';
import { registerCalendarEventsQuery } from './calendar-events.mjs';
import { registerAppointmentScheduleQuery } from './appointments.mjs';
import { registerDoctorPerformanceReportQuery } from './doctor-performance-report.mjs';
import { registerPayrollStatementQuery } from './payroll-statements.mjs';
import { registerDoctorCommissionQuery } from './doctor-commission.mjs';
import { registerStaffDirectoryQuery } from './staff-directory.mjs';
import { registerStaffCompensationQuery } from './staff-compensation.mjs';
import { registerStaffShiftRosterQuery } from './staff-shift-roster.mjs';
import { registerClinicExpenseQuery } from './clinic-expenses.mjs';
import { registerInventoryCatalogQuery, registerInventoryMovementQuery } from './inventory.mjs';
import { registerDashboardQueries } from './dashboard.mjs';
import { registerUserPermissionViewQuery } from './user-permissions.mjs';
import { registerWorkdayDateQuery } from './workdays.mjs';
import { registerInstallmentQueries } from './installments.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const QUERY_ID = 'user.directory.view';

function encodeCursor(row) {
  return Buffer.from(JSON.stringify({
    version: 1,
    usernameNormalized: row.username_normalized,
    userId: row.user_id,
  }), 'utf8').toString('base64url');
}

function decodeCursor(value) {
  if (value === null) return null;
  let decoded;
  try {
    const json = Buffer.from(value, 'base64url').toString('utf8');
    decoded = JSON.parse(json);
    if (Buffer.from(json, 'utf8').toString('base64url') !== value) throw new Error('Non-canonical cursor.');
  } catch {
    throw new QueryAuthorizationError('INVALID_QUERY_CURSOR', 400);
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)
    || Object.keys(decoded).sort().join(',') !== 'userId,usernameNormalized,version'
    || decoded.version !== 1
    || typeof decoded.usernameNormalized !== 'string'
    || decoded.usernameNormalized.length < 2 || decoded.usernameNormalized.length > 80
    || typeof decoded.userId !== 'string' || !UUID_PATTERN.test(decoded.userId)) {
    throw new QueryAuthorizationError('INVALID_QUERY_CURSOR', 400);
  }
  return decoded;
}

function normalizeCriteria(criteria) {
  for (const key of Object.keys(criteria)) {
    if (key !== 'search' && key !== 'includeInactive') {
      throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
    }
  }
  let search = null;
  if (criteria.search !== undefined) {
    if (typeof criteria.search !== 'string' || criteria.search.length > 80
      || /[\u0000-\u001f\u007f]/.test(criteria.search)) {
      throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
    }
    search = criteria.search.trim() || null;
  }
  const includeInactive = criteria.includeInactive === undefined ? false : criteria.includeInactive;
  if (typeof includeInactive !== 'boolean') {
    throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
  }
  return { search, includeInactive };
}

export function createCoreQueryRegistry() {
  const registry = new Map();
  registry.set(QUERY_ID, Object.freeze({
    permissionId: QUERY_ID,
    resource: 'user_directory',
    maxExecutionMs: 3000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    query: async ({ client, criteria, page }) => {
      const normalized = normalizeCriteria(criteria);
      const cursor = decodeCursor(page.cursor);
      const result = await client.query(
        'SELECT user_id::text AS user_id, username, username_normalized, display_name, ' +
        'is_active, is_manager, role_label ' +
        'FROM dr.users ' +
        'WHERE ($1::text IS NULL OR strpos(lower(username), lower($1)) > 0 ' +
        'OR strpos(lower(display_name), lower($1)) > 0) ' +
        'AND ($2::boolean = TRUE OR is_active = TRUE) ' +
        'AND ($3::text IS NULL OR username_normalized > $3 ' +
        'OR (username_normalized = $3 AND user_id > $4::uuid)) ' +
        'ORDER BY username_normalized ASC, user_id ASC LIMIT $5',
        [
          normalized.search,
          normalized.includeInactive,
          cursor?.usernameNormalized ?? null,
          cursor?.userId ?? null,
          page.limit + 1,
        ],
      );
      const hasMore = result.rows.length > page.limit;
      const visible = result.rows.slice(0, page.limit);
      const items = visible.map((row) => ({
        userId: row.user_id,
        username: row.username,
        displayName: row.display_name,
        isActive: row.is_active,
        isManager: row.is_manager,
        roleLabel: row.role_label,
      }));
      return {
        items,
        nextCursor: hasMore ? encodeCursor(visible[visible.length - 1]) : null,
      };
    },
  }));
  registerPatientDirectoryQuery(registry);
  registerPatientProfileQuery(registry);
  registerPatientFormOptionsQuery(registry);
  registerPatientMedicalHistoryQuery(registry);
  registerPatientDentalChartQuery(registry);
  registerTreatmentPatientHistoryQuery(registry);
  registerInsuranceDirectoryQuery(registry);
  registerInsuranceTariffQuery(registry);
  registerPatientInsuranceReferralQuery(registry);
  registerPatientFinanceQuery(registry);
  registerInsurerReceivablesQuery(registry);
  registerClinicServiceDirectoryQuery(registry);
  registerCalendarEventsQuery(registry);
  registerAppointmentScheduleQuery(registry);
  registerDoctorPerformanceReportQuery(registry);
  registerPayrollStatementQuery(registry);
  registerDoctorCommissionQuery(registry);
  registerStaffDirectoryQuery(registry);
  registerStaffCompensationQuery(registry);
  registerStaffShiftRosterQuery(registry);
  registerClinicExpenseQuery(registry);
  registerInventoryCatalogQuery(registry);
  registerInventoryMovementQuery(registry);
  registerDashboardQueries(registry);
  registerUserPermissionViewQuery(registry);
  registerWorkdayDateQuery(registry);
  registerInstallmentQueries(registry);
  return registry;
}
