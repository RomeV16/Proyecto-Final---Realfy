import { UserRole } from '../enums';
import { InviteUserFormSchema, InviteUserSchema, UpdateUserRolesSchema, UserRolesSchema } from './user.schema';

const { Admin, Ventas, Liquidaciones, Soporte } = UserRole;

describe('roles de un usuario del equipo en los esquemas (CP-3540)', () => {
  it('CP-3540 — una lista de roles tiene entre uno y siete, todos del equipo y sin repetidos', () => {
    expect(UserRolesSchema.parse([Ventas, Liquidaciones])).toEqual([Ventas, Liquidaciones]);
    expect(UserRolesSchema.safeParse([]).success).toBe(false);
    expect(UserRolesSchema.safeParse([Ventas, Ventas]).success).toBe(false);
    expect(UserRolesSchema.safeParse(['Inquilino']).success).toBe(false);
    expect(UserRolesSchema.safeParse(Object.values(UserRole)).success).toBe(true);
    expect(UserRolesSchema.safeParse('Ventas').success).toBe(false);
  });

  it('CP-3540 — cambiar los roles pide `roles` y no admite otros campos', () => {
    expect(UpdateUserRolesSchema.parse({ roles: [Admin] })).toEqual({ roles: [Admin] });
    expect(UpdateUserRolesSchema.safeParse({ role: Admin }).success).toBe(false);
    expect(UpdateUserRolesSchema.safeParse({ roles: [Admin], isActive: false }).success).toBe(false);
  });

  it('CP-3540 — invitar acepta `roles`, o el `role` de antes como lista de uno, y devuelve siempre `roles`', () => {
    expect(InviteUserSchema.parse({ email: 'a@b.test', roles: [Soporte, Ventas] })).toEqual({ email: 'a@b.test', roles: [Soporte, Ventas] });
    expect(InviteUserSchema.parse({ email: 'a@b.test', role: Soporte })).toEqual({ email: 'a@b.test', roles: [Soporte] });
    expect(InviteUserSchema.safeParse({ email: 'a@b.test' }).success).toBe(false);
    expect(InviteUserSchema.safeParse({ email: 'a@b.test', roles: [] }).success).toBe(false);
    expect(InviteUserSchema.safeParse({ email: 'a@b.test', role: Soporte, roles: [Ventas] }).success).toBe(false);
  });

  it('CP-3540 — el formulario de invitación pide al menos un rol con una clave de traducción', () => {
    const empty = InviteUserFormSchema.safeParse({ email: 'a@b.test', roles: [] });
    expect(empty.success).toBe(false);
    expect(empty.error?.issues[0]).toMatchObject({ path: ['roles'], message: 'users.rolesMulti.required' });
    expect(InviteUserFormSchema.parse({ email: ' a@b.test ', roles: [Ventas] })).toEqual({ email: 'a@b.test', roles: [Ventas] });
  });
});
