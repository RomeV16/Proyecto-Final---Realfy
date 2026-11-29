-- Cascadas a Restrict: ninguna clave foránea hacia personas, propiedades, interesados,
-- embudos, etapas, servicios, emisores y certificados de ARCA ni liquidaciones borra
-- en cascada, y las tres que apuntan a usuarios por historia (reclamos, comentarios
-- y puntuaciones) tampoco. No transforma datos, así que no tiene una línea
-- `-- migracion` y corre siempre: también protege contra una cascada nueva.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'clave foránea con borrado en cascada' AS problema,
       c.conrelid::regclass::text || ' -> ' || c.confrelid::regclass::text || ' (' || c.conname || ')' AS detalle
FROM pg_constraint c
WHERE c.contype = 'f'
  AND c.confdeltype = 'c'
  AND (
    c.confrelid IN (
      'persons'::regclass, 'properties'::regclass, 'leads'::regclass,
      'pipelines'::regclass, 'pipeline_stages'::regclass, 'services'::regclass,
      'arca_issuers'::regclass, 'arca_certificates'::regclass, 'liquidaciones'::regclass
    )
    OR (
      c.confrelid = 'users'::regclass
      AND c.conrelid IN ('tickets'::regclass, 'ticket_comments'::regclass, 'tenant_scores'::regclass)
    )
  );
