/**
 * WsaaService — rolls our own WSAA client, independent of AfipSDK.
 *
 * Key design decisions:
 * - Signs TRA with the AGENCY certificate (not the issuer's CUIT cert).
 *   This satisfies AFIP's delegation model: the agency cert is trusted to
 *   act on behalf of any delegated CUIT (ws delegation in WSASS).
 * - Caches TAs per (tenantId, service) for ~10h.
 * - Single-flight per (tenantId, service): concurrent callers share one
 *   in-flight WSAA request, avoiding the `coe.alreadyAuthenticated` error.
 * - Works in both homo and production based on ArcaCertificate.isProduction.
 *
 * Replaces the `ArcaTaManager` + `ArcaClientFactory` TA acquisition path.
 */

import { Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { createCallDeadline } from '../call-deadline';
import * as https from 'https';
import * as http from 'http';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { CryptoService } from '../../../../common/crypto/crypto.service';
import { buildTra, signTra } from './tra-signer';
import { certificateMissing } from '../arca-environment';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TokenAuthorization {
  token: string;
  sign: string;
  expirationTime: Date;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const WSAA_HOMO = 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms';
const WSAA_PROD = 'https://wsaa.afip.gov.ar/ws/services/LoginCms';

/** Refresh 15 minutes before expiry */
const REFRESH_MARGIN_MS = 15 * 60 * 1000;
/** Un ticket guardado se sigue usando hasta un minuto antes de vencer si WSAA no da otro. */
const MIN_USABLE_MS = 60 * 1000;
const WSAA_REREAD_DELAY_MS = 1000;

// ─── Cache entry ──────────────────────────────────────────────────────────────

interface CacheEntry {
  ta: TokenAuthorization;
  /** We store the in-flight promise while acquiring */
  inFlight?: Promise<TokenAuthorization>;
}

// ─── SOAP helpers ─────────────────────────────────────────────────────────────

function buildLoginCmsEnvelope(cms: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tns="https://wsaa.afip.gov.ar/ws/services/LoginCms">
  <SOAP-ENV:Body>
    <tns:loginCms>
      <in0>${cms}</in0>
    </tns:loginCms>
  </SOAP-ENV:Body>
</SOAP-ENV:Envelope>`;
}

/** Extract the TA XML from the WSAA SOAP response */
function extractTaXml(soapResponse: string): string {
  const match = soapResponse.match(/<loginCmsReturn[^>]*>([\s\S]*?)<\/loginCmsReturn>/);
  if (!match?.[1]) {
    throw new Error('WSAA: could not parse loginCmsReturn from response');
  }
  // Unescape HTML entities
  return match[1]
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Extract a tag value from simple XML (no namespaces) */
function extractXmlTag(xml: string, tag: string): string {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`));
  return match?.[1]?.trim() ?? '';
}

/** Parse the TA XML into a TokenAuthorization */
function parseTaXml(taXml: string): TokenAuthorization {
  const token = extractXmlTag(taXml, 'token');
  const sign = extractXmlTag(taXml, 'sign');
  const expirationTimeStr = extractXmlTag(taXml, 'expirationTime');

  if (!token || !sign) {
    throw new Error('WSAA: TA XML missing token or sign');
  }

  let expirationTime: Date;
  try {
    expirationTime = new Date(expirationTimeStr);
    if (isNaN(expirationTime.getTime())) throw new Error('invalid date');
  } catch {
    // Default 10h expiry if parsing fails
    expirationTime = new Date(Date.now() + 10 * 60 * 60 * 1000);
  }

  return { token, sign, expirationTime };
}

/** Send a raw SOAP request over HTTPS */
/** Plazo total de la llamada a WSAA: menor que el de WSFEv1 y que el plazo por intento. */
function totalDeadlineMs(): number {
  const raw = Number(process.env['ARCA_HTTP_TOTAL_MS']);
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 45_000) : 45_000;
}

function soapPost(url: string, body: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const isHttps = urlObj.protocol === 'https:';
    const mod = isHttps ? https : http;

    const bodyBuf = Buffer.from(body, 'utf8');

    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port || (isHttps ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        'Content-Length': bodyBuf.length,
        SOAPAction: '',
      },
      timeout: 30_000,
    };

    // Plazo TOTAL de la llamada (no solo de inactividad del socket): un servidor que gotea bytes no la deja abierta para siempre.
    const deadline = createCallDeadline();
    const done = () => deadline.clear();
    const req = mod.request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        done();
        const responseText = Buffer.concat(chunks).toString('utf8');
        if ((res.statusCode ?? 200) >= 400) {
          reject(new Error(`WSAA HTTP ${res.statusCode}: ${describeSoapFault(responseText)}`));
        } else {
          resolve(responseText);
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('WSAA request timed out'));
    });

    req.on('error', (err: Error) => {
      done();
      reject(err);
    });
    // Cualquier cierre de la conexión limpia el plazo (también un corte sin respuesta completa).
    req.on('close', done);
    // Se arma después de crear el req; si la llamada ya terminó (una respuesta dentro de request()), no se arma.
    deadline.arm(totalDeadlineMs(), () => req.destroy(new Error('WSAA total deadline exceeded')));
    req.write(bodyBuf);
    req.end();
  });
}

/**
 * El código y el texto del SOAP Fault de WSAA (p. ej. «coe.alreadyAuthenticated: El CEE ya posee un TA valido…» o
 * «cms.sign.invalid: Firma inválida…»). Sin Fault reconocible, los primeros 500 caracteres. Antes se cortaba la
 * respuesta en 200 caracteres, que alcanzaban sólo para el sobre SOAP: el motivo no llegaba al registro y el control
 * de «ya posee un TA» nunca coincidía (DEF-731).
 */
export function describeSoapFault(responseText: string): string {
  const code = /<(?:\w+:)?faultcode[^>]*>([^<]*)</.exec(responseText)?.[1]?.trim();
  const text = /<(?:\w+:)?faultstring[^>]*>([^<]*)</.exec(responseText)?.[1]?.trim();
  if (code || text) return [code, text].filter(Boolean).join(': ');
  return responseText.slice(0, 500);
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class WsaaService {
  private readonly logger = new Logger(WsaaService.name);

  /**
   * TA cache: key = `${tenantId}:${service}:${ambiente}:${última modificación del certificado}`. Con el ambiente y
   * la fecha del certificado en la clave, un ticket pedido con el certificado anterior o contra el otro ambiente
   * no se reutiliza.
   */
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  /**
   * Get a valid TokenAuthorization for a given tenant + AFIP service.
   *
   * Single-flight: concurrent callers for the same key share one request.
   * Result is cached for ~10h (refreshed 15min before expiry).
   *
   * @param tenantId  Agency tenant
   * @param service   AFIP service name (e.g. "wsfe", "ws_sr_padron_a5")
   */
  async getTa(tenantId: string, service: string): Promise<TokenAuthorization> {
    const current = await this.prisma.client.arcaCertificate.findFirst({
      where: { tenantId, isActive: true },
    });
    if (!current) {
      throw certificateMissing(tenantId);
    }
    const stamp = current.updatedAt ? new Date(current.updatedAt).getTime() : 0;
    const key = `${tenantId}:${service}:${current.isProduction ? 'prod' : 'homo'}:${stamp}`;
    const now = Date.now();

    const entry = this.cache.get(key);

    // Return cached TA if still valid
    if (entry && !entry.inFlight) {
      if (entry.ta.expirationTime.getTime() - REFRESH_MARGIN_MS > now) {
        return entry.ta;
      }
    }

    // If there's an in-flight request, reuse it
    if (entry?.inFlight) {
      this.logger.debug('Reusing in-flight WSAA request', { key });
      return entry.inFlight;
    }

    // Start a new acquisition
    const inFlight = this._acquire(tenantId, service).then((ta) => {
      this.cache.set(key, { ta });
      return ta;
    }).catch((err) => {
      // Remove the in-flight marker so the next call retries
      const existing = this.cache.get(key);
      if (existing?.inFlight) {
        this.cache.delete(key);
      }
      throw err;
    });

    // Store in-flight promise
    this.cache.set(key, { ...(entry ?? { ta: undefined as any }), inFlight });

    return inFlight;
  }

  /**
   * Perform the actual WSAA call.
   */
  private async _acquire(tenantId: string, service: string): Promise<TokenAuthorization> {
    // Load ArcaCertificate
    const cert = await this.prisma.client.arcaCertificate.findFirst({
      where: { tenantId, isActive: true },
    });

    if (!cert) {
      throw certificateMissing(tenantId);
    }

    // Un ticket vigente guardado (de otra instancia o de antes de un reinicio) se reutiliza: pedir otro mientras el
    // anterior sigue válido hace que WSAA responda "ya posee un TA válido" y no se pueda emitir ni conciliar.
    const environment = cert.isProduction ? 'produccion' : 'homologacion';
    const stored = await this.readStored(tenantId, service, environment, cert.updatedAt);
    if (stored) return stored;

    // Decrypt PEMs
    const certPem = (await this.crypto.decrypt({
      ciphertext: Buffer.from(cert.certEncrypted),
      dek_wrapped: Buffer.from(cert.dekWrapped),
    })).toString('utf-8');

    // La clave privada se cifró con su propia clave de datos. Los certificados guardados antes de que existiera
    // `keyDekWrapped` no se pueden descifrar: hay que volver a subirlos.
    let keyPem: string;
    try {
      if (!cert.keyDekWrapped) throw new Error('the private key has no data key of its own');
      keyPem = (
        await this.crypto.decrypt({
          ciphertext: Buffer.from(cert.keyEncrypted),
          dek_wrapped: Buffer.from(cert.keyDekWrapped),
        })
      ).toString('utf-8');
    } catch (err) {
      this.logger.warn(`The private key of tenant ${tenantId} cannot be decrypted: ${(err as Error).message}`);
      throw new UnprocessableEntityException({
        error: 'CERT_KEY_UNREADABLE',
        message: 'The stored private key cannot be read: upload the certificate and its key again',
      });
    }

    // Build and sign TRA
    const traXml = buildTra(service);
    const cms = signTra(traXml, certPem, keyPem);

    // Send to WSAA
    const wsaaUrl = cert.isProduction ? WSAA_PROD : WSAA_HOMO;
    const envelope = buildLoginCmsEnvelope(cms);

    this.logger.debug('Calling WSAA', { service, url: wsaaUrl, isProduction: cert.isProduction });

    let ta: TokenAuthorization;
    try {
      const response = await soapPost(wsaaUrl, envelope);
      // Parse TA from response
      ta = parseTaXml(extractTaXml(response));
    } catch (err) {
      // WSAA no da otro ticket mientras el anterior sigue vigente ("ya posee un TA válido"), y dos instancias que renuevan a
      // la vez no tienen candado: la que pierde relee el ticket que guardó la otra, sin el margen de renovación. Si WSAA
      // falla por otra razón y el ticket anterior todavía no venció, se sigue con ese en lugar de cortar el servicio.
      const alreadyHas = /ya posee un TA|alreadyAuthenticated/i.test((err as Error).message ?? '');
      for (let i = 0; i < (alreadyHas ? 3 : 1); i++) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, WSAA_REREAD_DELAY_MS));
        const fallback = await this.readStored(tenantId, service, environment, cert.updatedAt, MIN_USABLE_MS);
        if (fallback) return fallback;
      }
      throw err;
    }

    this.logger.log('WSAA TA acquired', {
      tenantId,
      service,
      expiresAt: ta.expirationTime.toISOString(),
    });

    await this.writeStored(tenantId, service, environment, ta);
    return ta;
  }

  /** El ticket guardado, si es de este ambiente, se pidió después del último cambio del certificado y no está por vencer. */
  private async readStored(
    tenantId: string,
    service: string,
    environment: 'homologacion' | 'produccion',
    certUpdatedAt: Date | null,
    marginMs: number = REFRESH_MARGIN_MS,
  ): Promise<TokenAuthorization | null> {
    try {
      const row = await this.prisma.client.arcaAccessTicket.findFirst({ where: { tenantId, service, environment } });
      if (!row) return null;
      if (row.expiresAt.getTime() - marginMs <= Date.now()) return null;
      if (certUpdatedAt && row.updatedAt.getTime() < new Date(certUpdatedAt).getTime()) return null;
      const plain = await this.crypto.decrypt({
        ciphertext: Buffer.from(row.ticketEncrypted),
        dek_wrapped: Buffer.from(row.dekWrapped),
      });
      const parsed = JSON.parse(plain.toString('utf-8')) as { token?: string; sign?: string };
      if (!parsed.token || !parsed.sign) return null;
      return { token: parsed.token, sign: parsed.sign, expirationTime: row.expiresAt };
    } catch (err) {
      this.logger.warn(`The stored access ticket could not be used: ${(err as Error).message}`);
      return null;
    }
  }

  private async writeStored(
    tenantId: string,
    service: string,
    environment: 'homologacion' | 'produccion',
    ta: TokenAuthorization,
  ): Promise<void> {
    try {
      const blob = await this.crypto.encrypt(Buffer.from(JSON.stringify({ token: ta.token, sign: ta.sign }), 'utf-8'));
      const data: any = { ticketEncrypted: blob.ciphertext, dekWrapped: blob.dek_wrapped, expiresAt: ta.expirationTime };
      await this.prisma.client.arcaAccessTicket.upsert({
        where: { tenantId_service_environment: { tenantId, service, environment } },
        create: { tenantId, service, environment, ...data },
        update: data,
      });
    } catch (err) {
      // No guardarlo no impide emitir: solo se vuelve a pedir al reiniciar.
      this.logger.warn(`The access ticket could not be stored: ${(err as Error).message}`);
    }
  }

  /**
   * Invalidate cached TA for a tenant+service (force re-auth on next call).
   */
  invalidate(tenantId: string, service: string): void {
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(`${tenantId}:${service}:`)) this.cache.delete(key);
    }
  }

  /**
   * Invalidate all TAs for a tenant.
   */
  invalidateAll(tenantId: string): void {
    for (const key of this.cache.keys()) {
      if (key.startsWith(`${tenantId}:`)) {
        this.cache.delete(key);
      }
    }
  }
}
