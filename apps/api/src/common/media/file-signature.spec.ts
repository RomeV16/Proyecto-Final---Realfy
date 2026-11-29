import { BadRequestException } from '@nestjs/common';
import {
  assertAllowedContent,
  detectFileType,
  DOCUMENT_FILE_TYPES,
  extensionFor,
  IMAGE_FILE_TYPES,
  isHeic,
  mimeTypeFor,
  PDF_FILE_TYPES,
  sanitizeDisplayFileName,
} from './file-signature';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const PDF = Buffer.from('%PDF-1.4\n');
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00');
const TIFF_LE = Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]);
const TIFF_BE = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8]);
const iso = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(12)]);

describe('detectFileType', () => {
  it('CP-1635 — reconoce jpeg, png, webp y pdf por la firma', () => {
    expect(detectFileType(JPEG)).toBe('jpeg');
    expect(detectFileType(PNG)).toBe('png');
    expect(detectFileType(WEBP)).toBe('webp');
    expect(detectFileType(PDF)).toBe('pdf');
  });

  it('CP-1635 — reconoce gif, tiff y avif, y no confunde HEIC con AVIF', () => {
    expect(detectFileType(GIF)).toBe('gif');
    expect(detectFileType(TIFF_LE)).toBe('tiff');
    expect(detectFileType(TIFF_BE)).toBe('tiff');
    expect(detectFileType(iso('avif'))).toBe('avif');
    expect(detectFileType(iso('heic'))).toBeNull();
    expect(isHeic(iso('heic'))).toBe(true);
    expect(isHeic(iso('avif'))).toBe(false);
    expect(isHeic(Buffer.from('hola'))).toBe(false);
  });

  it('CP-1635 — el PDF puede tener basura antes de la firma, dentro de los primeros 1024 bytes', () => {
    expect(detectFileType(Buffer.concat([Buffer.from('\ufeff\n\n'), PDF]))).toBe('pdf');
    expect(detectFileType(Buffer.concat([Buffer.alloc(1000, 0x20), PDF]))).toBe('pdf');
    expect(detectFileType(Buffer.concat([Buffer.alloc(1100, 0x20), PDF]))).toBeNull();
  });

  it('CP-1635 — no reconoce texto, HTML, SVG, ejecutables, vacíos ni cabeceras truncadas', () => {
    for (const bad of [
      Buffer.from('<html>'),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      Buffer.from('MZ\x90\x00\x03'),
      Buffer.alloc(0),
      Buffer.from([0xff, 0xd8]),
      Buffer.from('RIFF....WAVEfmt '),
      Buffer.from('PK\x03\x04xx'),
    ]) {
      expect(detectFileType(bad)).toBeNull();
    }
    expect(detectFileType(undefined)).toBeNull();
    expect(detectFileType(null)).toBeNull();
  });

  it('CP-1635 — extensión y tipo MIME salen del tipo detectado', () => {
    expect(extensionFor('jpeg')).toBe('jpg');
    expect(extensionFor('pdf')).toBe('pdf');
    expect(mimeTypeFor('webp')).toBe('image/webp');
    expect(mimeTypeFor('pdf')).toBe('application/pdf');
  });
});

describe('assertAllowedContent', () => {
  it('CP-1636 — acepta según la lista de cada caso de uso', () => {
    expect(assertAllowedContent(PNG, IMAGE_FILE_TYPES)).toBe('png');
    expect(assertAllowedContent(PDF, DOCUMENT_FILE_TYPES)).toBe('pdf');
    expect(assertAllowedContent(PDF, PDF_FILE_TYPES)).toBe('pdf');
  });

  it('CP-1636 — un PDF no entra donde solo se admiten imágenes, ni una imagen donde solo PDF', () => {
    expect(() => assertAllowedContent(PDF, IMAGE_FILE_TYPES)).toThrow(BadRequestException);
    expect(() => assertAllowedContent(JPEG, PDF_FILE_TYPES)).toThrow(BadRequestException);
    expect(() => assertAllowedContent(iso('heic'), IMAGE_FILE_TYPES)).toThrow(/HEIC/);
    let caught: any;
    try {
      assertAllowedContent(Buffer.from('hola'), IMAGE_FILE_TYPES);
    } catch (e) {
      caught = e;
    }
    expect(caught.getResponse()).toMatchObject({ error: 'FILE_TYPE_NOT_ALLOWED' });
  });
});

describe('sanitizeDisplayFileName', () => {
  it('CP-1637 — quita rutas, separadores y caracteres de control, y acota el largo', () => {
    expect(sanitizeDisplayFileName('a./properties/x')).toBe('x');
    expect(sanitizeDisplayFileName('..\\..\\dni.pdf')).toBe('dni.pdf');
    expect(sanitizeDisplayFileName('dni\u0000\n.pdf')).toBe('dni.pdf');
    expect(sanitizeDisplayFileName('a'.repeat(500))).toHaveLength(120);
    expect(sanitizeDisplayFileName('..')).toBe('archivo');
    expect(sanitizeDisplayFileName(undefined)).toBe('archivo');
    expect(sanitizeDisplayFileName('Frente DNI.jpg')).toBe('Frente DNI.jpg');
    // C1, dirección de texto y ancho cero
    expect(sanitizeDisplayFileName('dni\u0085\u009f.pdf')).toBe('dni.pdf');
    expect(sanitizeDisplayFileName('boleta\u202egpj.exe')).toBe('boletagpj.exe');
    expect(sanitizeDisplayFileName('a\u2066b\u2069c\u200bd\u200e\ufeff.pdf')).toBe('abcd.pdf');
  });
});
