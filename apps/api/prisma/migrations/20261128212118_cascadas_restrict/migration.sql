-- DropForeignKey
ALTER TABLE "property_operations" DROP CONSTRAINT "property_operations_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "property_listings" DROP CONSTRAINT "property_listings_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "property_media" DROP CONSTRAINT "property_media_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "price_history" DROP CONSTRAINT "price_history_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "person_bank_accounts" DROP CONSTRAINT "person_bank_accounts_personId_fkey";

-- DropForeignKey
ALTER TABLE "provider_profiles" DROP CONSTRAINT "provider_profiles_personId_fkey";

-- DropForeignKey
ALTER TABLE "person_role_assignments" DROP CONSTRAINT "person_role_assignments_personId_fkey";

-- DropForeignKey
ALTER TABLE "person_documents" DROP CONSTRAINT "person_documents_personId_fkey";

-- DropForeignKey
ALTER TABLE "pipeline_stages" DROP CONSTRAINT "pipeline_stages_pipelineId_fkey";

-- DropForeignKey
ALTER TABLE "leads" DROP CONSTRAINT "leads_personId_fkey";

-- DropForeignKey
ALTER TABLE "leads" DROP CONSTRAINT "leads_pipelineId_fkey";

-- DropForeignKey
ALTER TABLE "leads" DROP CONSTRAINT "leads_currentStageId_fkey";

-- DropForeignKey
ALTER TABLE "lead_interactions" DROP CONSTRAINT "lead_interactions_leadId_fkey";

-- DropForeignKey
ALTER TABLE "lead_visits" DROP CONSTRAINT "lead_visits_leadId_fkey";

-- DropForeignKey
ALTER TABLE "contracts" DROP CONSTRAINT "contracts_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "contract_persons" DROP CONSTRAINT "contract_persons_personId_fkey";

-- DropForeignKey
ALTER TABLE "contract_lessors" DROP CONSTRAINT "contract_lessors_personId_fkey";

-- DropForeignKey
ALTER TABLE "powers_of_attorney" DROP CONSTRAINT "powers_of_attorney_principalId_fkey";

-- DropForeignKey
ALTER TABLE "powers_of_attorney" DROP CONSTRAINT "powers_of_attorney_agentId_fkey";

-- DropForeignKey
ALTER TABLE "powers_of_attorney" DROP CONSTRAINT "powers_of_attorney_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "property_ownerships" DROP CONSTRAINT "property_ownerships_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "property_ownerships" DROP CONSTRAINT "property_ownerships_personId_fkey";

-- DropForeignKey
ALTER TABLE "liquidacion_line_items" DROP CONSTRAINT "liquidacion_line_items_liquidacionId_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_liquidacionId_fkey";

-- DropForeignKey
ALTER TABLE "services" DROP CONSTRAINT "services_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "service_payments" DROP CONSTRAINT "service_payments_serviceId_fkey";

-- DropForeignKey
ALTER TABLE "contract_charge_rules" DROP CONSTRAINT "contract_charge_rules_serviceId_fkey";

-- DropForeignKey
ALTER TABLE "service_bills" DROP CONSTRAINT "service_bills_serviceId_fkey";

-- DropForeignKey
ALTER TABLE "pending_charges" DROP CONSTRAINT "pending_charges_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "penalties" DROP CONSTRAINT "penalties_liquidacionId_fkey";

-- DropForeignKey
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_propertyId_fkey";

-- DropForeignKey
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_createdByUserId_fkey";

-- DropForeignKey
ALTER TABLE "ticket_comments" DROP CONSTRAINT "ticket_comments_userId_fkey";

-- DropForeignKey
ALTER TABLE "inquilino_credentials" DROP CONSTRAINT "inquilino_credentials_personId_fkey";

-- DropForeignKey
ALTER TABLE "portal_refresh_tokens" DROP CONSTRAINT "portal_refresh_tokens_personId_fkey";

-- DropForeignKey
ALTER TABLE "portal_invitations" DROP CONSTRAINT "portal_invitations_personId_fkey";

-- DropForeignKey
ALTER TABLE "arca_certificate_access_logs" DROP CONSTRAINT "arca_certificate_access_logs_certificateId_fkey";

-- DropForeignKey
ALTER TABLE "arca_puntos_de_venta" DROP CONSTRAINT "arca_puntos_de_venta_issuerId_fkey";

-- DropForeignKey
ALTER TABLE "tenant_scores" DROP CONSTRAINT "tenant_scores_personId_fkey";

-- DropForeignKey
ALTER TABLE "tenant_scores" DROP CONSTRAINT "tenant_scores_scoredByUserId_fkey";

-- DropForeignKey
ALTER TABLE "property_valuations" DROP CONSTRAINT "property_valuations_propertyId_fkey";

-- AddForeignKey
ALTER TABLE "property_operations" ADD CONSTRAINT "property_operations_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_listings" ADD CONSTRAINT "property_listings_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_bank_accounts" ADD CONSTRAINT "person_bank_accounts_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_profiles" ADD CONSTRAINT "provider_profiles_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_role_assignments" ADD CONSTRAINT "person_role_assignments_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_documents" ADD CONSTRAINT "person_documents_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_pipelineId_fkey" FOREIGN KEY ("pipelineId") REFERENCES "pipelines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_pipelineId_fkey" FOREIGN KEY ("pipelineId") REFERENCES "pipelines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_currentStageId_fkey" FOREIGN KEY ("currentStageId") REFERENCES "pipeline_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_interactions" ADD CONSTRAINT "lead_interactions_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_visits" ADD CONSTRAINT "lead_visits_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_persons" ADD CONSTRAINT "contract_persons_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_lessors" ADD CONSTRAINT "contract_lessors_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "powers_of_attorney" ADD CONSTRAINT "powers_of_attorney_principalId_fkey" FOREIGN KEY ("principalId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "powers_of_attorney" ADD CONSTRAINT "powers_of_attorney_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "powers_of_attorney" ADD CONSTRAINT "powers_of_attorney_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_ownerships" ADD CONSTRAINT "property_ownerships_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_ownerships" ADD CONSTRAINT "property_ownerships_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "liquidacion_line_items" ADD CONSTRAINT "liquidacion_line_items_liquidacionId_fkey" FOREIGN KEY ("liquidacionId") REFERENCES "liquidaciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_liquidacionId_fkey" FOREIGN KEY ("liquidacionId") REFERENCES "liquidaciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_charge_rules" ADD CONSTRAINT "contract_charge_rules_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_bills" ADD CONSTRAINT "service_bills_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_charges" ADD CONSTRAINT "pending_charges_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "penalties" ADD CONSTRAINT "penalties_liquidacionId_fkey" FOREIGN KEY ("liquidacionId") REFERENCES "liquidaciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_comments" ADD CONSTRAINT "ticket_comments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquilino_credentials" ADD CONSTRAINT "inquilino_credentials_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_refresh_tokens" ADD CONSTRAINT "portal_refresh_tokens_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_invitations" ADD CONSTRAINT "portal_invitations_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "arca_certificate_access_logs" ADD CONSTRAINT "arca_certificate_access_logs_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "arca_certificates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "arca_puntos_de_venta" ADD CONSTRAINT "arca_puntos_de_venta_issuerId_fkey" FOREIGN KEY ("issuerId") REFERENCES "arca_issuers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_scores" ADD CONSTRAINT "tenant_scores_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_scores" ADD CONSTRAINT "tenant_scores_scoredByUserId_fkey" FOREIGN KEY ("scoredByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_valuations" ADD CONSTRAINT "property_valuations_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

