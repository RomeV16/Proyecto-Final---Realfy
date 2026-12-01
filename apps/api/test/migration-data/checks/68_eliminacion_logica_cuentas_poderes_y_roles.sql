-- migracion: 20261201001408_eliminacion_logica_cuentas_poderes_y_roles
-- Eliminación lógica de cuentas bancarias, poderes y roles de una persona, sin relleno: lo quitado antes ya no existe,
-- así que ninguna fila nace eliminada, ninguna se pierde y la cuenta predeterminada no cambia. El único (personId, role)
-- sigue completo: asignar otra vez un rol quitado reactiva la misma fila.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'fila con marca de eliminación tras la migración' AS problema, t.tabla || ' ' || t."id" AS detalle
FROM (
  SELECT 'person_bank_accounts' AS tabla, "id", "deletedAt", "deletedById" FROM "person_bank_accounts"
  UNION ALL SELECT 'powers_of_attorney', "id", "deletedAt", "deletedById" FROM "powers_of_attorney"
  UNION ALL SELECT 'person_role_assignments', "id", "deletedAt", "deletedById" FROM "person_role_assignments"
) t
WHERE t."deletedAt" IS NOT NULL OR t."deletedById" IS NOT NULL

UNION ALL
-- Conteos de la semilla: 7 cuentas en la inmobiliaria A y 1 en la B (verificación 01), 7 roles, ningún poder.
SELECT 'conteo inesperado', c.tabla || ': esperado ' || c.esperado || ', hay ' || c.hay
FROM (
  SELECT 'person_bank_accounts' AS tabla, 8 AS esperado, (SELECT count(*) FROM "person_bank_accounts") AS hay
  UNION ALL SELECT 'person_role_assignments', 7, (SELECT count(*) FROM "person_role_assignments")
  UNION ALL SELECT 'powers_of_attorney', 0, (SELECT count(*) FROM "powers_of_attorney")
) c
WHERE c.esperado <> c.hay

UNION ALL
-- Una predeterminada por persona y moneda, igual que antes.
SELECT 'predeterminadas por moneda distintas de una', a."personId" || '/' || a."currency"
FROM "person_bank_accounts" a
GROUP BY a."personId", a."currency"
HAVING count(*) FILTER (WHERE a."isDefault") <> 1

UNION ALL
-- El único sigue completo (sin predicado): un rol quitado ocupa la clave y se reactiva.
SELECT 'falta el único completo', 'person_role_assignments_personId_role_key'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_index ix
  JOIN pg_class i ON i.oid = ix.indexrelid
  WHERE i.relname = 'person_role_assignments_personId_role_key'
    AND ix.indisunique
    AND ix.indpred IS NULL
);
