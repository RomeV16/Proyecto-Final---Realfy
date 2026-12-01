import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import {
  maskEmail,
  maskCuit,
  maskDni,
  maskCbu,
  maskPhone,
  redactText,
} from '../../src/common/logger/redact';

describe('redact', () => {
  it('CP-3790 maskEmail deja la inicial y el dominio parcial', () => {
    expect(maskEmail('juan.perez@dominio.com')).toBe('j***@d***.com');
    expect(maskEmail('a@b.com.ar')).toBe('a***@b***.ar');
    expect(maskEmail('sin-arroba')).toBe('***');
    expect(maskEmail('@x.com')).toBe('***');
    expect(maskEmail(null)).toBe('');
  });

  it('CP-3791 maskCuit deja cuatro dígitos del documento', () => {
    expect(maskCuit('20-12345678-5')).toBe('**-****5678-*');
    expect(maskCuit('20123456785')).toBe('**-****5678-*');
    expect(maskCuit('123')).toBe('***');
    expect(maskCuit(undefined)).toBe('');
  });

  it('CP-3792 maskDni deja los dos últimos dígitos', () => {
    expect(maskDni('12.345.678')).toBe('******78');
    expect(maskDni('12')).toBe('***');
  });

  it('CP-3793 maskCbu deja los cuatro últimos dígitos', () => {
    expect(maskCbu('0170099220000067797370')).toBe('******************7370');
    expect(maskCbu('123')).toBe('***');
  });

  it('CP-3794 maskPhone deja los dos últimos dígitos', () => {
    expect(maskPhone('+54 9 11 5555-1234')).toBe('***********34');
    expect(maskPhone('12')).toBe('***');
  });

  it('CP-3795 redactText limpia correo, CUIT, CBU, teléfono y token de un texto libre', () => {
    const out = redactText(
      'fallo para ana@casa.com cuit 20-12345678-5 cbu 0170099220000067797370 tel +54 9 11 5555-1234 ' +
        'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk',
    );
    expect(out).not.toContain('ana@casa.com');
    expect(out).not.toContain('12345678');
    expect(out).not.toContain('0170099220000067797370');
    expect(out).not.toContain('5555-1234');
    expect(out).not.toContain('eyJhbGci');
    expect(out).toContain('a***@c***.com');
    expect(out).toContain('[token]');
  });

  it('redactText devuelve vacío sin texto', () => {
    expect(redactText(null)).toBe('');
  });
});

/** Ningún registro del código escribe un dato personal sin pasar por el redactor. */
describe('registros sin datos personales', () => {
  const root = join(__dirname, '../../src');

  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return files(p);
      return p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
    });
  }

  /** Llamadas `logger.xxx(` con su cuerpo, hasta el `;` que las cierra. */
  function logCalls(src: string): string[] {
    const out: string[] = [];
    const re = /\blogger\.(log|warn|error|debug|verbose)\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const end = src.indexOf(';\n', m.index);
      out.push(src.slice(m.index, end === -1 ? undefined : end));
    }
    return out;
  }

  const sensitive = /(\bemail\b|\bcuit\b|issuerCuit|mockCuit|\bdni\b|\bcbu\b|originalname|\bto: params\.to|\bfileName\b|\.cuit\b|\.email\b)/i;

  it('CP-3796 toda llamada que menciona un dato personal lo enmascara', () => {
    const offenders: string[] = [];
    for (const f of files(root)) {
      for (const call of logCalls(readFileSync(f, 'utf8'))) {
        if (!sensitive.test(call)) continue;
        if (/mask(Email|Cuit|Dni|Cbu|Phone)\(|redactText\(|redact-ok/.test(call)) continue;
        // Textos fijos que solo nombran el campo ("for the given email") no escriben el valor.
        const withoutStrings = call.replace(/'[^']*'|"[^"]*"/g, "''");
        if (!sensitive.test(withoutStrings.replace(/`[^`]*`/g, (t) => (/\$\{[^}]*(email|cuit|dni|cbu|fileName|originalname)/i.test(t) ? t : '``')))) continue;
        offenders.push(`${f.replace(root, 'src')}: ${call.split('\n')[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/** Todo documento generado al vuelo sale con `Cache-Control: no-store`. */
describe('descargas generadas', () => {
  const root = join(__dirname, '../../src/modules');

  function controllers(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return controllers(p);
      return p.endsWith('.controller.ts') ? [p] : [];
    });
  }

  it('CP-3799 cada respuesta con Content-Disposition lleva Cache-Control no-store', () => {
    const offenders: string[] = [];
    for (const f of controllers(root)) {
      if (f.endsWith('files.controller.ts')) continue; // fija la caché según la clase del archivo
      const src = readFileSync(f, 'utf8');
      for (const block of src.split(/res\.set\(/).slice(1)) {
        const body = block.slice(0, block.indexOf('});'));
        if (body.includes('Content-Disposition') && !/'Cache-Control':\s*'no-store'/.test(body)) {
          offenders.push(f.replace(root, 'src/modules'));
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
