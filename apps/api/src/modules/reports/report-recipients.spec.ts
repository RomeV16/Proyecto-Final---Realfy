import { recipientsOutsideTeam } from './report-recipients';

const prisma = (emails: string[]) =>
  ({ client: { user: { findMany: jest.fn(async () => emails.map((email) => ({ email }))) } } }) as any;

describe('recipientsOutsideTeam (CP-4412)', () => {
  it('devuelve solo los que no son usuarios activos, sin distinguir mayúsculas ni espacios', async () => {
    const p = prisma(['Ana@Inmo.test', 'luis@inmo.test']);
    expect(await recipientsOutsideTeam(p, ['ana@inmo.test', ' LUIS@inmo.test ', 'externo@gmail.com'])).toEqual(['externo@gmail.com']);
    expect(p.client.user.findMany).toHaveBeenCalledWith({ where: { isActive: true }, select: { email: true } });
  });

  it('con todos del equipo no devuelve nada', async () => {
    expect(await recipientsOutsideTeam(prisma(['a@x.test']), ['a@x.test'])).toEqual([]);
  });
});
