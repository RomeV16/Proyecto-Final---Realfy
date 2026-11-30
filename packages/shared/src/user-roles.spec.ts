import { UserRole } from './enums';
import { USER_ROLE_PRIORITY, hasAnyUserRole, primaryUserRole, userRolesLabel, userRolesOf } from './user-roles';

const { Admin, Gerente, Ventas, Liquidaciones, Marketing, Soporte, Lectura } = UserRole;

describe('roles de un usuario del equipo (CP-3520)', () => {
  it('CP-3520 — el rol principal es el primero de los del usuario en el orden Admin, Gerente, Liquidaciones, Ventas, Soporte, Marketing, Lectura', () => {
    expect(USER_ROLE_PRIORITY).toEqual([Admin, Gerente, Liquidaciones, Ventas, Soporte, Marketing, Lectura]);
    expect(primaryUserRole([Ventas, Liquidaciones])).toBe(Liquidaciones);
    expect(primaryUserRole([Lectura, Gerente])).toBe(Gerente);
    expect(primaryUserRole([Marketing, Soporte])).toBe(Soporte);
    expect(primaryUserRole([Lectura, Admin, Ventas])).toBe(Admin);
    expect(primaryUserRole([Lectura])).toBe(Lectura);
    // Sin roles reconocibles no hay principal: quien lo pida falla cerrado.
    expect(primaryUserRole([])).toBeNull();
    expect(primaryUserRole(['Inexistente'])).toBeNull();
  });

  it('CP-3520 — alguno de los roles alcanza (unión); sin roles, nada', () => {
    expect(hasAnyUserRole([Ventas, Liquidaciones], [Admin, Gerente, Liquidaciones])).toBe(true);
    expect(hasAnyUserRole([Ventas, Lectura], [Admin, Gerente, Liquidaciones])).toBe(false);
    expect(hasAnyUserRole([], [Admin])).toBe(false);
    expect(hasAnyUserRole(undefined, [Admin])).toBe(false);
    expect(hasAnyUserRole([Lectura, Gerente], [Gerente])).toBe(true);
  });

  it('CP-3520 — los roles de un usuario se leen solo del arreglo `roles`, sin repetidos, en el orden de prioridad y sin valores desconocidos', () => {
    expect(userRolesOf({ roles: [Ventas, Admin, Ventas] })).toEqual([Admin, Ventas]);
    expect(userRolesOf({ roles: ['Inexistente', Lectura] })).toEqual([Lectura]);
    // El campo `role` suelto no cuenta: un objeto sin `roles` no tiene permisos.
    expect(userRolesOf({ role: Admin } as never)).toEqual([]);
    expect(userRolesOf({ roles: 'Admin' } as never)).toEqual([]);
    expect(userRolesOf(undefined)).toEqual([]);
    expect(userRolesOf(null)).toEqual([]);
  });
});

describe('roles en un registro de accesos (CP-3533)', () => {
  it('CP-3533 — se anotan todos, en orden de prioridad y separados por coma; sin roles, null', () => {
    expect(userRolesLabel([Ventas, Liquidaciones])).toBe('Liquidaciones,Ventas');
    expect(userRolesLabel([Admin])).toBe('Admin');
    expect(userRolesLabel([])).toBeNull();
  });
});
