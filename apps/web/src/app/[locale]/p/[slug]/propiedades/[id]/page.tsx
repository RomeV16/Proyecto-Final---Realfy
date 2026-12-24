import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getRealtorProfile, getPublicProperty } from '@/lib/public-portal';
import { getSiteContext } from '@/lib/microsite-site';
import { PropertyGallery, type GalleryPhoto } from '@/components/properties/property-gallery';
import { PropertyTypeBadge } from '@/components/properties/property-type-badge';
import {
  DetailSection,
  ExpandableText,
  FactList,
  SpecGrid,
  type Fact,
  type SpecItem,
} from '@/components/properties/property-detail-sections';
import { InquiryForm } from '@/components/portal-publico/inquiry-form';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import { formatMoney } from '@/lib/format';

interface PropertyDetailProps {
  params: Promise<{ locale: string; slug: string; id: string }>;
}


/** Calle 1234, Ciudad, Provincia. Sin calle (la inmobiliaria no muestra la dirección exacta): Ciudad, Provincia. */
function addressLine(property: {
  street?: string | null;
  number?: string | null;
  city?: string | null;
  province?: string | null;
}): string {
  const street = [property.street, property.number].filter(Boolean).join(' ');
  return [street, property.city, property.province].filter(Boolean).join(', ');
}

/** Texto plano y corto para la descripción de los buscadores y las vistas previas. */
function summarize(text: string | null | undefined, max = 160): string {
  const plain = (text ?? '').replace(/\s+/g, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}

export async function generateMetadata({ params }: PropertyDetailProps): Promise<Metadata> {
  const { locale, slug, id } = await params;
  const [profile, property] = await Promise.all([getRealtorProfile(slug), getPublicProperty(slug, id)]);
  if (!profile || !property) return {};
  const t = await getTranslations({ locale, namespace: 'portalPublico.seo' });
  const site = await getSiteContext(slug, locale);
  const title = t('detailTitle', { title: property.title, name: profile.name });
  const description =
    summarize(property.description) || t('homeDescription', { name: profile.name });
  const url = `${site.origin}${site.base}/propiedades/${property.id}`;
  const cover = (property.media || []).find((m) => m.isPrimary) ?? property.media?.[0];
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      type: 'website',
      siteName: profile.name,
      ...(cover ? { images: [cover.url] } : {}),
    },
  };
}

export default async function PublicPropertyDetailPage({ params }: PropertyDetailProps) {
  const { locale, slug, id } = await params;

  const profile = await getRealtorProfile(slug);
  if (!profile) notFound();

  const property = await getPublicProperty(slug, id);
  if (!property) notFound();

  const t = await getTranslations('properties');
  const tPortal = await getTranslations('portalPublico');

  const photos: GalleryPhoto[] = (property.media || []).map((m, i) => ({
    id: `${property.id}-${i}`,
    url: m.url,
    thumbnailUrl: m.thumbnailUrl || undefined,
    isPrimary: m.isPrimary,
    sortOrder: m.sortOrder,
  }));

  const specs: SpecItem[] = [];
  if (property.area != null) specs.push({ icon: 'area', label: t('form.totalArea'), value: `${property.area} m²` });
  if (property.rooms != null) specs.push({ icon: 'rooms', label: t('form.rooms'), value: property.rooms });
  if (property.bedrooms != null) {
    specs.push({ icon: 'bedrooms', label: t('form.bedrooms'), value: property.bedrooms });
  }
  if (property.bathrooms != null) {
    specs.push({ icon: 'bathrooms', label: t('form.bathrooms'), value: property.bathrooms });
  }
  if (property.garages != null) specs.push({ icon: 'garages', label: t('form.garages'), value: property.garages });

  const address = addressLine(property);
  const facts: Fact[] = [{ label: t('form.type'), value: t(`types.${property.type}`) }];
  if (property.street) {
    facts.push({
      label: t('form.address'),
      value: [property.street, property.number].filter(Boolean).join(' '),
    });
  }
  if (property.city) facts.push({ label: t('form.city'), value: property.city });
  if (property.province) facts.push({ label: t('form.province'), value: property.province });

  const amenities = property.amenities || [];
  // La operación disponible casi nunca falta —el listado ya filtra por eso—
  // pero el tipo la deja nullable, así que la etiqueta se resuelve con guarda.
  const operationLabel = property.operationType
    ? t(`operationTypes.${property.operationType}`)
    : null;

  return (
    <div className="space-y-6">
      <Link
        href={`/${locale}/p/${slug}#propiedades`}
        className="inline-flex items-center gap-1.5 text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-brand-600)]"
      >
        <Icon name="arrowLeft" className="h-4 w-4" strokeWidth={2} />
        {tPortal('detail.backToList')}
      </Link>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 xl:gap-6">
        <div className="order-1 min-w-0 xl:order-none xl:col-span-8 xl:col-start-1 xl:row-start-1">
          <PropertyGallery
            photos={photos}
            title={property.title}
            seed={property.id}
            topLeft={<PropertyTypeBadge type={property.type} onCover />}
            topRight={operationLabel && <Badge onCover>{operationLabel}</Badge>}
          />
        </div>

        {/* En móvil el resumen va bajo la galería y la consulta al final; en escritorio forman la columna lateral. */}
        <aside className="contents xl:block xl:min-w-0 xl:space-y-4 xl:self-start xl:col-span-4 xl:col-start-9 xl:row-span-2 xl:row-start-1">
          <div className="order-2 min-w-0 space-y-4 xl:order-none">
          <DetailSection>
            <h1 className="h3 [overflow-wrap:anywhere]">{property.title}</h1>
            {address && (
              <p className="mt-1.5 flex items-start gap-1.5 text-sm text-[var(--color-muted)]">
                <Icon name="mapPin" className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 [overflow-wrap:anywhere]">{address}</span>
              </p>
            )}

            <p className="font-display mt-4 text-2xl font-medium tabular-nums tracking-[var(--tracking-tight)] text-[var(--color-text)] [overflow-wrap:anywhere] sm:text-3xl">
              {property.price ? formatMoney(property.price, property.currency, { locale }) : t('card.noPrice')}
            </p>
            {property.price != null && (
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                {operationLabel}
                {property.currency ? ` · ${property.currency}` : ''}
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <PropertyTypeBadge type={property.type} />
              {operationLabel && <Badge variant="brand">{operationLabel}</Badge>}
            </div>

            <a
              href="#consulta"
              className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-medium text-white transition-colors hover:bg-brand-600 xl:hidden"
            >
              {tPortal('detail.askCta')}
            </a>
          </DetailSection>

          {property.location && (
            <DetailSection title={tPortal('detail.locationTitle')} icon="mapPin">
              <p className="text-sm text-[var(--color-muted)]">{tPortal('detail.mapNote')}</p>
              <a
                href={`https://www.openstreetmap.org/?mlat=${property.location.lat}&mlon=${property.location.lng}#map=16/${property.location.lat}/${property.location.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-block text-sm text-[var(--color-brand-600)] hover:underline"
              >
                {tPortal('detail.mapLink')}
              </a>
            </DetailSection>
          )}

          </div>

          <div id="consulta" className="order-4 min-w-0 scroll-mt-24 xl:order-none">
            <DetailSection title={tPortal('inquiry.title')} icon="mail">
              <p className="mb-4 text-sm text-[var(--color-muted)]">{tPortal('inquiry.subtitle')}</p>
              <InquiryForm slug={slug} propertyId={property.id} />
            </DetailSection>
          </div>
        </aside>

        <div className="order-3 min-w-0 space-y-5 xl:order-none xl:col-span-8 xl:col-start-1 xl:row-start-2">
          {property.description && (
            <DetailSection title={tPortal('detail.descriptionTitle')} icon="text">
              <ExpandableText
                text={property.description}
                moreLabel={t('detail.showMore')}
                lessLabel={t('detail.showLess')}
              />
            </DetailSection>
          )}

          {specs.length > 0 && (
            <DetailSection title={tPortal('detail.specsTitle')} icon="rooms">
              <SpecGrid items={specs} />
            </DetailSection>
          )}

          {amenities.length > 0 && (
            <DetailSection title={tPortal('detail.amenitiesTitle')} icon="check">
              <div className="flex flex-wrap gap-2">
                {amenities.map((amenity) => (
                  <Badge key={amenity} variant="brand" size="md">
                    {t.has(`amenities.${amenity}`) ? t(`amenities.${amenity}`) : amenity}
                  </Badge>
                ))}
              </div>
            </DetailSection>
          )}

          <DetailSection title={t('detail.factSheet')} icon="properties">
            <FactList items={facts} />
          </DetailSection>
        </div>
      </div>
    </div>
  );
}
