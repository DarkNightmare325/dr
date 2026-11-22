import React from 'react';
import permissionRegistry from '../../../shared/permission-registry.json';
import type { Permission } from '../../types';
import { canAssignPermission, getPermissionAssignmentRestriction } from '../../utils/authorization';

type CrudAction = 'view' | 'create' | 'edit' | 'delete';

interface ResourceDefinition {
  label: string;
  operations: Record<CrudAction, Permission | null>;
  operationLabels?: Partial<Record<CrudAction, string>>;
}

const ACTIONS: { key: CrudAction; label: string }[] = [
  { key: 'view', label: 'مشاهده' },
  { key: 'create', label: 'ایجاد' },
  { key: 'edit', label: 'ویرایش' },
  { key: 'delete', label: 'حذف' },
];

const RESOURCES = Object.values(permissionRegistry.resources) as ResourceDefinition[];

export const RESOURCE_CRUD_PERMISSION_KEYS = new Set<Permission>(
  RESOURCES.flatMap((resource) =>
    Object.values(resource.operations).filter((permission): permission is Permission => permission !== null)
  )
);

interface PermissionCrudMatrixProps {
  selectedPermissions: readonly Permission[];
  onTogglePermission: (permission: Permission) => void;
  compact?: boolean;
}

/** A shared CRUD matrix for form-level grants. Workflow-specific grants stay in their own groups. */
export const PermissionCrudMatrix: React.FC<PermissionCrudMatrixProps> = ({
  selectedPermissions,
  onTogglePermission,
  compact = false,
}) => (
  <section className={compact ? 'space-y-2' : 'space-y-3'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h4 className="text-xs font-bold text-[#59A7F5]">دسترسی پایه فرم‌ها</h4>
        <p className="mt-1 text-[10px] leading-5 text-[#A9A8B8]">
          مجوزهای مشاهده، ایجاد، ویرایش و حذف هر فرم مستقل‌اند. عملیات تخصصی در بخش جداگانه نمایش داده می‌شوند.
        </p>
      </div>
      <span className="text-[10px] text-[#85869A]">خانه خاکستری یعنی این عملیات برای فرم تعریف نشده است.</span>
    </div>

    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
      {RESOURCES.map((resource) => (
        <div key={resource.label} className="rounded-xl border border-[#3D4050]/70 bg-[#1F212C] p-3">
          <h5 className="mb-2 text-[11px] font-bold text-[#F4F3F8]">{resource.label}</h5>
          <div className="grid grid-cols-4 gap-1.5">
            {ACTIONS.map((action) => {
              const permission = resource.operations[action.key];
              const label = resource.operationLabels?.[action.key] || action.label;
              if (!permission) {
                return (
                  <div key={action.key} className="min-w-0 rounded-lg bg-[#171821]/70 px-1.5 py-2 text-center">
                    <div className="text-[9px] font-semibold text-[#85869A]">{label}</div>
                    <div className="mt-1 text-[9px] text-[#666879]">تعریف‌نشده</div>
                  </div>
                );
              }

              const checked = selectedPermissions.includes(permission);
              const restriction = getPermissionAssignmentRestriction(permission);
              const restrictionLabel = restriction === 'manager-only'
                ? 'فقط مدیر مطب'
                : restriction === 'unavailable'
                  ? 'غیرفعال در این نسخه'
                  : restriction === 'system-only'
                    ? 'مجوز داخلی سیستم'
                    : '';

              return (
                <label
                  key={action.key}
                  title={restrictionLabel || undefined}
                  className={`min-w-0 rounded-lg border px-1.5 py-2 text-center transition-colors ${
                    restriction
                      ? 'border-[#3D4050]/50 bg-[#171821]/60 opacity-60 cursor-not-allowed'
                      : checked
                        ? 'border-[#59A7F5]/70 bg-[#367DC3]/20 cursor-pointer'
                        : 'border-[#3D4050]/50 bg-[#171821]/60 hover:bg-[#2B2D39] cursor-pointer'
                  }`}
                >
                  <div className="text-[9px] font-semibold text-[#B9B8C8]">{label}</div>
                  <input
                    type="checkbox"
                    aria-label={`${resource.label} - ${label}`}
                    checked={checked}
                    disabled={Boolean(restriction) || !canAssignPermission(permission)}
                    onChange={() => onTogglePermission(permission)}
                    className="mt-1 h-3.5 w-3.5 rounded text-[#59A7F5] disabled:cursor-not-allowed"
                  />
                  {restrictionLabel && <div className="mt-1 text-[8px] leading-3 text-[#85869A]">{restrictionLabel}</div>}
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  </section>
);
