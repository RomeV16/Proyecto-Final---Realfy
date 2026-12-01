import { Injectable, Logger } from '@nestjs/common';
import { extractText, getDocumentProxy } from 'unpdf';
import { assertDecodedWithinBudget, DecodedBudgetExceededError } from '../../common/files/pdf-decode-budget';
import { detectFileType } from '../../common/media/file-signature';

/** Páginas que se leen de un documento: una boleta tiene pocas y un resumen de cuenta, algunas más. */
const MAX_PAGES = 30;

/** `%PDF-` al principio: lo que dice el tipo del archivo no alcanza. */
export const isPdf = (content: Buffer): boolean => detectFileType(content) === 'pdf';

export class PdfUnreadableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfUnreadableError';
  }
}

/** El PDF se descomprime a más de lo que se admite: no se lee (ver `assertDecodedWithinBudget`). */
export class PdfTooLargeUncompressedError extends PdfUnreadableError {
  constructor() {
    super('FILE_TOO_LARGE_UNCOMPRESSED');
    this.name = 'PdfTooLargeUncompressedError';
  }
}

/** Corta antes de que PDF.js descomprima nada: el tope se mide de a pedazos, sin guardar lo descomprimido. */
export async function assertPdfDecodedSize(content: Buffer): Promise<void> {
  try {
    await assertDecodedWithinBudget(content);
  } catch (error) {
    if (error instanceof DecodedBudgetExceededError) throw new PdfTooLargeUncompressedError();
    throw error;
  }
}

/** Texto de un PDF con `unpdf` (PDF.js sin binarios nativos). No hace OCR: un escaneo da texto vacío. */
@Injectable()
export class PdfTextService {
  private readonly logger = new Logger(PdfTextService.name);

  async extract(content: Buffer): Promise<string> {
    try {
      await assertPdfDecodedSize(content);
      const pdf = await getDocumentProxy(new Uint8Array(content));
      if (pdf.numPages > MAX_PAGES) throw new PdfUnreadableError(`PDF with ${pdf.numPages} pages`);
      const { text } = await extractText(pdf, { mergePages: true });
      return text;
    } catch (error) {
      if (error instanceof PdfTooLargeUncompressedError) {
        this.logger.warn(`PDF not read: decoded size over the limit (sizeBytes=${content.length})`);
        throw error;
      }
      if (error instanceof PdfUnreadableError) throw error;
      this.logger.warn(`PDF text extraction failed: ${(error as Error).message}`);
      throw new PdfUnreadableError((error as Error).message);
    }
  }
}
