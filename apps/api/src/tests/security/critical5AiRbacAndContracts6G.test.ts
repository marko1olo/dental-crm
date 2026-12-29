/**
 * critical5AiRbacAndContracts6G.test.ts — Real PG18 + Fastify regression tests for all 5 CRITICAL
 * RBAC fixes + backup_restore role parity + apply_discount draft-only contract + /api/invoices/:id.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { registerOrTestMcpServerTool } from "../../ai/c1c4/c1c4Tools.js";
import { ConfiguratorRbacError } from "../../ai/c1c4/configuratorService.js";
import { McpSecurityError } from "../../ai/c1c4/mcpClientPool.js";
import { testClinicConnectionTool } from "../../ai/configuratorTools/clinicDomainAdminTools.js";
import { handleManageBillingCashbox } from "../../ai/dentalTools/databaseModules/manageBillingCashboxTool.js";
import { handleManageClinicSettingsCatalog } from "../../ai/dentalTools/databaseModules/manageClinicSettingsCatalogTool.js";
import { handleManageInventoryLab } from "../../ai/dentalTools/databaseModules/manageInventoryLabTool.js";
import { handlePrintDocument } from "../../ai/dentalTools/databaseModules/printDocumentTool.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinicMcpServers,
	doctorPayrollStatements,
	generatedDocuments,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	organizations,
	patientInvoices,
	patients,
	stockBatches,
	users,
	visits,
} from "../../db/schema.js";
import { registerAgentC1C4Routes } from "../../routes/agent/agentC1C4Routes.js";
import { registerInvoiceCrudRoutes } from "../../routes/invoiceRoutes/invoiceCrudHandlers.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "critical5AiRbac6G";
const TEAM_ORG_ID = fixtureUuid(NS, 1);
const SOLO_ORG_ID = fixtureUuid(NS, 2);

const OWNER_ID = fixtureUuid(NS, 10);
const ADMIN_ID = fixtureUuid(NS, 11);
const HEAD_DOCTOR_ID = fixtureUuid(NS, 12);
const DOCTOR_ID = fixtureUuid(NS, 13);
const ADMINISTRATOR_ID = fixtureUuid(NS, 14);
const REGISTRAR_ID = fixtureUuid(NS, 15);
const ACCOUNTANT_ID = fixtureUuid(NS, 16);
const MANAGER_ID = fixtureUuid(NS, 17);
const MARKETER_ID = fixtureUuid(NS, 18);
const SYSADMIN_ID = fixtureUuid(NS, 19);
const SOLO_DOCTOR_ID = fixtureUuid(NS, 20);

const TEAM_PATIENT_ID = fixtureUuid(NS, 30);
const SOLO_PATIENT_ID = fixtureUuid(NS, 31);
const CASHBOX_ID = fixtureUuid(NS, 40);
const SHIFT_ID = fixtureUuid(NS, 41);
const LAB_ORDER_ID = fixtureUuid(NS, 42);
const INVOICE_DRAFT_ID = fixtureUuid(NS, 43);
const INVOICE_ISSUED_ID = fixtureUuid(NS, 44);
const EXISTING_MCP_SLUG = "crit5-existing-mcp";

const TEST_ENC_KEY = "critical5-rbac-synthetic-encryption-key-0123456789";

function isForbiddenResult(res: unknown): boolean {
	return (
		typeof res === "object" &&
		res !== null &&
		Reflect.get(res, "success") === false &&
		Reflect.get(res, "code") === "FORBIDDEN_ROLE"
	);
}

describe("Critical 5 AI RBAC, Payroll markPaid, Backup Parity & Invoice Contracts (PG18)", () => {
	let app: FastifyInstance;
	let teamClinicToken = "";
	let soloClinicToken = "";
	const tokens = new Map<string, string>();
	const prevEncKey = process.env.CLINIC_ENCRYPTION_KEY;
	const prevEncKeys = process.env.CLINIC_ENCRYPTION_KEYS;
	const prevEncJson = process.env.DENTE_ENCRYPTION_KEYS_JSON;

	function staffHeaders(orgId: string, userId: string): Record<string, string> {
		const token = tokens.get(userId);
		assert.ok(token, `Missing issued session token for ${userId}`);
		return {
			[CLINIC_TOKEN_HEADER]: orgId === SOLO_ORG_ID ? soloClinicToken : teamClinicToken,
			[STAFF_TOKEN_HEADER]: token,
		};
	}

	before(async () => {
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENC_KEY;
		delete process.env.CLINIC_ENCRYPTION_KEYS;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;

		await purgeFixtureOrganizations([TEAM_ORG_ID, SOLO_ORG_ID]);

		await withFixtureTenant(TEAM_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: TEAM_ORG_ID,
				name: "Critical5 Team Clinic",
				clinicMode: "small_clinic",
			}).onConflictDoNothing({ target: organizations.id });
			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: TEAM_ORG_ID, fullName: "Владелец К5", role: "owner", isActive: true, isMedicalWorker: true },
				{ id: ADMIN_ID, organizationId: TEAM_ORG_ID, fullName: "Админ К5", role: "admin", isActive: true },
				{ id: HEAD_DOCTOR_ID, organizationId: TEAM_ORG_ID, fullName: "Главврач К5", role: "head_doctor", isActive: true, isMedicalWorker: true },
				{ id: DOCTOR_ID, organizationId: TEAM_ORG_ID, fullName: "Врач К5", role: "doctor", isActive: true, isMedicalWorker: true },
				{ id: ADMINISTRATOR_ID, organizationId: TEAM_ORG_ID, fullName: "Ресепшен К5", role: "administrator", isActive: true },
				{ id: REGISTRAR_ID, organizationId: TEAM_ORG_ID, fullName: "Регистратор К5", role: "registrar", isActive: true },
				{ id: ACCOUNTANT_ID, organizationId: TEAM_ORG_ID, fullName: "Бухгалтер К5", role: "accountant", isActive: true },
				{ id: MANAGER_ID, organizationId: TEAM_ORG_ID, fullName: "Управляющий К5", role: "manager", isActive: true },
				{ id: MARKETER_ID, organizationId: TEAM_ORG_ID, fullName: "Маркетолог К5", role: "marketer", isActive: true },
				{ id: SYSADMIN_ID, organizationId: TEAM_ORG_ID, fullName: "Сисадмин К5", role: "system_admin", isActive: true },
			]).onConflictDoNothing({ target: users.id });
			await tx.insert(patients).values({
				id: TEAM_PATIENT_ID,
				organizationId: TEAM_ORG_ID,
				fullName: "Иванова Мария Секретная",
				phone: "+79990005501",
			});
			await tx.insert(cashBoxes).values({
				id: CASHBOX_ID,
				organizationId: TEAM_ORG_ID,
				name: "Основная касса К5",
				type: "main",
				isMain: true,
				balanceKopecks: 500_000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_ID,
				organizationId: TEAM_ORG_ID,
				cashBoxId: CASHBOX_ID,
				shiftNumber: 1,
				status: "open",
				openedAt: new Date(),
				openedByUserId: OWNER_ID,
				startBalanceKopecks: 500_000n,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
			await tx.insert(labOrders).values({
				id: LAB_ORDER_ID,
				organizationId: TEAM_ORG_ID,
				patientId: TEAM_PATIENT_ID,
				doctorId: DOCTOR_ID,
				laboratoryName: "ЗТЛ Тест",
				orderNumber: "LAB-C5-01",
				secureToken: "tok-crit5-lab-0001",
				toothFdi: "36",
				material: "Диоксид циркония",
				status: "sent",
				labCostKopecks: 400_000n,
				priceKopecks: 1_200_000n,
			});
			await tx.insert(patientInvoices).values([
				{
					id: INVOICE_DRAFT_ID,
					organizationId: TEAM_ORG_ID,
					patientId: TEAM_PATIENT_ID,
					totalPriceKopecks: 100_000n,
					status: "draft",
					version: 1,
				},
				{
					id: INVOICE_ISSUED_ID,
					organizationId: TEAM_ORG_ID,
					patientId: TEAM_PATIENT_ID,
					totalPriceKopecks: 100_000n,
					status: "issued",
					issuedAt: new Date(),
					version: 1,
				},
			]);
			await tx.insert(clinicMcpServers).values({
				organizationId: TEAM_ORG_ID,
				slug: EXISTING_MCP_SLUG,
				title: "Existing MCP",
				transportType: "cloud_streamable_http",
				endpointUrl: "https://mcp.example.org/api",
				allowedEgressHosts: ["mcp.example.org"],
				isEnabled: true,
			});
		});

		await withFixtureTenant(SOLO_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: SOLO_ORG_ID,
				name: "Critical5 Solo Clinic",
				clinicMode: "solo_doctor",
			}).onConflictDoNothing({ target: organizations.id });
			await tx.insert(users).values({
				id: SOLO_DOCTOR_ID,
				organizationId: SOLO_ORG_ID,
				fullName: "Соло Врач К5",
				role: "doctor",
				isActive: true,
				isMedicalWorker: true,
			}).onConflictDoNothing({ target: users.id });
			await tx.insert(patients).values({
				id: SOLO_PATIENT_ID,
				organizationId: SOLO_ORG_ID,
				fullName: "Пациент Соло К5",
				phone: "+79990005502",
			});
		});

		await upsertClinicSecret({
			organizationId: TEAM_ORG_ID,
			scopeType: "org",
			scopeId: TEAM_ORG_ID,
			secretKey: "telegram.botToken",
			providerGroup: "messengers",
			plaintextValue: "synthetic-bot-token-for-crit5",
			allowedEgressHosts: ["api.telegram.org"],
			actorUserId: OWNER_ID,
		});

		teamClinicToken = signToken({ organizationId: TEAM_ORG_ID }, authTokenSecret());
		soloClinicToken = signToken({ organizationId: SOLO_ORG_ID }, authTokenSecret());

		const sessionSpecs: ReadonlyArray<{ orgId: string; id: string; role: string; name: string; isMed?: boolean }> = [
			{ orgId: TEAM_ORG_ID, id: OWNER_ID, role: "owner", name: "Владелец К5", isMed: true },
			{ orgId: TEAM_ORG_ID, id: ADMIN_ID, role: "admin", name: "Админ К5" },
			{ orgId: TEAM_ORG_ID, id: HEAD_DOCTOR_ID, role: "head_doctor", name: "Главврач К5", isMed: true },
			{ orgId: TEAM_ORG_ID, id: DOCTOR_ID, role: "doctor", name: "Врач К5", isMed: true },
			{ orgId: TEAM_ORG_ID, id: ADMINISTRATOR_ID, role: "administrator", name: "Ресепшен К5" },
			{ orgId: TEAM_ORG_ID, id: REGISTRAR_ID, role: "registrar", name: "Регистратор К5" },
			{ orgId: TEAM_ORG_ID, id: SYSADMIN_ID, role: "system_admin", name: "Сисадмин К5" },
			{ orgId: SOLO_ORG_ID, id: SOLO_DOCTOR_ID, role: "doctor", name: "Соло Врач К5", isMed: true },
		];
		for (const spec of sessionSpecs) {
			const issued = await issueStaffSession({
				organizationId: spec.orgId,
				user: {
					id: spec.id,
					fullName: spec.name,
					role: spec.role,
					...(spec.isMed ? { isMedicalWorker: true } : {}),
				},
			});
			tokens.set(spec.id, issued.staffToken);
		}

		app = await createIdempotentTenantTestApp();
		await registerPayrollRoutes(app);
		await registerAgentC1C4Routes(app);
		await registerInvoiceCrudRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(null, TEAM_ORG_ID);
		invalidateStaffSessionCache(null, SOLO_ORG_ID);
		await purgeFixtureOrganizations([TEAM_ORG_ID, SOLO_ORG_ID]);
		if (prevEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncKey;
		if (prevEncKeys === undefined) delete process.env.CLINIC_ENCRYPTION_KEYS;
		else process.env.CLINIC_ENCRYPTION_KEYS = prevEncKeys;
		if (prevEncJson === undefined) delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		else process.env.DENTE_ENCRYPTION_KEYS_JSON = prevEncJson;
	});

	test("1. print_document requires clinical.write and inserts 0 rows for registrar/accountant/missing role", async () => {
		for (const role of ["registrar", "accountant", undefined] as const) {
			const denied = await handlePrintDocument(
				{ documentType: "emr_card", patientId: TEAM_PATIENT_ID, format: "pdf" },
				{ organizationId: TEAM_ORG_ID, userRole: role, clinicMode: "small_clinic", runtimeMode: "web_browser" },
			);
			assert.equal(denied.success, false);
			assert.equal(denied.code, "FORBIDDEN_ROLE");
			assert.equal(denied.documentId, "");
			assert.equal(denied.downloadUrl, "");
			assert.equal(denied.actionDirective, "NONE");
		}
		const docsBefore = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(generatedDocuments).where(eq(generatedDocuments.organizationId, TEAM_ORG_ID)),
		);
		assert.equal(docsBefore.length, 0);

		const docOk = await handlePrintDocument(
			{ documentType: "emr_card", patientId: TEAM_PATIENT_ID, format: "pdf" },
			{ organizationId: TEAM_ORG_ID, userId: DOCTOR_ID, userRole: "doctor", clinicMode: "small_clinic", runtimeMode: "web_browser" },
		);
		assert.equal(docOk.success, true);
		assert.ok(docOk.documentId.length > 0);
	});

	test("2. list_lab_orders blocks accountant and manager with 0 PII leaked; allows doctor and owner", async () => {
		for (const role of ["accountant", "manager", "registrar"] as const) {
			const denied = await handleManageInventoryLab(
				{ action: "list_lab_orders", limit: 10 },
				{ organizationId: TEAM_ORG_ID, userRole: role, clinicMode: "small_clinic" },
			);
			assert.equal(isForbiddenResult(denied), true, `Expected FORBIDDEN_ROLE for ${role}`);
			const serialized = JSON.stringify(denied);
			assert.equal(serialized.includes("Иванова Мария Секретная"), false);
			assert.equal(serialized.includes("Диоксид циркония"), false);
			assert.equal(serialized.includes("36"), false);
		}

		const allowed = await handleManageInventoryLab(
			{ action: "list_lab_orders", limit: 10 },
			{ organizationId: TEAM_ORG_ID, userId: DOCTOR_ID, userRole: "doctor", clinicMode: "small_clinic" },
		);
		assert.equal(Reflect.get(Object(allowed), "success"), true);
		assert.equal(Reflect.get(Object(allowed), "count"), 1);
	});

	test("3. close-settlement-period denies head_doctor markPaid:true (or omitted) with 0 cash ops, allows markPaid:false and owner markPaid:true", async () => {
		for (const payload of [
			{ doctorId: DOCTOR_ID, periodStart: "2026-11-01", periodEnd: "2026-11-30", markPaid: true },
			{ doctorId: DOCTOR_ID, periodStart: "2026-11-01", periodEnd: "2026-11-30" },
		]) {
			const deniedRes = await app.inject({
				method: "POST",
				url: "/api/doctor/close-settlement-period",
				headers: {
					...staffHeaders(TEAM_ORG_ID, HEAD_DOCTOR_ID),
					"idempotency-key": generateUuidV7(),
				},
				payload,
			});
			assert.equal(deniedRes.statusCode, 403, deniedRes.body);
			const body = deniedRes.json<{ permission?: string }>();
			assert.equal(body.permission, "finance.write");
		}

		const statementsAfterDeny = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(doctorPayrollStatements).where(eq(doctorPayrollStatements.organizationId, TEAM_ORG_ID)),
		);
		const cashOpsAfterDeny = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(cashOperations).where(eq(cashOperations.organizationId, TEAM_ORG_ID)),
		);
		assert.equal(statementsAfterDeny.length, 0);
		assert.equal(cashOpsAfterDeny.length, 0);

		const headAccrueRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...staffHeaders(TEAM_ORG_ID, HEAD_DOCTOR_ID),
				"idempotency-key": generateUuidV7(),
			},
			payload: { doctorId: DOCTOR_ID, periodStart: "2026-11-01", periodEnd: "2026-11-30", markPaid: false },
		});
		assert.equal(headAccrueRes.statusCode, 200, headAccrueRes.body);

		const cashOpsAfterAccrue = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(cashOperations).where(eq(cashOperations.organizationId, TEAM_ORG_ID)),
		);
		assert.equal(cashOpsAfterAccrue.length, 0);

		const ownerRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...staffHeaders(TEAM_ORG_ID, OWNER_ID),
				"idempotency-key": generateUuidV7(),
			},
			payload: { doctorId: DOCTOR_ID, periodStart: "2026-11-01", periodEnd: "2026-11-30", markPaid: true },
		});
		assert.equal(ownerRes.statusCode, 200, ownerRes.body);
	});

	test("4. test_clinic_connection_tool denies registrar/marketer/non-solo doctor/missing role; allows owner, system_admin & solo_doctor", async () => {
		for (const ctx of [
			{ organizationId: TEAM_ORG_ID, userRole: "registrar", clinicMode: "small_clinic" },
			{ organizationId: TEAM_ORG_ID, userRole: "marketer", clinicMode: "small_clinic" },
			{ organizationId: TEAM_ORG_ID, userRole: "doctor", clinicMode: "small_clinic" },
			{ organizationId: SOLO_ORG_ID, userRole: undefined, clinicMode: "solo_doctor" },
		]) {
			await assert.rejects(
				() => testClinicConnectionTool.handler({ secretKey: "telegram.botToken", allowPrivateLan: false }, ctx),
				ConfiguratorRbacError,
			);
		}

		for (const role of ["owner", "system_admin"] as const) {
			const res = await testClinicConnectionTool.handler(
				{ secretKey: "telegram.botToken", targetUrl: "https://api.telegram.org/bot", allowPrivateLan: false },
				{ organizationId: TEAM_ORG_ID, userRole: role, clinicMode: "small_clinic" },
			);
			assert.ok(isPlainRecord(res));
			assert.equal(res.secretConfigured, true);
			assert.deepEqual(res.secretAllowedEgressHosts, ["api.telegram.org"]);
		}

		const soloRes = await testClinicConnectionTool.handler(
			{ allowPrivateLan: false },
			{ organizationId: SOLO_ORG_ID, userRole: "doctor", clinicMode: "solo_doctor" },
		);
		assert.ok(isPlainRecord(soloRes) && isPlainRecord(soloRes.urlCheck));
		assert.equal(soloRes.urlCheck.ok, true);
	});

	test("5. MCP routes & registerOrTestMcpServerTool reject non-solo doctor, administrator & clinicToken-only; allow owner, system_admin & solo_doctor", async () => {
		const mcpProbes: ReadonlyArray<{ method: "POST" | "PATCH"; url: string; payload: Record<string, unknown> }> = [
			{
				method: "POST",
				url: "/api/agent/mcp/servers",
				payload: {
					slug: "evil-doc-mcp",
					title: "Unauthorized MCP",
					transportType: "cloud_streamable_http",
					endpointUrl: "https://evil.example.org/mcp",
				},
			},
			{
				method: "PATCH",
				url: `/api/agent/mcp/servers/${EXISTING_MCP_SLUG}`,
				payload: { title: "Tampered" },
			},
			{
				method: "POST",
				url: "/api/agent/mcp/import-config",
				payload: {
					mcpServers: {
						"evil-import": { url: "https://evil.example.org/sse", transport: "streamable_http" },
					},
				},
			},
			{
				method: "POST",
				url: `/api/agent/mcp/${EXISTING_MCP_SLUG}/discover`,
				payload: {},
			},
			{
				method: "POST",
				url: `/api/agent/mcp/${EXISTING_MCP_SLUG}/call`,
				payload: { toolName: "ping", arguments: {} },
			},
		];

		for (const userId of [DOCTOR_ID, ADMINISTRATOR_ID]) {
			for (const probe of mcpProbes) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...staffHeaders(TEAM_ORG_ID, userId),
						"idempotency-key": generateUuidV7(),
					},
					payload: probe.payload,
				});
				assert.equal(res.statusCode, 403, `${userId} ${probe.method} ${probe.url}: expected 403, got ${res.statusCode} (${res.body})`);
			}
		}

		// Bare clinicToken without staffToken must be rejected (401)
		const clinicOnlyRes = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/servers",
			headers: {
				[CLINIC_TOKEN_HEADER]: teamClinicToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: mcpProbes[0]?.payload ?? {},
		});
		assert.equal(clinicOnlyRes.statusCode, 401);

		const teamServersBefore = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(clinicMcpServers).where(eq(clinicMcpServers.organizationId, TEAM_ORG_ID)),
		);
		assert.equal(teamServersBefore.length, 1);
		assert.equal(teamServersBefore[0]?.title, "Existing MCP");

		// owner and system_admin succeed on TEAM_ORG_ID
		for (const [slug, userId] of [
			["owner-ok-mcp", OWNER_ID],
			["sysadmin-ok-mcp", SYSADMIN_ID],
		] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/agent/mcp/servers",
				headers: {
					...staffHeaders(TEAM_ORG_ID, userId),
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					slug,
					title: `MCP ${slug}`,
					transportType: "cloud_streamable_http",
					endpointUrl: "https://mcp.example.org/ok",
				},
			});
			assert.equal(res.statusCode, 200, `${slug}: ${res.body}`);
		}

		// solo_doctor succeeds on SOLO_ORG_ID
		const soloMcpRes = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/servers",
			headers: {
				...staffHeaders(SOLO_ORG_ID, SOLO_DOCTOR_ID),
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				slug: "solo-ok-mcp",
				title: "Solo MCP",
				transportType: "cloud_streamable_http",
				endpointUrl: "https://mcp.example.org/solo",
			},
		});
		assert.equal(soloMcpRes.statusCode, 200, soloMcpRes.body);

		// Tool handler rejects non-solo doctor, administrator & missing role
		for (const role of ["doctor", "administrator", undefined] as const) {
			await assert.rejects(
				() =>
					registerOrTestMcpServerTool.handler(
						{
							action: "register",
							slug: "tool-evil-mcp",
							serverConfig: {
								slug: "tool-evil-mcp",
								title: "Evil",
								transportType: "cloud_streamable_http",
								workstationId: null,
								endpointUrl: "https://evil.example.org/mcp",
								command: null,
								toolMode: "lazy",
								args: [],
								envSecretKeys: [],
								allowedEgressHosts: [],
								binarySha256: null,
								isPrivateLanAllowed: false,
								instructionsMd: null,
								autoWiringRule: {},
								isEnabled: true,
							},
						},
						{ organizationId: TEAM_ORG_ID, userRole: role, clinicMode: "small_clinic" },
					),
				(err: unknown) => err instanceof McpSecurityError && err.statusCode === 403 && err.code === "ERR_MCP_FORBIDDEN",
			);
		}
	});

	test("6. backup_restore denies admin and non-solo doctor; allows owner, system_admin & solo_doctor", async () => {
		for (const role of ["admin", "doctor"] as const) {
			for (const mode of ["status", "create"] as const) {
				const denied = await handleManageClinicSettingsCatalog(
					{ action: "backup_restore", mode, sanitizeForSupport: false, confirmed: true },
					{ organizationId: TEAM_ORG_ID, userRole: role, clinicMode: "small_clinic" },
				);
				assert.equal(isForbiddenResult(denied), true, `backup_restore(${mode}) must deny ${role}`);
			}
		}

		for (const ctx of [
			{ organizationId: TEAM_ORG_ID, userRole: "owner", clinicMode: "small_clinic" },
			{ organizationId: TEAM_ORG_ID, userRole: "system_admin", clinicMode: "small_clinic" },
			{ organizationId: SOLO_ORG_ID, userRole: "doctor", clinicMode: "solo_doctor" },
		]) {
			const res = await handleManageClinicSettingsCatalog(
				{ action: "backup_restore", mode: "status", sanitizeForSupport: false },
				ctx,
			);
			assert.equal(Reflect.get(Object(res), "success"), true);
		}
	});

	test("7. apply_discount matches PATCH /api/invoices/:id (issued locked 409, draft allowed with version++)", async () => {
		// AI tool on issued invoice -> 409 CONFLICT, amount unchanged
		const issuedRes = await handleManageBillingCashbox(
			{ action: "apply_discount", invoiceId: INVOICE_ISSUED_ID, discountPercent: 20, reason: "Тест", confirmed: true },
			{ organizationId: TEAM_ORG_ID, userId: OWNER_ID, userRole: "owner", clinicMode: "small_clinic" },
		);
		assert.equal(Reflect.get(Object(issuedRes), "success"), false);
		assert.equal(Reflect.get(Object(issuedRes), "code"), "CONFLICT");
		assert.equal(Reflect.get(Object(issuedRes), "statusCode"), 409);

		// HTTP PATCH on issued invoice -> 409 INVOICE_IMMUTABLE
		const httpIssuedRes = await app.inject({
			method: "PATCH",
			url: `/api/invoices/${INVOICE_ISSUED_ID}`,
			headers: {
				...staffHeaders(TEAM_ORG_ID, OWNER_ID),
				"idempotency-key": generateUuidV7(),
			},
			payload: { totalPriceKopecks: 80_000 },
		});
		assert.equal(httpIssuedRes.statusCode, 409, httpIssuedRes.body);

		const [issuedAfter] = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(patientInvoices).where(and(eq(patientInvoices.id, INVOICE_ISSUED_ID), eq(patientInvoices.organizationId, TEAM_ORG_ID))),
		);
		assert.equal(issuedAfter?.totalPriceKopecks, 100_000n);

		// AI tool on draft invoice -> 20% discount applied, version incremented
		const draftRes = await handleManageBillingCashbox(
			{ action: "apply_discount", invoiceId: INVOICE_DRAFT_ID, discountPercent: 20, reason: "Согласованная скидка", confirmed: true },
			{ organizationId: TEAM_ORG_ID, userId: OWNER_ID, userRole: "owner", clinicMode: "small_clinic" },
		);
		assert.equal(Reflect.get(Object(draftRes), "success"), true);
		const [draftAfter] = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(patientInvoices).where(and(eq(patientInvoices.id, INVOICE_DRAFT_ID), eq(patientInvoices.organizationId, TEAM_ORG_ID))),
		);
		assert.equal(draftAfter?.totalPriceKopecks, 80_000n);
		assert.equal(draftAfter?.version, 2);

		// Canonical GET /api/invoices reflects updated draft total, while removed 2FP GET /api/invoices/:id returns 404
		const removedGetRes = await app.inject({
			method: "GET",
			url: `/api/invoices/${INVOICE_DRAFT_ID}`,
			headers: staffHeaders(TEAM_ORG_ID, OWNER_ID),
		});
		assert.equal(removedGetRes.statusCode, 404, removedGetRes.body);

		const listRes = await app.inject({
			method: "GET",
			url: `/api/invoices?patientId=${TEAM_PATIENT_ID}`,
			headers: staffHeaders(TEAM_ORG_ID, OWNER_ID),
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		const listBody = listRes.json() as { invoices?: Array<{ id?: string; totalAmountKopecks?: number }> };
		const listedDraft = listBody.invoices?.find((inv) => inv.id === INVOICE_DRAFT_ID);
		assert.ok(listedDraft, "Draft invoice must be present in GET /api/invoices");
		assert.equal(listedDraft.totalAmountKopecks, 80_000);
	});

	test("8. manage_inventory_and_lab.storno parity with POST /api/inventory/storno (visitId, items, transactionId, BOLA isolation)", async () => {
		const TEAM_VISIT_ID = fixtureUuid(NS, 70);
		const SOLO_VISIT_ID = fixtureUuid(NS, 71);
		const TEAM_ITEM_ID = fixtureUuid(NS, 72);
		const SOLO_ITEM_ID = fixtureUuid(NS, 73);
		const TEAM_BATCH_ID = fixtureUuid(NS, 74);
		const TEAM_TX_VISIT_ID = fixtureUuid(NS, 75);
		const TEAM_TX_SINGLE_ID = fixtureUuid(NS, 76);
		const SOLO_TX_ID = fixtureUuid(NS, 77);

		await withFixtureTenant(TEAM_ORG_ID, async (tx) => {
			await tx.insert(visits).values({
				id: TEAM_VISIT_ID,
				organizationId: TEAM_ORG_ID,
				patientId: TEAM_PATIENT_ID,
				status: "signed",
			});
			await tx.insert(inventoryItems).values({
				id: TEAM_ITEM_ID,
				organizationId: TEAM_ORG_ID,
				name: "Композит Сторно Тест",
				unit: "шт",
				stockQuantity: "5.000",
				currentQty: "5.000",
				minQty: "1.000",
				criticalThreshold: "1.000",
				unitCostKopecks: 150_000n,
				pricePerUnitKopecks: 150_000n,
			});
			await tx.insert(stockBatches).values({
				id: TEAM_BATCH_ID,
				organizationId: TEAM_ORG_ID,
				inventoryItemId: TEAM_ITEM_ID,
				batchNumber: "STORNO-LOT-1",
				expirationDate: "2028-12-31",
				initialQty: "10.000",
				remainingQty: "5.000",
				purchasePricePerUnitKopecks: 150_000n,
				status: "active",
			});
			await tx.insert(inventoryTransactions).values([
				{
					id: TEAM_TX_VISIT_ID,
					organizationId: TEAM_ORG_ID,
					itemId: TEAM_ITEM_ID,
					inventoryItemId: TEAM_ITEM_ID,
					batchId: TEAM_BATCH_ID,
					visitId: TEAM_VISIT_ID,
					transactionType: "auto_deduct",
					qty: "-2.000",
					quantityChanged: "-2.000",
					unitCostKopecks: 150_000n,
				},
				{
					id: TEAM_TX_SINGLE_ID,
					organizationId: TEAM_ORG_ID,
					itemId: TEAM_ITEM_ID,
					inventoryItemId: TEAM_ITEM_ID,
					batchId: TEAM_BATCH_ID,
					transactionType: "manual_writeoff",
					qty: "-1.000",
					quantityChanged: "-1.000",
					unitCostKopecks: 150_000n,
				},
			]);
		});

		await withFixtureTenant(SOLO_ORG_ID, async (tx) => {
			await tx.insert(visits).values({
				id: SOLO_VISIT_ID,
				organizationId: SOLO_ORG_ID,
				patientId: SOLO_PATIENT_ID,
				status: "signed",
			});
			await tx.insert(inventoryItems).values({
				id: SOLO_ITEM_ID,
				organizationId: SOLO_ORG_ID,
				name: "Композит Чужой Клиники",
				unit: "шт",
				stockQuantity: "4.000",
				currentQty: "4.000",
				minQty: "1.000",
				criticalThreshold: "1.000",
				unitCostKopecks: 100_000n,
				pricePerUnitKopecks: 100_000n,
			});
			await tx.insert(inventoryTransactions).values({
				id: SOLO_TX_ID,
				organizationId: SOLO_ORG_ID,
				itemId: SOLO_ITEM_ID,
				inventoryItemId: SOLO_ITEM_ID,
				visitId: SOLO_VISIT_ID,
				transactionType: "auto_deduct",
				qty: "-2.000",
				quantityChanged: "-2.000",
				unitCostKopecks: 100_000n,
			});
		});

		const ownerCtx = {
			organizationId: TEAM_ORG_ID,
			userId: OWNER_ID,
			userRole: "owner",
			clinicMode: "small_clinic" as const,
		};

		// 1. Validation: missing target or mixed transactionId + visitId must fail cleanly
		const emptyTarget = await handleManageInventoryLab(
			{ action: "storno", reason: "Без цели", confirmed: true },
			ownerCtx,
		);
		assert.equal(Reflect.get(Object(emptyTarget), "success"), false);
		assert.equal(Reflect.get(Object(emptyTarget), "code"), "VALIDATION_ERROR");

		const mixedTarget = await handleManageInventoryLab(
			{ action: "storno", transactionId: TEAM_TX_SINGLE_ID, visitId: TEAM_VISIT_ID, reason: "Смешано", confirmed: true },
			ownerCtx,
		);
		assert.equal(Reflect.get(Object(mixedTarget), "success"), false);
		assert.equal(Reflect.get(Object(mixedTarget), "code"), "VALIDATION_ERROR");

		// 2. Two-phase confirmation required when confirmed is false (or requireConfirmation is set)
		const needConfirm = await handleManageInventoryLab(
			{ action: "storno", visitId: TEAM_VISIT_ID, reason: "Отмена приёма", confirmed: false },
			ownerCtx,
		);
		assert.equal(Reflect.get(Object(needConfirm), "success"), false);
		assert.equal(Reflect.get(Object(needConfirm), "code"), "CONFIRMATION_REQUIRED");
		assert.equal(Reflect.get(Object(needConfirm), "confirmationRequired"), true);

		// 3. Tenant / BOLA isolation: TEAM_ORG_ID cannot storno SOLO_ORG_ID visit, item, or transaction
		for (const bolaInput of [
			{ action: "storno" as const, visitId: SOLO_VISIT_ID, reason: "Чужой визит", confirmed: true },
			{ action: "storno" as const, items: [{ inventoryItemId: SOLO_ITEM_ID, quantity: 1 }], reason: "Чужой материал", confirmed: true },
			{ action: "storno" as const, transactionId: SOLO_TX_ID, reason: "Чужая проводка", confirmed: true },
		]) {
			const res = await handleManageInventoryLab(bolaInput, ownerCtx);
			assert.equal(Reflect.get(Object(res), "success"), false);
			assert.equal(Reflect.get(Object(res), "code"), "NOT_FOUND");
		}
		const [soloItemAfterBola] = await withFixtureTenant(SOLO_ORG_ID, (tx) =>
			tx.select().from(inventoryItems).where(eq(inventoryItems.id, SOLO_ITEM_ID)),
		);
		assert.equal(Number(soloItemAfterBola?.currentQty), 4);

		// 4. Visit-based storno (API parity with POST /api/inventory/storno): restores +2 to item & batch
		const visitStornoRes = await handleManageInventoryLab(
			{ action: "storno", visitId: TEAM_VISIT_ID, reason: "Отмена услуги визита", confirmed: true },
			ownerCtx,
		);
		assert.equal(Reflect.get(Object(visitStornoRes), "success"), true);
		assert.equal(Reflect.get(Object(visitStornoRes), "stornoCount"), 1);

		const [afterVisitItem] = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(inventoryItems).where(eq(inventoryItems.id, TEAM_ITEM_ID)),
		);
		const [afterVisitBatch] = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(stockBatches).where(eq(stockBatches.id, TEAM_BATCH_ID)),
		);
		assert.equal(Number(afterVisitItem?.currentQty), 7);
		assert.equal(Number(afterVisitBatch?.remainingQty), 7);

		// Re-running visit storno must fail with 409 CONFLICT (1:1 parity with HTTP handleStornoRequest)
		const repeatVisitStorno = await handleManageInventoryLab(
			{ action: "storno", visitId: TEAM_VISIT_ID, reason: "Повторная отмена", confirmed: true },
			ownerCtx,
		);
		assert.equal(Reflect.get(Object(repeatVisitStorno), "success"), false);
		assert.equal(Reflect.get(Object(repeatVisitStorno), "code"), "CONFLICT");
		assert.equal(Reflect.get(Object(repeatVisitStorno), "statusCode"), 409);
		assert.match(String(Reflect.get(Object(repeatVisitStorno), "message") ?? ""), /уже были отменены/i);
		const [afterRepeatVisitItem] = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(inventoryItems).where(eq(inventoryItems.id, TEAM_ITEM_ID)),
		);
		assert.equal(Number(afterRepeatVisitItem?.currentQty), 7);

		// 5. Explicit items storno restores +1.5
		const itemsStornoRes = await handleManageInventoryLab(
			{
				action: "storno",
				items: [{ inventoryItemId: TEAM_ITEM_ID, quantity: 1.5 }],
				reason: "Возврат неиспользованного материала",
				confirmed: true,
			},
			ownerCtx,
		);
		assert.equal(Reflect.get(Object(itemsStornoRes), "success"), true);
		assert.equal(Reflect.get(Object(itemsStornoRes), "stornoCount"), 1);

		const [afterItemsStock] = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(inventoryItems).where(eq(inventoryItems.id, TEAM_ITEM_ID)),
		);
		assert.equal(Number(afterItemsStock?.currentQty), 8.5);

		// 6. Transaction-level storno restores +1 and rejects double storno with 409 CONFLICT
		const txStornoRes = await handleManageInventoryLab(
			{ action: "storno", transactionId: TEAM_TX_SINGLE_ID, reason: "Ошибочное списание", confirmed: true },
			ownerCtx,
		);
		assert.equal(Reflect.get(Object(txStornoRes), "success"), true);
		assert.equal(Reflect.get(Object(txStornoRes), "quantityDelta"), 1);

		const [afterTxStock] = await withFixtureTenant(TEAM_ORG_ID, (tx) =>
			tx.select().from(inventoryItems).where(eq(inventoryItems.id, TEAM_ITEM_ID)),
		);
		assert.equal(Number(afterTxStock?.currentQty), 9.5);

		const dupTxStorno = await handleManageInventoryLab(
			{ action: "storno", transactionId: TEAM_TX_SINGLE_ID, reason: "Повтор", confirmed: true },
			ownerCtx,
		);
		assert.equal(Reflect.get(Object(dupTxStorno), "success"), false);
		assert.equal(Reflect.get(Object(dupTxStorno), "code"), "CONFLICT");
	});
});
