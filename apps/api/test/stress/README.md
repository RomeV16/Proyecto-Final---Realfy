# Prueba de estrés de la API

Scripts de la prueba descrita en `docs/prueba-de-estres.md`. Se corren contra un
ambiente descartable, nunca contra `production` ni `piloto`.

| Archivo | Para qué |
|---|---|
| `seed.mjs` | Siembra el escenario base por la API: 10 inmobiliarias, 500 propiedades, 1.000 personas, 600 contratos (500 activos y 100 borradores) y 24 meses de liquidaciones y cobros. Datos sintéticos. |
| `journey.js` | Recorrido k6: `SCENARIO=base` (10 y 25 usuarios virtuales), `ramp` (escalones hasta la ruptura) o `smoke`. |
| `summarize.mjs` | Convierte la salida `--out json=....json.gz` de k6 en tablas por nivel o escalón y por endpoint. |
| `slow-queries.sql` | Consultas a `pg_stat_statements` para listar las más costosas. |

```bash
export STRESS_URL=https://<api-del-ambiente-de-prueba>
node apps/api/test/stress/seed.mjs
k6 run -e K6_URL=$STRESS_URL -e SCENARIO=base --out json=base.json.gz apps/api/test/stress/journey.js
k6 run -e K6_URL=$STRESS_URL -e SCENARIO=ramp --out json=ramp.json.gz apps/api/test/stress/journey.js
node apps/api/test/stress/summarize.mjs base.json.gz --by=level
node apps/api/test/stress/summarize.mjs ramp.json.gz --by=step
```

La API del ambiente de prueba necesita `NODE_ENV=staging` y `RATE_LIMIT_DISABLED=1`
(con `NODE_ENV=production` el límite no se puede apagar, a propósito), más los
secretos y la clave maestra propios del ambiente (`docs/despliegue.md`).
