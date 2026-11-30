import { Injectable } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { UserRole, hasAnyUserRole } from '@realfy/shared';

const CLS_TENANT_ID = 'tenantId';
const CLS_USER_ID = 'userId';
const CLS_USER_ROLES = 'userRoles';
const CLS_IP_ADDRESS = 'ipAddress';
const CLS_BYPASS_TENANT = 'bypassTenantFilter';
const CLS_PERSON_ID = 'personId';
const CLS_IS_PORTAL_REQUEST = 'isPortalRequest';
const CLS_SERVICE_AUDITS = 'serviceAudits';

@Injectable()
export class TenantContextService {
  constructor(private readonly cls: ClsService) {}

  getTenantId(): string | undefined {
    return this.cls.get(CLS_TENANT_ID);
  }

  setTenantId(tenantId: string): void {
    this.cls.set(CLS_TENANT_ID, tenantId);
  }

  getUserId(): string | undefined {
    return this.cls.get(CLS_USER_ID);
  }

  setUserId(userId: string): void {
    this.cls.set(CLS_USER_ID, userId);
  }

  /** Roles del usuario del pedido (vacío fuera de un pedido del personal). Los permisos son la unión. */
  getUserRoles(): readonly UserRole[] {
    return this.cls.get(CLS_USER_ROLES) ?? [];
  }

  setUserRoles(roles: readonly UserRole[]): void {
    this.cls.set(CLS_USER_ROLES, [...roles]);
  }

  /** Si alguno de los roles del usuario del pedido está entre los dados. */
  hasAnyRole(allowed: readonly UserRole[]): boolean {
    return hasAnyUserRole(this.getUserRoles(), allowed);
  }

  getIpAddress(): string | undefined {
    return this.cls.get(CLS_IP_ADDRESS);
  }

  setIpAddress(ip: string): void {
    this.cls.set(CLS_IP_ADDRESS, ip);
  }

  isTenantFilterBypassed(): boolean {
    return !!this.cls.get(CLS_BYPASS_TENANT);
  }

  setBypassTenantFilter(bypass: boolean): void {
    this.cls.set(CLS_BYPASS_TENANT, bypass);
  }

  getPersonId(): string | undefined {
    return this.cls.get(CLS_PERSON_ID);
  }

  setPersonId(personId: string): void {
    this.cls.set(CLS_PERSON_ID, personId);
  }

  getIsPortalRequest(): boolean {
    return !!this.cls.get(CLS_IS_PORTAL_REQUEST);
  }

  setIsPortalRequest(isPortal: boolean): void {
    this.cls.set(CLS_IS_PORTAL_REQUEST, isPortal);
  }

  /** Anota que un servicio dejó una fila de auditoría durante este pedido. */
  noteServiceAudit(): void {
    if (!this.cls.isActive()) return;
    this.cls.set(CLS_SERVICE_AUDITS, (this.cls.get(CLS_SERVICE_AUDITS) ?? 0) + 1);
  }

  /** Cuántas filas de auditoría dejaron los servicios durante este pedido. */
  getServiceAuditCount(): number {
    return this.cls.get(CLS_SERVICE_AUDITS) ?? 0;
  }
}
