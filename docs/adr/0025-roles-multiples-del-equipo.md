# ADR-0025: Roles múltiples del equipo

## Estado

Aceptado. Entra en tres pasos que se despliegan por separado:

1. **Datos y lectura.** La base guarda la lista de roles y la API decide todo con ella. La web lee la lista para el
   menú, las pantallas y los botones, la muestra en el perfil y la vuelve a pedir (`GET /auth/me`) al montar, al
   volver el foco a la pestaña y después de un 403. Todavía asigna un solo rol.
2. **Asignación.** `PATCH /users/:id/roles` y las invitaciones asignan varios roles; cada cambio deja una fila de
   auditoría con los roles antes y después, escrita por el servicio en la misma transacción del cerrojo. La pantalla
   del equipo usa casillas con lo que habilita cada rol y un resumen de las áreas que suma la combinación (las que
   tienen una acción en el menú), y la de permisos de lectura aclara que con varios roles vale la unión.
3. **Retiro.** Después de un ciclo en el piloto se quitaron la columna `users.role`, su disparador (`users_sync_roles`), las
   funciones `realfy_sync_roles` y `realfy_primary_role` y las tablas de invitación viejas (migración
   `retiro_del_rol_unico_y_de_las_invitaciones_viejas`, con una guarda que se niega si se perdería información). El rol
   principal sigue en las respuestas y en el token, pero se calcula desde `roles` (`primaryUserRole`): ya no se guarda.

## Fecha

2026-11-30.

## Contexto

La revisión de la tesis pidió que un usuario del equipo pueda tener varios roles, igual que una persona (decisión del
responsable de producto del 28 de noviembre). En la inmobiliaria del piloto es habitual: quien atiende el mostrador
también liquida, y el gerente también vende.

Hasta ahora cada usuario tenía un solo `role`. Lo leían el guard de `@Roles`, la estrategia del token, la política de
lectura y el enmascarado de datos sensibles, el reparto rotativo de interesados, los asignables de interesados y de
reclamos, los avisos a gestión y la regla de que la inmobiliaria nunca quede sin un Admin.

La política de lectura es una lista de permitidos por recurso, sin reglas que nieguen. Los grupos de roles de las
rutas (`role-groups.ts`) también son listas de permitidos.

## Decisión

**Modelo.** `users.roles` (y `access_links.roles`, para la invitación) son un arreglo del enum `UserRole`, con un `CHECK`
(`realfy_valid_roles`) que exige al menos un rol, sin nulos ni repetidos. No se usa una tabla de asignaciones:

- hay siete valores fijos y la asignación no lleva datos propios;
- la historia la guarda la auditoría;
- las consultas quedan en una línea (`roles: { has }`, `roles: { hasSome }`);
- no hace falta sumar otro modelo al aislamiento por inmobiliaria (ADR-0006).

**Regla de permisos: unión.**

- Un usuario puede hacer una acción si alguno de sus roles puede.
- Lee un recurso sensible si alguno de sus roles está en la política.
- Un campo se le enmascara solo si ninguno de sus roles puede leerlo.

Con listas de permitidos, la unión y "el más permisivo" coinciden. Combinar roles solo suma: `Lectura` junto a otro
rol no le resta nada.

**Rol principal.** Es el primero de los roles del usuario en el orden Admin, Gerente, Liquidaciones, Ventas, Soporte,
Marketing, Lectura. La regla está escrita una vez en el código compartido (`USER_ROLE_PRIORITY`) y una vez en la base
(`realfy_primary_role`, retirada con el paso 3). Solo sirve para mostrar: los permisos nunca se
deciden con él.

**Transición segura.**

- La migración rellena `roles = [role]`.
- Un disparador mantiene las dos columnas en los dos sentidos:
  - quien escribe `roles` deja `role` en el principal;
  - quien escribe solo `role` (el código anterior, o una prueba vieja) deja `roles = [role]`.
- Si hay que volver al código anterior, un usuario con varios roles conserva el principal y pierde los otros: falla
  cerrado, nunca escala.

**Token.**

- El del personal pasa a llevar `type: 'staff'`, `roles` y, mientras dure la transición, `role`.
- La separación con el token del portal deja de depender de que falte `role`.
- Un token emitido antes del cambio (sin `type` y con `role`) sigue sirviendo hasta que vence.
- Los permisos siguen saliendo de la base en cada pedido: quitarle un rol a alguien rige desde su pedido siguiente,
  sin cerrar su sesión.

**`GET /auth/me`.** Devuelve los roles vigentes, para que la web actualice lo que muestra.

**Archivos privados (ADR-0024).** La apertura de un archivo del almacén sigue la misma regla: alguno de los roles tiene
que alcanzar el propósito y alguno tiene que estar en la política (`persons.files`, `invoices`). El registro de
accesos anota todos los roles del usuario (`Liquidaciones,Ventas`) en `actorRole`.

**Nunca sin un Admin.** Quitar Admin o dar de baja a quien lo tiene cuenta los demás usuarios activos con Admin entre
sus roles. La cuenta y la escritura van en una transacción que primero toma el cerrojo
`pg_advisory_xact_lock(hashtext('realfy:admins:' || tenantId))`. Así, dos Admin que se quitan el rol uno al otro a la
vez se turnan y el segundo recibe 409 `LAST_ADMIN` (o 403 si, al entrar, ya no es Admin: dentro del cerrojo se relee que quien actúa sigue activo y con Admin, para que un pedido que esperó en la cola no se ejecute con una autoridad ya perdida). Sin el cerrojo, los dos contaban un Admin restante y la
inmobiliaria quedaba sin ninguno (DEF-637). La espera del cerrojo tiene tope (`lock_timeout` de 5 s, dentro de una
transacción de 15 s): si otra operación del equipo lo retiene más, se responde 409 `TEAM_CHANGE_BUSY` en lugar de un
500 por la transacción vencida (DEF-638).

**Control de lo que se escapa.** Una prueba recorre la API y falla ante cualquier lectura del rol único:
`getUserRole()`, `user.role`, una consulta por `role: { in: [...] }` o por `role: UserRole.X`. Su lista de excepciones
está vacía.

### Descartado

- **Tabla `UserRoleAssignment`.** Es la forma de `PersonRoleAssignment`, pero ahí cada fila lleva datos propios (de
  quién es garante, sobre qué propiedad). Acá no hay ninguno.
- **"El más restrictivo" o la intersección.** No tienen sentido con listas de permitidos y dejarían a un Gerente con
  Lectura sin poder trabajar.
- **Cerrar las sesiones al cambiar roles.** No hace falta: la API ya relee el usuario en cada pedido.
- **Una restricción diferida en la base para el último Admin.** Para un caso que solo ocurre en dos operaciones es más
  difícil de explicar y de probar que el cerrojo.

### Choques de correo al pasar a minúsculas y despliegue de los enlaces de acceso

La migración `enlaces_de_acceso` pasa los correos del equipo a minúsculas salvo donde otro usuario ya tiene ese correo escrito distinto (cualquier inmobiliaria) y deja al final un aviso con la cantidad de choques sin resolver (sin direcciones). Procedimiento antes de desplegar en un ambiente con datos reales: correr `SELECT count(*) FROM (SELECT lower(email) FROM users GROUP BY 1 HAVING count(*) > 1) c`; si no es cero, listar los pares con una consulta de solo lectura en el ambiente y resolver a mano (desactivar o renombrar la cuenta sobrante) antes de migrar. Mientras haya un choque el ingreso toma la cuenta más vieja. La migración también cancela los correos de invitación que seguían en cola (los enlaces nuevos usan el envío transaccional; el Admin reenvía la invitación si la quiere), y el `?token=` de las invitaciones copiadas se acepta solo hasta el 31/01/2027.

## Consecuencias

- Asignar `Ventas` y `Liquidaciones` da acceso a lo comercial **y** a lo financiero. La pantalla de asignación (paso 2)
  tiene que mostrar el resumen de lo que habilitan los roles marcados.
- El reparto rotativo de interesados incluye a quien tiene `Ventas` entre sus roles, también si además es Gerente:
  si tiene el rol, atiende.
- Mientras dure la transición, las respuestas traen `roles` y el principal en `role`. La web que lee un solo rol sigue
  funcionando sin cambios.
- Prisma no describe el `CHECK` (ni describía el disparador, ya retirado): el diff del esquema de la integración continua no los ve. Los
  controla la verificación 57 del ensayo de migraciones.
- La política de lectura sigue siendo por rol. Con varios roles vale la unión, y la pantalla de la política lo aclara
  (paso 2).
