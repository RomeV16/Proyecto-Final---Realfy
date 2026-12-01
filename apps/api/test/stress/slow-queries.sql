-- Consultas más costosas desde el último `SELECT pg_stat_statements_reset()`.
SELECT left(regexp_replace(query, '\s+', ' ', 'g'), 140) AS consulta,
       calls,
       round(mean_exec_time::numeric, 1)  AS media_ms,
       round(max_exec_time::numeric, 1)   AS max_ms,
       round(total_exec_time::numeric)    AS total_ms,
       rows
  FROM pg_stat_statements
 ORDER BY total_exec_time DESC
 LIMIT 15;
