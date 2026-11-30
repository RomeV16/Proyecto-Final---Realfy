'use client';

import { useTranslations } from 'next-intl';
import { USER_ROLE_PRIORITY, UserRole, sortUserRoles } from '@realfy/shared';
import { navItems, visibleNavItems } from '@/components/layout/nav-items';
import { useRoleLabel } from './role-select';

interface RoleCheckboxesProps {
  /** Rótulo del grupo (por ejemplo «Roles de Ana Prueba»). */
  legend: string;
  value: readonly string[];
  /** Recibe los roles marcados en el orden de prioridad (Admin, Gerente, Liquidaciones…). */
  onChange: (roles: string[]) => void;
  disabled?: boolean;
  /** Error de validación del formulario; sin él, una lista vacía muestra el aviso de que falta un rol. */
  error?: string;
}

/** Ítems del menú que no ve todo el equipo: los que dependen de una acción (ADR-0025, permisos por unión). */
const RESTRICTED_ITEMS = navItems.filter((item) => item.action);

/**
 * Los siete roles del equipo como casillas, cada uno con lo que habilita, y debajo el resumen de a qué áreas
 * restringidas entra quien tenga los marcados: con varios roles los permisos se suman.
 */
export function RoleCheckboxes({ legend, value, onChange, disabled, error }: RoleCheckboxesProps) {
  const t = useTranslations('users.rolesMulti');
  const tNav = useTranslations('nav');
  const roleLabel = useRoleLabel();
  const selected = sortUserRoles(value);

  function toggle(role: UserRole) {
    const next = selected.includes(role) ? selected.filter((r) => r !== role) : [...selected, role];
    onChange(sortUserRoles(next));
  }

  const areas = visibleNavItems(selected, RESTRICTED_ITEMS).map((item) => tNav(item.key));
  const lecturaWithOthers = selected.includes(UserRole.Lectura) && selected.length > 1;
  const message = error ?? (selected.length === 0 ? t('required') : null);

  return (
    <fieldset className="space-y-3" aria-describedby={message ? 'roles-error' : undefined}>
      <legend className="mb-1 text-sm font-medium text-[var(--color-text)]">{legend}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {USER_ROLE_PRIORITY.map((role) => (
          <label
            key={role}
            className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--color-border)] p-2 text-sm has-[:checked]:border-brand-400"
          >
            <input
              type="checkbox"
              checked={selected.includes(role)}
              onChange={() => toggle(role)}
              disabled={disabled}
              className="mt-0.5 h-4 w-4 rounded border-[var(--color-border)] accent-[var(--color-brand-500)]"
            />
            <span>
              <span className="block font-medium text-[var(--color-text)]">{roleLabel(role)}</span>
              <span className="block text-xs text-[var(--color-muted)]">{t(`descriptions.${role}`)}</span>
            </span>
          </label>
        ))}
      </div>
      {message && (
        <p id="roles-error" role="alert" className="text-xs text-[var(--color-danger)]">
          {message}
        </p>
      )}
      {lecturaWithOthers && <p className="text-xs text-[var(--color-muted)]">{t('lecturaNote')}</p>}
      {selected.length > 0 && (
        <div data-testid="roles-summary" className="rounded-lg bg-[var(--color-surface-muted,#f8fafc)] p-3 text-xs text-[var(--color-muted)]">
          {areas.length > 0 ? (
            <>
              <p className="font-medium text-[var(--color-text)]">{t('summaryTitle')}</p>
              <p className="mt-1">{areas.join(' · ')}</p>
            </>
          ) : (
            <p>{t('summaryNone')}</p>
          )}
        </div>
      )}
    </fieldset>
  );
}
