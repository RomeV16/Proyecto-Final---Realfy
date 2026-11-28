'use client';

/**
 * Último recurso de Next cuando falla el layout raíz. Reemplaza al documento
 * entero, así que no puede depender de mensajes ni de proveedores: texto fijo
 * en los dos idiomas.
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="es">
      <body style={{ fontFamily: 'sans-serif', display: 'flex', minHeight: '100vh', alignItems: 'center', justifyContent: 'center' }}>
        <div role="alert" style={{ maxWidth: 420, textAlign: 'center', padding: 16 }}>
          <h1 style={{ fontSize: 20 }}>No pudimos mostrar esta pantalla</h1>
          <p>Probá de nuevo. Si sigue pasando, recargá la página.</p>
          <h2 style={{ fontSize: 20, marginTop: 24 }}>We couldn&apos;t show this screen</h2>
          <p>Try again. If it keeps happening, reload the page.</p>
          <button type="button" onClick={reset} style={{ marginTop: 16, padding: '8px 20px' }}>
            Reintentar · Retry
          </button>
        </div>
      </body>
    </html>
  );
}
