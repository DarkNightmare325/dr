import React from 'react';
import type { Permission, UserRole } from '../../types';
import { getPermissionAssignmentRestriction } from '../../utils/authorization';

export type PermissionTreeNode = {
  id: string;
  label: string;
  permission?: Permission;
  children?: PermissionTreeNode[];
};

type Props = {
  nodes: PermissionTreeNode[];
  selectedPermissions: readonly Permission[];
  role: UserRole;
  onToggle: (permission: Permission) => void;
  compact?: boolean;
};

const restrictionLabel = (restriction: ReturnType<typeof getPermissionAssignmentRestriction>) => {
  if (restriction === 'manager-only') return ' · فقط مدیر';
  if (restriction === 'unavailable') return ' · غیرفعال در این نسخه';
  if (restriction === 'system-only') return ' · داخلی سیستم';
  if (restriction === 'role-restricted') return ' · محدود به نقش';
  return '';
};

const restrictionTitle = (restriction: ReturnType<typeof getPermissionAssignmentRestriction>) => {
  if (restriction === 'manager-only') return 'این عملیات فقط برای مدیر مطب مجاز است.';
  if (restriction === 'unavailable') return 'این قابلیت در نسخه فعلی قابل واگذاری نیست.';
  if (restriction === 'system-only') return 'این مجوز داخلی سیستم است و به حساب کاربری واگذار نمی‌شود.';
  if (restriction === 'role-restricted') return 'این مجوز فقط برای نقش‌های مشخص‌شده قابل واگذاری است.';
  return undefined;
};

export const PermissionTreeEditor: React.FC<Props> = ({
  nodes, selectedPermissions, role, onToggle, compact = false,
}) => {
  const selected = new Set(selectedPermissions);
  const renderNodes = (items: PermissionTreeNode[], depth = 0): React.ReactNode =>
    items.map((node) => {
      const restriction = node.permission
        ? getPermissionAssignmentRestriction(node.permission, role)
        : null;
      const row = node.permission ? (
        <label
          key={node.id}
          title={restrictionTitle(restriction)}
          className={`flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-[11px] transition-colors ${
            restriction ? 'cursor-not-allowed text-[#77798B]' : 'cursor-pointer text-[#D2D0DD] hover:bg-white/5'
          }`}
        >
          <input
            type="checkbox"
            checked={selected.has(node.permission)}
            disabled={Boolean(restriction)}
            onChange={() => onToggle(node.permission!)}
            className="shrink-0 accent-[#8B5CF6] disabled:cursor-not-allowed"
          />
          <span>{node.label}{restrictionLabel(restriction)}</span>
        </label>
      ) : (
        <div key={node.id} className={`px-2 py-1.5 text-[11px] font-bold text-[#A78BFA] ${depth === 0 ? 'rounded-md bg-[#1E202A]' : ''}`}>
          {node.label}
        </div>
      );
      return (
        <div key={node.id} className="space-y-1">
          {row}
          {node.children?.length ? (
            <div className={`mr-3 space-y-1 border-r border-[#454052] pr-2 ${compact ? 'mr-2' : ''}`}>
              {renderNodes(node.children, depth + 1)}
            </div>
          ) : null}
        </div>
      );
    });
  return <div className={`space-y-2 ${compact ? 'rounded-lg bg-[#171821] p-2' : ''}`}>{renderNodes(nodes)}</div>;
};
