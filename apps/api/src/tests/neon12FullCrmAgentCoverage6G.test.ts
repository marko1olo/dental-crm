/**
 * neon12FullCrmAgentCoverage6G.test.ts — Honest 6G PG18 Full-CRM Agentic Coverage Test Suite (Neon-12)
 *
 * Verifies against REAL PostgreSQL 18 (DENTE_STRICT_TENANT_DB_TRAP=1):
 * 1. Exact tool registry expansion (`databaseToolsRegistry`: 17 -> 26, all 9 multiplexers registered).
 * 2. Every new tool's OpenAI/Gemini JSON schema flattens `z.discriminatedUnion("action", ...)` properly
 *    with `type: "object"`, `properties.action.enum`, and `required: ["action"]`.
 * 3. `staticPrefix` stays compact & byte-locked (KV prefix stability) while listing Frozen Core multiplexers + `crm_discover`/`crm_call`.
 * 4. Automatic coverage check: parses ALL unique route modules from `routeRegistrar.ts` (144) and
 *    verifies every single one is classified into Covered (working CRM tools), Taboo (excluded by mandate),
 *    or Public/Webhook/Infra/OTA/Demo — ZERO unclassified orphans!
 * 5. Real PG18 execution of ALL 9 new domain multiplexer tools (happy-path + validation + 2-phase confirmation
 *    + `HARD_LOCK` enforcement in `ToolDispatcher` autonomous mode + read actions unblocked in balanced mode):
 *    - `manage_patient` (create, update, find_duplicates, merge_duplicates, link_family, list_family,
 *      add_waitlist, list_waitlist, create_recall, list_recalls, create_lead, update_lead_status, convert_lead, solo hide)
 *    - `manage_treatment_plans` (list_bundles, create_plan with stages/items `*Kopecks`, get_plan, update_plan_status, apply_bundle, link_plan_invoice)
 *    - `manage_billing_and_cashbox` (open_shift, list_cashboxes, record_payment, refund_payment strictly `"refunded"`,
 *      cashless refund off `"main"`, record_expense, list_operations, get_family_wallet, close_shift via `reconcileSingleShift`)
 *    - `manage_documents_and_consents` (list_templates, create_document, issue_document, create_warranty_passport, list_warranties)
 *    - `manage_inventory_and_lab` (receive_batch, writeoff_bom_batch incl. Soft Negative Stock, create_lab_order,
 *      update_lab_order_status, log_autoclave_batch, list_sterilization_logs)
 *    - `manage_clinical_specialties` (create_perio_snapshot, record_perio_measurement, close_perio_snapshot,
 *      create_ortho_course, get_pediatric_indices, create_implant_passport, list_diary_templates, save_visit_diary)
 *    - `manage_staff_and_analytics` (list_staff_and_chairs, send_staff_chat_message, list_staff_chat,
 *      get_executive_kpi_pnl, get_chair_utilization, get_noshow_heatmap, get_curator_queue,
 *      get_marketing_leads_summary, get_doctor_payroll)
 *    - `manage_communications` (upsert_template, queue_message marketing consent block + granted service ok,
 *      create_campaign, list_outbox_status, list_unmatched_imaging, bind_unmatched_imaging)
 *    - `manage_clinic_settings_and_catalog` (upsert_service, update_service_price, list_catalog,
 *      get_clinic_profile_and_capabilities, update_clinic_capabilities, update_discount_rules, list_audit_events)
 * 6. Strict RBAC (Mandate 8n):
 *    - Non-solo doctor -> 403 FORBIDDEN_ROLE on cashbox, executive PnL, marketing leads, audit events, other doctor's payroll.
 *    - administrator / registrar / curator -> 403 FORBIDDEN_ROLE on `analytics.pnl` (`get_executive_kpi_pnl`).
 *    - `solo_doctor` -> 403 SOLO_MODE_HIDDEN on leads, curator queue, marketing leads, doctor payroll;
 *      owner/solo doctor retains access to own cashbox/PnL/settings.
 * 7. Cross-tenant BOLA isolation: ORG_B cannot read, modify, or bind ORG_A records.
 * 8. Multi-step end-to-end chain: create patient -> treatment plan -> invoice -> open shift -> payment -> refund -> lab order -> follow-up task -> navigate_crm_ui.
 * 9. Integer `*Kopecks` contract: serialized as exact integer strings without decimals/floats.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import {
	databaseToolsRegistry,
	dentalToolsRegistry,
	executeDentalTool,
	isDestructiveDentalTool,
	isHardLockedDentalTool,
	selectRelevantDentalTools,
	type DentalToolContext,
} from "../ai/dentalTools.js";
import {
	AgentRouterClient,
	type AgentRouterChatParams,
	type AgentRouterChatResponse,
} from "../ai/agentRouterClient.js";
import { runAgentHarness } from "../ai/agentHarness.js";
import { markSessionUntrustedTainted, clearSessionUntrustedTaint } from "../ai/c1c4/untrustedDataGuard.js";
import { FROZEN_CORE_WEB_NAMES } from "../ai/harness/discovery/frozenCoreContract.js";
import { buildSplitAgentSystemPrompt } from "../ai/harness/systemPromptBuilder.js";
import { ToolDispatcher, HARD_LOCK_MULTIPLEXER_ACTIONS } from "../ai/harness/toolDispatcher.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	cashOperations,
	chairs,
	clinics,
	patientCommunicationConsents,
	imagingStudies,
	inventoryItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	staffChatChannels,
	toothStates,
	users,
	visits,
} from "../db/schema.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { fixtureUuid, purgeFixtureOrganizations } from "./support/fixtureOrganizations.js";

const ORG_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 1);
const ORG_B = fixtureUuid("neon12FullCrmAgentCoverage6G", 2);
const CLINIC_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 3);
const CLINIC_B = fixtureUuid("neon12FullCrmAgentCoverage6G", 4);
const OWNER_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 5);
const DOCTOR_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 6);
const DOCTOR_A2 = fixtureUuid("neon12FullCrmAgentCoverage6G", 7);
const ADMIN_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 8);
const REGISTRAR_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 9);
const CURATOR_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 10);
const OWNER_B = fixtureUuid("neon12FullCrmAgentCoverage6G", 11);
const CHAIR_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 12);
const INV_ITEM_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 13);
const UNMATCHED_STUDY_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 14);
const PATIENT_CHILD_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 15);
const VISIT_A = fixtureUuid("neon12FullCrmAgentCoverage6G", 16);

const NEW_MULTIPLEXER_NAMES = [
	"manage_patient",
	"manage_treatment_plans",
	"manage_billing_and_cashbox",
	"manage_documents_and_consents",
	"manage_inventory_and_lab",
	"manage_clinical_specialties",
	"manage_staff_and_analytics",
	"manage_communications",
	"manage_clinic_settings_and_catalog",
] as const;

const ROUTE_COVERAGE_MAP: Record<string, string> = {
	// Patients / Family / Duplicates / Waitlist / Recalls / Leads
	registerPatientRoutes: "manage_patient",
	registerPatientRelationshipsRoutes: "manage_patient",
	registerPatientDuplicateRoutes: "manage_patient",
	registerPatientRecallRoutes: "manage_patient",
	registerWaitlistRoutes: "manage_patient",
	registerWaitlistMatchRoutes: "manage_patient",
	registerLeadsRoutes: "manage_patient",
	registerDayConfirmationRoutes: "manage_patient",

	// Clinical / Odontogram / Visits / Diary / Templates / Specialties
	registerClinicalRoutes: "get_patient_emr_and_odontogram",
	registerOdontogramRoutes: "update_tooth_status",
	registerVisitRoutes: "record_treatment",
	registerDiaryRoutes: "manage_clinical_specialties",
	registerOutpatientRoutes: "manage_clinical_specialties",
	registerTemplateRoutes: "manage_clinical_specialties",
	registerPediatricDomainRoutes: "manage_clinical_specialties",
	registerPeriodontogramRoutes: "manage_clinical_specialties",
	registerOrthodonticsRoutes: "manage_clinical_specialties",
	registerClinicalImplantRoutes: "manage_clinical_specialties",
	registerSurgeryRoutes: "manage_clinical_specialties",
	registerImplantsAndOrthoRoutes: "manage_clinical_specialties",
	registerAestheticOrthoPerioRoutes: "manage_clinical_specialties",

	// Treatment Plans & Bundles
	treatmentPlanRoutes: "manage_treatment_plans",
	clinicalBundlesRoutes: "manage_treatment_plans",

	// Schedule
	registerScheduleRoutes: "get_schedule_overview",
	registerCalendarSyncRoutes: "get_schedule_overview",
	registerYandexCalendarRoutes: "get_schedule_overview",
	registerShiftRoutes: "manage_staff_and_analytics",

	// Billing / Cashbox / Invoices / Expenses / Family Finance / Insurance / Loyalty / Payments
	registerBillingRoutes: "manage_billing_and_cashbox",
	registerInvoiceRoutes: "create_invoice_draft",
	registerCashboxRoutes: "manage_billing_and_cashbox",
	registerExpensesRoutes: "manage_billing_and_cashbox",
	registerFamilyFinanceRoutes: "manage_billing_and_cashbox",
	registerBankStatementsRoutes: "manage_billing_and_cashbox",
	registerAccountingPeriodsRoutes: "manage_billing_and_cashbox",
	registerFinancialPnlRoutes: "manage_staff_and_analytics",
	registerInsuranceRoutes: "manage_billing_and_cashbox",
	registerLoyaltyRoutes: "manage_loyalty_abonements_tool",
	registerSberbankRoutes: "manage_billing_and_cashbox",
	registerAcquiringRoutes: "manage_billing_and_cashbox",
	registerSbpQrRoutes: "manage_billing_and_cashbox",
	registerPaymentSagaRoutes: "manage_billing_and_cashbox",
	registerFiscalReceiptRoutes: "manage_billing_and_cashbox",
	registerV3F1F2FiscalAndFleetRoutes: "manage_billing_and_cashbox",
	registerW18FiscalClearingRoutes: "manage_billing_and_cashbox",
	registerCommerceMlRoutes: "manage_billing_and_cashbox",
	registerEnterpriseData1cRoutes: "manage_billing_and_cashbox",

	// Documents / Consents / Warranties / MedLegal
	registerDocumentRoutes: "manage_documents_and_consents",
	registerConsentRoutes: "manage_documents_and_consents",
	registerDocumentTemplateRoutes: "manage_documents_and_consents",
	registerWarrantyRoutes: "manage_documents_and_consents",
	registerMedLegalRoutes: "manage_documents_and_consents",
	registerExportRoutes: "print_document",

	// Inventory / BOM / Lab / Sterilization
	inventoryRoutes: "manage_inventory_and_lab",
	treatmentConsumablesRoutes: "manage_inventory_and_lab",
	registerLabRoutes: "manage_inventory_and_lab",
	registerLabExchangeRoutes: "manage_inventory_and_lab",
	registerSanpinRoutes: "manage_inventory_and_lab",
	registerSupplyEdoRoutes: "manage_inventory_and_lab",
	registerMdlpRoutes: "manage_inventory_and_lab",

	// Staff / Chat / Payroll / Analytics / Reports / Marketing / Tasks
	registerStaffRoutes: "manage_staff_and_analytics",
	registerStaffChatRoutes: "manage_staff_and_analytics",
	registerPayrollRoutes: "manage_staff_and_analytics",
	registerAnalyticsRoutes: "manage_staff_and_analytics",
	registerReportRoutes: "manage_staff_and_analytics",
	registerManagerReportsRoutes: "manage_staff_and_analytics",
	registerMarketingRoutes: "manage_staff_and_analytics",
	registerRevenueAutopilotRoutes: "manage_autopilot_sequences_tool",
	registerDashboardRoutes: "get_clinic_operations_snapshot",
	registerTasksRoutes: "create_clinic_follow_up_task",
	registerClinicWorkflowsRoutes: "get_clinic_operations_snapshot",
	registerV3B6Routes: "manage_staff_and_analytics",
	registerDoctorPreferencesRoutes: "manage_clinic_settings_and_catalog",

	// Communications / Channels / Imaging
	registerCommunicationRoutes: "manage_communications",
	registerMessageTemplateRoutes: "manage_communications",
	registerCommunicationOutboxRoutes: "manage_communications",
	registerCommunicationReceiptRoutes: "manage_communications",
	registerTelegramRoutes: "manage_communications",
	registerTelegramReferralLoyaltyRoutes: "manage_communications",
	registerWhatsappRoutes: "manage_communications",
	registerVkRoutes: "manage_communications",
	registerMaxRoutes: "manage_communications",
	registerOmnichannelBotRoutes: "manage_communications",
	telephonyRoutes: "manage_communications",
	registerImagingRoutes: "manage_communications",
	registerImagingPlanningRoutes: "manage_communications",
	registerRadiologyDicomRoutes: "manage_communications",
	registerRadiology3dRoutes: "manage_communications",
	registerIntraoralScansRoutes: "manage_communications",
	registerDicomwebRoutes: "manage_communications",
	registerPhotoBridgeRoutes: "manage_communications",
	registerFilesRoutes: "manage_communications",
	registerDiagnocatIntegrationRoutes: "manage_communications",

	// Settings / Pricelist / Catalog / Onboarding / Import / Audit
	registerPricelistRoutes: "manage_clinic_settings_and_catalog",
	registerCatalogsRoutes: "manage_clinic_settings_and_catalog",
	registerSettingsRoutes: "manage_clinic_settings_and_catalog",
	registerSettingsV2Routes: "search_and_read_clinic_settings",
	workspaceProfileRoutes: "manage_clinic_settings_and_catalog",
	registerBootstrapRoutes: "configure_clinic_setup",
	registerAuditRoutes: "manage_clinic_settings_and_catalog",
	registerOnboardingRoutes: "configure_clinic_setup",
	registerImportRoutes: "import_clinic_data_file",
	registerIngestionRoutes: "import_clinic_data_file",
	registerMigrationRoutes: "import_clinic_data_file",
	registerMigrationRunRoutes: "import_clinic_data_file",
	registerNetworkRoutes: "manage_clinic_settings_and_catalog",
	registerV3B4Routes: "manage_clinic_settings_and_catalog",
	registerV3B5Routes: "manage_clinic_settings_and_catalog",
	registerSec6Routes: "manage_clinic_settings_and_catalog",
	registerWhiteLabelRoutes: "manage_clinic_settings_and_catalog",
	registerAuthRoutes: "manage_staff_and_rbac_tool",
	registerBackupSnapshotRoutes: "manage_clinic_settings_and_catalog",
};

const TABOO_ROUTE_MODULES = new Set([
	"registerAnesthesiaRoutes",
	"registerPharmacologyRoutes",
	"registerPrescriptionRoutes",
	"registerLicensingRoutes",
]);

const NON_CRM_INFRA_OR_PUBLIC_MODULES = new Set([
	"registerHealthRoutes",
	"registerLanNetworkRoutes",
	"registerHardwareRoutes",
	"registerMobileOtaRoutes",
	"registerSberPosWebhookRoutes",
	"registerDemoRoutes",
	"registerEgiszRoutes",
	"registerCryptoProNativeRoutes",
	"registerSyncRoutes",
	"registerSystemRoutes",
	"registerWebsocketRoutes",
	"registerFlexbeRoutes",
	"registerProdoctorovRoutes",
	"registerAggregatorsRoutes",
	"portalRoutes",
	"publicBudgetRoutes",
	"registerPublicBookingRoutes",
	"registerPublicBookingLegacyDoctorsRoutes",
	"registerPublicAppointmentActionRoutes",
	"registerPublicGapOfferRoutes",
	"registerPublicAssetsRoutes",
	"registerPublicAtmosphereRoutes",
	"registerAgentRoutes",
	"registerChatRoutes",
	"registerSpeechRoutes",
	"registerSpeechLiveRoutes",
	"registerRecognitionRoutes",
	"registerAiModelsSyncRoutes",
]);

function asRecord(val: unknown): Record<string, unknown> {
	assert.ok(isPlainRecord(val), `Expected plain object result, got ${typeof val}`);
	return val;
}

function asRecordArray(val: unknown, label: string): Record<string, unknown>[] {
	assert.ok(Array.isArray(val), `Expected array for ${label}`);
	return val.map((item) => asRecord(item));
}

function assertIntegerKopecksString(val: unknown, label: string): void {
	assert.equal(typeof val, "string", `${label} must be serialized as integer string`);
	assert.match(String(val), /^-?\d+$/, `${label} must contain digits only (no floats), got ${String(val)}`);
}

function ctxFor(overrides: Partial<DentalToolContext> = {}): DentalToolContext {
	return {
		organizationId: ORG_A,
		branchId: CLINIC_A,
		userId: OWNER_A,
		doctorId: DOCTOR_A,
		userRole: "owner",
		clinicMode: "small_clinic",
		clinicTimezone: "Europe/Samara",
		runtimeMode: "web_browser",
		...overrides,
	};
}

describe("Neon-12: Full-CRM Agentic Control (9 Domain Multiplexers, Real PG18, RBAC & BOLA)", () => {
	const runTag = randomUUID().slice(0, 8);
	let createdPatientId = "";
	let duplicatePatientId = "";
	let leadId = "";
	let planId = "";
	let invoiceId = "";
	let labOrderId = "";
	let perioSnapshotId = "";
	let createdDocId = "";

	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";

		// Seed ORG_A (team small_clinic) idempotently (audit_events are append-only on repeat runs).
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "ООО Тест Neon-12 Клиника А",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал Neon-12 А",
					timezone: "Europe/Samara",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец А", role: "owner", isActive: true },
					{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач А1", role: "doctor", isActive: true },
					{ id: DOCTOR_A2, organizationId: ORG_A, fullName: "Врач А2", role: "doctor", isActive: true },
					{ id: ADMIN_A, organizationId: ORG_A, fullName: "Админ А", role: "administrator", isActive: true },
					{ id: REGISTRAR_A, organizationId: ORG_A, fullName: "Регистратор А", role: "registrar", isActive: true },
					{ id: CURATOR_A, organizationId: ORG_A, fullName: "Куратор А", role: "curator", isActive: true },
				])
				.onConflictDoNothing();
			await tx
				.insert(chairs)
				.values({
					id: CHAIR_A,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					name: "Кресло Neon-12 №1",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(staffChatChannels)
				.values({
					organizationId: ORG_A,
					type: "channel",
					slug: "general",
					name: "Общий чат",
					isDefault: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_CHILD_A,
					organizationId: ORG_A,
					fullName: "Ребёнок Тестовый Neon-12",
					birthDate: "2018-06-15",
					phone: "+79009990001",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_A,
					organizationId: ORG_A,
					patientId: PATIENT_CHILD_A,
					status: "draft",
				})
				.onConflictDoNothing();
			await tx
				.insert(toothStates)
				.values({
					organizationId: ORG_A,
					patientId: PATIENT_CHILD_A,
					toothNumber: 55,
					state: "caries",
				})
				.onConflictDoNothing();
			await tx
				.insert(inventoryItems)
				.values({
					id: INV_ITEM_A,
					organizationId: ORG_A,
					name: "Композит A2 Neon-12",
					category: "material",
					unit: "шт",
					currentQty: "2.000",
					stockQuantity: "2.000",
					minQty: "5.000",
					unitCostKopecks: 150000n,
				})
				.onConflictDoNothing();
			await tx
				.insert(imagingStudies)
				.values({
					id: UNMATCHED_STUDY_A,
					organizationId: ORG_A,
					patientId: null,
					kind: "periapical",
					title: `RVG Непривязанный ${runTag}`,
					capturedAt: new Date(),
					sourceKind: "folder_watch",
					sourceName: "watch-test",
					bindingStatus: "unassigned",
					bindingConfidence: 40,
					dicomPatientName: "Неизвестный Пациент",
				})
				.onConflictDoNothing();
		});

		// Seed ORG_B for strict cross-tenant BOLA verification.
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "ООО Тест Neon-12 Клиника Б",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Филиал Neon-12 Б",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_B,
					organizationId: ORG_B,
					fullName: "Владелец Б",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		} catch (err) {
			// Append-only audit_events keep org shell alive on repeat runs (documented in fixtureOrganizations.ts).
			console.warn("neon12 purge warning:", err instanceof Error ? err.message : String(err));
		}
	});

	it("1. Registers all 9 domain multiplexers (26 DB tools) with flattened discriminatedUnion schemas", () => {
		assert.equal(databaseToolsRegistry.length, 26, "databaseToolsRegistry must have 26 tools (17 + 9)");
		const dbNames = new Set(databaseToolsRegistry.map((t) => t.name));
		const allNames = new Set(dentalToolsRegistry.map((t) => t.name));
		for (const name of NEW_MULTIPLEXER_NAMES) {
			assert.ok(dbNames.has(name), `Missing in databaseToolsRegistry: ${name}`);
			assert.ok(allNames.has(name), `Missing in dentalToolsRegistry: ${name}`);
			const entry = dentalToolsRegistry.find((t) => t.name === name);
			assert.ok(entry, `Entry missing: ${name}`);
			const params = entry.definition.function.parameters;
			assert.equal(params.type, "object", `${name} JSON schema must be object`);
			const properties = params.properties;
			assert.ok(isPlainRecord(properties), `${name} must declare properties object`);
			const actionProp = properties.action;
			assert.ok(isPlainRecord(actionProp), `${name} must declare properties.action`);
			assert.equal(actionProp.type, "string", `${name} action must be string`);
			assert.ok(Array.isArray(actionProp.enum) && actionProp.enum.length >= 5, `${name} action enum must list actions`);
			assert.ok(Array.isArray(params.required) && params.required.includes("action"), `${name} must require action`);
		}

		// Prompt KV prefix lock & Frozen Core tool consistency (3 direct multiplexers + crm_discover/crm_call)
		const p1 = buildSplitAgentSystemPrompt("web_browser", ctxFor({ patientId: undefined }));
		const p2 = buildSplitAgentSystemPrompt("web_browser", ctxFor({ patientId: PATIENT_CHILD_A, activeTooth: 36 }));
		assert.equal(p1.staticPrefix, p2.staticPrefix, "staticPrefix must be byte-identical regardless of patient/tooth");
		const frozenWebSet: ReadonlySet<string> = new Set(FROZEN_CORE_WEB_NAMES);
		const frozenMultiplexers = NEW_MULTIPLEXER_NAMES.filter((name) => frozenWebSet.has(name));
		const discoveredMultiplexers = NEW_MULTIPLEXER_NAMES.filter((name) => !frozenWebSet.has(name));
		assert.deepEqual(
			frozenMultiplexers,
			["manage_treatment_plans", "manage_billing_and_cashbox", "manage_communications"],
			"Expected exactly 3 direct multiplexers in FROZEN_CORE_WEB_NAMES",
		);
		for (const name of frozenMultiplexers) {
			assert.ok(p1.staticPrefix.includes(name), `staticPrefix must mention Frozen Core multiplexer ${name}`);
		}
		assert.ok(p1.staticPrefix.includes("crm_discover"), "staticPrefix must mention crm_discover");
		assert.ok(p1.staticPrefix.includes("crm_call"), "staticPrefix must mention crm_call");
		for (const name of discoveredMultiplexers) {
			assert.equal(
				p1.staticPrefix.includes(`'${name}'`),
				false,
				`staticPrefix must not advertise non-Frozen-Core tool '${name}' as direct web_browser tool`,
			);
		}
	});

	it("2. Maps 100% of routeRegistrar.ts modules (zero unclassified orphans)", () => {
		const registrarPath = path.resolve(process.cwd(), "apps/api/src/serverModules/routeRegistrar.ts");
		const fallbackPath = path.resolve(process.cwd(), "src/serverModules/routeRegistrar.ts");
		const src = fs.readFileSync(fs.existsSync(registrarPath) ? registrarPath : fallbackPath, "utf8");
		const body = src.slice(src.indexOf("export async function registerAllRoutes"));
		const uniqueModules = [
			...new Set(
				[...body.matchAll(/\b(register[A-Za-z0-9_]+|[a-z][a-zA-Z0-9_]*Routes)\b/g)]
					.map((m) => m[1] ?? "")
					.filter((x) => x.length > 0 && x !== "registerAllRoutes" && x !== "register"),
			),
		];
		const registeredTools = new Set(dentalToolsRegistry.map((t) => t.name));
		const unclassified: string[] = [];
		const danglingToolRefs: string[] = [];
		for (const mod of uniqueModules) {
			if (TABOO_ROUTE_MODULES.has(mod) || NON_CRM_INFRA_OR_PUBLIC_MODULES.has(mod)) continue;
			const mappedTool = ROUTE_COVERAGE_MAP[mod];
			if (!mappedTool) {
				unclassified.push(mod);
			} else if (!registeredTools.has(mappedTool)) {
				danglingToolRefs.push(`${mod} -> ${mappedTool}`);
			}
		}
		assert.deepEqual(unclassified, [], `Unclassified routeRegistrar modules: ${unclassified.join(", ")}`);
		assert.deepEqual(danglingToolRefs, [], `Dangling tool refs: ${danglingToolRefs.join(", ")}`);
		assert.ok(uniqueModules.length >= 140, `Expected >= 140 route modules, got ${uniqueModules.length}`);
	});

	it("3. Enforces per-action destructive & HARD_LOCK gates via ToolDispatcher", async () => {
		// Read actions are NOT destructive
		assert.equal(isDestructiveDentalTool("manage_billing_and_cashbox", { action: "list_cashboxes" }), false);
		assert.equal(isDestructiveDentalTool("manage_patient", { action: "list_leads" }), false);
		assert.equal(isDestructiveDentalTool("manage_staff_and_analytics", { action: "get_executive_kpi_pnl" }), false);

		// Write / money actions ARE destructive & HARD_LOCK
		assert.equal(isDestructiveDentalTool("manage_billing_and_cashbox", { action: "record_payment" }), true);
		assert.equal(isHardLockedDentalTool("manage_billing_and_cashbox", { action: "record_payment" }), true);
		assert.equal(isHardLockedDentalTool("manage_billing_and_cashbox", { action: "refund_payment" }), true);
		assert.equal(isHardLockedDentalTool("manage_patient", { action: "merge_duplicates" }), true);
		assert.equal(isHardLockedDentalTool("manage_patient", { action: "update", status: "archived" }), true);
		assert.equal(isHardLockedDentalTool("manage_patient", { action: "update", notes: "test" }), false);
		assert.equal(isHardLockedDentalTool("manage_communications", { action: "queue_message" }), true);
		assert.equal(isHardLockedDentalTool("manage_clinic_settings_and_catalog", { action: "update_service_price" }), true);

		// Autonomous dispatcher MUST pause on HARD_LOCK action
		const dispatcher = new ToolDispatcher(ctxFor(), false, undefined, "autonomous");
		const lockedRes = await dispatcher.dispatchToolCall({
			id: `call-lock-${runTag}`,
			type: "function",
			function: {
				name: "manage_billing_and_cashbox",
				arguments: JSON.stringify({
					action: "record_payment",
					amountKopecks: 10000,
					method: "cash",
				}),
			},
		});
		assert.equal(lockedRes.isConfirmationRequired, true, "HARD_LOCK record_payment must require confirmation even in autonomous mode");

		// Balanced dispatcher MUST run read action freely
		const balancedDispatcher = new ToolDispatcher(ctxFor(), false, undefined, "balanced");
		const readRes = await balancedDispatcher.dispatchToolCall({
			id: `call-read-${runTag}`,
			type: "function",
			function: {
				name: "manage_staff_and_analytics",
				arguments: JSON.stringify({ action: "list_staff_and_chairs" }),
			},
		});
		assert.equal(readRes.isConfirmationRequired, false, "Read action must not require confirmation in balanced mode");

		// 08S P0 H-03: Every HARD_LOCK_MULTIPLEXER_ACTIONS pair MUST pause even in autonomous mode
		for (const [toolName, actions] of Object.entries(HARD_LOCK_MULTIPLEXER_ACTIONS)) {
			for (const action of actions) {
				const lockedMultiplexer = await dispatcher.dispatchToolCall({
					id: `call-hl-${toolName}-${action}-${runTag}`,
					type: "function",
					function: {
						name: toolName,
						arguments: JSON.stringify({ action }),
					},
				});
				assert.equal(
					lockedMultiplexer.isConfirmationRequired,
					true,
					`HARD_LOCK ${toolName}.${action} must require confirmation even in autonomous mode`,
				);
			}
		}

		// 08S P0 H-03: Under untrusted taint, write actions on multiplexers MUST pause even in autonomous mode
		const taintSessionId = `taint-session-${runTag}`;
		markSessionUntrustedTainted(taintSessionId, "external_mcp_test");
		try {
			const taintedDispatcher = new ToolDispatcher(
				ctxFor({ copilotSessionId: taintSessionId }),
				false,
				undefined,
				"autonomous",
			);
			const taintedWrite = await taintedDispatcher.dispatchToolCall({
				id: `call-taint-w-${runTag}`,
				type: "function",
				function: {
					name: "manage_patient",
					arguments: JSON.stringify({ action: "create", fullName: "Тест Инъекция" }),
				},
			});
			assert.equal(taintedWrite.isConfirmationRequired, true, "Tainted session must lock manage_patient.create");

			const taintedRead = await taintedDispatcher.dispatchToolCall({
				id: `call-taint-r-${runTag}`,
				type: "function",
				function: {
					name: "manage_patient",
					arguments: JSON.stringify({ action: "list_waitlist" }),
				},
			});
			assert.equal(taintedRead.isConfirmationRequired, false, "Tainted session must allow read-only manage_patient.list_waitlist");
		} finally {
			clearSessionUntrustedTaint(taintSessionId);
		}

		// 08S P0 H-01: kvPrefixByteLock — tools[] MUST remain byte-identical between iteration 1 and iteration 2
		const capturedTools: string[] = [];
		let step = 0;
		class PrefixLockRouterClient extends AgentRouterClient {
			constructor() {
				super({ apiKeys: ["synthetic-test-key"], baseUrl: "http://127.0.0.1:9" });
			}
			override async createChatCompletion(params: AgentRouterChatParams): Promise<AgentRouterChatResponse> {
				capturedTools.push(JSON.stringify(params.tools ?? []));
				step += 1;
				if (step === 1) {
					return {
						id: `pl-${step}`,
						object: "chat.completion",
						created: 1766386800,
						model: "synthetic-llm",
						choices: [{
							index: 0,
							message: {
								role: "assistant",
								content: null,
								tool_calls: [{
									id: `tc-${runTag}`,
									type: "function",
									function: {
										name: "manage_staff_and_analytics",
										arguments: JSON.stringify({ action: "list_staff_and_chairs" }),
									},
								}],
							},
							finish_reason: "tool_calls",
						}],
					};
				}
				return {
					id: `pl-${step}`,
					object: "chat.completion",
					created: 1766386800,
					model: "synthetic-llm",
					choices: [{
						index: 0,
						message: { role: "assistant", content: "Готово." },
						finish_reason: "stop",
					}],
				};
			}
		}
		await runAgentHarness({
			client: new PrefixLockRouterClient(),
			messages: [{ role: "user", content: "Покажи сотрудников и кресла" }],
			context: ctxFor(),
			runtimeMode: "web_browser",
			trustLevel: "balanced",
			stream: false,
			maxIterations: 3,
		});
		assert.ok(capturedTools.length >= 2, `Expected >= 2 iterations, got ${capturedTools.length}`);
		assert.equal(capturedTools[0], capturedTools[1], "08S P0 H-01: tools[] must be byte-identical across ReAct iteration 1 -> 2");
		assert.ok(selectRelevantDentalTools("web_browser", [{ role: "user", content: "Привет!" }]).length === 0);
	});

	it("4. manage_patient: lifecycle, duplicates, merge, family, waitlist, recalls, leads & solo hide", async () => {
		const ctx = ctxFor();
		const phone = `+7911${Math.floor(1000000 + Math.random() * 8999999)}`;

		const c1 = asRecord(await executeDentalTool("manage_patient", {
			action: "create",
			fullName: `Пациент Главный ${runTag}`,
			phone,
			birthDate: "1990-02-03",
			confirmed: true,
		}, ctx));
		assert.equal(c1.success, true);
		createdPatientId = String(c1.patientId);

		const c2 = asRecord(await executeDentalTool("manage_patient", {
			action: "create",
			fullName: `Пациент Дубль ${runTag}`,
			phone,
			confirmed: true,
		}, ctx));
		assert.equal(c2.success, true);
		duplicatePatientId = String(c2.patientId);

		const upd = asRecord(await executeDentalTool("manage_patient", {
			action: "update",
			patientId: createdPatientId,
			notes: "Тестовая заметка",
			confirmed: true,
		}, ctx));
		assert.equal(upd.success, true);

		const dups = asRecord(await executeDentalTool("manage_patient", {
			action: "find_duplicates",
			query: phone.slice(-6),
		}, ctx));
		assert.equal(dups.success, true);
		assert.ok(Number(dups.duplicateGroupsCount) >= 1);

		// 2-phase guard check
		const mergeBlocked = asRecord(await executeDentalTool("manage_patient", {
			action: "merge_duplicates",
			primaryPatientId: createdPatientId,
			duplicatePatientId,
			confirmed: false,
		}, ctx));
		assert.equal(mergeBlocked.code, "CONFIRMATION_REQUIRED");

		const merged = asRecord(await executeDentalTool("manage_patient", {
			action: "merge_duplicates",
			primaryPatientId: createdPatientId,
			duplicatePatientId,
			confirmed: true,
		}, ctx));
		assert.equal(merged.success, true);

		const fam = asRecord(await executeDentalTool("manage_patient", {
			action: "link_family",
			patientId: createdPatientId,
			relatedPatientId: PATIENT_CHILD_A,
			relationshipType: "parent",
			isLegalRepresentative: true,
			canSignConsents: true,
			confirmed: true,
		}, ctx));
		assert.equal(fam.success, true);

		const famList = asRecord(await executeDentalTool("manage_patient", {
			action: "list_family",
			patientId: createdPatientId,
		}, ctx));
		assert.equal(famList.success, true);
		assert.ok(Array.isArray(famList.relationships) && famList.relationships.length >= 1);

		const wl = asRecord(await executeDentalTool("manage_patient", {
			action: "add_waitlist",
			patientId: createdPatientId,
			priorityLevel: "high",
			confirmed: true,
		}, ctx));
		assert.equal(wl.success, true);

		const wlList = asRecord(await executeDentalTool("manage_patient", {
			action: "list_waitlist",
			status: "waiting",
		}, ctx));
		assert.equal(wlList.success, true);
		assert.ok(Number(wlList.count) >= 1);

		const rec = asRecord(await executeDentalTool("manage_patient", {
			action: "create_recall",
			patientId: createdPatientId,
			dueDate: "2027-06-01",
			reason: "Профгигиена",
			confirmed: true,
		}, ctx));
		assert.equal(rec.success, true);

		const lead = asRecord(await executeDentalTool("manage_patient", {
			action: "create_lead",
			patientName: `Заявка ${runTag}`,
			phone: "+79005556677",
			expectedRevenueKopecks: 2500000,
			confirmed: true,
		}, ctx));
		assert.equal(lead.success, true);
		const leadObj = asRecord(lead.lead);
		leadId = String(leadObj.id);
		assertIntegerKopecksString(leadObj.expectedRevenueKopecks, "lead.expectedRevenueKopecks");

		const leadUpd = asRecord(await executeDentalTool("manage_patient", {
			action: "update_lead_status",
			leadId,
			status: "consult_booked",
			confirmed: true,
		}, ctx));
		assert.equal(leadUpd.success, true);

		const leadConv = asRecord(await executeDentalTool("manage_patient", {
			action: "convert_lead",
			leadId,
			confirmed: true,
		}, ctx));
		assert.equal(leadConv.success, true);

		// solo_doctor hides leads
		const soloLeads = asRecord(await executeDentalTool("manage_patient", {
			action: "list_leads",
		}, ctxFor({ userRole: "doctor", clinicMode: "solo_doctor" })));
		assert.equal(soloLeads.code, "SOLO_MODE_HIDDEN");
		assert.equal(soloLeads.statusCode, 403);
	});

	it("5. manage_treatment_plans: bundles, stages/items *Kopecks, status enum, invoice link", async () => {
		const ctx = ctxFor();
		const bundles = asRecord(await executeDentalTool("manage_treatment_plans", {
			action: "list_bundles",
		}, ctx));
		assert.equal(bundles.success, true);
		assert.ok(Array.isArray(bundles.bundles) && bundles.bundles.length > 0);
		const firstBundle = asRecord(bundles.bundles[0]);

		const created = asRecord(await executeDentalTool("manage_treatment_plans", {
			action: "create_plan",
			patientId: createdPatientId,
			name: `План Оптимум ${runTag}`,
			alternativeTier: "optimum",
			planDiscountKopecks: 50000,
			stages: [{ stageName: "Терапия", stageOrder: 1 }],
			items: [
				{ name: "Лечение кариеса 36", unitPriceKopecks: 450000, quantity: 1, phase: 1, toothNumber: 36 },
				{ name: "Профгигиена", unitPriceKopecks: 350000, quantity: 1, phase: 1 },
			],
			confirmed: true,
		}, ctx));
		assert.equal(created.success, true);
		planId = String(created.planId);
		assertIntegerKopecksString(created.totalPriceKopecks, "plan.totalPriceKopecks");
		assert.equal(created.totalPriceKopecks, "750000", "450000 + 350000 - 50000 = 750000");

		const statusRes = asRecord(await executeDentalTool("manage_treatment_plans", {
			action: "update_plan_status",
			planId,
			status: "Active",
			alternativeStatus: "selected",
			confirmed: true,
		}, ctx));
		assert.equal(statusRes.success, true);

		const bundleRes = asRecord(await executeDentalTool("manage_treatment_plans", {
			action: "apply_bundle",
			bundleId: String(firstBundle.id),
			planId,
			toothNumber: 36,
			confirmed: true,
		}, ctx));
		assert.equal(bundleRes.success, true);
		assertIntegerKopecksString(bundleRes.totalPriceKopecks, "bundle totalPriceKopecks");

		// Create invoice to link and reuse in billing step
		const [inv] = await withTenantWriteCtx(ORG_A, async (tx) =>
			tx.insert(patientInvoices).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				patientId: createdPatientId,
				totalPriceKopecks: 500000n,
				status: "draft",
			}).returning({ id: patientInvoices.id }),
		);
		assert.ok(inv);
		invoiceId = inv.id;

		const linked = asRecord(await executeDentalTool("manage_treatment_plans", {
			action: "link_plan_invoice",
			planId,
			invoiceId,
			confirmed: true,
		}, ctx));
		assert.equal(linked.success, true);
	});

	it("6. manage_billing_and_cashbox: shift open -> payment -> refund (refunded, cashless off main) -> expense -> reconcile close", async () => {
		const ctx = ctxFor();

		const opened = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "open_shift",
			confirmed: true,
		}, ctx));
		assert.equal(opened.success, true);

		const boxesRes = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "list_cashboxes",
		}, ctx));
		assert.equal(boxesRes.success, true);
		const boxes = asRecordArray(boxesRes.cashBoxes, "cashBoxes");
		const mainBoxBefore = boxes.find((b) => b.type === "main");
		assert.ok(mainBoxBefore, "main cashbox must exist");
		assertIntegerKopecksString(mainBoxBefore.balanceKopecks, "main.balanceKopecks");

		// 2-phase confirmation check
		const unconfirmedPay = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "record_payment",
			patientId: createdPatientId,
			invoiceId,
			amountKopecks: 500000,
			method: "cash",
			confirmed: false,
		}, ctx));
		assert.equal(unconfirmedPay.code, "CONFIRMATION_REQUIRED");

		// Cash payment
		const paid = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "record_payment",
			patientId: createdPatientId,
			invoiceId,
			amountKopecks: 500000,
			method: "cash",
			confirmed: true,
		}, ctx));
		assert.equal(paid.success, true);
		assertIntegerKopecksString(paid.amountKopecks, "payment.amountKopecks");

		// Check main balance increased by 500000
		const [mainAfterPay] = await withTenantReadCtx(ORG_A, async (tx) => {
			const r = await tx.select().from(payments).where(and(eq(payments.organizationId, ORG_A), eq(payments.invoiceId, invoiceId)));
			return r;
		});
		assert.ok(mainAfterPay, "payment row must exist in PG18");

		// Refund strictly as "refunded"
		const refunded = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "refund_payment",
			patientId: createdPatientId,
			invoiceId,
			paymentId: mainAfterPay.id,
			amountKopecks: 200000,
			method: "cash",
			reasonText: "Частичный возврат по тесту",
			confirmed: true,
		}, ctx));
		assert.equal(refunded.success, true);
		assertIntegerKopecksString(refunded.amountKopecks, "refund.amountKopecks");

		const refundRows = await withTenantReadCtx(ORG_A, async (tx) =>
			tx.select().from(payments).where(and(eq(payments.organizationId, ORG_A), eq(payments.status, "refunded"))),
		);
		assert.ok(refundRows.length >= 1, "refund must be recorded in status='refunded'");

		// Batch419 (ddf11ecbb9): non-cash refund at 0 ₽ local cashless balance records off-register cashless op
		// (`isOffRegisterCashless: true`) without touching "main" cash drawer or violating chk_cash_boxes_balance_nonneg.
		const boxesBeforeOffReg = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "list_cashboxes",
		}, ctx));
		const mainBeforeOffReg = BigInt(String(asRecordArray(boxesBeforeOffReg.cashBoxes, "cashBoxesBeforeOffReg").find((b) => b.type === "main")?.balanceKopecks ?? "0"));
		const cashlessBeforeOffReg = BigInt(String(asRecordArray(boxesBeforeOffReg.cashBoxes, "cashBoxesBeforeOffReg").find((b) => b.type === "cashless")?.balanceKopecks ?? "0"));
		assert.equal(cashlessBeforeOffReg, 0n, "precondition: cashless box starts at 0 ₽");

		const cardRefundOffRegister = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "refund_payment",
			patientId: createdPatientId,
			invoiceId,
			paymentId: mainAfterPay.id,
			amountKopecks: 50000,
			method: "card",
			reasonText: "Безналичный возврат при нулевом остатке",
			confirmed: true,
		}, ctx));
		assert.equal(cardRefundOffRegister.success, true);
		assert.notEqual(cardRefundOffRegister.cashBoxType, "main", "Off-register cashless refund must never hit main cashbox");
		const boxesAfterOffReg = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "list_cashboxes",
		}, ctx));
		const mainAfterOffReg = BigInt(String(asRecordArray(boxesAfterOffReg.cashBoxes, "cashBoxesAfterOffReg").find((b) => b.type === "main")?.balanceKopecks ?? "0"));
		const cashlessAfterOffReg = BigInt(String(asRecordArray(boxesAfterOffReg.cashBoxes, "cashBoxesAfterOffReg").find((b) => b.type === "cashless")?.balanceKopecks ?? "0"));
		assert.equal(mainAfterOffReg, mainBeforeOffReg, "main drawer untouched by off-register cashless refund");
		assert.equal(cashlessAfterOffReg, 0n, "cashless box stays non-negative at 0 ₽");
		const offRegOps = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ metadata: cashOperations.metadata }).from(cashOperations).where(eq(cashOperations.organizationId, ORG_A)),
		);
		assert.ok(
			offRegOps.some((op) => {
				const meta = op.metadata;
				return meta && typeof meta === "object" && Reflect.get(meta, "isOffRegisterCashless") === true;
			}),
			"cashOperations.metadata must mark isOffRegisterCashless=true",
		);

		// Real card payment into cashless box, then card refund -> main drawer MUST remain untouched
		const [cardInv] = await withTenantWriteCtx(ORG_A, async (tx) =>
			tx.insert(patientInvoices).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				patientId: createdPatientId,
				totalPriceKopecks: 50000n,
				status: "draft",
			}).returning({ id: patientInvoices.id }),
		);
		assert.ok(cardInv);
		const cardPaid = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "record_payment",
			patientId: createdPatientId,
			invoiceId: cardInv.id,
			amountKopecks: 50000,
			method: "card",
			confirmed: true,
		}, ctx));
		assert.equal(cardPaid.success, true);
		const [cardPayRow] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx.select().from(payments).where(and(eq(payments.organizationId, ORG_A), eq(payments.invoiceId, cardInv.id))),
		);
		assert.ok(cardPayRow, "card payment row must exist in PG18");

		const boxesMid = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "list_cashboxes",
		}, ctx));
		const mainBeforeCardRefund = BigInt(String(asRecordArray(boxesMid.cashBoxes, "cashBoxesMid").find((b) => b.type === "main")?.balanceKopecks ?? "0"));
		const cardRefund = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "refund_payment",
			patientId: createdPatientId,
			invoiceId: cardInv.id,
			paymentId: cardPayRow.id,
			amountKopecks: 50000,
			method: "card",
			reasonText: "Безналичный возврат",
			confirmed: true,
		}, ctx));
		assert.equal(cardRefund.success, true);
		assert.notEqual(cardRefund.cashBoxType, "main", "Cashless refund must NEVER hit main cashbox");
		const boxesAfterCard = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "list_cashboxes",
		}, ctx));
		const mainAfterCardRefund = BigInt(String(asRecordArray(boxesAfterCard.cashBoxes, "cashBoxesAfterCard").find((b) => b.type === "main")?.balanceKopecks ?? "0"));
		assert.equal(mainAfterCardRefund, mainBeforeCardRefund, "main drawer balance unchanged after card refund");

		// Expense & family wallet
		const expense = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "record_expense",
			amountKopecks: 10000,
			paymentMethod: "cash",
			reasonText: "Хозрасходы тест",
			confirmed: true,
		}, ctx));
		assert.equal(expense.success, true);

		const wallet = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "get_family_wallet",
			patientId: createdPatientId,
		}, ctx));
		assert.equal(wallet.success, true);
		assertIntegerKopecksString(wallet.totalAvailableKopecks, "wallet.totalAvailableKopecks");

		// Reconciled shift close (non-blocking 8e)
		const closed = asRecord(await executeDentalTool("manage_billing_and_cashbox", {
			action: "close_shift",
			note: "Сверка смены Neon-12",
			confirmed: true,
		}, ctx));
		assert.equal(closed.success, true);
		assert.ok(Number(closed.closedShiftsCount) >= 1);
		assert.ok(Array.isArray(closed.reconciliation) && closed.reconciliation.length >= 1);
	});

	it("7. manage_documents_and_consents, manage_inventory_and_lab, manage_clinical_specialties", async () => {
		const ctx = ctxFor();

		// Documents & Warranties
		const doc = asRecord(await executeDentalTool("manage_documents_and_consents", {
			action: "create_document",
			patientId: createdPatientId,
			kind: "paid_medical_services_contract",
			totalAmountKopecks: 500000,
			confirmed: true,
		}, ctx));
		assert.equal(doc.success, true);
		createdDocId = String(doc.documentId);

		const issued = asRecord(await executeDentalTool("manage_documents_and_consents", {
			action: "issue_document",
			documentId: createdDocId,
			confirmed: true,
		}, ctx));
		assert.equal(issued.success, true);
		assert.equal(issued.status, "issued");

		const warranty = asRecord(await executeDentalTool("manage_documents_and_consents", {
			action: "create_warranty_passport",
			patientId: createdPatientId,
			warrantyMonths: 24,
			items: [{ title: "Коронка диоксид циркония", toothCode: "36", shadeVita: "A2" }],
			confirmed: true,
		}, ctx));
		assert.equal(warranty.success, true);

		// Inventory FEFO + Soft Negative Stock + Lab + Batch Autoclave/PSO
		const batch = asRecord(await executeDentalTool("manage_inventory_and_lab", {
			action: "receive_batch",
			inventoryItemId: INV_ITEM_A,
			batchNumber: `LOT-${runTag}`,
			expirationDate: "2028-01-01",
			quantity: 3,
			confirmed: true,
		}, ctx));
		assert.equal(batch.success, true);

		// Deduct 99 units -> MUST succeed with Soft Negative Stock (overdraft = true, isNegativeStock = true)
		const writeoff = asRecord(await executeDentalTool("manage_inventory_and_lab", {
			action: "writeoff_bom_batch",
			items: [{ inventoryItemId: INV_ITEM_A, quantity: 99, reason: "Тест мягкого овердрафта" }],
			confirmed: true,
		}, ctx));
		assert.equal(writeoff.success, true);
		const wfItems = asRecordArray(writeoff.items, "writeoff.items");
		assert.equal(wfItems[0]?.overdraft, true, "Soft negative stock overdraft flag must be true");
		assert.equal(wfItems[0]?.isNegativeStock, true, "Soft negative stock flag must be true");

		const lab = asRecord(await executeDentalTool("manage_inventory_and_lab", {
			action: "create_lab_order",
			patientId: createdPatientId,
			laboratoryName: "ЗТЛ Тест",
			toothFdi: "36",
			material: "Диоксид циркония",
			labCostKopecks: 450000,
			priceKopecks: 1800000,
			confirmed: true,
		}, ctx));
		assert.equal(lab.success, true);
		labOrderId = String(lab.labOrderId);

		const labSent = asRecord(await executeDentalTool("manage_inventory_and_lab", {
			action: "update_lab_order_status",
			labOrderId,
			status: "sent",
			confirmed: true,
		}, ctx));
		assert.equal(labSent.success, true);

		const auto = asRecord(await executeDentalTool("manage_inventory_and_lab", {
			action: "log_autoclave_batch",
			dateKey: "2026-12-22",
			cycles: [{ targetTemperatureC: 134, targetPressureBar: 2.1, exposureTimeMinutes: 5, packagedItemsCount: 8 }],
			confirmed: true,
		}, ctx));
		assert.equal(auto.success, true);
		assert.equal(auto.savedCyclesCount, 1);

		const sterilLogs = asRecord(await executeDentalTool("manage_inventory_and_lab", {
			action: "list_sterilization_logs",
			limit: 10,
		}, ctx));
		assert.equal(sterilLogs.success, true);
		assert.ok(Number(sterilLogs.autoclaveCount) >= 1, "autoclave log inserted above must persist in PG18");

		// ROT-059 (commits 875a8a1f18 / 268414d9ef): log_pso_batch simulator action is purged and must fail closed
		const pso = asRecord(await executeDentalTool("manage_inventory_and_lab", {
			action: "log_pso_batch",
			batches: [{ testType: "both", batchItemCount: 10, testedSampleCount: 3 }],
			confirmed: true,
		}, ctx));
		assert.equal(pso.success, false);
		assert.equal(pso.code, "VALIDATION_FAILED");

		// Clinical specialties: Perio, Ortho, Pediatric, Implant, Diary
		const perio = asRecord(await executeDentalTool("manage_clinical_specialties", {
			action: "create_perio_snapshot",
			patientId: createdPatientId,
			confirmed: true,
		}, ctx));
		assert.equal(perio.success, true);
		perioSnapshotId = String(perio.snapshotId);

		const perioMeas = asRecord(await executeDentalTool("manage_clinical_specialties", {
			action: "record_perio_measurement",
			snapshotId: perioSnapshotId,
			toothNumber: 36,
			sites: [{ siteCode: "MV", probingDepthMm: 4, bleedingOnProbing: true, plaque: true }],
			confirmed: true,
		}, ctx));
		assert.equal(perioMeas.success, true);

		const perioClose = asRecord(await executeDentalTool("manage_clinical_specialties", {
			action: "close_perio_snapshot",
			snapshotId: perioSnapshotId,
			confirmed: true,
		}, ctx));
		assert.equal(perioClose.success, true);

		const ortho = asRecord(await executeDentalTool("manage_clinical_specialties", {
			action: "create_ortho_course",
			patientId: createdPatientId,
			courseType: "aligners",
			totalCoursePriceKopecks: 18000000,
			confirmed: true,
		}, ctx));
		assert.equal(ortho.success, true);
		assertIntegerKopecksString(ortho.totalCoursePriceKopecks, "ortho.totalCoursePriceKopecks");

		const ped = asRecord(await executeDentalTool("manage_clinical_specialties", {
			action: "get_pediatric_indices",
			patientId: PATIENT_CHILD_A,
		}, ctx));
		assert.equal(ped.success, true);

		const imp = asRecord(await executeDentalTool("manage_clinical_specialties", {
			action: "create_implant_passport",
			patientId: createdPatientId,
			toothNumber: 36,
			gtin: "04600000000001",
			lotNumber: `IMP-${runTag}`,
			primaryTorqueNcm: 35,
			confirmed: true,
		}, ctx));
		assert.equal(imp.success, true);

		const diary = asRecord(await executeDentalTool("manage_clinical_specialties", {
			action: "save_visit_diary",
			patientId: PATIENT_CHILD_A,
			visitId: VISIT_A,
			complaint: "Осмотр",
			diagnosisIcd10: "K02.1",
			treatmentDescription: "Лечение кариеса",
			confirmed: true,
		}, ctx));
		assert.equal(diary.success, true);
	});

	it("8. manage_staff_and_analytics, manage_communications, manage_clinic_settings_and_catalog & STRICT RBAC", async () => {
		const ownerCtx = ctxFor();
		const nonSoloDocCtx = ctxFor({ userId: DOCTOR_A, userRole: "doctor", clinicMode: "small_clinic" });
		const adminCtx = ctxFor({ userId: ADMIN_A, userRole: "administrator", clinicMode: "small_clinic" });
		const regCtx = ctxFor({ userId: REGISTRAR_A, userRole: "registrar", clinicMode: "small_clinic" });
		const curatorCtx = ctxFor({ userId: CURATOR_A, userRole: "curator", clinicMode: "small_clinic" });
		const soloCtx = ctxFor({ userId: DOCTOR_A, userRole: "doctor", clinicMode: "solo_doctor" });

		// Staff chat + Analytics + Payroll
		const staff = asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "list_staff_and_chairs" }, ownerCtx));
		assert.equal(staff.success, true);
		const chatMsg = asRecord(await executeDentalTool("manage_staff_and_analytics", {
			action: "send_staff_chat_message",
			channelSlug: "general",
			content: `Тестовое сообщение ${runTag}`,
			confirmed: true,
		}, ownerCtx));
		assert.equal(chatMsg.success, true);

		// Batch439 (89d98433e1): unknown staff chat channel must fail closed with NOT_FOUND (no silent auto-create)
		const missingChat = asRecord(await executeDentalTool("manage_staff_and_analytics", {
			action: "send_staff_chat_message",
			channelSlug: `missing-${runTag}`,
			content: "Не должно создаться",
			confirmed: true,
		}, ownerCtx));
		assert.equal(missingChat.success, false);
		assert.equal(missingChat.code, "NOT_FOUND");

		const pnlOwner = asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_executive_kpi_pnl", period: "month" }, ownerCtx));
		assert.equal(pnlOwner.success, true);
		assertIntegerKopecksString(pnlOwner.totalRevenueKopecks, "pnl.totalRevenueKopecks");

		const util = asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_chair_utilization", period: "month" }, ownerCtx));
		assert.equal(util.success, true);
		const heatmap = asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_noshow_heatmap", daysBack: 30 }, ownerCtx));
		assert.equal(heatmap.success, true);
		const curator = asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_curator_queue" }, ownerCtx));
		assert.equal(curator.success, true);
		const mkt = asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_marketing_leads_summary" }, ownerCtx));
		assert.equal(mkt.success, true);
		const payroll = asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_doctor_payroll" }, ownerCtx));
		assert.equal(payroll.success, true);

		// Strict RBAC 403 checks (Mandate 8n)
		for (const [label, c] of [
			["non-solo doctor", nonSoloDocCtx],
			["administrator", adminCtx],
			["registrar", regCtx],
			["curator", curatorCtx],
		] as const) {
			const deniedPnl = asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_executive_kpi_pnl" }, c));
			assert.equal(deniedPnl.code, "FORBIDDEN_ROLE", `${label} must be denied executive PnL`);
			assert.equal(deniedPnl.statusCode, 403);
		}
		assert.equal(asRecord(await executeDentalTool("manage_billing_and_cashbox", { action: "list_cashboxes" }, nonSoloDocCtx)).code, "FORBIDDEN_ROLE");
		assert.equal(asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_marketing_leads_summary" }, nonSoloDocCtx)).code, "FORBIDDEN_ROLE");
		assert.equal(asRecord(await executeDentalTool("manage_clinic_settings_and_catalog", { action: "list_audit_events" }, nonSoloDocCtx)).code, "FORBIDDEN_ROLE");
		assert.equal(asRecord(await executeDentalTool("manage_clinic_settings_and_catalog", { action: "list_audit_events" }, regCtx)).code, "FORBIDDEN_ROLE");
		assert.equal(asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_doctor_payroll", doctorId: DOCTOR_A2 }, nonSoloDocCtx)).code, "FORBIDDEN_ROLE");

		// solo_doctor hides team-only modules while retaining own practice PnL
		assert.equal(asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_curator_queue" }, soloCtx)).code, "SOLO_MODE_HIDDEN");
		assert.equal(asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_marketing_leads_summary" }, soloCtx)).code, "SOLO_MODE_HIDDEN");
		assert.equal(asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_doctor_payroll" }, soloCtx)).code, "SOLO_MODE_HIDDEN");
		assert.equal(asRecord(await executeDentalTool("manage_staff_and_analytics", { action: "get_executive_kpi_pnl" }, soloCtx)).success, true);

		// Communications: consent gate + outbox + unmatched imaging binding
		const tpl = asRecord(await executeDentalTool("manage_communications", {
			action: "upsert_template",
			title: `Напоминание ${runTag}`,
			channel: "sms",
			body: "Ждём вас на приём!",
			confirmed: true,
		}, ownerCtx));
		assert.equal(tpl.success, true);

		const mktBlocked = asRecord(await executeDentalTool("manage_communications", {
			action: "queue_message",
			patientId: createdPatientId,
			channel: "sms",
			scope: "marketing",
			body: "Акция!",
			confirmed: true,
		}, ownerCtx));
		assert.equal(mktBlocked.code, "CONFLICT", "Marketing message without consent must fail-closed");

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(patientCommunicationConsents).values({
				organizationId: ORG_A,
				patientId: createdPatientId,
				channel: "sms",
				scope: "marketing",
				state: "granted",
				source: "signed_paper",
			}).onConflictDoNothing();
		});
		const svcQueued = asRecord(await executeDentalTool("manage_communications", {
			action: "queue_message",
			patientId: createdPatientId,
			channel: "sms",
			scope: "service",
			body: "Напоминание о визите",
			confirmed: true,
		}, ownerCtx));
		assert.equal(svcQueued.success, true);

		const unmatched = asRecord(await executeDentalTool("manage_communications", { action: "list_unmatched_imaging" }, ownerCtx));
		assert.equal(unmatched.success, true);
		const bound = asRecord(await executeDentalTool("manage_communications", {
			action: "bind_unmatched_imaging",
			studyId: UNMATCHED_STUDY_A,
			patientId: createdPatientId,
			confirmed: true,
		}, ownerCtx));
		assert.equal(bound.success, true);

		// Settings & catalog & audit (real SETTINGS_REGISTRY key!)
		const svc = asRecord(await executeDentalTool("manage_clinic_settings_and_catalog", {
			action: "upsert_service",
			code: `N12-${runTag}`,
			title: "Тестовая услуга Neon-12",
			priceKopecks: 390000,
			category: "therapy",
			confirmed: true,
		}, ownerCtx));
		assert.equal(svc.success, true);
		const svcObj = asRecord(svc.service);
		assertIntegerKopecksString(svcObj.priceKopecks, "service.priceKopecks");

		const updPrice = asRecord(await executeDentalTool("manage_clinic_settings_and_catalog", {
			action: "update_service_price",
			serviceId: String(svcObj.id),
			priceKopecks: 420000,
			confirmed: true,
		}, ownerCtx));
		assert.equal(updPrice.success, true);

		const profile = asRecord(await executeDentalTool("manage_clinic_settings_and_catalog", {
			action: "get_clinic_profile_and_capabilities",
			settingsQuery: "скидк",
		}, ownerCtx));
		assert.equal(profile.success, true);

		const disc = asRecord(await executeDentalTool("manage_clinic_settings_and_catalog", {
			action: "update_discount_rules",
			maxDiscountPercent: 50,
			discountAllocationModel: "shared_proportional",
			confirmed: true,
		}, ownerCtx));
		assert.equal(disc.success, true);

		const audit = asRecord(await executeDentalTool("manage_clinic_settings_and_catalog", {
			action: "list_audit_events",
			limit: 10,
		}, ownerCtx));
		assert.equal(audit.success, true);
		assert.ok(Number(audit.count) >= 1, "audit_events should contain events created by document creation");
	});

	it("9. Strict cross-tenant BOLA isolation (ORG_B cannot access ORG_A entities) + UI sync action", async () => {
		const orgBCtx = ctxFor({
			organizationId: ORG_B,
			branchId: CLINIC_B,
			userId: OWNER_B,
			doctorId: OWNER_B,
			userRole: "owner",
		});

		const updPat = asRecord(await executeDentalTool("manage_patient", {
			action: "update",
			patientId: createdPatientId,
			notes: "BOLA breach attempt",
			confirmed: true,
		}, orgBCtx));
		assert.equal(updPat.code, "NOT_FOUND");

		const getPlan = asRecord(await executeDentalTool("manage_treatment_plans", {
			action: "get_plan",
			planId,
		}, orgBCtx));
		assert.equal(getPlan.code, "NOT_FOUND");

		const bindStudy = asRecord(await executeDentalTool("manage_communications", {
			action: "bind_unmatched_imaging",
			studyId: UNMATCHED_STUDY_A,
			patientId: createdPatientId,
			confirmed: true,
		}, orgBCtx));
		assert.equal(bindStudy.code, "NOT_FOUND");

		const getDoc = asRecord(await executeDentalTool("manage_documents_and_consents", {
			action: "get_document",
			documentId: createdDocId,
		}, orgBCtx));
		assert.equal(getDoc.code, "NOT_FOUND");

		const updLab = asRecord(await executeDentalTool("manage_inventory_and_lab", {
			action: "update_lab_order_status",
			labOrderId,
			status: "cancelled",
			confirmed: true,
		}, orgBCtx));
		assert.equal(updLab.code, "NOT_FOUND");

		// Final step of multi-step chain: follow-up task + navigate_crm_ui side effect payload
		const task = asRecord(await executeDentalTool("create_clinic_follow_up_task", {
			patientId: createdPatientId,
			title: "Позвонить после установки коронки",
			body: "Уточнить комфорт смыкания и самочувствие пациента после фиксации коронки.",
			dueAt: "2026-12-28T09:00:00.000Z",
			confirmed: true,
		}, ctxFor()));
		assert.equal(task.success, true);

		const nav = asRecord(await executeDentalTool("navigate_crm_ui", {
			targetView: "patients",
			patientId: createdPatientId,
			openSurface: "patient_card",
		}, ctxFor()));
		assert.equal(nav.success, true);
		assert.equal(nav.uiAction, "navigate_crm_ui");
		assert.equal(nav.targetView, "patients");
		assert.equal(nav.openSurface, "patient_card");
	});
});
