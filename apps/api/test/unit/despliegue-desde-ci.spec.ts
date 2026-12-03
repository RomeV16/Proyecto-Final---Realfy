import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '../../../..');
const read = (relative: string) => readFileSync(join(ROOT, relative), 'utf8');

describe('despliegue desde CI (O1)', () => {
  const deploy = read('.github/workflows/deploy.yml');
  const control = read('.github/workflows/control-diario.yml');

  it('CP-4752: la imagen de la API recibe BUILD_SHA como argumento de construcción y lo deja en el ambiente', () => {
    const dockerfile = read('Dockerfile.api');
    const runner = dockerfile.slice(dockerfile.indexOf('AS runner'));
    expect(runner).toMatch(/^ARG BUILD_SHA=?$/m);
    expect(runner).toMatch(/^ENV BUILD_SHA=\$BUILD_SHA$/m);
  });

  it('CP-4753: el despliegue es solo manual, con ambiente demo|piloto, y nunca por un empuje', () => {
    const on = deploy.slice(deploy.indexOf('\non:'), deploy.indexOf('\npermissions:'));
    expect(on).toContain('workflow_dispatch:');
    expect(on).not.toMatch(/\n\s+(push|pull_request|schedule|workflow_run):/);
    expect(on).toMatch(/options: \[demo, piloto\]/);
    expect(deploy).toMatch(/!= "main"/);
  });

  it('CP-4754: piloto exige confirmación escrita, copia tomada y el ambiente de GitHub con revisores', () => {
    expect(deploy).toContain('DESPLEGAR PILOTO');
    expect(deploy).toContain('copia_tomada');
    expect(deploy).toMatch(/environment: \$\{\{ inputs\.ambiente \}\}/);
    expect(deploy).toMatch(/secrets\.RAILWAY_TOKEN_PILOTO/);
    expect(deploy).toMatch(/secrets\.RAILWAY_TOKEN_DEMO/);
  });

  it('CP-4755: falla con un mensaje claro si falta el secreto, antes de tocar Railway', () => {
    const missing = deploy.indexOf('Falta el secreto');
    expect(missing).toBeGreaterThan(-1);
    expect(missing).toBeLessThan(deploy.indexOf('railway up --service'));
    expect(deploy).toContain('[ -z "$RAILWAY_TOKEN" ]');
  });

  it('CP-4756: fija BUILD_SHA en la API, despliega con railway up y espera a que la salud devuelva ese commit', () => {
    expect(deploy).toMatch(/railway variables --service api .*BUILD_SHA=\$\{\{ github\.sha \}\}/);
    expect(deploy).toMatch(/railway up --service "\$servicio" --environment "\$railway_env" --detach/);
    expect(deploy).toMatch(/\[ "\$sha" = "\$\{\{ github\.sha \}\}" \]/);
  });

  it('CP-4757: el control diario es programado, consulta demo y piloto y solo falla si no responde 200', () => {
    expect(control).toMatch(/schedule:\s+- cron: '[^']+'/);
    expect(control).toContain('https://api.demo.realfy.app/api/health');
    expect(control).toContain('https://api.realfy.app/api/health');
    expect(control).toMatch(/if \[ "\$codigo" != "200" \]; then[\s\S]*exit 1/);
    // Un buildSha distinto del de main solo se informa.
    expect(control).toMatch(/::notice::/);
    expect(control).not.toMatch(/buildSha[^\n]*\n\s*exit 1/);
  });
});
