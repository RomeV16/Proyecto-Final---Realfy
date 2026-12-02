import { Injectable } from '@nestjs/common';
import type { FileOwnerType, FilePurpose } from '../file-crypto/envelope';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Comprueba que la entidad dueña de un archivo existe en la inmobiliaria del pedido y no está eliminada (el cliente
 * filtra por inmobiliaria y oculta lo eliminado). Es el paso 3 de la apertura (plan de documentos, §4.1).
 *
 * Mira la entidad dueña y, para los propósitos que ya pasaron al almacén (hoy los documentos de persona), la fila de
 * negocio: que exista, no esté eliminada y apunte a este archivo. Cuando pase cada flujo (fotos, Libro IVA, boletas) se
 * suma su caso a `linked`.
 */
@Injectable()
export class FileOwners {
  constructor(private readonly prisma: PrismaService) {}

  async exists(ownerType: FileOwnerType, ownerId: string, tenantId: string): Promise<boolean> {
    const db = this.prisma.client;
    const where = { where: { id: ownerId }, select: { id: true } } as const;
    switch (ownerType) {
      case 'Person':
        return (await db.person.findFirst(where)) !== null;
      case 'Contract':
        return (await db.contract.findFirst(where)) !== null;
      case 'Property':
        return (await db.property.findFirst(where)) !== null;
      case 'Ticket':
        return (await db.ticket.findFirst(where)) !== null;
      case 'BillDocument':
        return (await db.billDocument.findFirst(where)) !== null;
      case 'Tenant':
        return ownerId === tenantId;
      default:
        return false;
    }
  }

  /**
   * La fila de negocio del archivo: existe en la inmobiliaria del pedido, apunta a este archivo y su dueño es el del
   * archivo. Un archivo guardado cuya fila de negocio no llegó a crearse, o se quitó, no se abre.
   */
  async linked(file: { id: string; purpose: FilePurpose; ownerId: string }): Promise<boolean> {
    switch (file.purpose) {
      case 'PersonDocument':
        return (
          (await this.prisma.client.personDocument.findFirst({
            where: { fileId: file.id, personId: file.ownerId },
            select: { id: true },
          })) !== null
        );
      default:
        return true;
    }
  }
}
