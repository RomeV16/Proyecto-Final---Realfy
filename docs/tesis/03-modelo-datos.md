# Modelo de Datos

El modelo está implementado con Prisma sobre PostgreSQL. A continuación se describen las entidades principales agrupadas por dominio, sus campos representativos y sus relaciones más relevantes. El detalle exhaustivo de columnas e índices vive en `apps/api/prisma/schema.prisma`, que hoy define sesenta y cinco modelos.

Una convención vale aclararla antes del detalle: **todas las tablas del dominio llevan una columna `tenantId`**, que es el ancla del aislamiento entre inmobiliarias. Sólo algunas declaran además la relación inversa hacia `Tenant`; el resto lleva la columna sin relación declarada, para no acumular medio centenar de campos de vuelta sobre la misma entidad. El filtro no se aplica a mano en cada consulta sino desde una extensión del cliente de Prisma, según se describe en el ADR 0006.

## Auth y Tenant

### Tenant

Inmobiliaria. Es el ancla de aislamiento del sistema.

- `id`, `name`, `slug`, `cuit`, `province`, `timezone`, `currency`, `tier`, `brandPrimary`, `brandSecondary`, `logoUrl`, `licenseNumber`, `address`, `penaltyConfig`, `readPolicy`, `operationalDefaults`, `isActive`, `createdAt`.
- `licenseNumber` (matrícula profesional) y `address` (domicilio) son opcionales y salen en las plantillas de contrato (`inmobiliaria.matricula` e `inmobiliaria.domicilio`). `slug` es lo que resuelve el micrositio público; `brandPrimary`, `brandSecondary` y `logoUrl` son los que lo pintan. `penaltyConfig` guarda como JSON los parámetros de punitorios de la inmobiliaria. `readPolicy` guarda, también como JSON, qué roles leen cada recurso sensible (un arreglo de roles por recurso); `null` significa la política por defecto, en la que todos los roles de personal leen todo. Se valida con un esquema compartido y exige al Admin en cada recurso. `operationalDefaults` guarda como JSON los valores por defecto de la operación (vencimiento, anticipación de la liquidación, rezago del IPC, pago a cuenta con índice estimado, comisión, honorarios, tasación, umbral de anticipo, cadencia de cobranza y semáforo de vencimientos); se valida con `OperationalDefaultsSchema`, que da a cada campo su valor de arranque, y `null` significa los valores del código. Ver ADR-0010.

### User

Usuario interno de una inmobiliaria.

- `id`, `tenantId`, `email`, `passwordHash`, `firstName`, `lastName`, `role`, `isActive`, `lastLoginAt`.
- `role` toma uno de los siete valores de `UserRole`. Relación N-1 con `Tenant`, 1-N con `RefreshToken` y `AuditLog`.

### RefreshToken

Token de refresco emitido al usuario, rotado en cada uso.

- `id`, `token`, `userId`, `expiresAt`, `isRevoked`, `createdAt`.
- No lleva `tenantId`: su aislamiento depende de la relación con `User`. El token se guarda tal cual y la revocación es una marca booleana, no una fecha.

### AccessLink

Enlace de acceso de un solo uso (invitación del equipo; el portal del inquilino y del titular usarán la misma tabla). `purpose` (`StaffInvitation`, `PortalInvitation`, `PortalPasswordReset`, `StaffEmailChange`), `email` en minúsculas, `roles`, `tokenHash` único (SHA-256; el token en claro no se guarda), `expiresAt`, `usedAt`, `revokedAt`/`revokedById`, `createdById`, `sendCount`, `lastSentAt`. Un índice único parcial deja una sola invitación abierta por correo e inmobiliaria. Reemplaza a `UserInvitation`, que queda sin escritura hasta su retiro.

### UserInvitation

Invitación pendiente para incorporar un usuario nuevo.

- `id`, `tenantId`, `invitedByUserId`, `email`, `role`, `token`, `expiresAt`, `acceptedAt`.
- `token` guarda el SHA-256 en hexadecimal de un valor aleatorio de 256 bits; el valor en claro se entrega una sola vez, al Admin. Dura 7 días y se consume al aceptarse. Reenviar la invitación reemplaza el hash.

### PasswordResetToken

Enlace de un solo uso para elegir una contraseña nueva.

- `id`, `tenantId`, `userId`, `tokenHash` (único), `expiresAt`, `usedAt`, `createdById`, `createdAt`.
- Guarda solo el SHA-256 del token. Dura 1 hora y `usedAt` marca que ya se consumió; generar uno nuevo para el mismo usuario consume los anteriores sin usar. Lo genera el Admin o el pedido por correo.

### AuditLog

Registro de acciones sensibles.

- `id`, `tenantId`, `userId`, `action`, `entity`, `entityId`, `changes`, `ipAddress`, `userAgent`, `createdAt`.
- El detalle del cambio va en `changes`, como JSON. Los datos personales que lleve (CUIT, DNI, CBU, alias, titular) se guardan sellados (`{"$sealed": …}`, ADR-0027) y `piiKeyVersion` dice con qué versión de la clave (`null`: todavía sin revisar; `0`: sin datos que sellar).

## Personas

### Person

Persona física o jurídica genérica. Una misma persona puede tener varios roles.

- `id`, `tenantId`, `firstName`, `lastName`, `email`, `phone`, `phone2`, `cuit`, `fiscalCondition`, `personType`, `dni`, `address`, `maritalStatus`, `nationality`, `payoutMethod`, `externalRef`, `notes`, `isActive`.
- `personType` es `Fisica` (por defecto) o `Juridica`; `payoutMethod` es la forma de cobro del propietario (`Transferencia`, `Efectivo` o `Custodia`) y puede quedar vacía. `dni`, `address` (texto libre por ahora), `maritalStatus` y `nationality` son opcionales y alimentan los datos del contrato.
- `externalRef` es el identificador que la persona tenía en otro sistema (planilla, programa anterior). Es único por inmobiliaria (`@@unique([tenantId, externalRef])`); Postgres admite varias personas sin referencia. Una referencia repetida responde 409 `EXTERNAL_REF_TAKEN`.
- **Eliminación y restauración (ADR-0020):** `deletedAt` y `deletedById` marcan la baja lógica (`isActive` en falso por la escritura doble de la transición); `mergedIntoId` es la persona con la que se unió, si la baja vino de una unión de duplicados. `POST /persons/:id/restore` vuelve a poner `deletedAt`, `deletedById` en nulo e `isActive` en verdadero, y restaura lo que cayó con ella: el `ProviderProfile` con la misma `deletedAt` y los `Lead` con `deletedVia` = la persona. Una persona con `mergedIntoId` no se restaura. No se agregan columnas de restauración: quién y cuándo restauró queda en `AuditLog` (`UPDATE`, `operation: "persons.restore"`).
- **Datos personales cifrados (ADR-0027):** `cuit` y `dni` ya no se guardan en claro: viven en `cuitEnc` y `dniEnc` (con los índices ciegos `cuitBidx`, `dniBidx` y `cuilDniBidx`) y las columnas en claro quedan vacías, fuera del cliente de Prisma, hasta que se eliminen. Lo mismo en `PersonBankAccount` con `cbu`, `alias` y `holder` (`cbuEnc`, `aliasEnc`, `holderEnc`). La API los entrega descifrados.
- **Columnas deprecadas:** `bankName`, `cbu` y `bankAlias` ya no se leen ni se escriben. La fuente única de los datos bancarios es `PersonBankAccount`; el cliente de Prisma las omite en toda lectura. Quedan en la tabla una versión más, solo para poder volver atrás, y se eliminan en la migración siguiente. Reversa de la migración: ver la cabecera de `20261031030500_personas_datos_y_referencias`.

### PersonBankAccount

Cuenta bancaria de una persona, en una moneda. Es lo que alimenta el pago al locador.

- `id`, `tenantId`, `personId`, `currency`, `bankName`, `cbu`, `alias`, `holder`, `isDefault`, `createdAt`, `updatedAt`.
- Una persona puede tener varias cuentas, también varias en la misma moneda. Por cada moneda con cuentas hay exactamente una predeterminada: la primera que se carga lo es, promover otra intercambia la predeterminada y el servicio rechaza soltar o borrar la predeterminada mientras queden otras de esa moneda (409 `BANK_ACCOUNT_DEFAULT_REQUIRED`). La moneda no se edita: se crea otra cuenta.
- Lleva `tenantId` y está registrada en `TENANT_SCOPED_MODELS`; se borra en cascada con la persona.
- **Backfill de la migración:** cada persona con alguno de los tres datos bancarios viejos recibió una cuenta en pesos marcada como predeterminada, con el titular igual al nombre de la persona.

### PersonRoleAssignment

Vincula a una `Person` con un rol: propietario, inquilino, garante, comprador, proveedor, lead o apoderado.

- `id`, `tenantId`, `personId`, `role`, `assignedAt`, `propertyId`, `guarantorForPersonId`. Única por persona y rol (`@@unique([personId, role])`).
- El rol es una **etiqueta de cliente**: no dice a qué contrato ni a qué propiedad pertenece la persona. `ensureRole` es el único lugar que la crea, y la usan el alta de consultas, de proveedores, de locadores, de titulares, de poderes y la asignación manual. En el garante, `guarantorForPersonId` apunta a quién garantiza.
- **`propertyId` ya no se escribe.** La propiedad de un propietario vive en `PropertyOwnership`; la columna se conserva por una versión más para poder volver atrás y la migración copió sus valores a la titularidad.

### PropertyOwnership

Quién es titular de una propiedad. Es información opcional: no define a quién se le paga.

- `id`, `tenantId`, `propertyId`, `personId`, `sharePct` (`Decimal(7,4)`, opcional), `title` (por ejemplo, el título de dominio), `since`, `until`, `createdAt`, `updatedAt`.
- No se exige que los porcentajes sumen 100 ni que haya titulares cargados; cuando los datos existen sirven para un aviso del panel de calidad. Índices: `(tenantId, propertyId)` y `(tenantId, personId)`. Se borra en cascada con la propiedad y con la persona; lleva `tenantId` y está registrada en `TENANT_SCOPED_MODELS`.
- La migración creó una titularidad, sin porcentaje, por cada asignación de rol `Propietario` que tenía propiedad. El alta de un titular agrega a la persona el rol `Propietario`.

### PersonDocument

Documentación adjunta (DNI, recibos de sueldo, escrituras).

- `id`, `tenantId`, `personId`, `fileName` (un rótulo neutro), `kind`, `fileId` (el archivo cifrado, obligatorio), `mimeType`, `sizeBytes`, `uploadedAt`.

### ProviderProfile

Perfil específico cuando la persona es proveedor de servicios.

- `id`, `tenantId`, `personId`, `rubros`, `coverageZones`, `isActive`, `notes`, `deletedAt`, `deletedById`.
- `deletedAt` marca la baja del perfil (eliminación lógica, ADR-0020): la de dejar de ser proveedor y la de eliminar a la persona, que usa la misma fecha y el mismo autor que la persona. `isActive` sigue siendo solo la pausa. Esa misma fecha es la que permite restaurar exactamente lo que cayó: al restaurar a la persona vuelve el perfil cuya `deletedAt` es la de ella; `POST /providers/:id/restore` lo devuelve siempre, con el rol `Proveedor`, y sin tocar la pausa.
- `rubros` y `coverageZones` son arreglos, y son los dos criterios con los que se ofrecen proveedores habilitados para un ticket.

## Propiedades

### Property

Inmueble administrado por la inmobiliaria.

- `id`, `tenantId`, `title`, `description`, `type`, `street`, `number`, `floor`, `apartment`, `city`, `province`, `zipCode`, `country`, `latitude`, `longitude`, `area`, `rooms`, `bedrooms`, `bathrooms`, `garages`, `age`, `orientation`, `amenities`, `price`, `currency`, `cadastralId`, `parentPropertyId`, `externalRef`, `isActive`.
- `cadastralId` es la nomenclatura catastral (texto libre). `parentPropertyId` apunta al edificio que contiene la unidad (relación `edificio`, `onDelete: SetNull`): sirve para repartir gastos por consumo; no puede ser la propia propiedad, debe ser de la misma inmobiliaria y no puede formar un ciclo (`PROPERTY_SELF_PARENT`, `PARENT_PROPERTY_NOT_FOUND`, `PROPERTY_PARENT_CYCLE`). `externalRef` sigue la misma regla que en `Person`, con `@@unique([tenantId, externalRef])`.
- `deletedAt` y `deletedById` marcan la baja lógica (ADR-0020). Al restaurarla (`POST /properties/:id/restore`) sus operaciones conservan el estado que tenían y sus `PropertyListing` en `Publicado` pasan a `Pausado`: no se republica sola. La restauración queda en `AuditLog` (`operation: "properties.restore"`).
- La dirección está desagregada en columnas, no en un campo único. La propiedad **no** tiene un estado de disponibilidad ni un propietario directo: el estado vive en cada `PropertyOperation` y la titularidad se expresa como una `PersonRoleAssignment` de rol propietario apuntando a la propiedad.
- Relación 1-N con `PropertyOperation`, `PropertyListing`, `PropertyMedia`, `PriceHistory`, `PropertyValuation`, `Service`, `Ticket`, `LeadVisit`.

### PropertyOperation

Operación habilitada sobre la propiedad, con su propio estado.

- `id`, `tenantId`, `propertyId`, `operationType`, `state`, `price`, `currency`.
- `operationType` es alquiler, alquiler temporario o venta. `state` recorre la máquina de estados de disponibilidad: borrador, disponible, reservado, alquilado, vendido, ocupado, suspendido y archivado. Que el estado esté acá y no en la propiedad es lo que permite tener un mismo inmueble publicado en venta y alquilado a la vez.

### PropertyListing

Aviso de una operación en un portal de publicación o en el micrositio propio (ítem 44).

- `id`, `tenantId`, `propertyId`, `operationType`, `portal`, `status`, `externalUrl`, `externalCode`, `publishedAt`, `expiresAt`, `updatedByUserId`.
- Una fila por propiedad, operación y portal (`@@unique([propertyId, operationType, portal])`). `portal` es la clave del portal (los configura cada inmobiliaria en `Tenant.operationalDefaults.publication.portals`) o `micrositio`, el sitio propio, que siempre existe. `status` es no publicado, publicado, pausado o vencido; un aviso publicado con `expiresAt` pasado se lee como vencido sin que nadie lo cambie.
- Solo las operaciones con el aviso de `micrositio` publicado y sin vencer se muestran en el sitio público. Se borra en cascada con la propiedad; `updatedByUserId` queda en nulo si se borra el usuario.
- Se guarda en una tabla y no en el JSON de la inmobiliaria porque hay que consultarla por estado y vencimiento, borrarla con la propiedad y escribirla desde varias personas a la vez sin pisar cambios. Lo que sí vive en el JSON de la inmobiliaria es la configuración de portales y de privacidad.

### PropertyMedia

Imágenes de la propiedad, en dos resoluciones.

- `id`, `tenantId`, `propertyId`, `fileId` (obligatorio), `thumbFileId`, `mimeType`, `sizeBytes`, `width`, `height`, `sortOrder`, `isPrimary`.
- El orden de la galería es `sortOrder` y la portada es `isPrimary`. Ambas versiones del archivo viven en el almacenamiento de objetos; la URL guardada es directa y permanente, sin firma; la lectura anónima del bucket está limitada a las fotos de propiedades (ver `docs/despliegue.md`, «Almacenamiento de imágenes»).

### PriceHistory

Historial de cambios de precio de la propiedad.

- `id`, `tenantId`, `propertyId`, `price`, `currency`, `changedAt`, `changedByUserId`.

### PropertyValuation

Tasación de la propiedad.

- `id`, `tenantId`, `propertyId`, `valuationDate`, `value`, `currency`, `method`, `appraiser`, `notes`.

## Contratos

### Contract

Contrato entre locadores e inquilino, o de venta.

- `id`, `tenantId`, `propertyId`, `contractType`, `status`, `startDate`, `endDate`, `rentAmount`, `rentCurrency`, `depositAmount`, `depositCurrency`, `adjustmentType`, `adjustmentPeriod`, `customAdjustmentPct`, `notes`, `isActive`, `closedAt`, `actualEndDate`, `terminationDate`, `terminationReason`, `deliveredAt`, `previousContractId`, `externalRef`.
- `actualEndDate` es el fin real o la prórroga de palabra; el fin efectivo es `coalesce(actualEndDate, endDate)`. La rescisión guarda su fecha efectiva (`terminationDate`, que también queda como fin real) y su motivo (`terminationReason`); la entrega de la propiedad guarda `deliveredAt`; un rescindido sin `deliveredAt` sigue ocupando la propiedad («pendiente de entrega») y su entrega posterior no mueve el fin (ADR-0023). Los rescindidos anteriores a estos campos facturan hasta el menor entre su fin real y el día de su cierre; la migración `20261130002519` los fecha cuando la auditoría lo respalda (bajando una prórroga de palabra a ese día) y completa la entrega solo si de hecho se entregó. Un contrato pasado de su fin pactado sin fin real sigue liquidándose mientras esté `Activo`. `previousContractId` encadena las renovaciones.
- `externalRef` identifica el contrato en el sistema anterior y es único por inmobiliaria (`@@unique([tenantId, externalRef])`, 409 `EXTERNAL_REF_TAKEN`).
- **Las columnas de ajuste son la vista vigente.** `adjustmentType` toma IPC, ICL, CCP, porcentaje fijo, personalizado, UVA o escalonado (las dos últimas todavía no tienen cálculo), `adjustmentPeriod` va de mensual a anual, y `customAdjustmentPct` guarda el porcentaje cuando la modalidad es de porcentaje fijo. La fuente de las reglas de cada fecha es `ContractTermsVersion`; estas columnas se mantienen en sincronía con la versión vigente hoy (ADR-0010).
- Relación 1-N con `ContractPerson`, `ContractLessor`, `PowerOfAttorney`, `ContractGuarantee`, `ContractAdjustment`, `AdjustmentSchedule`, `Liquidacion`, `OwnerRendicion` (histórico), `OwnerLedgerEntry`, `ContractPeriod`, `ContractAgreement`, `ContractTermsVersion`, `Fee`; 1-1 con `ContractCommission` y `ContractClosureSummary`.

### ContractPerson

Relación N-M entre `Contract` y `Person`, indicando el rol de cada parte que **no** es locador: inquilino, garante y comprador.

- `id`, `tenantId`, `contractId`, `personId`, `role`.
- Las filas con rol `Propietario` son datos anteriores a `ContractLessor`: la migración las copió a locadores y ya no se leen ni se escriben. Los propietarios que llegan en `persons` al crear un contrato se guardan como locadores. `getParty` y `getParties` (`contract-parties.ts`) son la única forma de buscar una parte por rol.

### ContractLessor

Quien alquila en un contrato y qué parte del cobro le corresponde. No es la titularidad de la propiedad: el porcentaje es un acuerdo del contrato.

- `id`, `tenantId`, `contractId`, `personId`, `capacity` (`Propietario`, `Usufructuario`, `Sublocador`, `Acreedor`, `Otro`), `payoutPct` (`Decimal(7,4)`), `payeePersonId`, `bankAccountId`, `validFrom`, `validTo`, `needsReview`, `createdAt`, `updatedAt`.
- Índices: `(contractId, validTo)` y `(tenantId, personId)`. Se borra en cascada con el contrato y con la persona; si se borra el cobrador o la cuenta, esos campos quedan vacíos.
- **Regla:** los locadores vigentes en cada fecha del contrato suman exactamente 100,0000. La vigencia es `[validFrom, validTo)`: una cesión es cerrar a uno con `validTo` y abrir a otro con `validFrom` en esa misma fecha. Se exige al activar el contrato, al cambiar los locadores de un contrato que ya salió de borrador y al generar la rendición; si no se cumple, `LESSOR_SHARES_INVALID` con las fechas y sumas que no cierran. `getLessorsAt(contrato, fecha)` devuelve los vigentes.
- `payeePersonId` es el apoderado que cobra: solo se acepta con un poder vigente con alcance `Cobrar` del locador (`PAYEE_WITHOUT_POWER`). `bankAccountId` tiene que ser una cuenta del locador (`BANK_ACCOUNT_NOT_OF_LESSOR`).
- `needsReview` marca las filas que la migración repartió en partes iguales entre varios propietarios, por suposición; baja al confirmar o cambiar el porcentaje.
- Lleva `tenantId` y está registrada en `TENANT_SCOPED_MODELS`.

### PowerOfAttorney

Poder por el que un apoderado actúa en nombre de otra persona.

- `id`, `tenantId`, `principalId` (poderdante), `agentId` (apoderado), `scopes` (arreglo de `Cobrar`, `Firmar`, `Administrar`, validado en la API), `signatureMode` (`Indistinta` o `Conjunta`), `groupKey`, `contractId`, `propertyId`, `validFrom`, `validTo`, `documentUrl`, `createdAt`, `updatedAt`.
- Sin `contractId` ni `propertyId` es un poder general; con uno de los dos, vale solo para ese contrato o esa propiedad (no se admiten los dos a la vez). `getApoderadosAt` junta los que alcanzan a un contrato.
- Con firma conjunta, los apoderados del mismo alcance comparten `groupKey` (por defecto, poderdante y alcance) y firman juntos; con firma indistinta `groupKey` queda vacía.
- Un poder con alcance `Cobrar` que un locador usa como cobrador no se puede revocar ni recortar (`POWER_IN_USE`). Dar un poder agrega a la persona el rol `Apoderado`.
- Índices: `(tenantId, principalId)`, `(tenantId, agentId)` y `(contractId)`. Lleva `tenantId` y está registrada en `TENANT_SCOPED_MODELS`.

### Partes del contrato

```mermaid
erDiagram
    Contract ||--o{ ContractPerson : "inquilino, garante, comprador"
    Contract ||--o{ ContractLessor : "locadores con vigencia"
    Contract ||--o{ PowerOfAttorney : "poderes del contrato"
    Property ||--o{ Contract : "a lo largo del tiempo"
    Property ||--o{ PropertyOwnership : "titulares"
    Property ||--o{ PowerOfAttorney : "poderes de la propiedad"
    Person ||--o{ ContractPerson : "participa"
    Person ||--o{ ContractLessor : "es locador"
    Person ||--o{ ContractLessor : "cobra como apoderado"
    Person ||--o{ PersonBankAccount : "tiene cuentas"
    PersonBankAccount |o--o{ ContractLessor : "cuenta de cobro"
    Person ||--o{ PowerOfAttorney : "otorga"
    Person ||--o{ PowerOfAttorney : "ejerce"
    Person ||--o{ PropertyOwnership : "es titular"
    Person ||--o{ PersonRoleAssignment : "etiquetas de rol"
    Contract ||--o{ OwnerRendicion : "una por locador y período"
    Person ||--o{ OwnerRendicion : "locador al que se rinde"
    ContractLessor {
        string capacity
        decimal payoutPct
        datetime validFrom
        datetime validTo
        boolean needsReview
    }
    PowerOfAttorney {
        string[] scopes
        string signatureMode
        string groupKey
        datetime validFrom
        datetime validTo
    }
    PropertyOwnership {
        decimal sharePct
        string title
        datetime since
        datetime until
    }
```

La titularidad (`PropertyOwnership`) no se conecta con el cobro: quien recibe dinero lo define `ContractLessor`, y cada cobro se reparte entre los locadores vigentes y se asienta en su cuenta corriente (la rendición por contrato queda como histórico). Los titulares solo soportan un gasto de una unidad sin contrato.

### Reglas versionadas, acuerdos y períodos

Las reglas de un contrato se resuelven por capas (defecto de la inmobiliaria, contrato, acuerdo) y se versionan en lugar de pisarse (ADR-0010).

```mermaid
erDiagram
    Tenant ||--o{ Contract : "valores por defecto en operationalDefaults"
    Contract ||--|{ ContractPeriod : "original, renovaciones, prorrogas"
    Contract ||--|{ ContractTermsVersion : "reglas desde validFrom"
    Contract ||--o{ ContractAgreement : "convenios fechados"
    ContractAgreement |o--o| ContractTermsVersion : "crea una version"
    Contract |o--o{ Contract : "previousContractId (renovacion)"
    ContractPeriod {
        int seq
        string kind
        datetime startDate
        datetime endDate
        decimal initialRent
    }
    ContractAgreement {
        string kind
        datetime effectiveFrom
        datetime effectiveTo
        string documentUrl
    }
    ContractTermsVersion {
        datetime validFrom
        string adjustmentType
        string adjustmentPeriod
        string adjustmentBase
        int indexLagMonths
        int dueDay
        string paymentFlow
        string prorationMode
        string midMonthAdjustmentMode
        string firstDueMode
        string fixedDiscountProration
        string lateAdjustmentBilling
        int upfrontThresholdFees
        string upfrontBasis
        string skippedAdjustmentsMode
        string lessorDirectOwes
        decimal repairPreauthLimitAmount
        string repairPreauthLimitCurrency
        json customSteps
    }
```

#### ContractPeriod

Un tramo de vigencia del contrato.

- `id`, `tenantId`, `contractId`, `seq`, `kind` (`Original`, `Renovacion`, `Prorroga`), `startDate`, `endDate`, `initialRent`, `signedAt`, `feeAmount` y `feeCurrency` (honorarios de renovación pactados), `guarantorPersonIds` (garantes que reafirmaron).
- `@@unique([contractId, seq])`. Todo contrato tiene el período 1 (`Original`): se crea con el contrato y la migración lo creó para los existentes (`initialRent` es el alquiler anterior al primer ajuste aplicado, o el actual si no hubo). Editar el fin pactado del contrato mueve el fin del último período.

#### ContractAgreement

Convenio fechado que cambia las reglas del contrato.

- `id`, `tenantId`, `contractId`, `kind` (`Renegociacion`, `Rebaja`, `Bonificacion`, `CambioRegla`, `CambioReparto`, `CambioCargo`, `Prorroga`, `Renovacion`), `effectiveFrom`, `effectiveTo`, `documentUrl`, `notes`, `createdById`.
- `Prorroga` (prórroga de palabra: `effectiveFrom` es el fin efectivo anterior y `effectiveTo` el nuevo) y `Renovacion` (renovación como período) no se cargan por `POST /contracts/:id/agreements`: tienen su propia acción. La renovación sí trae un `termsPatch` (alquiler acordado y regla de ajuste).
- Los cuatro primeros tipos traen un `termsPatch` que crea una `ContractTermsVersion` en la misma transacción; `CambioReparto` y `CambioCargo` solo se registran.

#### ContractTermsVersion

Foto de las reglas vigentes del contrato desde `validFrom`. Nunca se modifica: un cambio crea otra.

- `id`, `tenantId`, `contractId`, `validFrom`, `agreementId`, `adjustmentType`, `adjustmentPeriod`, `adjustmentBase` (`Original` o `Vigente`), `indexLagMonths` (por defecto 2), `fixedInitialMonths` (0), `customPct`, `customSteps` (JSON, lista de `{ fromMonth, pct }` para el escalonado), `rentOverride`, `discountPct`, `discountAmount`, `dueDay`, `paymentFlow` (`Partido`, `TodoInmobiliaria`, `TodoLocador`), `penaltyConfig` (JSON).
- Cuatro convenciones de liquidación, pactables por contrato y con valor por defecto de la inmobiliaria (`Tenant.operationalDefaults`): `prorationMode` (`DiasReales`, `Mes30`, `SinProrrateo`), `midMonthAdjustmentMode` (`DesdePeriodoSiguiente`, `Prorrateado`, `DesdeEsePeriodo`), `firstDueMode` (`DiaDeInicio`, `VencimientoMesSiguiente`, `AlFirmar`) y `fixedDiscountProration` (`Proporcional`, `Completo`). Una quinta, `skippedAdjustmentsMode` (`NoRecuperar`, `Recuperar`), define qué hace el primer ajuste de un contrato importado con la inflación de los períodos salteados al importar. Las columnas son obligatorias y su valor por defecto en la base es el comportamiento original (días reales, el ajuste rige desde el período siguiente, vence el día de inicio, descuento fijo proporcional), de modo que las versiones existentes liquidan igual que antes. Un contrato nuevo las toma de los valores por defecto de la inmobiliaria o de lo que se pacte en el alta; un convenio puede cambiarlas con `termsPatch`. Pacta también, para las incidencias, el límite de reparaciones sin consultar al locador: `repairPreauthLimitAmount` y `repairPreauthLimitCurrency` (nulos = el valor por defecto de la inmobiliaria, `operationalDefaults.repairs.preauthLimit`, en pesos; un importe sin moneda se toma en pesos); se fija al crear el contrato, en las reglas del contrato o con un convenio (`termsPatch`). Además pacta el anticipo del centro de carga: `upfrontThresholdFees` (entero, en comisiones mensuales; `null` = el de la inmobiliaria) y `upfrontBasis` (`ComisionPactada` por defecto, o `PorcentajePorDefecto`); las versiones existentes quedan con `null` y `ComisionPactada`, el comportamiento anterior. Y pacta `lessorDirectOwes` (`TodoLoAjeno` o `SoloInmobiliaria`: qué le debe a la inmobiliaria el locador que cobra directamente; `null` = el de la inmobiliaria, `operationalDefaults.cash.lessorDirectOwes`), que el reparto del cobro lee de la versión vigente en el período (ADR-0009); las versiones existentes quedaron con `null`.
- `lateAdjustmentBilling` (`Retroactivo`, `SinRetroactivo`; DEF-134): qué pasa con un ajuste que se aplica después de emitida la liquidación de un mes en que ya regía. Con `Retroactivo` (valor por defecto de la columna y de la inmobiliaria) la diferencia de cada mes emitido queda como `PendingCharge` `AjusteRetroactivo` (`sourceType` `ContractAdjustment`) para la próxima liquidación; con `SinRetroactivo` el ajuste rige desde la próxima. Se resuelve con la versión vigente a la fecha del ajuste.
- `@@unique([contractId, validFrom])`. La versión vigente a una fecha es la última con `validFrom` anterior o igual. La migración creó una por contrato con sus columnas de hoy: base `Vigente` (lo que hace el motor actual), rezago 0 (el motor anterior no lo aplicaba; los contratos nuevos toman el de los valores por defecto, 2), vencimiento el día 10 y flujo `Partido`.
- Las tres tablas llevan `tenantId` y están registradas en `TENANT_SCOPED_MODELS`.

### ContractFollowUp y FollowUpTask

Seguimiento del fin de un contrato y los pasos de su checklist.

- `ContractFollowUp`: `id`, `tenantId`, `contractId`, `kind` (`Renovacion` o `Devolucion`), `status` (`Abierto` o `Cerrado`), `dueDate` (el fin efectivo del contrato cuando se abrió), `assigneeId`, `outcome` (`Pendiente`, `Renovado`, `Devuelto`, `Prorrogado`), `notes`, `closedAt`.
- `@@unique([contractId, kind, dueDate])`: el proceso diario es idempotente y un contrato no repite el seguimiento de un mismo fin efectivo. El proceso diario también sigue a los contratos `Vencido` sin decisión. Una prórroga de palabra o una renovación cierran el abierto (y devuelven un contrato `Vencido` a `Activo`); el nuevo fin efectivo abre otro cuando entra en la ventana.
- `FollowUpTask`: `id`, `tenantId`, `followUpId`, `code`, `label`, `position`, `done`, `doneAt`, `doneById`, `dueDate`; `@@unique([followUpId, code])`. Las plantillas de checklist son constantes del paquete compartido (`FOLLOW_UP_CHECKLISTS`); al cambiar el tipo se arma el checklist del tipo nuevo y se conserva lo ya hecho en los pasos que se repiten.
- El semáforo (`expirationLight`) no se guarda: sale del fin efectivo del contrato y de `Tenant.operationalDefaults.expiryLight`. Ambas tablas llevan `tenantId` y están en `TENANT_SCOPED_MODELS`. La migración no crea seguimientos.

### ContractDeposit, ContractDepositInstallment y MoveOutSettlement

Depósito en garantía y liquidación de egreso. `Contract.depositAmount` y `depositCurrency` quedan en desuso: la migración las copió a `ContractDeposit` y la API las mantiene al día con el depósito para las plantillas de contrato.

- `ContractDeposit`: `id`, `tenantId`, `contractId` (único), `amount`, `currency`, `heldBy` (`Locador` o `Inmobiliaria`), `heldByPersonId` (locador dueño del dinero o que lo guarda; clave a `Person`, tratada en la unión de personas), `installments`, `refundRule` (`PesosActualizado` o `MismaMoneda`), `refundInstallments`, `refundDueDays`, `status` (`Pendiente`, `Parcial`, `Cobrado`, `Devuelto`), `refundedAt`, `refundedAmount`, `notes`.
- `ContractDepositInstallment`: `depositId`, `number`, `dueDate`, `amount`, `paidAt`, `cashMovementId`; `@@unique([depositId, number])`. Se eligió una tabla (y no un cronograma en JSON) porque cada cuota se cobra por separado y deja su movimiento de caja.
- `MoveOutSettlement`: `contractId` (único: una liquidación por contrato), `date`, `currency`, `status` (`Borrador`, `Confirmada`), `items` (JSON, lista de renglones `{ kind, description, amount, included, sourceType, sourceId }`; el tipo y los totales los fija el motor `computeMoveOut`), `totalOwed`, `depositAvailable`, `netAmount` (positivo se devuelve, negativo lo debe el inquilino), `rate`, `notes`, `cashMovementId`, `confirmedAt`, `confirmedById`. Los renglones van en JSON porque se editan juntos y no se consultan por separado.
- Backfill de la migración: un depósito por contrato con `depositAmount`, en la moneda del depósito (o la del alquiler), guardado por el `Locador` sin persona asignada, con una cuota cobrada en la fecha de inicio y la regla pesos actualizado si es en pesos. Es el valor más seguro: no genera movimientos ni deudas de la inmobiliaria.
- Categoría de caja nueva `Deposito` y método de pago nuevo `AplicacionDeposito` (pago interno de la liquidación de egreso; la API de cobros no lo acepta). Las tres tablas llevan `tenantId` y están en la lista de modelos con filtro por inmobiliaria.

### ContractGuarantee

Garantías asociadas al contrato.

- `id`, `tenantId`, `contractId`, `type`, `status`, `description`, `amount`, `currency`, `issuer`, `policyNumber`, `startDate`, `endDate`.
- `type` es seguro de caución, garantía propietaria, garantía bancaria, depósito u otra. La garantía no apunta a una `Person`: los datos del garante se cargan en `issuer` y la vinculación como persona, cuando existe, se expresa por `PersonRoleAssignment`.

### AdjustmentSchedule

Cronograma de ajustes pendientes del contrato. Es lo que el barrido diario consulta para saber a qué contratos les toca ajustar.

- `id`, `tenantId`, `contractId`, `nextAdjustmentDate`, `periodNumber`, `status`.
- `status` recorre pendiente, calculado, aplicado y omitido. Cuelga del contrato directamente, no de un registro de configuración intermedio.

### ContractAdjustment

Ajuste ya calculado o aplicado sobre el contrato. Es el registro histórico, uno por período ajustado.

- `id`, `tenantId`, `contractId`, `periodNumber`, `adjustmentDate`, `previousAmount`, `newAmount`, `percentage`, `currency`, `indexType`, `indexValues`, `notes`, `calculatedAt`, `appliedAt`, `isProvisional`, `trueUpOfId`, `trueUpBilledAt`.
- `@@unique([contractId, periodNumber, isProvisional])`: puede haber un ajuste provisional (calculado con un índice estimado) y el definitivo del mismo período. `trueUpOfId` apunta al provisional que corrige. `trueUpBilledAt` es del mecanismo anterior (un sello cuando una liquidación incluía toda la diferencia): la cuenta actual va mes por mes (`forPeriod` de renglones y cargos, `RentDifferenceSettlement`, `Liquidacion.approvedRentNet`) y no lo lee; ninguna migración deduce meses ni salda nada con datos del mecanismo anterior (ADR-0011). Una liquidación aprobada antes de ese cambio (`approvedRentNet` nulo) queda fuera de la cuenta automática y se revisa a mano. `RentDifferenceSettlement` guarda cada saldo de un mes (`reason`, `settledById`, y `pendingChargeId` si salió de anular el cargo de su diferencia); deshacerlo es un borrado lógico (`revokedAt`, `revokedById`, `revokeReason`, y `active` pasa a nulo) que reactiva el cargo anulado si lo hay. `active` es `true` mientras el saldo vale y nulo cuando se deshace (una restricción `CHECK` lo ata a `revokedAt`): el índice único `[contractId, period, active]` deja a lo sumo un saldo vigente por mes, con su historial. `PendingCharge.creditReason` es el motivo de un crédito al inquilino fuera de una devolución.
- `indexValues` guarda como JSON los valores de índice que se usaron en el cálculo (`observations`, con los estimados marcados en `estimated`), el rezago y la base, de modo que un ajuste aplicado se pueda reconstruir aunque después se corrija la serie publicada. Mientras `appliedAt` esté vacío, el ajuste está calculado pero no impactado en el contrato.

### IndexData

Valores publicados de los índices.

- `id`, `tenantId`, `indexType`, `period`, `value`, `source`, `isEstimate`, `estimateSource`.
- `indexType` toma IPC, ICL, CVS, CER, UVA o tasa activa del Banco Nación (`TasaActivaBNA`). Los valores se consumen como variación del período, no como nivel absoluto.
- `isEstimate` marca un valor esperado (`estimateSource`, por ejemplo `REM`). El valor oficial lo reemplaza bajo la misma clave `[tenantId, indexType, period]`; un estimado nunca pisa a un oficial (409 `OFFICIAL_VALUE_EXISTS`), y el cálculo de ajustes usa el oficial de cada mes y, sin él, el estimado solo si la inmobiliaria permite el pago a cuenta (`allowProvisional`).

### ContractTemplate

Plantillas para generar el documento del contrato.

- `id`, `tenantId`, `name`, `contractType`, `body`, `variables`, `isDefault`, `isActive`.

### ContractCommission

Comisión de la inmobiliaria sobre un contrato. Es el parámetro que determina lo que se le descuenta al locador en su cuenta corriente.

- `id`, `tenantId`, `contractId`, `type`, `percentage`, `fixedAmount`, `adminFee`, `currency`, `repairMgmtFeePct`, `notes`.
- `repairMgmtFeePct` es el honorario por gestión de una reparación a cargo del locador, en porcentaje de su importe; se asienta como `Honorario` junto con el cargo. Nulo (como quedaron todas las comisiones existentes) = sin honorario.

### ContractClosureSummary

Resumen de gestión producido al cerrar el contrato.

- `id`, `tenantId`, `contractId` (único), `summary`, `highlights`, `metrics`, `source`, `model`, `generatedAt`.
- `source` distingue si el texto lo produjo el modelo de lenguaje o las reglas propias del sistema, y `model` registra cuál se usó cuando corresponde.

## Liquidaciones y cobranzas

### Liquidacion

Liquidación mensual al inquilino.

- `id`, `tenantId`, `contractId`, `period`, `status`, `dueDate`, `subtotal`, `total`, `currency`, `notes`, `pdfUrl`, `sentAt`, `paidAt`, `kind`, `isProvisional`, `receiptSeq`, `expectedRentHash`, `rentConfirmationHash`, `rentConfirmationReason`, `rentConfirmedById`, `rentConfirmedAt`, `rentConfirmationCollectsDifference`, `approvedLinesHash`, `approvedRentNet`, `approvedAt`.
- `kind` es mensual, pago a cuenta o egreso. `isProvisional` marca que el alquiler usó un ajuste provisional (índice estimado), y la liquidación sale como pago a cuenta hasta que se corrija. `receiptSeq` es el número de recibo, único por inmobiliaria (`@@unique([tenantId, receiptSeq])`; nulo hasta que se aprueba).
- El alquiler del borrador frente al contrato (DEF-426): `expectedRentHash` es la huella de lo que correspondía por contrato cuando se armaron los renglones generados (el recálculo tras un ajuste solo los rehace si cambió); `rentConfirmation*` y `rentConfirmed*` guardan la confirmación explícita de unos importes que no coinciden con el contrato, con su motivo, quién y cuándo, que vale mientras la huella del estado actual sea `rentConfirmationHash`; `approvedLinesHash` es la huella de los renglones al aprobar, que se comprueba al enviar. `approvedRentNet` y `approvedAt` guardan lo que correspondía por contrato (alquiler menos bonificaciones) cuando se aprobó: la base contra la que se mide la corrección de un provisorio de ese mes, así un importe confirmado no vuelve como cargo; si al confirmar un provisorio corregido se marcó cobrar la diferencia con el definitivo (`rentConfirmationCollectsDifference`), la base es el importe confirmado. Nulos en una liquidación aprobada antes de este cambio: ese mes queda fuera de la cuenta automática (ni la generación ni un cargo de ajuste tardío lo tocan) y se revisa a mano.
- Relación 1-N con `LiquidacionLineItem`, `Payment` y `Penalty`.

### LiquidacionLineItem

Línea de la liquidación.

- `id`, `tenantId`, `liquidacionId`, `type`, `description`, `amount`, `currency`, `sortOrder`, `commissionable`, `beneficiary`, `sourceType`, `sourceId`, `rentOrigin`.
- `rentOrigin` es la naturaleza de un renglón que es alquiler o bonificación: `Rent`, `DeferredFirstMonth` o `ContractDiscount` si salió del alquiler del contrato, `ManualRent` o `ManualDiscount` si se cargó a mano como tal. No cambia al editar el renglón, así que sigue en la comparación con el contrato aunque se le cambie el tipo o el importe. `sourceType` `Manual` marca lo cargado o editado a mano.
- `type` toma alquiler, ajuste, extra, descuento, multa, impuesto, servicio, cargo, honorario o ajuste retroactivo.
- `beneficiary` dice a quién le corresponde el importe: locador, inmobiliaria o ente (proveedor o servicio). `commissionable` indica si el renglón entra en la base de la comisión: alquiler, ajustes, punitorios y descuentos sí; reparaciones, impuestos y servicios nunca. Los renglones existentes se migraron con esa regla y todos al locador.
- `sourceType` y `sourceId` apuntan al registro de origen (boleta, cargo, punitorio, ajuste) y tienen un índice por inmobiliaria.

### DocumentSequence

Contador por inmobiliaria y serie: la numeración de las liquidaciones (`RECIBO_LIQUIDACION`, nombre técnico histórico) y los recibos de cobro (`RECIBO_COBRO`, o una serie por moneda o por cuenta según la inmobiliaria).

- `id`, `tenantId`, `series`, `next`, con `@@unique([tenantId, series])`.
- Un solo `INSERT ... ON CONFLICT DO UPDATE` incrementa `next` (`nextDocumentNumber`), de modo que dos aprobaciones o dos cobros simultáneos no repiten número; dentro de la transacción del documento, un rollback no gasta número.

### Payment

Pago aplicado a una liquidación.

- `id`, `tenantId`, `liquidacionId`, `amount`, `currency`, `method`, `reference`, `notes`, `paidAt`, `receivedBy`, `accountId`, `receivedByUserId`, `inCustody`, `receiptId`, `externalRef`, `settlement`.
- `method` es transferencia, efectivo, MercadoPago o cheque. `receivedBy` dice quién recibió el dinero (`Inmobiliaria` o `Locador`); `accountId`, en qué cuenta de la inmobiliaria entró; `receivedByUserId`, quién lo recibió en la oficina; `inCustody`, que la parte de los locadores quedó en custodia. `receiptId` es su recibo (a lo sumo uno, único). `externalRef` es única por inmobiliaria. `settlement` guarda el reparto del cobro (settlement-engine) al registrarlo.
- Los cobros anteriores a la caja quedaron recibidos por la inmobiliaria, sin cuenta ni recibo.

### Caja y cobros

Cuentas, libro, recibos de cobro y compensaciones de la inmobiliaria (ítem 36, ADR-0012).

```mermaid
erDiagram
    FinancialAccount ||--o{ CashMovement : "libro"
    FinancialAccount |o--o{ Payment : "donde entró"
    Person |o--o{ FinancialAccount : "custodia de"
    Person |o--o{ CashMovement : "contraparte"
    Contract |o--o{ CashMovement : "del contrato"
    Payment |o--o| Receipt : "recibo"
    Payment ||--o{ Compensation : "compensaciones"
    Person ||--o{ Compensation : "from / to"
    FinancialAccount {
        string kind
        string name
        string currency
        boolean isActive
    }
    CashMovement {
        date date
        string direction
        decimal amount
        string currency
        string category
        decimal rate
        string sourceType
    }
    Receipt {
        string series
        int number
        datetime issuedAt
        decimal amount
    }
    Compensation {
        decimal amount
        string currency
    }
```

- `FinancialAccount`: `id`, `tenantId`, `kind` (`Caja`, `Banco`, `Custodia`), `name`, `currency` (una sola por cuenta: `ARS`, `USD` o `EUR`), `ownerPersonId` (el locador de una custodia), `isActive`. `@@unique([tenantId, kind, ownerPersonId, currency])`: una custodia por locador y moneda. La caja y el banco de cada moneda se crean al primer cobro.
- `CashMovement`: `id`, `tenantId`, `accountId`, `date`, `direction` (`In`, `Out`), `amount` (siempre positivo), `currency`, `category` (`AlquilerCobrado`, `PagoLocador`, `PagoEnte`, `PagoProveedor`, `Honorario`, `Gasto`, `ComisionEmpleado`, `Sena`, `Custodia`, `Compensacion`, `Conversion`), `counterpartyId`, `contractId`, `rate` (tipo de cambio de una conversión), `sourceType`/`sourceId` (cobro, entrega de custodia, compensación, conversión, cargo o manual), `note`, `createdById`. El saldo de una cuenta es entradas menos salidas. Índices `[tenantId, accountId, date]`, `[tenantId, category, date]` y `[tenantId, sourceType, sourceId]`.
- `Receipt`: `id`, `tenantId`, `series`, `number`, `issuedAt`, `amount`, `currency`, con `@@unique([tenantId, series, number])`. Se emite en la transacción del cobro.
- `Compensation`: `id`, `tenantId`, `paymentId`, `fromLessorId` (quien recibió el cobro o lo cubre), `toLessorId` (locador del contrato al que le correspondía), `amount`, `currency`, `note`, `createdById`.
- `Currency` suma `EUR`. Los cuatro modelos están en `TENANT_SCOPED_MODELS` y en la limpieza de las pruebas de integración; las tablas nacieron vacías.

### Penalty

Punitorio calculado sobre una liquidación vencida.

- `id`, `tenantId`, `liquidacionId`, `amount`, `appliedOn`, `daysOverdue`, `compoundBase`, `status`, `waivedAt`, `waivedBy`, `waiveReason`, `settledLiquidacionId`.
- La condonación no borra el registro: lo marca con su fecha, su responsable y su motivo. `settledLiquidacionId` apunta a la liquidación en la que el punitorio terminó cobrándose: la siguiente, como renglón `Multa` (`sourceType` `Penalty`, `sourceId` la liquidación de origen), o la propia si se cobró al instante con `settlePenalties`. Cada fila es el devengo de un tramo (lo que faltaba respecto de lo ya registrado, condonado o cobrado). `penaltyConfig` (de la inmobiliaria y de `ContractTermsVersion`) admite el modo `max_bna_or_daily`, con `bnaMultiplier` y `yearDays` opcionales.

### Service / ServicePayment

Servicios e impuestos asociados a una propiedad (gas, luz, tasa municipal, impuesto inmobiliario) y sus pagos.

- `Service`: `id`, `tenantId`, `externalRef`, `propertyId`, `serviceType` (Electricidad, Gas, Agua, Internet, Expensas, Municipal, ImpuestoInmobiliario, Otro), `providerName`, `accountNumber`, `amount`, `currency`, `dueDay`, `billingFrequency` (Mensual por defecto, Bimestral, Trimestral, Anual), `hasAnnualOption` (falso por defecto), `isActive`, `notes`.
- `Service.externalRef` es la referencia del servicio en el sistema anterior, única por inmobiliaria (`@@unique([tenantId, externalRef])`) y con varios NULL permitidos; la usa el importador por lotes (ADR-0015, paso M8).
- `ServicePayment`: `id`, `tenantId`, `serviceId`, `amount`, `paymentDate`, `period`, `notes`, `billId` (opcional: el pago de la boleta que lo originó; si se borra la boleta queda nulo).

### Impuestos y servicios trasladables

Quién paga cada impuesto o servicio de un contrato, las boletas y lo que se cobra al inquilino en cada liquidación (ADR-0008).

```mermaid
erDiagram
    Contract ||--o{ ContractChargeRule : "reglas con vigencia"
    Service ||--o{ ContractChargeRule : "se traslada segun"
    ContractAgreement |o--o{ ContractChargeRule : "cambio de cargo"
    Service ||--o{ ServiceBill : "boletas"
    ServiceBill ||--o{ ServiceBillAllocation : "partes por contrato y mes"
    Contract ||--o{ ServiceBillAllocation : "lo que paga el inquilino"
    ContractChargeRule |o--o{ ServiceBillAllocation : "regla aplicada"
    Liquidacion |o--o{ ServiceBillAllocation : "la incluye una vez"
    ServiceBill |o--o{ ServicePayment : "pago registrado"
    Service ||--o{ BillDocument : "documentos leidos"
    BillDocument |o--o{ ServiceBill : "boletas que dio de alta"
    Service ||--o{ BillFetchRun : "consultas al proveedor"
    ContractChargeRule {
        string payer
        string splitMode
        decimal tenantSharePct
        decimal fixedAmount
        string paymentPlan
        string annualRecovery
        int annualInstallments
        string annualDiscountBeneficiary
        string remainingInstallmentsOnEnd
        date validFrom
        date validTo
    }
    ServiceBill {
        date period
        string installmentLabel
        decimal amount
        decimal nominalAmount
        date dueDate
        decimal consumption
        json unitConsumptions
        string status
        string paidBy
        datetime paidAt
        string receiptUrl
        string source
    }
    BillDocument {
        string channel
        string origin
        string fileId
        string sha256
        string providerKey
        string accountNumber
        json data
        decimal confidence
        string status
        string reason
        datetime reviewedAt
    }
    BillFetchRun {
        string providerKey
        datetime startedAt
        datetime finishedAt
        string result
        string errorCode
        int documents
    }
    ServiceBillAllocation {
        string payer
        decimal amount
        string basis
        decimal surplus
        string surplusBeneficiary
        date chargePeriod
        int installmentNo
        int installmentsTotal
        datetime billedAt
    }
```

- `ContractChargeRule`: `id`, `tenantId`, `contractId`, `serviceId`, `payer` (`Inquilino`, `Inmobiliaria`, `Propietario`), `splitMode` (`Porcentaje`, `Consumo`, `Fijo`), `tenantSharePct` (100 por defecto), `fixedAmount`, `paymentPlan` (`Mensual`, `Anual`), `annualRecovery` (`Prorrateado` por defecto, `Unico`), `annualInstallments` (1 a 12, 12 por defecto), `annualDiscountBeneficiary` (`Inquilino` por defecto, `Locador`, `Inmobiliaria`), `remainingInstallmentsOnEnd` (`CobrarEnLiquidacionFinal` por defecto, `Descartar`), `validFrom`, `validTo`, `agreementId`, `notes`. Única por `[contractId, serviceId, validFrom]`: un cambio cierra la regla vigente y crea otra, no la pisa.
- `ServiceBill`: `id`, `tenantId`, `serviceId`, `period` (primer día del mes), `installmentLabel`, `amount`, `nominalAmount`, `currency`, `dueDate`, `consumption`, `unitConsumptions` (lista de propiedad y consumo), `status` (`Pendiente`, `Pagada`, `Anulada`), `paidBy` (`Inquilino`, `Inmobiliaria`, `Propietario`), `paidAt`, `receiptUrl`, `notes`, `source` (`Manual` o `Automatica`: la cargó una persona o la leyó el sistema de un documento), `documentId` (el documento de donde salió, ADR-0018), `createdById`. Única por `[serviceId, period, installmentLabel]`.
- `ServiceBillAllocation`: `id`, `tenantId`, `billId`, `contractId`, `ruleId`, `payer`, `amount`, `basis` (texto con el cálculo), `surplus` y `surplusBeneficiary` (parte de `amount` que es la diferencia por el descuento anual y a quién va), `chargePeriod` (mes de la liquidación en que se cobra), `installmentNo`, `installmentsTotal`, `liquidacionId`, `billedAt`. Única por `[billId, contractId, chargePeriod]`. Una parte con `billedAt` ya está en una liquidación y no se rehace.
- `Service.providerKey` (clave del catálogo de proveedores de boletas, ADR-0018): con ella, `accountNumber` se guarda normalizado según el proveedor. Hay un índice por `[tenantId, providerKey, accountNumber]`.
- `BillDocument` (ADR-0018): `id`, `tenantId`, `channel` (`Consulta`, `Mail`, `Portal`, `Archivo`), `origin` (remitente, nombre del archivo o conector), `fileName`, `fileId` (el PDF cifrado en el almacén de archivos; nulo si el mensaje no traía adjunto), `sizeBytes`, `sha256`, `providerKey` (reconocido por las firmas), `accountNumber` (leído, normalizado), `data` (lo leído: boletas con período, cuota, importe, vencimientos, código de pago y consumo, y avisos; sin nombres ni domicilios), `confidence` (0 a 1), `status` (`Recibida`, `Procesada`, `RequiereRevision`, `Rechazada`, `Duplicada`), `reason`, `serviceId`, `createdById`, `reviewedById`, `reviewedAt`, `processedAt`. Único por `[tenantId, sha256]`: el mismo PDF no se procesa dos veces; un mensaje sin adjunto guarda el resumen del identificador del mensaje. La relación con las boletas es `ServiceBill.documentId`.
- `BillFetchRun` (ADR-0018): `id`, `tenantId`, `serviceId`, `providerKey`, `channel`, `startedAt`, `finishedAt`, `result` (`Ok`, `SinNovedad`, `Error`, `Bloqueado`), `errorCode`, `errorMessage`, `documents` (documentos nuevos que dejó el intento).
- Los modelos de boletas, reglas y partes llevan `tenantId` y están registrados en `TENANT_SCOPED_MODELS`, igual que `BillDocument` y `BillFetchRun`. El renglón de liquidación que sale de una parte lleva `sourceType` `ServiceBillAllocation` y el id de la parte como `sourceId`.

### Centro de carga

Gastos y cargos puntuales del mes que se imputan una sola vez, al inquilino en su liquidación o al locador en su estado (ítem 35).

```mermaid
erDiagram
    Property ||--o{ PendingCharge : "gastos de la unidad"
    Contract |o--o{ PendingCharge : "cargos del contrato"
    Person |o--o{ PendingCharge : "locador que lo soporta"
    Liquidacion |o--o{ PendingCharge : "la incluye una vez"
    PendingCharge {
        string chargedTo
        string kind
        decimal amount
        string currency
        string beneficiary
        date incurredAt
        date targetPeriod
        string status
        boolean requiresUpfront
        int installmentNo
        int installmentOf
        datetime imputedAt
    }
```

- `PendingCharge`: `id`, `tenantId`, `propertyId`, `contractId` (opcional: un gasto de una unidad vacía no tiene contrato), `chargedTo` (`Inquilino`, `Locador`, `Inmobiliaria`), `lessorPersonId`, `kind` (`Reparacion`, `ExpensaExtra`, `Devolucion`, `HonorarioGestion`, `AjusteRetroactivo`, `Otro`), `description`, `amount` (con signo), `currency`, `beneficiary` (`Locador` o `Inmobiliaria`: quién recibe el dinero), `incurredAt`, `targetPeriod` (primer mes en que se imputa; sin mes, en la próxima liquidación), `status` (`Pendiente`, `Imputado`, `CobradoAnticipado`, `Anulado`), `requiresUpfront`, `installmentNo`, `installmentOf`, `installmentGroupId` (las cuotas de un cargo lo comparten), `imputedLiquidacionId`, `imputedStatementId` (sin clave foránea: lo completa el estado de cuenta del locador), `imputedAt`, `sourceType`, `sourceId`, `notes`, `createdById`. Índices `[tenantId, contractId, status]` y `[tenantId, propertyId, status]`.
- Registrado en `TENANT_SCOPED_MODELS` y en la limpieza de las pruebas de integración. Sin backfill: la tabla nace vacía.
- Un cargo `chargedTo = Inmobiliaria` queda `Pendiente` hasta que se cierra como `Gasto` de una cuenta de la caja (`CashMovement` con `sourceType = PendingCharge`); entonces pasa a `Imputado` y ya no se libera.
- Anular o borrar la liquidación que lo tomó devuelve el cargo a `Pendiente` (`imputedLiquidacionId` nulo) en la misma transacción, igual que las partes de boletas y las correcciones de ajustes.
- **Cargos al locador y su estado de cuenta (3.2, ADR-0009).** Los cargos `chargedTo = Locador` quedan `Pendiente` hasta el estado del mes en que se imputan (`targetPeriod`, o el del gasto si no tiene). Por defecto, al generar los estados de ese mes se asientan como `Cargo` (y `Honorario` por gestión si es una reparación y el contrato pacta `repairMgmtFeePct`) entre quienes lo soportan —`lessorPersonId`; si no, los locadores del contrato según su porcentaje; sin contrato, los del último contrato de la unidad o sus titulares— y pasan a `Imputado` con `imputedStatementId` = el estado de quien más lo soporta, en la misma transacción. Con `ownerAccounts.lessorChargeTiming = AlEmitirEstado` eso ocurre al emitir. Anular el estado no los devuelve a `Pendiente` (siguen en la cuenta corriente), y un cargo al locador imputado no se libera a mano.

### Cuenta corriente del locador

Asientos por locador y estado de cuenta mensual consolidado (ítem 37, ADR-0009). La
rendición por contrato (`OwnerRendicion`) queda como histórico de solo lectura.

```mermaid
erDiagram
    FinancialAccount ||--o{ CashMovement : "libro"
    FinancialAccount |o--o{ Payment : "donde entró"
    Person |o--o{ FinancialAccount : "custodia de"
    Liquidacion ||--o{ Payment : "cobros"
    Payment |o--o| Receipt : "recibo"
    Payment ||--o{ Compensation : "compensaciones"
    Person ||--o{ Compensation : "from / to"
    Person ||--o{ OwnerLedgerEntry : "cuenta corriente"
    Contract |o--o{ OwnerLedgerEntry : "del contrato"
    Property |o--o{ OwnerLedgerEntry : "de la unidad"
    Person ||--o{ OwnerStatement : "estados de cuenta"
    OwnerStatement |o--o{ OwnerLedgerEntry : "bloquea al emitir"
    Payment ||..o{ OwnerLedgerEntry : "origen Payment"
    Compensation ||..o{ OwnerLedgerEntry : "origen Compensation"
    CashMovement ||..o| OwnerLedgerEntry : "origen CashMovement"
    PendingCharge ||..o{ OwnerLedgerEntry : "origen PendingCharge"
    OwnerStatement |o..o{ PendingCharge : "imputedStatementId"
    FinancialAccount {
        string kind
        string currency
    }
    CashMovement {
        date date
        string direction
        decimal amount
        string category
        string sourceType
    }
    Payment {
        decimal amount
        string receivedBy
        boolean inCustody
        json settlement
    }
    Receipt {
        string series
        int number
    }
    Compensation {
        decimal amount
        string currency
    }
    OwnerLedgerEntry {
        date date
        date period
        string type
        decimal amount
        string currency
        string sourceType
        string sourceId
    }
    OwnerStatement {
        date period
        string currency
        string status
        decimal opening
        decimal credits
        decimal debits
        decimal payouts
        decimal closing
    }
```

Las líneas punteadas son referencias por origen (`sourceType`/`sourceId`), sin clave
foránea.

- `OwnerLedgerEntry`: `id`, `tenantId`, `personId`, `contractId` y `propertyId` (opcionales; `SetNull` si se borran), `date`, `period` (primer día del mes del estado al que va, según el día de cierre de la inmobiliaria), `type` (`SaldoInicial`, `Alquiler`, `Punitorio`, `ReintegroImpuesto`, `Comision`, `Honorario`, `Cargo`, `PagoEnte`, `Transferencia`, `EntregaEfectivo`, `CobroDirecto`, `Compensacion`, `Custodia`, `Ajuste`), `amount` (con signo: positivo, la inmobiliaria le debe al locador), `currency`, `description`, `statementId` (el estado emitido que lo bloquea), `sourceType` y `sourceId` (`Payment`, `Compensation`, `CashMovement`, `ServiceBill`, `PendingCharge`, `OpeningBalance` con la moneda como id), `createdById`, `createdAt`. `@@unique([tenantId, sourceType, sourceId, personId, type])`: cada origen se asienta una sola vez por persona y concepto. Índices `[tenantId, personId, currency, date]`, `[tenantId, period]` y `[statementId]`. La persona es `Restrict`: un locador con cuenta corriente no se borra.
- `OwnerStatement`: `id`, `tenantId`, `personId`, `period`, `currency`, `status` (`Borrador`, `Emitido`, `Enviado`, `Anulado`), `opening`, `credits`, `debits`, `payouts`, `closing`, `pdfUrl`, `sentAt`, `issuedAt`, `annulledAt`, `annulReason`, `createdById`. `@@unique([tenantId, personId, period, currency])`: un estado por locador, mes y moneda, con todas sus unidades. `opening` es el cierre del último emitido más los saldos iniciales del período; `closing = opening + credits − debits − payouts`.
- Los asientos se escriben en la transacción de la operación que los origina (cobro, compensación, entrega de custodia, pago al locador, boleta, cargo, saldo inicial). Emitir un estado pone su id en los asientos sin emitir hasta su mes; anular lo quita.
- Los dos modelos están en `TENANT_SCOPED_MODELS` y en la limpieza de las pruebas de integración. En la unión de personas los asientos y los estados pasan a la persona conservada; si las dos tienen un asiento del mismo origen y concepto, o un estado del mismo mes y moneda, la unión se rechaza (`conflict`).
- Sin backfill: las tablas nacieron vacías. Cada locador arranca con un `SaldoInicial` por moneda, que carga la gerencia o la importación.

### Honorarios

Honorarios por operación, sus cuotas, el coorretaje y las comisiones del personal
(ítem 41, D10). Un honorario es de una persona que paga; cuando pagan dos se crean dos
con el mismo `groupId`.

```mermaid
erDiagram
    Contract |o--o{ Fee : "alta, renovación"
    ContractPeriod |o--o{ Fee : "período renovado"
    Property |o--o{ Fee : "venta, tasación"
    SalesOperation |o--o{ Fee : "honorario de la venta"
    PropertyValuation |o--o{ Fee : "tasación"
    Person ||--o{ Fee : "paga"
    Fee ||--o{ FeeInstallment : "cuotas"
    Fee ||--o{ FeeShare : "coorretaje"
    Fee ||--o{ StaffCommission : "comisiones"
    User |o--o{ StaffCommission : "personal"
    Person |o--o{ StaffCommission : "vendedor externo"
    FeeInstallment |o--o| Receipt : "recibo"
    FeeInstallment |o--o{ Comprobante : "factura"
    FeeInstallment ||..o| CashMovement : "origen FeeInstallment"
    FeeInstallment ||..o| OwnerLedgerEntry : "origen FeeInstallment"
    StaffCommission ||..o| CashMovement : "origen StaffCommission"
    Fee {
        string kind
        string status
        string payerRole
        string basis
        decimal pct
        decimal baseAmount
        decimal netAmount
        decimal vatAmount
        decimal total
        string currency
        int installments
        boolean adjustInstallments
    }
    FeeInstallment {
        int n
        date dueDate
        decimal amount
        decimal adjustedAmount
        string status
        date paidAt
        decimal paidAmount
        string settlement
    }
    FeeShare {
        string counterparty
        decimal pct
        decimal amount
    }
    StaffCommission {
        decimal pct
        decimal baseAmount
        decimal amount
        date paidAt
    }
```

- `Fee`: `id`, `tenantId`, `groupId` (los honorarios creados juntos), `kind` (`AltaAlquiler`, `Renovacion`, `Venta`, `Tasacion`, `GestionReparacion`), `status` (`Pendiente`, `Parcial`, `Pagado`, `SinCargo`, `Anulado`), `contractId`, `contractPeriodId`, `propertyId`, `valuationId` (opcionales), `payerPersonId`, `payerRole` (`Inquilino`, `Locador`, `Comprador`, `Vendedor`, `Otro`), `basis` (`TotalContrato`, `ValorOperacion`, `MontoFijo`), `pct` (7,4; nulo en un monto fijo), `baseAmount`, `vatMode` (`NoAplica`, `Incluido`, `Adicional`), `vatPct`, `netAmount` (sin IVA: lo que se reparte), `vatAmount`, `total` (lo que paga), `currency`, `installments`, `adjustInstallments`, `notes`, `createdById`, `cancelledAt`, `cancelReason`. Contrato, período, propiedad y persona son `Restrict`: un honorario no se pierde al borrar su origen; la tasación es `SetNull`. Índices `[tenantId, kind, status]`, `[tenantId, payerPersonId]` y uno por cada referencia.
- `FeeInstallment`: `id`, `tenantId`, `feeId` (`Cascade`), `n` (desde 1), `dueDate`, `amount` (no negativo), `adjustedAmount` (el importe ajustado con el que se cobró, si difiere), `status` (`Pendiente`, `Pagada`, `Anulada`), `paidAt`, `paidAmount`, `settlement` (`Caja` o `CuentaLocador`), `receiptId` (único, `SetNull`). `@@unique([feeId, n])`. El importe a cobrar de una cuota pendiente con ajuste no se guarda: se calcula al leer con los ajustes aplicados del contrato (la corrección reemplaza al provisorio del mismo período).
- `StaffCommission`: `id`, `tenantId`, `feeId` (`Cascade`), `userId` o `personId` (exactamente uno: restricción `CHECK`), `pct`, `baseAmount` (sobre qué se calculó), `amount`, `currency`, `paidAt`, `notes`. Se paga con un `CashMovement` `ComisionEmpleado` con origen `StaffCommission`.
- `FeeShare`: `id`, `tenantId`, `feeId` (`Cascade`), `counterparty` (la otra inmobiliaria, como texto), `pct`, `amount`, `currency`, `notes`.
- `Comprobante.feeInstallmentId` (opcional, `SetNull`, D0): la cuota de honorario que factura el comprobante. No hay `FeeInstallment.comprobanteId`: una cuota puede tener factura y nota de crédito, así que la referencia vive en el comprobante.
- Cobro de una cuota: en `Caja`, un `CashMovement` `In` `Honorario` con origen `FeeInstallment` y un `Receipt` de la serie de cobros; en `CuentaLocador`, un `OwnerLedgerEntry` `Honorario` negativo del locador que paga, con el mismo origen, sin movimiento ni recibo.
- Los cuatro modelos están en `TENANT_SCOPED_MODELS` y en la limpieza de las pruebas de integración. En la unión de personas, `Fee.payerPersonId` y `StaffCommission.personId` pasan a la persona conservada.
- Sin backfill: las tablas nacieron vacías y ningún comprobante existente apunta a una cuota. Los honorarios cobrados antes (planillas, movimientos manuales `Honorario`) no se reconstruyen; los que tienen cuotas pendientes se cargan a mano.

### OwnerRendicion / RendicionLineItem

Rendición mensual al propietario y sus conceptos. **Histórico de solo lectura** desde
3.2: no se generan rendiciones nuevas ni cambian las existentes; las reemplazan la
cuenta corriente y el estado de cuenta del locador (ADR-0009). Los reportes las siguen
mostrando marcadas como históricas.

- `OwnerRendicion`: `id`, `tenantId`, `contractId`, `ownerId`, `period`, `status`, `rentCollected`, `commissionAmount`, `adminFeeAmount`, `deductionTotal`, `netDeposit`, `currency`, `pdfUrl`, `sentAt`, `depositedAt`, `notes`. Única por contrato, período y locador (`@@unique([contractId, period, ownerId])`): hay una rendición por cada locador vigente al inicio del período.
- **Reparto:** cada renglón de la rendición (lo cobrado, la comisión, los gastos, las deducciones) se reparte entre los locadores según `payoutPct`, por el método del mayor resto, de modo que las partes suman el renglón y los netos suman el neto total. Con un solo locador la rendición es la de siempre.
- `RendicionLineItem`: `id`, `tenantId`, `rendicionId`, `type`, `description`, `amount`, `isDebit`, `currency`, `sortOrder`.
- Los montos de la rendición están desagregados en columnas propias —lo cobrado, la comisión, el honorario administrativo, el total deducido y el depósito neto— y no se recalculan al leer.

## Facturación electrónica (ARCA)

### ArcaCertificate

Certificado digital de la inmobiliaria para autenticarse contra el WSAA de ARCA. El certificado y su clave privada se guardan cifrados: el contenido se sella con una clave de datos (DEK) propia de la fila, y esa DEK se envuelve a su vez con la clave maestra del sistema.

- `id`, `tenantId` (único), `commonName`, `notBefore`, `notAfter`, `isProduction`, `isActive`, `certEncrypted`, `keyEncrypted`, `dekWrapped`, `kekVersion`.
- Relación 1-1 con `Tenant`. Relación 1-N con `ArcaCertificateAccessLog`.

### ArcaCertificateAccessLog

Auditoría de cada desencriptado de la clave privada del certificado, de forma que un uso indebido pueda trazarse hasta el actor y el motivo que lo originó.

- `id`, `tenantId`, `certificateId`, `actor`, `reason`, `createdAt`.

### ArcaIssuer

CUIT en nombre del cual la inmobiliaria puede facturar: el propio (`isSelf`) o el de un propietario que le delegó el servicio de facturación electrónica (WSFE) en ARCA.

- `id`, `tenantId`, `cuit`, `businessName`, `fiscalCondition`, `delegationStatus` (Pending, Active, Revoked), `delegationVerifiedAt`, `delegationLastError`, `isSelf`, `isActive`, `personId?` (el locador cuya delegación usa; vacío = emisor propio de la inmobiliaria), `invoicingSettings?` (JSON: `scope`, `when`, `vatPct` que el locador pisa y `autoSince`, desde cuándo factura solo; vacío = valores de `operationalDefaults.invoicing`).
- Único por `(tenantId, cuit)` y por `(tenantId, personId)`. Relación 1-N con `ArcaPuntoDeVenta` y con `Comprobante`; relación N-1 opcional con `Person` (`ON DELETE RESTRICT`). El emisor delegado no guarda clave: se factura con el certificado de la inmobiliaria (ADR-0017).

### ArcaPuntoDeVenta

Punto de venta habilitado en ARCA para un emisor determinado.

- `id`, `issuerId`, `number`, `nombre`, `tipo`, `bloqueado`, `lastSyncAt`.
- Único por `(issuerId, number)`. Relación N-1 con `ArcaIssuer`.

### ArcaRequestLog

Registro literal de cada llamada a los web services de ARCA (WSAA/WSFEv1), con el request y la respuesta completos, ya que un rechazo de AFIP sólo se entiende junto al payload exacto que lo produjo.

- `id`, `tenantId`, `issuerId?`, `operation`, `issuerCuit?`, `requestPayload`, `responsePayload`, `latencyMs`, `success`, `errorCode?`, `errorMessage?`, `comprobanteId?`.

### Comprobante

Comprobante electrónico autorizado por ARCA (factura, nota de crédito o nota de débito, en sus variantes A, B o C) emitido, en general, sobre un `Payment`; el vínculo es opcional.

- `id`, `tenantId`, `paymentId?`, `issuerId?`, `type` (`ComprobanteType`), `status` (Emitido, Anulado), `cbteTipo`, `puntoDeVenta`, `numero`, `docTipo`, `docNro`, `receptorName`, `receptorFiscalCondition`, `impTotal`, `impNeto`, `impIva`, `cae`, `caeFchVto`, `emittedAt`.
- La combinación `(tenantId, issuerId, puntoDeVenta, cbteTipo, numero)` es única: AFIP numera por CUIT, punto de venta y tipo, sin huecos ni repeticiones, así que dos emisores de la misma inmobiliaria pueden tener el mismo número.
- Relación N-1 opcional con `Payment` (si se borra el pago, `paymentId` queda en nulo: `ON DELETE SET NULL`) y N-1 con `ArcaIssuer`. `feeInstallmentId?` indica la cuota de honorario que factura (también `SET NULL`) y `ownerStatementId?` el estado de cuenta del locador del que sale la factura por su cuenta (`SET NULL`; con `paymentId`, el cobro). Una nota de crédito referencia al comprobante que anula a través de `originalComprobanteId` (relación `ComprobanteNC`).

### LessorInvoiceJob

Trabajo de facturación por cuenta del locador (ADR-0017): la factura (o la nota de crédito) que sale de un cobro o de un estado de cuenta para un locador. Es la cola de emisión y la garantía de que no se factura dos veces.

- `id`, `tenantId`, `personId`, `sourceType` (`Payment`, `OwnerStatement`), `sourceId`, `kind` (`Factura`, `NotaCredito`), `status` (`Pendiente`, `Emitido`, `Fallido`, `Omitido`), `auto` (creado por la configuración y no por una persona), `comprobanteId?` (el primer comprobante emitido), `attempts`, `lastError?`, `lastAttemptAt?`.
- Único por `(tenantId, sourceType, sourceId, personId, kind)`; índices `[tenantId, status]` y `[tenantId, personId]`. `personId` es `RESTRICT` y `comprobanteId`, `SET NULL`. `sourceId` no tiene clave foránea (apunta a un cobro o a un estado según `sourceType`). Un trabajo puede emitir varios comprobantes (uno por contrato); cada uno tiene su propia clave de idempotencia (`clientRequestId`). La unión de personas rechaza dos trabajos del mismo origen y tipo.

### LibroIvaExport

Libro IVA ventas del período, generado y exportado a Excel para su guarda en almacenamiento de objetos. Hay un registro por tenant y período: regenerar un período reemplaza el archivo anterior.

- `id`, `tenantId`, `period`, `rowCount`, `fileId` (el libro cifrado, obligatorio), `generatedAt`.
- Único por `(tenantId, period)`. Relación N-1 con `Tenant`.

## CRM

### Pipeline / PipelineStage

Embudo configurable con sus etapas ordenadas.

- `Pipeline`: `id`, `tenantId`, `type`, `name`, `isActive`.
- `PipelineStage`: `id`, `pipelineId`, `name`, `sortOrder`, `staleDays`, `isDefault`.
- La etapa no lleva `tenantId`: su aislamiento depende de la relación con `Pipeline`. `staleDays` es la cantidad de días tras la cual un lead detenido en esa etapa se marca como estancado.

### Lead

Interesado en alquilar, comprar o publicar.

- `id`, `tenantId`, `personId`, `pipelineId`, `currentStageId`, `propertyId`, `assignedToUserId`, `source`, `status`, `notes`, `budget`, `budgetCurrency`, `lostReason`, `convertedAt`, `lostAt`, `lastContactAt`, `staleDays`, `isActive`.
- La etapa actual es `currentStageId`, y el lead guarda además su embudo en `pipelineId`. Al descartarse conserva `lostReason` y `lostAt`; al convertirse, `convertedAt` y la `Person` resultante en `personId`.
- `deletedAt`, `deletedById` y `deletedVia` (ADR-0020): `deletedVia` es el id de la persona cuya baja arrastró al interesado. Restaurar a la persona devuelve los que tienen su `deletedVia`; un interesado eliminado por separado se restaura solo (`POST /leads/:id/restore`) y únicamente con su persona viva. La restauración limpia `deletedVia`.

### LeadInteraction

Eventos registrados sobre el lead.

- `id`, `tenantId`, `leadId`, `type`, `notes`, `contactedBy`, `occurredAt`.

### LeadVisit

Visita agendada sobre una propiedad concreta.

- `id`, `tenantId`, `leadId`, `propertyId`, `scheduledAt`, `completedAt`, `status`, `outcome`, `notes`, `conductedBy`.

## Tickets

### TicketCategory

Categoría configurable (plomería, electricidad, otros).

- `id`, `tenantId`, `name`, `isActive`.

### Ticket

Reclamo abierto por el inquilino o por la inmobiliaria.

- `id`, `tenantId`, `propertyId`, `contractId` (opcional), `categoryId`, `createdByUserId`, `createdByPersonId`, `assignedToUserId`, `providerId`, `title`, `description`, `status`, `priority`, `slaDeadline`, `estimatedAmount`, `costAmount`, `costCurrency`, `costPayer` (`ChargeTarget`: `Inquilino`, `Locador` o `Inmobiliaria`), `providerNotes`, `preauthorizedAmount`, `preauthorizedByPersonId`, `preauthorizedAt`, `preauthorizedChannel`, `imputedAt`, `resolvedAt`, `closedAt`.
- `status` suma `PendienteAutorizacion`, `Presupuestado` y `PresupuestoAprobado` a los diez estados anteriores (diagrama en el manual de usuario, «Gestionar una reparación»). `ChargeTarget` es el mismo tipo que usa el centro de carga para `PendingCharge.chargedTo`; no se creó un tipo nuevo.
- `costPayer` era texto libre. La migración `20261102230100_incidencias` lo mapea sin distinguir mayúsculas, tildes ni espacios: `inquilino`, `inquilina`, `locatario`, `locataria`, `tenant` → `Inquilino`; `locador`, `locadora`, `propietario`, `propietaria`, `dueño`, `dueña`, `owner`, `landlord` → `Locador`; `inmobiliaria`, `agencia`, `agency` → `Inmobiliaria`. Cualquier otro texto queda en NULL y se conserva en `providerNotes` («Quién pagaba (texto anterior): …»).
- `contractId` es el contrato al que se imputa el gasto: el indicado al abrir o, sin él, el único vigente de la propiedad. `imputedAt` marca la imputación y es lo que garantiza que el gasto se cargue una sola vez; el cargo resultante es un `PendingCharge` con `sourceType` `Ticket` y `sourceId` el ticket.
- El ticket cuelga de la propiedad y, desde la incidencia, de un contrato opcional. Quien lo abre se registra en una de dos columnas según el ámbito: `createdByUserId` si lo abrió el personal, `createdByPersonId` si entró por el portal del inquilino. `slaDeadline` se deriva de la prioridad.

### TicketQuote

Presupuesto de un proveedor para una incidencia; se aprueba uno.

- `id`, `tenantId`, `ticketId`, `providerId`, `amount`, `currency`, `status` (`Pendiente`, `Aprobado`, `Rechazado`), `approvedByPersonId`, `approvedByUserId`, `approvedAt`, `channel` (`ApprovalChannel`: `WhatsApp`, `Telefono`, `Mail`, `Presencial`), `documentUrl`, `notes`, `createdById`.
- `approvedByPersonId` es quien aprobó (el locador o su representante) y `approvedByUserId` el usuario de la inmobiliaria que lo registró. El proveedor y el aprobador entran en la unión de personas.
- Al aprobar uno, el proveedor y el importe pasan al ticket (`providerId`, `costAmount`, `costCurrency`) y los demás presupuestos pendientes quedan `Rechazado`.

```mermaid
erDiagram
    Ticket ||--o{ TicketQuote : "presupuestos"
    Person ||--o{ TicketQuote : "proveedor que presupuesta"
    Person |o--o{ TicketQuote : "aprueba"
    Person |o--o{ Ticket : "preautoriza"
    Contract |o--o{ Ticket : "se imputa a"
    Ticket ||--o{ CashMovement : "pagos al proveedor (origen Ticket)"
    Ticket ||--o{ PendingCharge : "gasto imputado (origen Ticket)"
```

### TicketComment / TicketAttachment

Conversación y archivos asociados al ticket.

- `TicketComment`: `id`, `tenantId`, `ticketId`, `userId`, `personId`, `content`.
- `TicketAttachment`: `id`, `tenantId`, `commentId`, `fileId` (obligatorio), `thumbFileId`, `mimeType`, `sizeBytes`, `width`, `height`.
- El adjunto cuelga del comentario, no del ticket: todo archivo entra acompañando un mensaje.

## Portal del inquilino

### InquilinoCredential

Credenciales del inquilino para el portal de autogestión.

- `id`, `tenantId`, `personId`, `passwordHash`, `isActive`, `lastLoginAt`.
- No guarda un correo propio: el inquilino ingresa con el correo de su `Person`, de modo que no hay dos direcciones que puedan divergir.
- Al eliminar a la persona `isActive` pasa a `false` en la misma transacción, sus sesiones (`PortalRefreshToken`) se revocan y sus invitaciones pendientes (`PortalInvitation`) vencen. Restaurar a la persona no reactiva nada: hay que volver a invitarla. Aceptar una invitación bloquea y mira a la persona dentro de su transacción, así que una baja simultánea no deja una credencial activa.

### PortalRefreshToken

Equivalente al `RefreshToken` de los usuarios internos, acotado al portal.

- `id`, `token`, `personId`, `tenantId`, `expiresAt`, `isRevoked`.

### PortalInvitation

Invitación al inquilino para activar su acceso.

- `id`, `tenantId`, `personId`, `invitedByUserId`, `token`, `expiresAt`, `acceptedAt`.

## Puntaje, notificaciones y reportes

### TenantScoreConfig / TenantScore

Pesos de los criterios de puntaje y resultado calculado por inquilino.

- `TenantScoreConfig`: `id`, `tenantId`, `guaranteeWeight`, `jobStabilityWeight`, `referencesWeight`, `paymentHistoryWeight`, `manualRatingWeight`.
- `TenantScore`: `id`, `tenantId`, `personId`, `guaranteeScore`, `jobStabilityScore`, `referencesScore`, `paymentHistoryScore`, `manualRating`, `totalScore`, `notes`, `scoredByUserId`, `scoredAt`.
- Los cinco componentes se guardan por separado y `totalScore` se calcula siempre en el servidor, ponderando por la configuración de la inmobiliaria.

### Notification

Avisos generados para un usuario interno.

- `id`, `tenantId`, `userId`, `type`, `title`, `message`, `isRead`, `entityType`, `entityId`.
- `entityType` y `entityId` son los que permiten llevar al usuario directo al registro que originó el aviso.

### EmailTemplate

Plantillas reutilizables de correo.

- `id`, `tenantId`, `name`, `subject`, `body`, `variables`, `isActive`.

### ReportSchedule

Envío periódico de un reporte.

- `id`, `tenantId`, `reportType`, `frequency`, `filters`, `recipients`, `format`, `isActive`, `lastRunAt`, `nextRunAt`.

## Mensajería saliente

Tres tablas por inmobiliaria, en el filtro de aislamiento y en la unión de personas (ADR-0013).

### MessageOutbox

Un mensaje saliente por fila (`message_outbox`).

- `id`, `tenantId`, `channel` (`Email` o `WhatsApp`), `personId` (opcional; queda vacío si la persona se borra), `to` (dirección normalizada: mail en minúsculas o teléfono en dígitos con código de país), `templateKey`, `vars` (JSON con las variables ya formateadas), `status`, `statusReason`, `providerMsgId`, `error`, `attempts`, `nextAttemptAt`, `scheduledAt`, `sentAt`, `deliveredAt`, `relatedType`, `relatedId`, `idempotencyKey`, `createdByUserId`.
- `status`: `Pending`, `Sending`, `Sent`, `Delivered`, `Read`, `Failed`, `Blocked`, `Cancelled`. `statusReason` dice por qué uno sigue pendiente o quedó bloqueado (`MESSAGING_OFF`, `PROVIDER_NOT_CONFIGURED`, `QUIET_HOURS`, `NOT_IN_ALLOWLIST`, `OPTED_OUT`, `NO_OPT_IN`).
- `idempotencyKey` es única: la misma operación encola un solo mensaje. `providerMsgId` también es única y es la que usan los webhooks para ubicar el mensaje sin depender de la inmobiliaria.
- `relatedType`/`relatedId` apuntan al documento (`Receipt`, `OwnerStatement`, `Liquidacion`, `AccessLink`, `Notification`, `Ticket`, `TicketComment`) sin clave foránea: el PDF se genera desde ahí al despachar.
- Índices `[tenantId, status, scheduledAt]` (despacho), `[tenantId, relatedType, relatedId]`, `[tenantId, personId]` y `[tenantId, createdAt]`.

### ContactConsent

Historial de consentimiento por canal (`contact_consents`, Ley 25.326). Vale el último registro.

- `id`, `tenantId`, `personId` (opcional), `channel`, `address` (la dirección a la que aplica), `status` (`OptIn` u `OptOut`), `source` (`Manual`, `Inbound`, `Complaint`), `note`, `recordedByUserId`, `at`.
- Una baja de un número que no es de ninguna persona se guarda con `personId` vacío y se respeta por la dirección. Si la persona se borra, el registro queda (`SET NULL`).

### InboundMessage

Mensaje de WhatsApp recibido (`inbound_messages`), mínimo, para la bandeja de consultas.

- `id`, `tenantId`, `channel`, `from`, `personId` (opcional), `body`, `providerMsgId` (único: un aviso repetido no se guarda dos veces), `receivedAt`.

`Tenant.operationalDefaults.messaging` guarda el horario permitido (`fromHour`, `untilHour`, por defecto 9 y 20, hora de Buenos Aires). `Notification.type` suma `MessageFailed`, `ContactOptedOut` e `InboundMessageReceived`.

## Cobranza escalonada

Dos tablas por inmobiliaria, en el filtro de aislamiento (ADR-0013). No apuntan a una persona (los avisos van por `MessageOutbox`), así que no entran en la unión de personas.

### CollectionCase

Un caso de cobranza por contrato con mora (`collection_cases`).

- `id`, `tenantId`, `contractId` (borrar el contrato borra sus casos), `stage` (`Recordatorio`, `Prejudicial`, `Abogado`, `Judicial`, `Cerrado`; las transiciones las valida `collectionCaseMachine`), `currency`.
- `overdueSince`: el vencimiento impago más viejo en la última pasada del proceso diario. `lastBalance`: el saldo vencido de esa pasada; uno menor en la pasada siguiente es un pago parcial.
- `nextActionKind` y `nextActionAt`: lo que toca y cuándo, según la política (`planCollection`). Se recalculan en cada pasada y después de cada acción manual.
- `pausedUntil`: último día de un acuerdo de pago vigente. `letterPreparedOn` y `letterSentOn`: cuándo se preparó el borrador de la carta documento y cuándo una persona confirmó el envío en papel (de ahí corre el plazo).
- `assigneeId` (usuario responsable, sin clave foránea), `closeReason` (`Pagado` o `Manual`), `openedOn`, `closedAt`.
- `@@unique([contractId, openedOn])`: un caso por contrato y día. Que haya un solo caso abierto por contrato lo asegura el proceso, que abre solo si no hay uno abierto y corre bloqueando cada fila.
- Índices `[tenantId, stage, nextActionAt]` y `[tenantId, contractId]`.

### CollectionAction

La línea de tiempo de un caso (`collection_actions`).

- `id`, `tenantId`, `caseId` (se borra con el caso), `kind` (`Recordatorio`, `RecordatorioFirme`, `CartaDocumento`, `DerivacionAbogado`, `Nota`, `Pago`, `Acuerdo`), `status` (`Preparada` solo para una carta documento que todavía no se confirmó como enviada; `Realizada` para todo lo demás), `level` (nivel de tono de un recordatorio, 1 a 3), `channel`, `outboxMessageId` (el mensaje encolado; `SET NULL` si se borra), `amount` (importe a pagar ese día, o el prometido en un acuerdo), `onDate` (fecha propia: día del recordatorio, promesa de pago o envío de la carta), `note`, `createdByUserId` (vacío en un proceso programado) y `at`.
- `data` (JSON) guarda los campos editables del borrador de la carta (`recipientName`, `recipientAddress`, `propertyAddress`, `periods`, `amount`, `issuedOn`, `termDays`, `extraText`) o el destinatario de un recordatorio. El PDF de la carta no se guarda: se genera de estos campos.
- `key` (única con el caso) evita repetir la acción automática de un día; una acción manual no la lleva.

`Tenant.operationalDefaults.collections` guarda `enabled` (apagado de fábrica), `maxLevel` (3) y `letterTermDays` (10); el ritmo de los recordatorios sigue en `collectionCadence`.

## Bandeja de consultas

Dos tablas por inmobiliaria, en el filtro de aislamiento; `Conversation.personId` está en la unión de personas (ADR-0013).

### Conversation

Una consulta por inmobiliaria, canal y contacto (`conversations`).

- `id`, `tenantId`, `channel` (`WhatsApp`, `Email`, `Web`, `Telefono`), `address` (teléfono con código de país o mail en minúsculas, normalizado), `counterpartName`, `subject`, `status` (`Nueva`, `Asignada`, `EnCurso`, `Esperando`, `Resuelta`, `Archivada`).
- Contraparte y vínculos: `personId` y `leadId` (opcionales, `SET NULL`), `relatedType`/`relatedId` (`Property` o `Contract`, sin clave foránea), `assigneeUserId` (opcional, `SET NULL`).
- Plazo: `slaDueAt`, `firstResponseAt` (la primera respuesta de una persona; la autorrespuesta no cuenta), `slaBreachedAt` (se marca una sola vez), `autoRepliedAt`. `unread` cuenta los mensajes del cliente sin abrir; `lastMessageAt` ordena la lista y define la ventana del hilo.
- Índices `[tenantId, status, lastMessageAt]`, `[tenantId, assigneeUserId, status]`, `[tenantId, channel, address, lastMessageAt]` (hilos), `[tenantId, slaDueAt]` y `[tenantId, personId]`.

### ConversationMessage

Un mensaje de una consulta (`conversation_messages`).

- `id`, `tenantId`, `conversationId` (`CASCADE`), `direction` (`In` del cliente, `Out` de la inmobiliaria), `body`, `attachments` (JSON con referencias; el contenido no se guarda), `authorUserId`, `isAutoReply`, `at`.
- `inboundMessageId` y `outboxMessageId`, únicos y opcionales: el entrante de WhatsApp o mail apunta a su fila de `inbound_messages` y el saliente a la de `message_outbox`, de donde sale el estado de entrega. Los de teléfono y formulario no tienen fila de origen.

La migración `20261103160100_bandeja_de_consultas` (con los enums en `20261103160000_enums_bandeja_de_consultas`) agrupa los mensajes que ya estaban en `inbound_messages` en una consulta archivada por inmobiliaria, canal y dirección (historia, sin plazo); se ensaya con `24_bandeja_de_consultas.sql`. `Tenant.operationalDefaults.inbox` guarda la configuración y `Notification.type` suma `InboxSlaBreached` e `InboxAssigned`.

## Importación desde el sistema anterior

Las dos tablas que registran cada corrida del importador (ADR-0015). Ambas son por inmobiliaria y están en el filtro de aislamiento.

### ImportBatch

Una corrida del importador o su ensayo.

- `id`, `tenantId`, `kind` (origen, por defecto `SistemaAnterior`), `status`, `dryRun`, `atomic`, `createdById`, `counts`, `startedAt`, `finishedAt`.
- `status` recorre `Validando` o `Ejecutando` mientras corre y termina en `Validado` (ensayo), `Completado` o `Fallido` (un lote todo o nada con alguna fila con error, o un fallo del proceso).
- `counts` guarda como JSON `{ total, errors, byEntity }`, con la cantidad de filas `Creado`, `Actualizado`, `SinCambios` y `Error` de cada entidad.
- `createdById` apunta al usuario que lo envió y queda vacío si el usuario se borra.

### ImportRowLog

El resultado de cada fila de un lote.

- `id`, `tenantId`, `batchId`, `entity` (`Persona`, `Propiedad`, `Contrato`, `Servicio` o `ReglaDeCargo`), `externalRef`, `rowNumber`, `action`, `entityId`, `errors`, `createdAt`.
- `action` es `Creado`, `Actualizado`, `SinCambios` o `Error`. `rowNumber` es la posición (desde 1) de la fila en su arreglo del pedido. `entityId` es el registro resultante y queda vacío si la fila falló.
- `errors` guarda como JSON la lista de `{ code, message, field? }` de la fila.
- Se borra en cascada con su lote; `@@index([batchId, action])` sirve a la consulta de errores.

## Ventas y llaves

### SalesOperation, SalesParty, SalesDeposit y SalesDocCheck

La operación de venta de una propiedad, de la captación a la escritura. La escritura no se gestiona: queda como estado final (`Escriturada`) y su fecha.

- `SalesOperation`: `id`, `tenantId`, `propertyId`, `status` (`Captacion`, `Publicada`, `Reservada`, `SenaRecibida`, `Boleto`, `Escriturada`, `Cancelada`), `exclusive` (por ahora la inmobiliaria no trabaja con exclusividad; se marca a futuro), `price` (de publicación), `agreedPrice` (pactado en la reserva, la seña o el boleto), `currency` (dólares por defecto), `agentUserId` (responsable, opcional), `boletoDate`, `escrituraDate`, `cancelReason`, `closedAt`, `notes`. Una propiedad tiene a lo sumo **una operación abierta**: lo garantiza el servicio con un bloqueo de la fila de la propiedad (Prisma no expresa un índice único parcial).
- `SalesParty`: `salesOpId`, `role` (`Comprador` o `Vendedor`), `personId`, `sharePct` (cuatro decimales); `@@unique([salesOpId, role, personId])`. Los porcentajes de cada lado suman 100; lo valida la API. En la unión de personas es un **conflicto**: si las dos personas figuran en el mismo lado de una operación, la unión se rechaza (409) en lugar de dejar un reparto que no suma.
- `SalesDeposit`: reserva o seña. `kind` (`Reserva` o `Sena`), `amount`, `currency`, `holder` (`Inmobiliaria`, `Vendedor` o `Escribano`: quién guarda el dinero), `holderPersonId` y `payerPersonId` (claves a `Person`, tratadas en la unión), `status` (`Pendiente` de cobro, `Recibida`, `Devuelta`, `Retenida`, `Vencida`, `Aplicada` al precio), `expiresAt` (vencimiento de una reserva), `receivedAt`, `receivedMovementId`, `resolvedAt`, `resolvedAmount`, `resolutionMovementId`, `resolutionNote`. Los movimientos de caja (`CashMovement`, categoría `Sena`) se enlazan por id sin clave foránea, igual que en los depósitos de contratos. El **dinero recibido sin resolver** es el que tiene `receivedAt` y no `resolvedAt`, esté o no vencida la reserva.
- `SalesDocCheck`: un renglón de la documentación del inmueble (`code` de una lista fija: informe de dominio, de inhibición, certificado catastral, libre deuda municipal y de Rentas, libre deuda de expensas, título, DNI de los vendedores, estado civil y asentimiento conyugal, plano final de obra), `required`, `done`, `doneAt`, `doneById`, `notes`; `@@unique([salesOpId, code])`. Se crea con la operación a partir de la lista del paquete compartido.
- `Fee.salesOpId` (opcional, clave a `SalesOperation`, `Restrict`) vincula el honorario de venta con su operación. Hasta ahora el honorario de venta colgaba de la propiedad (`propertyId`, que se conserva); no había operaciones, así que la migración no tiene nada que trasladar.

### KeySet y KeyMovement

Las llaves de una propiedad.

- `KeySet`: `propertyId`, `label` (principal, cochera, baulera), `copies`, `holder` (`Oficina`, `Propietario`, `Inquilino`, `Empleado`, `Tercero`), `holderPersonId`, `holderUserId`, `holderName` (nombre libre cuando no es una persona ni un usuario cargado), `location` (dónde se guardan en la oficina), `isActive`, `notes`.
- `KeyMovement`: una **salida** y su devolución: `keySetId`, `holder`, `holderPersonId`, `holderUserId`, `holderName`, `reason`, `outAt`, `expectedReturnAt`, `returnedAt`, `outById`, `returnedById`, `notes`. Mientras `returnedAt` es nulo la salida sigue abierta. Invariante: un juego está fuera de la oficina si y solo si tiene una salida abierta; el servicio bloquea la fila del juego para que dos salidas simultáneas no abran dos.

## Archivos cifrados y registro de accesos

El almacén de archivos privados (ADR-0024) sobre el cifrado de sobre con clave maestra versionada (ADR-0021). Las tablas de negocio que tienen archivos (`PersonDocument`, `TicketAttachment`, `PropertyMedia`, `LibroIvaExport`, `BillDocument`) apuntan a `StoredFile` por `fileId` (obligatorio salvo en las boletas); la limpieza (S9) quitó las direcciones y claves anteriores (`url`, `thumbnailUrl`, `s3Key`, `fileUrl`, `storageKey`).

### StoredFile

Un objeto cifrado del bucket privado: una fila por objeto (la miniatura de una foto es su propia fila).

- `id`, `tenantId`, `ownerType` (`Person`, `Contract`, `Property`, `Ticket`, `Tenant`, `BillDocument`) y `ownerId` (la entidad dueña, sin clave foránea), `purpose` (`PersonDocument`, `ContractDocument`, `PropertyPhoto`, `TicketPhoto`, `LibroIva`, `BillPdf`), `dataClass` (`Sensible`, la clase A: documentos de personas y del contrato; `Interno`, la B: fotos, Libro IVA y boletas), `variant` (`Original`, `Miniatura`) y `parentId` (la miniatura apunta a su original, `Restrict`), `status` (`Pendiente` solo durante la migración de lo existente; `Listo`).
- `objectKey` (único): `v1/<tenantId>/<id>`, sin nombre, tipo, persona ni extensión. Una restricción de la base exige que sea exactamente la de su fila y su inmobiliaria. `legacyObjectKey` (único) es la clave del objeto en claro de origen mientras dure la migración de lo existente.
- `mimeType` (detectado por el contenido: JPEG, PNG, WebP o PDF; las imágenes se recodifican a JPEG), `sizeBytes` (en claro), `storedBytes` y `storedSha256` (del objeto **cifrado**: verifican el almacenamiento sin la clave y no permiten confirmar si un documento conocido está guardado; la integridad del contenido la da la etiqueta de AES-GCM), `width`, `height`.
- `dekWrapped`: la clave de datos del archivo envuelta por la clave maestra (sobre `RFYK` de 67 bytes; una restricción de la base exige el largo). La versión de la clave maestra no tiene columna: está en los bytes 5 y 6 del sobre. `nameEnc`: el nombre original saneado, cifrado con la misma clave de datos (`RFYN`); en la base no queda «DNI de Fulano.jpg» en claro.
- `sharedWith` (lista de `PortalAudience`: `Inquilino`, `Propietario`), `publicKey` (único) y `publishedAt` (copia pública de una foto publicada), `uploadedById` (usuario, sin clave foránea), `uploadedByPersonId` (subida desde el portal), `createdAt`.
- `deletedAt`, `deletedById`: eliminación lógica (ADR-0020). Un archivo eliminado responde 404 y su objeto queda hasta la purga.
- La clase, el tipo de dueño, los tipos admitidos, si lleva miniatura y qué PDF se rechazan los fija el propósito en el código (`common/files/file-purposes.ts`). Ningún documento de clase A tiene miniatura.
- Restricciones de la base: la clase y el tipo de dueño tienen que ser los del propósito; `variant = 'Miniatura'` si y solo si hay `parentId`; `parentId` es único (a lo sumo una miniatura por original); la clave del objeto es `v1/<tenantId>/<id>`; el sobre tiene 67 bytes y el hash es SHA-256 en hexadecimal.

### SensitiveAccessLog

Registro de **solo inserción** de los accesos y los rechazos a un dato sensible (qué se registra y qué no: ADR-0024): un disparador de la base rechaza `UPDATE`, `DELETE` y `TRUNCATE`. No tiene relaciones, así que ninguna cascada lo borra.

- `id`, `tenantId` (la inmobiliaria de quien pidió), `resource` (`file` hoy), `subjectId` (id del archivo, sin clave foránea), `actorType` (`Staff`, `Portal`, `System`, `Operator`), `actorId`, `actorRole`, `action` (`View`, `Download`, `Meta`, `Upload`, `Delete`; reservadas `Share`, `Unshare`, `Rewrap`, `Purge`, `Export`), `outcome` (`Granted`, `Denied`), `reason` (`ROLE`, `POLICY`, `NOT_FOUND`, `DELETED`, `NOT_OWNER`, `ORIGIN`, `BUSY`, `VOLUME`, `DECRYPT_FAILED`, `KEY_UNAVAILABLE`, `STORAGE`), `ipAddress` (la de confianza, validada), `userAgent`, `createdAt`.
- No guarda nombres ni contenidos. El control de volumen cuenta, por usuario, los archivos de clase A distintos que abrió.

### EncryptionKeyCheck

Testigo de cada versión de la clave maestra de datos (ADR-0021): `version` (clave primaria), `canary` (un valor conocido cifrado con esa versión), `createdAt`. No lleva `tenantId`: la clave es del ambiente.

## Relaciones críticas

- `Tenant` 1-N `User`, `Property`, `Person`, `Pipeline`, `Ticket`, `TicketCategory`, `ArcaIssuer`, `ReportSchedule`, con relación declarada. El resto de las tablas del dominio —`Contract`, `Liquidacion`, `Lead`, `Payment` y demás— lleva la columna `tenantId` sin relación inversa.
- `Property` 1-N `PropertyOperation`, y es la operación la que tiene el estado de disponibilidad. La titularidad se expresa con `PropertyOwnership`, no con una clave foránea en `Property`, y es opcional.
- `Property` 1-N `Contract` a lo largo del tiempo.
- `Property` 1-N `SalesOperation` (a lo sumo una abierta); `SalesOperation` 1-N `SalesParty`, `SalesDeposit`, `SalesDocCheck` y `Fee`. `Property` 1-N `KeySet` 1-N `KeyMovement`.
- `Contract` N-M `Person` mediante `ContractPerson` (inquilino, garante, comprador) y mediante `ContractLessor` (locadores, con porcentaje de cobro y vigencia).
- `Person` N-M `Person` mediante `PowerOfAttorney` (poderdante y apoderado), con alcance general o acotado a un contrato o una propiedad.
- `Person` 1-N `MessageOutbox`, `ContactConsent` e `InboundMessage`: los mensajes y el consentimiento de una persona, que pasan a la conservada al unir dos personas.
- `Contract` 1-N `CollectionCase` 1-N `CollectionAction`: la mora de un contrato y su línea de tiempo; una acción puede apuntar al `MessageOutbox` que encoló.
- `Contract` 1-N `AdjustmentSchedule` (lo pendiente) y 1-N `ContractAdjustment` (lo calculado y aplicado).
- `Contract` 1-N `Liquidacion` 1-N `LiquidacionLineItem`.
- `Liquidacion` 1-N `Payment` 1-N `Comprobante` (opcional), y 1-N `Penalty`.
- `Contract` 1-1 `ContractCommission`, y esa comisión es la que determina lo que se le descuenta al locador en `OwnerLedgerEntry` (antes, el `netDeposit` de `OwnerRendicion`, que queda como histórico).
- `Person` 1-N `OwnerLedgerEntry` y 1-N `OwnerStatement`; un estado emitido bloquea sus asientos (`statementId`).
- `Lead` N-1 `Pipeline` y N-1 `PipelineStage` a través de `currentStageId`.
- `Ticket` N-1 `Property`, N-1 `TicketCategory`, N-1 `Contract` (opcional) y N-1 `Person` en el rol de proveedor y en el de quien preautoriza (opcionales); 1-N `TicketQuote`. Los pagos al proveedor (`CashMovement`) y el gasto imputado (`PendingCharge`) apuntan al ticket por origen, sin clave foránea. `TicketAttachment` cuelga de `TicketComment`.
- `InquilinoCredential` 1-1 `Person`, con el rol de inquilino asignado por `PersonRoleAssignment`.
- `RefreshToken` y `PipelineStage` son las dos únicas tablas sin `tenantId`: se aíslan por su padre, `User` y `Pipeline` respectivamente.
- `StoredFile` 1-1 `StoredFile` (original y su miniatura, por `parentId` único). Su dueño (`ownerType`, `ownerId`) y las filas del registro de accesos (`SensitiveAccessLog.subjectId`) apuntan sin clave foránea; `StoredFile` y `SensitiveAccessLog` llevan `tenantId` y pasan por el filtro de inmobiliaria.
