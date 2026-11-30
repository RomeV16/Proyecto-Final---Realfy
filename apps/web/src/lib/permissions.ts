'use client';

import { useOptionalAuth } from '@/lib/auth-context';
import { UserRole, type ReadResource } from '@realfy/shared';
import { useReadAccess } from '@/lib/read-access';

const { Admin, Gerente, Ventas, Liquidaciones, Soporte, Lectura } = UserRole;

/**
 * Qué rol puede hacer qué, en un solo lugar. La API es la que impone los
 * permisos de verdad (`@Roles` + `RbacGuard`); esta matriz solo decide qué
 * botones, secciones y pantallas muestra la web. Cada acción lleva el nombre
 * de lo que habilita, no el de quién lo usa.
 */
export const ACTION_ROLES = {
  // Propiedades, personas y leads: el equipo comercial
  'properties.manage': [Admin, Gerente, Ventas],
  'properties.delete': [Admin, Gerente],
  /** Restaurar una propiedad eliminada y ver la lista de eliminadas: los mismos roles que la eliminan (la API lo impone). */
  'properties.restore': [Admin, Gerente],
  /** Eliminar una tasación: la API lo deja a Admin y Gerente aunque cargarlas esté abierto a Ventas. */
  'valuations.delete': [Admin, Gerente],
  /** Servicios e impuestos de una propiedad: alta, edición y reactivación; la baja es de `services.delete`. */
  'services.manage': [Admin, Gerente, Ventas],
  'services.delete': [Admin, Gerente],
  /** Publicación: cambiar el estado de un aviso en un portal o en el micrositio y pausar lo que ya no corresponde. */
  'listings.manage': [Admin, Gerente, Ventas, UserRole.Marketing],
  'persons.manage': [Admin, Gerente, Ventas],
  'persons.delete': [Admin, Gerente],
  /** Restaurar una persona eliminada y ver la lista de eliminadas: los mismos roles que la eliminan. */
  'persons.restore': [Admin, Gerente],
  'persons.scoring': [Admin, Gerente],
  /** Ver y desactivar el acceso de una persona al portal de inquilinos (los mismos roles que `/persons/:id/portal-access`). */
  'persons.portalAccess': [Admin, Gerente],
  /** Proveedores: alta, edición y pausa; la baja es de `providers.delete`. */
  'providers.manage': [Admin, Gerente, Ventas],
  'providers.delete': [Admin, Gerente],
  /** Restaurar un proveedor eliminado y ver la lista de eliminados: los mismos roles que lo eliminan. */
  'providers.restore': [Admin, Gerente],
  'leads.manage': [Admin, Gerente, Ventas],
  /** Restaurar un interesado eliminado y ver la lista de eliminados: los mismos roles que lo eliminan. */
  'leads.restore': [Admin, Gerente, Ventas],
  /** Usuarios a los que se les puede asignar un lead. */
  'leads.assignable': [Admin, Gerente, Ventas],
  'pipeline.access': [Admin, Gerente, Ventas],
  'pipeline.configure': [Admin, Gerente],
  'scoring.configure': [Admin, Gerente],

  // Contratos
  'contracts.manage': [Admin, Gerente, Ventas],
  'contracts.administer': [Admin, Gerente],

  // Liquidaciones, rendiciones y comprobantes
  /** Generar el mes: los mismos roles que acepta `POST /liquidaciones/generate`. */
  'liquidaciones.generate': [Admin, Gerente, Liquidaciones],
  'liquidaciones.bulk': [Admin, Gerente],
  /** Operar una liquidación (renglones, transiciones, pagos): los mismos roles que acepta la API. */
  'liquidaciones.act': [Admin, Gerente, Liquidaciones],
  /** Confirmar unos importes de alquiler que no coinciden con el contrato: los mismos roles que acepta la API. */
  'liquidaciones.confirmRent': [Admin, Gerente],
  /** Dar por saldada la diferencia de alquiler de un mes (corrección de un ajuste provisorio): los mismos roles que acepta la API. */
  'liquidaciones.settleRentDifference': [Admin, Gerente],
  /** Ver los meses a revisar a mano: los roles de `GET /liquidaciones/rent-differences/review`. */
  'liquidaciones.viewRentReview': [Admin, Gerente, Liquidaciones, Lectura],
  /** Deshacer el saldo de la diferencia de un mes: solo Admin, como la API. */
  'liquidaciones.unsettleRentDifference': [Admin],
  /** Cargar un crédito al inquilino fuera de una devolución (una nota de crédito): los mismos roles que acepta la API. */
  'charges.creditNote': [Admin, Gerente],
  /** Anular un cargo de diferencia de alquiler (queda como saldo del mes): los mismos roles que acepta la API. */
  'charges.cancelDifference': [Admin, Gerente],
  /** Aviso de "solo lectura" en el listado de liquidaciones. */
  'liquidaciones.readOnlyNotice': [Lectura],
  /** Ver comprobantes (listado, detalle y PDF): los mismos roles que acepta `GET /invoices`; Marketing no. */
  'invoices.view': [Admin, Gerente, Liquidaciones, Lectura, Ventas, Soporte],
  'invoices.emit': [Admin, Gerente, Liquidaciones],
  /** Configuración fiscal: emisores, puntos de venta y Libro IVA (los mismos roles que aceptan esas rutas). */
  'fiscal.configure': [Admin, Gerente, Liquidaciones],
  /** El certificado digital de ARCA: la API lo deja solo a Admin (ver, subir, cambiar de ambiente). */
  'fiscal.certificate': [Admin],
  /** Facturación por cuenta del locador: ver comprobantes, cola y configuración. */
  'lessorInvoicing.view': [Admin, Gerente, Liquidaciones, Lectura],
  /** Facturar un cobro o un estado por cuenta del locador y emitir lo pendiente. */
  'lessorInvoicing.emit': [Admin, Gerente, Liquidaciones],
  /** Dar de alta el emisor delegado de un locador y definir qué y cuándo se factura. */
  'lessorInvoicing.configure': [Admin, Gerente],

  /** Pagos: el extracto de cobros y la deuda (la API los deja a facturación, gestión y solo lectura). */
  'payments.view': [Admin, Gerente, Liquidaciones, Lectura],

  // Reportes, morosidad y tablero
  'reports.view': [Admin, Gerente, Liquidaciones],
  'reports.schedule': [Admin, Gerente],
  'delinquency.view': [Admin, Gerente],
  /** Boletas del mes y reglas de impuestos y servicios de cada contrato. */
  'serviceBills.manage': [Admin, Gerente, Liquidaciones],
  /** Boletas recibidas (PDF por archivo, mail o consulta): ver la cola de revisión; aceptar y rechazar lo hace `serviceBills.manage`. */
  'billDocuments.view': [Admin, Gerente, Liquidaciones, Lectura],
  'charges.manage': [Admin, Gerente, Liquidaciones],
  /** Ajustes del mes: previsualizar y aplicar los ajustes de alquiler. */
  'adjustments.manage': [Admin, Gerente, Liquidaciones],
  /** Caja: ver cuentas, saldos, movimientos, custodia y recibos de cobro. */
  'cash.view': [Admin, Gerente, Liquidaciones, Lectura],
  /** Cargar movimientos y conversiones, entregar custodia y cerrar un cargo como gasto de la inmobiliaria. */
  'cash.manage': [Admin, Gerente, Liquidaciones],
  /** Alta, cambio de nombre y baja de las cuentas de la inmobiliaria. */
  'cash.accounts': [Admin, Gerente],
  /** Cuenta corriente y estados de cuenta de los locadores (reemplazan a las rendiciones). */
  'ownerAccounts.view': [Admin, Gerente, Liquidaciones, Lectura],
  /** Generar y emitir estados de cuenta y registrar pagos a locadores. */
  'ownerAccounts.manage': [Admin, Gerente, Liquidaciones],
  /** Cargar o corregir el saldo inicial de un locador y anular un estado emitido. */
  'ownerAccounts.administer': [Admin, Gerente],
  /** Vencimientos: asignar, cambiar el tipo, marcar el checklist y cerrar un seguimiento. */
  'followUps.manage': [Admin, Gerente, Ventas],
  /** Registrar una prórroga de palabra o renovar un contrato. */
  'expirations.administer': [Admin, Gerente],
  /** Honorarios: ver honorarios, cuotas y su cobro. */
  'fees.view': [Admin, Gerente, Liquidaciones, Lectura, Ventas, Soporte],
  /** Cargar, anular y repartir un honorario (coorretaje y comisión del personal). */
  'fees.manage': [Admin, Gerente],
  /** Cobrar una cuota de honorario. */
  'fees.collect': [Admin, Gerente, Liquidaciones],
  /** Ver y pagar las comisiones del personal. */
  'fees.commissions': [Admin, Gerente],
  /** Ventas: ver operaciones, reservas y señas. */
  'sales.view': [Admin, Gerente, Ventas, Lectura],
  /** Cargar y mover operaciones de venta, partes, documentación y recibir reservas y señas. */
  'sales.manage': [Admin, Gerente, Ventas],
  /** Devolver o retener una seña ya recibida y pactar el honorario de la venta. */
  'sales.money': [Admin, Gerente],
  /** Llaves: ver quién tiene cada juego y las llaves fuera. */
  'keys.view': [Admin, Gerente, Ventas, Soporte, Lectura],
  /** Cargar juegos de llaves y registrar sus salidas y devoluciones. */
  'keys.manage': [Admin, Gerente, Ventas],
  /** Depósitos de los contratos: ver el depósito y la liquidación de egreso. */
  'deposits.view': [Admin, Gerente, Liquidaciones, Lectura],
  /** Cargar el depósito de un contrato y confirmar la liquidación de egreso. */
  'deposits.manage': [Admin, Gerente],
  /** Cobrar las cuotas del depósito. */
  'deposits.collect': [Admin, Gerente, Liquidaciones],
  'dashboard.analytics': [Admin, Gerente],

  // Soporte y configuración
  'tickets.manage': [Admin, Gerente, Soporte],
  /** Pagar al proveedor de una incidencia desde la caja e imputar el gasto a quien lo paga. */
  'tickets.pay': [Admin, Gerente, Liquidaciones],
  /** Alta, edición y baja de las categorías de tickets. */
  'tickets.categories': [Admin, Gerente],
  'settings.manage': [Admin, Gerente],
  /** Ver el equipo (solo lectura) y gestionarlo: invitar, cambiar roles, dar de baja. */
  'users.view': [Admin, Gerente],
  'users.manage': [Admin],
  /** Registro de auditoría: quién cambió qué y cuándo (solo lectura). */
  'audit.view': [Admin, Gerente],
  /** Administrar las plantillas de correo (alta, edición y baja); enviar con una plantilla es de `leads.manage`. */
  'emailTemplates.manage': [Admin, Gerente, UserRole.Marketing],
  /** Configurar qué roles leen los datos sensibles (política de lectura). */
  'permissions.manage': [Admin],
  /** Cambiar los valores por defecto de la operación (vencimiento, rezago, honorarios...). */
  'operationalDefaults.manage': [Admin, Gerente],
  /** Cambiar la regla de punitorios de la inmobiliaria (los valores del contrato los cambia quien gestiona). */
  'penaltyConfig.manage': [Admin],
  /** Cambiar la regla de punitorios de un contrato (queda como un acuerdo con vigencia). */
  'contractRules.manage': [Admin, Gerente],
  /** Condonar punitorios, uno por uno o todos los de un contrato. */
  'penalties.waive': [Admin, Gerente],
  /** Ver los lotes de importación desde el sistema anterior y su registro por fila. */
  'imports.manage': [Admin],
  /** Panel de calidad de datos: hallazgos de duplicados, repartos y contratos (expone datos personales agregados). */
  'dataQuality.view': [Admin, Gerente],
  /** Unir personas repetidas (mueve contratos, titularidades y cuentas a una sola). */
  'dataQuality.merge': [Admin],
  'indexData.view': [Admin, Gerente],
  'indexData.manage': [Admin],

  // Cobranza escalonada (la API exige los mismos roles en cada ruta)
  /** Ver los casos de cobranza, su línea de tiempo y el borrador de la carta documento. */
  'collections.view': [Admin, Gerente, Liquidaciones, Lectura],
  /** Notas, acuerdos de pago, editar y confirmar la carta documento, asignar y cerrar un caso. */
  'collections.manage': [Admin, Gerente, Liquidaciones],
  /** Derivar a un abogado y pasar a la vía judicial: decisiones de la gerencia. */
  'collections.escalate': [Admin, Gerente],
  // Bandeja de consultas (la API exige los mismos roles en cada ruta)
  /** Atender la bandeja: leer, responder, tomar, cambiar el estado y vincular las consultas, y registrar llamadas. */
  'inbox.access': [Admin, Gerente, Ventas, UserRole.Marketing, Soporte],
  /** Asignar una consulta a otra persona y cambiar el plazo, el horario, la autorrespuesta y las respuestas rápidas. */
  'inbox.configure': [Admin, Gerente],

  // Mensajería saliente (la API exige los mismos roles en cada ruta)
  /** Ver la bandeja de salida y los mensajes de un documento. */
  'messaging.view': [Admin, Gerente, Liquidaciones, Lectura, Ventas, Soporte],
  /** Mandar un recibo o un estado de cuenta por mail o por WhatsApp. */
  'messaging.send': [Admin, Gerente, Liquidaciones],
  /** Reintentar o cancelar un mensaje y ver la configuración de la mensajería. */
  'messaging.manage': [Admin, Gerente],
  /** Ver el consentimiento de mensajes de una persona. */
  'consents.view': [Admin, Gerente, Liquidaciones, Lectura, Ventas, Soporte],
  /** Registrar el alta o la baja de una persona en un canal. */
  'consents.manage': [Admin, Gerente, Ventas, Liquidaciones],
} as const satisfies Record<string, readonly UserRole[]>;

export type Action = keyof typeof ACTION_ROLES;

/** Los roles de un usuario: una lista, o un rol suelto (que vale como lista de uno). */
export type Roles = readonly string[] | string | null | undefined;

function rolesList(roles: Roles): readonly string[] {
  if (!roles) return [];
  return typeof roles === 'string' ? [roles] : roles;
}

/**
 * `true` si alguno de los roles puede realizar la acción: con varios roles los permisos se suman (ADR-0025). Sin
 * roles, o con roles desconocidos, no se puede nada.
 */
export function can(roles: Roles, action: Action): boolean {
  const allowed = ACTION_ROLES[action] as readonly string[];
  return rolesList(roles).some((role) => allowed.includes(role));
}

/**
 * Los roles del usuario de la sesión. Sale de `roles`; un usuario guardado antes de los roles múltiples (solo con
 * `role`) cuenta con ese rol hasta que `/auth/me` lo actualiza.
 */
export function userRoles(session: { roles?: readonly string[]; role?: string } | null | undefined): readonly string[] {
  if (!session) return [];
  if (Array.isArray(session.roles)) return session.roles;
  return session.role ? [session.role] : [];
}

/** `can` con los roles del usuario de la sesión. */
export function useCan(action: Action): boolean {
  const user = useOptionalAuth()?.user;
  return can(userRoles(user), action);
}

/**
 * Lectura de un recurso sensible para decidir qué se ESCRIBE (no qué se muestra): mientras la política se consulta
 * cuenta como «no puede leer» y `loading` es verdadero, para que un formulario no mande vacío un dato que le llegó
 * oculto ni deje guardar antes de saberlo.
 */
export function useReadAccessForWrite(resource: ReadResource): { canRead: boolean; loading: boolean } {
  const access = useReadAccess();
  return { canRead: access?.[resource] === true, loading: access === null };
}

/**
 * `true` si la política de lectura de la inmobiliaria deja al rol del usuario
 * leer el recurso sensible. Mientras se consulta se asume que sí: la API es la
 * que niega (403 `READ_FORBIDDEN`) o enmascara el dato, y la web solo oculta.
 */
export function useCanRead(resource: ReadResource): boolean {
  const access = useReadAccess();
  return access === null ? true : access[resource];
}
