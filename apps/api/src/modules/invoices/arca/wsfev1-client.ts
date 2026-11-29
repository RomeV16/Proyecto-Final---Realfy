/**
 * wsfev1-client.ts — Thin SOAP client for AFIP's WSFEv1 (wsfe1) web service.
 *
 * Design: direct SOAP over HTTPS using Node's built-in `https` module.
 * No external SOAP library required.
 *
 * Endpoints:
 *   Homo: https://wswhomo.afip.gov.ar/wsfev1/service.asmx
 *   Prod: https://servicios1.afip.gov.ar/wsfev1/service.asmx
 *
 * The client receives a pre-fetched TokenAuthorization (from WsaaService)
 * and builds FEAuthRequest internally. This fully decouples us from AfipSDK.
 *
 * Replaces AfipSDK's ElectronicBilling class for all WSFEv1 operations.
 */

import * as https from 'https';
import { createCallDeadline } from './call-deadline';
import * as http from 'http';
import { Injectable, Logger } from '@nestjs/common';
import type { TokenAuthorization } from './wsaa/wsaa.service';
import {
  ArcaUnknownResultError,
  NOT_FOUND_CODE,
  arcaAmount,
  arcaCae,
  arcaDate,
  arcaInt,
  asArray,
  errorFrom,
  isNode,
  parseSoapResult,
} from './wsfev1-parse';
import type { Node } from './wsfev1-parse';

// ─── Endpoints ────────────────────────────────────────────────────────────────

const WSFEV1_HOMO = 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx';
const WSFEV1_PROD = 'https://servicios1.afip.gov.ar/wsfev1/service.asmx';

// ─── XML/SOAP helpers ─────────────────────────────────────────────────────────

const NS = 'http://ar.gov.afip.dif.FEV1/';

function escapeXml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function xmlTag(tag: string, value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object' && !Array.isArray(value)) {
    const inner = Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => xmlTag(k, v))
      .join('');
    return `<${tag}>${inner}</${tag}>`;
  }
  return `<${tag}>${escapeXml(value)}</${tag}>`;
}

function buildEnvelope(method: string, bodyInner: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="${NS}">
  <soapenv:Header/>
  <soapenv:Body>
    <ar:${method}>
      ${bodyInner}
    </ar:${method}>
  </soapenv:Body>
</soapenv:Envelope>`;
}

function authXml(issuerCuit: string, ta: TokenAuthorization): string {
  return `<ar:Auth>
      <ar:Token>${escapeXml(ta.token)}</ar:Token>
      <ar:Sign>${escapeXml(ta.sign)}</ar:Sign>
      <ar:Cuit>${escapeXml(issuerCuit.replace(/-/g, ''))}</ar:Cuit>
    </ar:Auth>`;
}

/** Send a raw SOAP request */
/** Plazo total de una llamada a ARCA (WSFEv1 o WSAA), menor que el plazo por intento: nada puede dejar una serie esperando para siempre. */
export function totalDeadlineMs(): number {
  const raw = Number(process.env['ARCA_HTTP_TOTAL_MS']);
  return Number.isFinite(raw) && raw > 0 ? raw : 90_000;
}

function soapPost(url: string, soapAction: string, body: string): Promise<string> {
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
        SOAPAction: `"${NS}${soapAction}"`,
      },
      timeout: 60_000,
    };

    // Plazo TOTAL de la llamada (no solo de inactividad del socket): un servidor que gotea bytes no la deja abierta para siempre.
    const deadline = createCallDeadline();
    const done = () => deadline.clear();
    const req = mod.request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        done();
        const text = Buffer.concat(chunks).toString('utf8');
        if ((res.statusCode ?? 200) >= 500) {
          // Un 5xx (también con un SOAP Fault) no dice si el pedido se procesó: resultado desconocido.
          reject(new ArcaUnknownResultError(`WSFEv1 HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
        } else {
          resolve(text);
        }
      });
    });

    req.on('timeout', () => req.destroy(new Error('WSFEv1 request timed out')));
    req.on('error', (err: Error) => {
      done();
      reject(err);
    });
    // Cualquier cierre de la conexión limpia el plazo (también un corte sin respuesta completa).
    req.on('close', done);
    // Se arma después de crear el req; si la llamada ya terminó (una respuesta dentro de request()), no se arma.
    deadline.arm(totalDeadlineMs(), () => req.destroy(new Error('WSFEv1 total deadline exceeded')));
    req.write(bodyBuf);
    req.end();
  });
}

/** Parse a simple XML element to string (handles CDATA and text nodes) */
function extractTag(xml: string, tag: string): string {
  const re = new RegExp(`<(?:[^:>]+:)?${tag}[^>]*>([\\s\\S]*?)<\\/(?:[^:>]+:)?${tag}>`, 'i');
  return (xml.match(re)?.[1] ?? '').trim();
}

function extractTagNum(xml: string, tag: string): number {
  return parseInt(extractTag(xml, tag), 10) || 0;
}

/** Raise a structured error from an AFIP Errors block */
function checkAfipErrors(xml: string): void {
  const errBlock = extractTag(xml, 'Errors') || extractTag(xml, 'Err');
  if (!errBlock) return;

  const code = extractTag(errBlock, 'Code') || extractTag(errBlock, 'code');
  const msg = extractTag(errBlock, 'Msg') || extractTag(errBlock, 'msg');

  if (code && code !== '0') {
    const err = new Error(`AFIP WSFEv1 error ${code}: ${msg}`);
    (err as any).afipCode = code;
    (err as any).afipMsg = msg;
    (err as any).afipRejected = true;
    throw err;
  }
}

/** Format AFIP date (yyyymmdd → yyyy-mm-dd) */
function formatAfipDate(raw: string): string {
  const s = String(raw ?? '');
  if (s.length === 8) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s;
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface WsfevCaeResult {
  CAE: string;
  CAEFchVto: string; // yyyy-mm-dd
}

/** Un comprobante autorizado tal como lo devuelve `FECompConsultar`, con cada campo validado. */
export interface WsfevAuthorizedVoucher {
  CAE: string;
  CAEFchVto: string; // yyyy-mm-dd
  /** Fecha del comprobante (`CbteFch`), yyyy-mm-dd. */
  CbteFch: string;
  CbteDesde: number;
  PtoVta: number;
  CbteTipo: number;
  DocTipo: number;
  DocNro: string;
  Concepto: number;
  ImpTotal: string;
  ImpNeto: string;
  ImpIVA: string;
  ImpTotConc: string;
  ImpOpEx: string;
  ImpTrib: string;
  MonId: string;
  MonCotiz: string;
  /** Alícuotas del comprobante, si la consulta las devuelve. */
  Iva?: Array<{ Id: number; BaseImp: string; Importe: string }>;
}

export interface WsfevSalesPoint {
  Nro: number;
  EmisionTipo: string;
  Bloqueado: string;
  FchBaja: string | null;
}

export interface WsfevVoucherType {
  Id: number;
  Desc: string;
  FchDesde: string;
  FchHasta: string;
}

export interface WsfevDocumentType {
  Id: number;
  Desc: string;
  FchDesde: string;
  FchHasta: string;
}

export interface WsfevAliquotType {
  Id: number;
  Desc: string;
  FchDesde: string;
  FchHasta: string;
}

export interface WsfevCondicionIvaReceptor {
  Id: number;
  Desc: string;
}

export interface WsfevServerStatus {
  AppServer: string;
  DbServer: string;
  AuthServer: string;
}

// ─── IVA array XML builder ────────────────────────────────────────────────────

function buildIvaArrayXml(iva: Array<{ Id: number; BaseImp: number; Importe: number }>): string {
  return `<ar:Iva>${iva.map(i => `<ar:AlicIva><ar:Id>${i.Id}</ar:Id><ar:BaseImp>${i.BaseImp}</ar:BaseImp><ar:Importe>${i.Importe}</ar:Importe></ar:AlicIva>`).join('')}</ar:Iva>`;
}

function buildTributosXml(trib: Array<Record<string, unknown>>): string {
  return `<ar:Tributos>${trib.map(t => {
    const inner = Object.entries(t).map(([k, v]) => `<ar:${k}>${escapeXml(v)}</ar:${k}>`).join('');
    return `<ar:Tributo>${inner}</ar:Tributo>`;
  }).join('')}</ar:Tributos>`;
}

/**
 * Orden de los elementos de `FECAEDetRequest` en el WSDL de WSFEv1 (`service.asmx?WSDL`, manual del desarrollador
 * RG 4291 v4.0 del 17/03/2025). El servicio valida la secuencia: un elemento fuera de lugar se rechaza aunque el
 * valor sea correcto.
 */
export const FE_DET_REQUEST_ORDER = [
  'Concepto',
  'DocTipo',
  'DocNro',
  'CbteDesde',
  'CbteHasta',
  'CbteFch',
  'ImpTotal',
  'ImpTotConc',
  'ImpNeto',
  'ImpOpEx',
  'ImpTrib',
  'ImpIVA',
  'FchServDesde',
  'FchServHasta',
  'FchVtoPago',
  'MonId',
  'MonCotiz',
  'CanMisMonExt',
  'CondicionIVAReceptorId',
  'CbtesAsoc',
  'Tributos',
  'Iva',
  'Opcionales',
  'Compradores',
  'PeriodoAsoc',
  'Actividades',
] as const;

type CbteAsocXml = { Tipo: number; PtoVta: number; Nro: number; Cuit?: string; CbteFch?: number | string };

function buildCbtesAsocXml(asoc: CbteAsocXml[]): string {
  const item = (a: CbteAsocXml) =>
    '<ar:CbteAsoc>' +
    `<ar:Tipo>${a.Tipo}</ar:Tipo><ar:PtoVta>${a.PtoVta}</ar:PtoVta><ar:Nro>${a.Nro}</ar:Nro>` +
    (a.Cuit ? `<ar:Cuit>${escapeXml(a.Cuit)}</ar:Cuit>` : '') +
    (a.CbteFch ? `<ar:CbteFch>${escapeXml(a.CbteFch)}</ar:CbteFch>` : '') +
    '</ar:CbteAsoc>';
  return `<ar:CbtesAsoc>${asoc.map(item).join('')}</ar:CbtesAsoc>`;
}

/** Los elementos de un comprobante en el orden del WSDL; los que no aplican no se envían. */
export function buildDetRequestFields(data: Record<string, unknown>): string[] {
  const iva = data['Iva'] as Array<{ Id: number; BaseImp: number; Importe: number }> | undefined;
  const tributos = data['Tributos'] as Array<Record<string, unknown>> | undefined;
  const asoc = data['CbtesAsoc'] as CbteAsocXml[] | undefined;
  const opcionales = data['Opcionales'] as Array<{ Id: string; Valor: string }> | undefined;
  const periodo = data['PeriodoAsoc'] as { FchDesde: number; FchHasta: number } | undefined;
  const monId = (data['MonId'] as string | undefined) ?? 'PES';

  const parts: Record<(typeof FE_DET_REQUEST_ORDER)[number], string> = {
    Concepto: xmlTag('ar:Concepto', data['Concepto']),
    DocTipo: xmlTag('ar:DocTipo', data['DocTipo']),
    DocNro: xmlTag('ar:DocNro', data['DocNro']),
    CbteDesde: xmlTag('ar:CbteDesde', data['CbteDesde']),
    CbteHasta: xmlTag('ar:CbteHasta', data['CbteHasta']),
    CbteFch: xmlTag('ar:CbteFch', data['CbteFch']),
    ImpTotal: xmlTag('ar:ImpTotal', data['ImpTotal']),
    ImpTotConc: xmlTag('ar:ImpTotConc', data['ImpTotConc'] ?? 0),
    ImpNeto: xmlTag('ar:ImpNeto', data['ImpNeto']),
    ImpOpEx: xmlTag('ar:ImpOpEx', data['ImpOpEx'] ?? 0),
    ImpTrib: xmlTag('ar:ImpTrib', data['ImpTrib'] ?? 0),
    ImpIVA: xmlTag('ar:ImpIVA', data['ImpIVA'] ?? 0),
    FchServDesde: data['FchServDesde'] ? xmlTag('ar:FchServDesde', data['FchServDesde']) : '',
    FchServHasta: data['FchServHasta'] ? xmlTag('ar:FchServHasta', data['FchServHasta']) : '',
    FchVtoPago: data['FchVtoPago'] ? xmlTag('ar:FchVtoPago', data['FchVtoPago']) : '',
    MonId: xmlTag('ar:MonId', monId),
    MonCotiz: xmlTag('ar:MonCotiz', data['MonCotiz'] ?? 1),
    // Observación 10241 del manual: en pesos no se informa; en moneda extranjera es S o N.
    CanMisMonExt: monId === 'PES' ? '' : xmlTag('ar:CanMisMonExt', data['CanMisMonExt'] ?? 'N'),
    CondicionIVAReceptorId:
      data['CondicionIVAReceptorId'] !== undefined
        ? xmlTag('ar:CondicionIVAReceptorId', data['CondicionIVAReceptorId'])
        : '',
    CbtesAsoc: asoc && asoc.length > 0 ? buildCbtesAsocXml(asoc) : '',
    Tributos: tributos && tributos.length > 0 ? buildTributosXml(tributos) : '',
    Iva: iva && iva.length > 0 ? buildIvaArrayXml(iva) : '',
    Opcionales:
      opcionales && opcionales.length > 0
        ? `<ar:Opcionales>${opcionales
            .map((o) => `<ar:Opcional><ar:Id>${escapeXml(o.Id)}</ar:Id><ar:Valor>${escapeXml(o.Valor)}</ar:Valor></ar:Opcional>`)
            .join('')}</ar:Opcionales>`
        : '',
    Compradores: '',
    PeriodoAsoc: periodo
      ? `<ar:PeriodoAsoc><ar:FchDesde>${periodo.FchDesde}</ar:FchDesde><ar:FchHasta>${periodo.FchHasta}</ar:FchHasta></ar:PeriodoAsoc>`
      : '',
    Actividades: '',
  };
  return FE_DET_REQUEST_ORDER.map((name) => parts[name]).filter((x) => x !== '');
}

/** Valida cada campo de un `ResultGet` y que sea el comprobante pedido; si algo no cuadra, resultado desconocido. */
function parseVoucher(got: Node, ptoVta: number, cbteTipo: number, numero: number): WsfevAuthorizedVoucher {
  if (String(got['Resultado'] ?? '').trim() !== 'A') {
    throw new ArcaUnknownResultError(`FECompConsultar returned a voucher with Resultado=${String(got['Resultado'] ?? '')}`);
  }
  const voucher: WsfevAuthorizedVoucher = {
    CAE: arcaCae(got['CodAutorizacion']),
    CAEFchVto: arcaDate(got['FchVto'], 'FchVto'),
    CbteFch: arcaDate(got['CbteFch'], 'CbteFch'),
    CbteDesde: arcaInt(got['CbteDesde'], 'CbteDesde'),
    PtoVta: arcaInt(got['PtoVta'], 'PtoVta'),
    CbteTipo: arcaInt(got['CbteTipo'], 'CbteTipo'),
    DocTipo: arcaInt(got['DocTipo'], 'DocTipo'),
    DocNro: String(got['DocNro'] ?? '').trim(),
    Concepto: arcaInt(got['Concepto'], 'Concepto'),
    ImpTotal: arcaAmount(got['ImpTotal'], 'ImpTotal'),
    ImpNeto: arcaAmount(got['ImpNeto'], 'ImpNeto'),
    ImpIVA: arcaAmount(got['ImpIVA'], 'ImpIVA'),
    ImpTotConc: arcaAmount(got['ImpTotConc'], 'ImpTotConc'),
    ImpOpEx: arcaAmount(got['ImpOpEx'], 'ImpOpEx'),
    ImpTrib: arcaAmount(got['ImpTrib'], 'ImpTrib'),
    MonId: String(got['MonId'] ?? '').trim(),
    MonCotiz: arcaAmount(got['MonCotiz'], 'MonCotiz'),
  };
  const ivaBlock = isNode(got['Iva']) ? asArray((got['Iva'] as Node)['AlicIva'] as Node | Node[] | undefined).filter(isNode) : [];
  if (ivaBlock.length > 0) {
    voucher.Iva = ivaBlock.map((l) => ({ Id: arcaInt(l['Id'], 'Iva.Id'), BaseImp: arcaAmount(l['BaseImp'], 'Iva.BaseImp'), Importe: arcaAmount(l['Importe'], 'Iva.Importe') }));
  }
  if (!/^\d{1,13}$/.test(voucher.DocNro)) throw new ArcaUnknownResultError('DocNro is not a number');
  if (!voucher.MonId) throw new ArcaUnknownResultError('MonId is empty');
  if (voucher.CbteDesde !== numero || voucher.PtoVta !== ptoVta || voucher.CbteTipo !== cbteTipo) {
    throw new ArcaUnknownResultError('FECompConsultar answered for another voucher');
  }
  return voucher;
}

// ─── Parse helpers for list responses ────────────────────────────────────────

function parseRepeatedTag<T>(xml: string, wrapTag: string, itemTag: string, mapFn: (item: string) => T): T[] {
  const wrapBlock = extractTag(xml, wrapTag);
  if (!wrapBlock) return [];
  const results: T[] = [];
  const re = new RegExp(`<(?:[^:>]+:)?${itemTag}[^>]*>([\\s\\S]*?)<\\/(?:[^:>]+:)?${itemTag}>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(wrapBlock)) !== null) {
    results.push(mapFn(m[1]));
  }
  return results;
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class Wsfev1Client {
  private readonly logger = new Logger(Wsfev1Client.name);

  /**
   * Create a bound instance configured for a specific issuer.
   * Returns a closure-based interface compatible with the existing
   * ArcaService/ArcaParamCacheService usage patterns.
   */
  createBinding(issuerCuit: string, ta: TokenAuthorization, isProduction: boolean) {
    const url = isProduction ? WSFEV1_PROD : WSFEV1_HOMO;
    // Las funciones flecha ya cierran sobre `this`, no hace falta un alias.
    return {
      getServerStatus: () => this.getServerStatus(url),
      getLastVoucher: (ptoVta: number, cbteTipo: number) =>
        this.getLastVoucher(url, issuerCuit, ta, ptoVta, cbteTipo),
      createVoucher: (data: Record<string, unknown>) =>
        this.createVoucher(url, issuerCuit, ta, data),
      getVoucher: (ptoVta: number, cbteTipo: number, numero: number) =>
        this.getVoucher(url, issuerCuit, ta, ptoVta, cbteTipo, numero),
      getSalesPoints: () => this.getSalesPoints(url, issuerCuit, ta),
      getVoucherTypes: () => this.getVoucherTypes(url, issuerCuit, ta),
      getDocumentTypes: () => this.getDocumentTypes(url, issuerCuit, ta),
      getAliquotTypes: () => this.getAliquotTypes(url, issuerCuit, ta),
      getConceptTypes: () => this.getConceptTypes(url, issuerCuit, ta),
      getCondicionIvaReceptor: () => this.getCondicionIvaReceptor(url, issuerCuit, ta),
    };
  }

  // ─── FEDummy ───────────────────────────────────────────────────────────────

  async getServerStatus(url: string): Promise<WsfevServerStatus> {
    const envelope = buildEnvelope('FEDummy', '');
    const response = await soapPost(url, 'FEDummy', envelope);
    return {
      AppServer: extractTag(response, 'AppServer') || 'OK',
      DbServer: extractTag(response, 'DbServer') || 'OK',
      AuthServer: extractTag(response, 'AuthServer') || 'OK',
    };
  }

  // ─── FECompUltimoAutorizado ────────────────────────────────────────────────

  async getLastVoucher(
    url: string,
    issuerCuit: string,
    ta: TokenAuthorization,
    ptoVta: number,
    cbteTipo: number,
  ): Promise<number> {
    const bodyInner = `${authXml(issuerCuit, ta)}
      <ar:PtoVta>${ptoVta}</ar:PtoVta>
      <ar:CbteTipo>${cbteTipo}</ar:CbteTipo>`;

    const envelope = buildEnvelope('FECompUltimoAutorizado', bodyInner);
    const response = await soapPost(url, 'FECompUltimoAutorizado', envelope);
    const { result, errors } = parseSoapResult(response, 'FECompUltimoAutorizado');
    const failure = errorFrom(errors, 'FECompUltimoAutorizado');
    if (failure) throw failure;
    return arcaInt(result['CbteNro'], 'CbteNro');
  }

  // ─── FECompConsultar ───────────────────────────────────────────────────────

  /**
   * Un comprobante ya autorizado, o `null` si ARCA no lo tiene (error 602, "No existen datos en nuestros
   * registros"). Sirve para saber si un pedido que no tuvo respuesta llegó a autorizarse.
   */
  async getVoucher(
    url: string,
    issuerCuit: string,
    ta: TokenAuthorization,
    ptoVta: number,
    cbteTipo: number,
    numero: number,
  ): Promise<WsfevAuthorizedVoucher | null> {
    const bodyInner = `${authXml(issuerCuit, ta)}
      <ar:FeCompConsReq>
        <ar:CbteTipo>${cbteTipo}</ar:CbteTipo>
        <ar:CbteNro>${numero}</ar:CbteNro>
        <ar:PtoVta>${ptoVta}</ar:PtoVta>
      </ar:FeCompConsReq>`;
    const response = await soapPost(url, 'FECompConsultar', buildEnvelope('FECompConsultar', bodyInner));
    const { result, errors } = parseSoapResult(response, 'FECompConsultar');
    // "No existe" es únicamente el 602 explícito: ese ES el único error y no hay comprobante. Un 602 junto con otro
    // error (por ejemplo un token vencido) no dice nada del número.
    if (errors.some((e) => e.code === NOT_FOUND_CODE)) {
      if (errors.length === 1 && !isNode(result['ResultGet'])) return null;
      throw new ArcaUnknownResultError('FECompConsultar answered 602 together with other errors or a voucher');
    }
    const failure = errorFrom(errors, 'FECompConsultar');
    if (failure) throw failure;
    const got = result['ResultGet'];
    if (!isNode(got)) throw new ArcaUnknownResultError('FECompConsultar answered without ResultGet');
    return parseVoucher(got, ptoVta, cbteTipo, numero);
  }

  // ─── FECAESolicitar ────────────────────────────────────────────────────────

  async createVoucher(
    url: string,
    issuerCuit: string,
    ta: TokenAuthorization,
    data: Record<string, unknown>,
  ): Promise<WsfevCaeResult> {
    const detFields = buildDetRequestFields(data);

    const bodyInner = `${authXml(issuerCuit, ta)}
      <ar:FeCAEReq>
        <ar:FeCabReq>
          <ar:CantReg>1</ar:CantReg>
          <ar:PtoVta>${data['PtoVta']}</ar:PtoVta>
          <ar:CbteTipo>${data['CbteTipo']}</ar:CbteTipo>
        </ar:FeCabReq>
        <ar:FeDetReq>
          <ar:FECAEDetRequest>
            ${detFields.join('\n            ')}
          </ar:FECAEDetRequest>
        </ar:FeDetReq>
      </ar:FeCAEReq>`;

    const envelope = buildEnvelope('FECAESolicitar', bodyInner);
    const response = await soapPost(url, 'FECAESolicitar', envelope);
    const { result, errors } = parseSoapResult(response, 'FECAESolicitar');
    const details = asArray(isNode(result['FeDetResp']) ? (result['FeDetResp'] as Node)['FECAEDetResponse'] : undefined).filter(isNode);
    // Un resultado aprobado con errores adjuntos es contradictorio: pudo haberse autorizado, no se libera el número.
    if (errors.some((e) => e.code && e.code !== '0') && details.some((d) => String(d['Resultado'] ?? '').trim() === 'A')) {
      throw new ArcaUnknownResultError('FECAESolicitar approved the voucher but attached errors');
    }
    const failure = errorFrom(errors, 'FECAESolicitar');
    if (failure) throw failure;

    if (details.length !== 1) throw new ArcaUnknownResultError('FECAESolicitar answered without exactly one FECAEDetResponse');
    const det = details[0];
    const resultado = String(det['Resultado'] ?? '').trim();
    if (resultado === 'R') {
      const obs = asArray(isNode(det['Observaciones']) ? (det['Observaciones'] as Node)['Obs'] : undefined).filter(isNode);
      const err = new Error(
        `FECAESolicitar rejected (Resultado=R): ${obs.map((o) => `${String(o['Code'] ?? '')} ${String(o['Msg'] ?? '')}`).join('; ') || 'unknown reason'}`,
      );
      (err as any)['afipRejected'] = true;
      const first = obs.find((o) => String(o['Code'] ?? '').trim());
      if (first) (err as any)['afipCode'] = String(first['Code']).trim();
      if (obs.some((o) => String(o['Code'] ?? '').trim() === '10016')) (err as any)['numberTaken'] = true;
      throw err;
    }
    if (resultado !== 'A') throw new ArcaUnknownResultError(`FECAESolicitar answered Resultado="${resultado.slice(0, 10)}"`);
    // Autorizado: sin un CAE y un vencimiento válidos no se sabe qué se autorizó.
    const cae = arcaCae(det['CAE']);
    const caeFchVto = arcaDate(det['CAEFchVto'], 'CAEFchVto');
    if (det['CbteDesde'] !== undefined && arcaInt(det['CbteDesde'], 'CbteDesde') !== Number(data['CbteDesde'])) {
      throw new ArcaUnknownResultError('FECAESolicitar answered for another voucher number');
    }
    return { CAE: cae, CAEFchVto: caeFchVto };
  }

  // ─── FEParamGetPtosVenta ───────────────────────────────────────────────────

  async getSalesPoints(
    url: string,
    issuerCuit: string,
    ta: TokenAuthorization,
  ): Promise<WsfevSalesPoint[]> {
    const bodyInner = authXml(issuerCuit, ta);
    const envelope = buildEnvelope('FEParamGetPtosVenta', bodyInner);
    const response = await soapPost(url, 'FEParamGetPtosVenta', envelope);
    checkAfipErrors(response);

    return parseRepeatedTag(response, 'ResultGet', 'PtoVenta', (item) => ({
      Nro: extractTagNum(item, 'Nro'),
      EmisionTipo: extractTag(item, 'EmisionTipo') || '',
      Bloqueado: extractTag(item, 'Bloqueado') || 'N',
      FchBaja: extractTag(item, 'FchBaja') || null,
    }));
  }

  // ─── FEParamGetTiposCbte ───────────────────────────────────────────────────

  async getVoucherTypes(
    url: string,
    issuerCuit: string,
    ta: TokenAuthorization,
  ): Promise<WsfevVoucherType[]> {
    const bodyInner = authXml(issuerCuit, ta);
    const envelope = buildEnvelope('FEParamGetTiposCbte', bodyInner);
    const response = await soapPost(url, 'FEParamGetTiposCbte', envelope);
    checkAfipErrors(response);

    return parseRepeatedTag(response, 'ResultGet', 'CbteTipo', (item) => ({
      Id: extractTagNum(item, 'Id'),
      Desc: extractTag(item, 'Desc') || '',
      FchDesde: formatAfipDate(extractTag(item, 'FchDesde')),
      FchHasta: formatAfipDate(extractTag(item, 'FchHasta')),
    }));
  }

  // ─── FEParamGetTiposDoc ────────────────────────────────────────────────────

  async getDocumentTypes(
    url: string,
    issuerCuit: string,
    ta: TokenAuthorization,
  ): Promise<WsfevDocumentType[]> {
    const bodyInner = authXml(issuerCuit, ta);
    const envelope = buildEnvelope('FEParamGetTiposDoc', bodyInner);
    const response = await soapPost(url, 'FEParamGetTiposDoc', envelope);
    checkAfipErrors(response);

    return parseRepeatedTag(response, 'ResultGet', 'DocTipo', (item) => ({
      Id: extractTagNum(item, 'Id'),
      Desc: extractTag(item, 'Desc') || '',
      FchDesde: formatAfipDate(extractTag(item, 'FchDesde')),
      FchHasta: formatAfipDate(extractTag(item, 'FchHasta')),
    }));
  }

  // ─── FEParamGetTiposIva ────────────────────────────────────────────────────

  async getAliquotTypes(
    url: string,
    issuerCuit: string,
    ta: TokenAuthorization,
  ): Promise<WsfevAliquotType[]> {
    const bodyInner = authXml(issuerCuit, ta);
    const envelope = buildEnvelope('FEParamGetTiposIva', bodyInner);
    const response = await soapPost(url, 'FEParamGetTiposIva', envelope);
    checkAfipErrors(response);

    return parseRepeatedTag(response, 'ResultGet', 'IvaTipo', (item) => ({
      Id: extractTagNum(item, 'Id'),
      Desc: extractTag(item, 'Desc') || '',
      FchDesde: formatAfipDate(extractTag(item, 'FchDesde')),
      FchHasta: formatAfipDate(extractTag(item, 'FchHasta')),
    }));
  }

  // ─── FEParamGetTiposConcepto ───────────────────────────────────────────────

  async getConceptTypes(
    url: string,
    issuerCuit: string,
    ta: TokenAuthorization,
  ): Promise<Array<{ Id: number; Desc: string }>> {
    const bodyInner = authXml(issuerCuit, ta);
    const envelope = buildEnvelope('FEParamGetTiposConcepto', bodyInner);
    const response = await soapPost(url, 'FEParamGetTiposConcepto', envelope);
    checkAfipErrors(response);

    return parseRepeatedTag(response, 'ResultGet', 'ConceptoTipo', (item) => ({
      Id: extractTagNum(item, 'Id'),
      Desc: extractTag(item, 'Desc') || '',
    }));
  }

  // ─── FEParamGetCondicionIvaReceptor ────────────────────────────────────────

  async getCondicionIvaReceptor(
    url: string,
    issuerCuit: string,
    ta: TokenAuthorization,
  ): Promise<WsfevCondicionIvaReceptor[]> {
    const bodyInner = authXml(issuerCuit, ta);
    const envelope = buildEnvelope('FEParamGetCondicionIvaReceptor', bodyInner);
    const response = await soapPost(url, 'FEParamGetCondicionIvaReceptor', envelope);
    checkAfipErrors(response);

    // Try both CondIvaReceptor and CondicionIvaReceptor tags (AFIP inconsistency)
    const results = parseRepeatedTag(response, 'ResultGet', 'CondIvaReceptor', (item) => ({
      Id: extractTagNum(item, 'Id'),
      Desc: extractTag(item, 'Desc') || '',
    }));

    if (results.length > 0) return results;

    return parseRepeatedTag(response, 'ResultGet', 'CondicionIvaReceptor', (item) => ({
      Id: extractTagNum(item, 'Id'),
      Desc: extractTag(item, 'Desc') || '',
    }));
  }
}
