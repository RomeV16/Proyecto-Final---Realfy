import { NextRequest, NextResponse } from 'next/server';
import { MAX_REPORT_BYTES, handleReport } from '@/lib/csp-report';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ip = (request.headers.get('x-forwarded-for') ?? 'sin-ip').split(',')[0].trim();
  const declared = Number(request.headers.get('content-length') ?? 0);
  // No se lee un cuerpo declarado enorme.
  const text = declared > MAX_REPORT_BYTES ? '' : await request.text();
  return new NextResponse(null, { status: handleReport(text, declared, ip) });
}
