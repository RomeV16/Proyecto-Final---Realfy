import { Injectable } from '@nestjs/common';
import type { FileOwnerType } from '../file-crypto/envelope';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Comprueba que la entidad dueña de un archivo existe en la inmobiliaria del pedido y no está eliminada (el cliente
 * filtra por inmobiliaria y oculta lo eliminado). Es el paso 3 de la apertura (plan de documentos, §4.1).
 *
 * Hoy mira la entidad dueña. Cuando cada flujo pase al almacén (documentos de persona, fotos, Libro IVA, boletas)
 * se suma la fila de negocio: que exista, no esté eliminada y apunte a este archivo.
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
}
