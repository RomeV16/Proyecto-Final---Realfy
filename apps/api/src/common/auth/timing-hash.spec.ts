import * as bcrypt from 'bcrypt';
import { TIMING_EQUALIZER_HASH } from './timing-hash';

describe('TIMING_EQUALIZER_HASH (CP-1679)', () => {
  it('CP-1679: tiene el formato de un hash de bcrypt de costo 12 y ninguna contraseña coincide con él', async () => {
    expect(TIMING_EQUALIZER_HASH).toMatch(/^\$2b\$12\$[./A-Za-z0-9]{53}$/);
    await expect(bcrypt.compare('secreto', TIMING_EQUALIZER_HASH)).resolves.toBe(false);
  });
});
