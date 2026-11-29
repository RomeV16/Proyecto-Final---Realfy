import type { CSSProperties, ReactNode } from 'react';
import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { REQUEST_PATH_HEADER, currentAddress, slugForHost } from '@/lib/microsite-host';
import { getRealtorProfile } from '@/lib/public-portal';

interface PortalLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string; slug: string }>;
}

/**
 * Chrome del portal público: encabezado con la marca de la inmobiliaria y
 * pie de página. El color de marca se pisa acá, en el contenedor raíz, así
 * que todo lo que cuelga de este layout hereda `--color-brand-500/600` sin
 * que cada pantalla tenga que preocuparse por el tenant.
 */
export default async function PublicPortalLayout({ children, params }: PortalLayoutProps) {
  const { locale, slug } = await params;
  const profile = await getRealtorProfile(slug);
  if (!profile) notFound();

  // Un identificador anterior sigue resolviendo a su inmobiliaria: se lleva, de forma permanente, a la dirección
  // vigente conservando la ruta y los parámetros. En un dominio propio o un subdominio del sitio la dirección la fija
  // el host, así que no se redirige.
  if (profile.slug !== slug) {
    const h = await headers();
    if (!slugForHost(h.get('x-forwarded-host') ?? h.get('host'))) {
      permanentRedirect(currentAddress(h.get(REQUEST_PATH_HEADER), locale, slug, profile.slug));
    }
  }

  const t = await getTranslations('portalPublico');

  // Sin color de marca cargado, el subárbol no pisa nada y hereda la
  // paleta por defecto del tema.
  const brandStyle: CSSProperties = {};
  if (profile.brandPrimary) {
    (brandStyle as Record<string, string>)['--color-brand-500'] = profile.brandPrimary;
    (brandStyle as Record<string, string>)['--color-brand-600'] =
      profile.brandSecondary || profile.brandPrimary;
  }

  return (
    <div style={brandStyle} className="flex min-h-screen flex-col bg-[var(--color-bg)]">
      <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4">
          <Link href={`/${locale}/p/${slug}`} className="flex min-w-0 items-center gap-3">
            {profile.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profile.logoUrl}
                alt={profile.name}
                className="h-9 w-auto max-w-[10rem] object-contain sm:h-10"
              />
            ) : (
              <span className="wordmark truncate text-xl text-[var(--color-brand-600)]">
                {profile.name}
              </span>
            )}
          </Link>
          <a
            href="#consulta"
            className="inline-flex h-10 shrink-0 items-center rounded-lg border border-[var(--color-border)] px-3.5 text-sm font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-sunken)]"
          >
            {t('header.contact')}
          </a>
        </div>
      </header>

      <main className="flex-1">
        <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">{children}</div>
      </main>

      <footer className="border-t border-[var(--color-border)]">
        <div className="mx-auto max-w-6xl px-4 py-6 text-center text-xs text-[var(--color-muted)] sm:px-6">
          {t('footer.poweredBy', { name: profile.name })}
        </div>
      </footer>
    </div>
  );
}
