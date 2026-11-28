import type { Metadata } from 'next';
import './globals.css';

// La descripción depende del idioma y se define en `[locale]/layout.tsx`.
export const metadata: Metadata = { title: 'Realfy' };

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
