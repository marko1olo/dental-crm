import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import {
	attachments,
	cashBoxes,
	cashOperations,
	clinicHardwareDevices,
	familyGroups,
	organizations,
	patients,
	users,
	visits,
} from "../db/schema.js";
import { registerExpensesRoutes } from "../routes/expenses.js";
import { registerExportRoutes } from "../routes/export.js";
import { registerFamilyGroupReadRoutes } from "../routes/family/familyGroupReadRoutes.js";
import { registerFamilyWalletRoutes } from "../routes/family/familyWalletRoutes.js";
import { registerFileUploadRoutes } from "../routes/fileModules/fileUploadHandlers.js";
import { registerPatientAttachmentsRoutes } from "../routes/fileModules/patientAttachmentsHandlers.js";
import { registerVisitAttachmentsRoutes } from "../routes/fileModules/visitAttachmentsHandlers.js";
import { registerFinancialPnlRoutes } from "../routes/financialPnl.js";
import { registerFiscalReceiptRoutes } from "../routes/fiscal/receiptRoutes/index.js";
import { registerHardwareRoutes } from "../routes/hardware.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession, revokeAllStaffSessionsForUser } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const FIXTURE_NS = "helium221BypassBatch9";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const SOLO_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 3);

const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 10);
const ADMIN_USER_ID = fixtureUuid(FIXTURE_NS, 11);
const REGISTRAR_USER_ID = fixtureUuid(FIXTURE_NS, 12);
const CURATOR_USER_ID = fixtureUuid(FIXTURE_NS, 13);
const DOCTOR_MULTI_USER_ID = fixtureUuid(FIXTURE_NS, 14);
const MARKETER_USER_ID = fixtureUuid(FIXTURE_NS, 15);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 16);
const SOLO_DOCTOR_USER_ID = fixtureUuid(FIXTURE_NS, 17);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 18);

const OWN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 30);
const OWN_FAMILY_GROUP_ID = fixtureUuid(FIXTURE_NS, 31);
const OWN_CASH_BOX_ID = fixtureUuid(FIXTURE_NS, 32);
const OWN_EXPENSE_ID = fixtureUuid(FIXTURE_NS, 33);

const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 40);
const FOREIGN_VISIT_ID = fixtureUuid(FIXTURE_NS, 41);
const FOREIGN_FAMILY_GROUP_ID = fixtureUuid(FIXTURE_NS, 42);
const FOREIGN_DEVICE_ID = fixtureUuid(FIXTURE_NS, 43);
const FOREIGN_ATTACHMENT_ID = fixtureUuid(FIXTURE_NS, 44);
const FOREIGN_CASH_BOX_ID = fixtureUuid(FIXTURE_NS, 45);
const FOREIGN_EXPENSE_ID = fixtureUuid(FIXTURE_NS, 46);

const DUMMY_UUID = "00000000-0000-4000-8000-000000000221";
const ADMIN_SECRET = "h221-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h221-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_CLINIC_ENCRYPTION_KEY = "h221-prod-clinic-encryption-key-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDWARE_PROBES: readonly RouteProbe[] = [
	{ label: "hardware devices list", method: "GET", url: "/api/hardware/devices?scope=configured" },
	{ label: "hardware probe-tcp", method: "GET", url: "/api/hardware/devices/probe-tcp?ip=192.168.1.10&port=9100" },
	{
		label: "hardware test-print",
		method: "POST",
		url: "/api/hardware/test-print",
		payload: { deviceType: "label_printer", interface: "network_raw_tcp", ipAddress: "127.0.0.1", rawTcpPort: 9100 },
	},
	{ label: "hardware sensor-status", method: "GET", url: "/api/hardware/sensor-status" },
	{ label: "hardware devices create", method: "POST", url: "/api/hardware/devices", payload: { name: "Test", hotFolderPath: "\\\\server\\share" } },
	{ label: "hardware devices update", method: "PUT", url: `/api/hardware/devices/${DUMMY_UUID}`, payload: { name: "Test" } },
	{ label: "hardware devices delete", method: "DELETE", url: `/api/hardware/devices/${DUMMY_UUID}` },
	{ label: "hardware devices sync", method: "POST", url: "/api/hardware/devices/sync", payload: { devices: [] } },
	{ label: "hardware self-heal", method: "POST", url: "/api/hardware/self-heal", payload: {} },
];

const STAFF_STRICT_PROBES: readonly RouteProbe[] = [
	// familyGroupReadRoutes.ts (3)
	{ label: "family list", method: "GET", url: "/api/finance/family" },
	{ label: "family by patient", method: "GET", url: `/api/finance/family/patient/${OWN_PATIENT_ID}` },
	{ label: "family by id", method: "GET", url: `/api/finance/family/${OWN_FAMILY_GROUP_ID}` },
	// familyWalletRoutes.ts (2 hardened + pay)
	{ label: "family history", method: "GET", url: `/api/finance/family/${OWN_FAMILY_GROUP_ID}/history` },
	{ label: "family tax-certificates", method: "GET", url: `/api/finance/family/${OWN_FAMILY_GROUP_ID}/tax-certificates` },
	{ label: "family pay", method: "POST", url: "/api/finance/family/pay", payload: {} },
	// fiscal/cloudKktRoutes.ts (3)
	{ label: "cloudKkt receipts", method: "POST", url: "/api/fiscal/cloud/receipts", payload: {} },
	{ label: "cloudKkt status", method: "GET", url: "/api/fiscal/cloud/cloud_kassir/status/probe-1" },
	{ label: "cloudKkt probe", method: "POST", url: "/api/fiscal/cloud/cloud_kassir/probe", payload: {} },
	// fiscal/receiptRoutes/index.ts (16)
	{ label: "fiscal sbp-status get", method: "GET", url: "/api/fiscal/sbp-status" },
	{ label: "fiscal sbp-status post", method: "POST", url: "/api/fiscal/sbp-status", payload: {} },
	{ label: "fiscal validate", method: "POST", url: "/api/fiscal/validate", payload: {} },
	{ label: "fiscal devices status", method: "GET", url: "/api/fiscal/devices/status" },
	{ label: "fiscal devices test-connection", method: "POST", url: "/api/fiscal/devices/test-connection", payload: {} },
	{ label: "fiscal receipts", method: "POST", url: "/api/fiscal/receipts", payload: {} },
	{ label: "fiscal refund", method: "POST", url: "/api/fiscal/refund", payload: {} },
	{ label: "fiscal correction", method: "POST", url: "/api/fiscal/correction", payload: {} },
	{ label: "fiscal correction self", method: "POST", url: "/api/fiscal/correction/self-calculation", payload: {} },
	{ label: "fiscal correction prescription", method: "POST", url: "/api/fiscal/correction/prescription", payload: {} },
	{ label: "fiscal queue list", method: "GET", url: "/api/fiscal/queue" },
	{ label: "fiscal queue retry", method: "POST", url: `/api/fiscal/queue/${DUMMY_UUID}/retry`, payload: {} },
	{ label: "fiscal queue retry-all", method: "POST", url: "/api/fiscal/queue/retry-all", payload: {} },
	{ label: "fiscal queue auto-retry start", method: "POST", url: "/api/fiscal/queue/auto-retry/start", payload: {} },
	{ label: "fiscal queue auto-retry stop", method: "POST", url: "/api/fiscal/queue/auto-retry/stop", payload: {} },
	{ label: "fiscal marking validate", method: "POST", url: "/api/fiscal/marking/validate", payload: {} },
	// expenses.ts (4)
	{ label: "expenses list", method: "GET", url: "/api/expenses" },
	{ label: "expenses create", method: "POST", url: "/api/expenses", payload: {} },
	{ label: "expenses summary", method: "GET", url: "/api/expenses/summary" },
	{ label: "expenses delete", method: "DELETE", url: `/api/expenses/${DUMMY_UUID}` },
	// export.ts (2)
	{ label: "export patients", method: "GET", url: "/api/export/patients?format=json" },
	{ label: "export leads", method: "GET", url: "/api/export/leads?format=json" },
	// financialPnl.ts (1)
	{ label: "reports pnl", method: "GET", url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31" },
];

const FILE_PROBES: readonly RouteProbe[] = [
	{ label: "attachment download", method: "GET", url: `/api/attachments/${DUMMY_UUID}/download` },
	{ label: "patients attachments get", method: "GET", url: `/api/patients/${DUMMY_UUID}/attachments` },
	{ label: "patients attachments post", method: "POST", url: `/api/patients/${DUMMY_UUID}/attachments`, payload: {} },
	{ label: "files patients attachments post", method: "POST", url: `/api/files/patients/${DUMMY_UUID}/attachments`, payload: {} },
	{ label: "files visits attachments get", method: "GET", url: `/api/files/visits/${DUMMY_UUID}/attachments` },
	{ label: "files visits attachments post", method: "POST", url: `/api/files/visits/${DUMMY_UUID}/attachments`, payload: {} },
];

const ALL_HARDENED_PROBES: readonly RouteProbe[] = [
	...HARDWARE_PROBES,
	...STAFF_STRICT_PROBES,
	...FILE_PROBES,
];

const FOREIGN_TENANT_PROBES: readonly RouteProbe[] = [
	{ label: "foreign hardware update", method: "PUT", url: `/api/hardware/devices/${FOREIGN_DEVICE_ID}`, payload: { name: "Hijack" } },
	{ label: "foreign hardware delete", method: "DELETE", url: `/api/hardware/devices/${FOREIGN_DEVICE_ID}` },
	{ label: "foreign family by patient", method: "GET", url: `/api/finance/family/patient/${FOREIGN_PATIENT_ID}` },
	{ label: "foreign family by id", method: "GET", url: `/api/finance/family/${FOREIGN_FAMILY_GROUP_ID}` },
	{ label: "foreign family history", method: "GET", url: `/api/finance/family/${FOREIGN_FAMILY_GROUP_ID}/history` },
	{ label: "foreign family tax-certificates", method: "GET", url: `/api/finance/family/${FOREIGN_FAMILY_GROUP_ID}/tax-certificates` },
	{ label: "foreign attachment download", method: "GET", url: `/api/attachments/${FOREIGN_ATTACHMENT_ID}/download` },
	{ label: "foreign patient attachments get", method: "GET", url: `/api/patients/${FOREIGN_PATIENT_ID}/attachments` },
	{ label: "foreign patient attachments post", method: "POST", url: `/api/patients/${FOREIGN_PATIENT_ID}/attachments`, payload: {} },
	{ label: "foreign visit attachments get", method: "GET", url: `/api/files/visits/${FOREIGN_VISIT_ID}/attachments` },
	{ label: "foreign visit attachments post", method: "POST", url: `/api/files/visits/${FOREIGN_VISIT_ID}/attachments`, payload: {} },
	{ label: "foreign expense delete", method: "DELETE", url: `/api/expenses/${FOREIGN_EXPENSE_ID}` },
];

describe("Helium-221 allowAdminSecretBypass Batch 9 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let soloClinicToken = "";
	let ownerToken = "";
	let ownerSessionId = "";
	let adminToken = "";
	let registrarToken = "";
	let curatorToken = "";
	let doctorMultiToken = "";
	let marketerToken = "";
	let revokedStaffToken = "";
	let soloDoctorToken = "";
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevClinicEncryptionKey = process.env.CLINIC_ENCRYPTION_KEY;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_CLINIC_ENCRYPTION_KEY;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, SOLO_ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Helium-221 Batch 9 Clinic", inn: "7700000221", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{ id: OWNER_USER_ID, organizationId: ORG_ID, fullName: "Владелец Б9", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
					{ id: ADMIN_USER_ID, organizationId: ORG_ID, fullName: "Админ Б9", role: "admin", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: REGISTRAR_USER_ID, organizationId: ORG_ID, fullName: "Регистратор Б9", role: "registrar", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: CURATOR_USER_ID, organizationId: ORG_ID, fullName: "Куратор Б9", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: DOCTOR_MULTI_USER_ID, organizationId: ORG_ID, fullName: "Врач Мульти Б9", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
					{ id: MARKETER_USER_ID, organizationId: ORG_ID, fullName: "Маркетолог Б9", role: "marketer", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: REVOKED_USER_ID, organizationId: ORG_ID, fullName: "Отозванный Б9", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({ id: OWN_PATIENT_ID, organizationId: ORG_ID, fullName: "Пациент Б9", phone: "+79000000221", status: "active" })
				.onConflictDoNothing();
			await tx
				.insert(familyGroups)
				.values({ id: OWN_FAMILY_GROUP_ID, organizationId: ORG_ID, name: "Семья Б9", headPatientId: OWN_PATIENT_ID, balanceKopecks: 50000n })
				.onConflictDoNothing();
			await tx
				.insert(cashBoxes)
				.values({ id: OWN_CASH_BOX_ID, organizationId: ORG_ID, name: "Основная Б9", type: "account", isCashless: true, balanceKopecks: 100000n })
				.onConflictDoNothing();
			await tx
				.insert(cashOperations)
				.values({
					id: OWN_EXPENSE_ID,
					organizationId: ORG_ID,
					cashBoxId: OWN_CASH_BOX_ID,
					operationType: "expense",
					amountKopecks: 1000n,
					balanceBeforeKopecks: 100000n,
					balanceAfterKopecks: 99000n,
					reasonText: "Тестовый расход Б9",
					metadata: { expenseDate: "2026-08-10" },
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(SOLO_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: SOLO_ORG_ID, name: "Helium-221 Solo Clinic", inn: "7700000222", clinicMode: "solo_doctor" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: SOLO_DOCTOR_USER_ID,
					organizationId: SOLO_ORG_ID,
					fullName: "Соло Врач Б9",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: FOREIGN_ORG_ID, name: "Helium-221 Foreign Clinic", inn: "7700000223", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_OWNER_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Владелец Б9",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({ id: FOREIGN_PATIENT_ID, organizationId: FOREIGN_ORG_ID, fullName: "Чужой Пациент Б9", phone: "+79000000223", status: "active" })
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({ id: FOREIGN_VISIT_ID, organizationId: FOREIGN_ORG_ID, patientId: FOREIGN_PATIENT_ID, status: "signed" })
				.onConflictDoNothing();
			await tx
				.insert(familyGroups)
				.values({ id: FOREIGN_FAMILY_GROUP_ID, organizationId: FOREIGN_ORG_ID, name: "Чужая Семья Б9", headPatientId: FOREIGN_PATIENT_ID, balanceKopecks: 77700n })
				.onConflictDoNothing();
			await tx
				.insert(clinicHardwareDevices)
				.values({
					id: FOREIGN_DEVICE_ID,
					organizationId: FOREIGN_ORG_ID,
					presetId: "custom",
					name: "Чужое устройство Б9",
					vendor: "Generic",
					category: "visiograph",
				})
				.onConflictDoNothing();
			await tx
				.insert(attachments)
				.values({
					id: FOREIGN_ATTACHMENT_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					visitId: FOREIGN_VISIT_ID,
					fileName: "foreign-b9.png",
					mimeType: "image/png",
					storagePath: "foreign-b9.png",
					sha256: "0000000000000000000000000000000000000000000000000000000000000221",
				})
				.onConflictDoNothing();
			await tx
				.insert(cashBoxes)
				.values({ id: FOREIGN_CASH_BOX_ID, organizationId: FOREIGN_ORG_ID, name: "Чужая Касса Б9", type: "account", isCashless: true, balanceKopecks: 50000n })
				.onConflictDoNothing();
			await tx
				.insert(cashOperations)
				.values({
					id: FOREIGN_EXPENSE_ID,
					organizationId: FOREIGN_ORG_ID,
					cashBoxId: FOREIGN_CASH_BOX_ID,
					operationType: "expense",
					amountKopecks: 1500n,
					balanceBeforeKopecks: 50000n,
					balanceAfterKopecks: 48500n,
					reasonText: "Чужой расход Б9",
					metadata: { expenseDate: "2026-08-10" },
				})
				.onConflictDoNothing();
		});

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: OWNER_USER_ID, fullName: "Владелец Б9", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		});
		ownerToken = ownerIssued.staffToken;
		ownerSessionId = ownerIssued.sessionId;

		adminToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: ADMIN_USER_ID, fullName: "Админ Б9", role: "admin", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		registrarToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: REGISTRAR_USER_ID, fullName: "Регистратор Б9", role: "registrar", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		curatorToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: CURATOR_USER_ID, fullName: "Куратор Б9", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		doctorMultiToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: DOCTOR_MULTI_USER_ID, fullName: "Врач Мульти Б9", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		marketerToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: MARKETER_USER_ID, fullName: "Маркетолог Б9", role: "marketer", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;

		revokedStaffToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: REVOKED_USER_ID, fullName: "Отозванный Б9", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_USER_ID,
			reason: "h221_regression_revoked_probe",
		});

		soloDoctorToken = (await issueStaffSession({
			organizationId: SOLO_ORG_ID,
			user: { id: SOLO_DOCTOR_USER_ID, fullName: "Соло Врач Б9", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		soloClinicToken = signToken({ organizationId: SOLO_ORG_ID }, authTokenSecret());

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await app.register(registerHardwareRoutes);
		registerFamilyGroupReadRoutes(app);
		registerFamilyWalletRoutes(app);
		registerFileUploadRoutes(app);
		registerPatientAttachmentsRoutes(app);
		registerVisitAttachmentsRoutes(app);
		await registerFiscalReceiptRoutes(app);
		await app.register(registerExpensesRoutes);
		await registerExportRoutes(app);
		await registerFinancialPnlRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		for (const uid of [
			OWNER_USER_ID,
			ADMIN_USER_ID,
			REGISTRAR_USER_ID,
			CURATOR_USER_ID,
			DOCTOR_MULTI_USER_ID,
			MARKETER_USER_ID,
			REVOKED_USER_ID,
		]) {
			invalidateStaffSessionCache(uid, ORG_ID);
		}
		invalidateStaffSessionCache(SOLO_DOCTOR_USER_ID, SOLO_ORG_ID);
		invalidateStaffSessionCache(FOREIGN_OWNER_ID, FOREIGN_ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, SOLO_ORG_ID, FOREIGN_ORG_ID]);

		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevClinicEncryptionKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevClinicEncryptionKey;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with missing/forged/valid x-dente-admin-secret returns 401/403 without OrgRequired leak", async () => {
		for (const probe of ALL_HARDENED_PROBES) {
			for (const secretHeader of ["", "forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						...(secretHeader ? { "x-dente-admin-secret": secretHeader } : {}),
						"idempotency-key": generateUuidV7(),
					},
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.equal(
					res.statusCode === 401 || res.statusCode === 403,
					true,
					`${probe.label} (${secretHeader || "none"}): expected 401/403, got ${res.statusCode} (${res.body})`,
				);
				assert.equal(
					res.body.includes("OrgRequired"),
					false,
					`${probe.label}: admin secret bypassed AuthRequired into OrgRequired`,
				);
			}
		}
	});

	test("NODE_ENV=production: clinicToken + valid x-dente-admin-secret without staffToken returns 401 StaffAuthRequired on staff-strict routes", async () => {
		for (const probe of STAFF_STRICT_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": ADMIN_SECRET,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 401 || res.statusCode === 403,
				true,
				`${probe.label}: expected 401/403 without staffToken, got ${res.statusCode} (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				true,
				`${probe.label}: expected StaffAuthRequired without staffToken, got ${res.body}`,
			);
		}
	});

	test("NODE_ENV=production: revoked staff session returns 401 across all 11 domains even with valid admin secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "hardware devices", method: "GET", url: "/api/hardware/devices?scope=configured" },
			{ label: "hardware self-heal", method: "POST", url: "/api/hardware/self-heal", payload: {} },
			{ label: "family list", method: "GET", url: "/api/finance/family" },
			{ label: "family history", method: "GET", url: `/api/finance/family/${OWN_FAMILY_GROUP_ID}/history` },
			{ label: "family tax-certificates", method: "GET", url: `/api/finance/family/${OWN_FAMILY_GROUP_ID}/tax-certificates` },
			{ label: "attachment download", method: "GET", url: `/api/attachments/${DUMMY_UUID}/download` },
			{ label: "patient attachments get", method: "GET", url: `/api/patients/${DUMMY_UUID}/attachments` },
			{ label: "visit attachments get", method: "GET", url: `/api/files/visits/${DUMMY_UUID}/attachments` },
			{ label: "cloudKkt status", method: "GET", url: "/api/fiscal/cloud/cloud_kassir/status/probe-1" },
			{ label: "fiscal queue", method: "GET", url: "/api/fiscal/queue" },
			{ label: "expenses list", method: "GET", url: "/api/expenses" },
			{ label: "export patients", method: "GET", url: "/api/export/patients?format=json" },
			{ label: "export leads", method: "GET", url: "/api/export/leads?format=json" },
			{ label: "reports pnl", method: "GET", url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31" },
		];
		for (const probe of sampleProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: revokedStaffToken,
					"x-dente-admin-secret": ADMIN_SECRET,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.label}: revoked session must return 401, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: RBAC Mandate 8n blocks admin/registrar/curator/multi-chair doctor on P&L, marketer on export/family finance, doctor on delete expense; allows solo_doctor", async () => {
		for (const [label, token] of [
			["admin", adminToken],
			["registrar", registrarToken],
			["curator", curatorToken],
			["doctor_multi", doctorMultiToken],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: token,
				},
			});
			assert.equal(res.statusCode, 403, `financialPnl for ${label}: expected 403, got ${res.statusCode} (${res.body})`);
		}

		for (const [label, url] of [
			["marketer export patients", "/api/export/patients?format=json"],
			["marketer family history", `/api/finance/family/${OWN_FAMILY_GROUP_ID}/history`],
			["marketer family tax-certificates", `/api/finance/family/${OWN_FAMILY_GROUP_ID}/tax-certificates`],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: marketerToken,
				},
			});
			assert.equal(res.statusCode, 403, `${label}: expected 403, got ${res.statusCode} (${res.body})`);
		}

		const doctorDelRes = await app.inject({
			method: "DELETE",
			url: `/api/expenses/${OWN_EXPENSE_ID}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorMultiToken,
				"idempotency-key": generateUuidV7(),
			},
		});
		assert.equal(doctorDelRes.statusCode, 403, `doctor delete expense: expected 403, got ${doctorDelRes.statusCode} (${doctorDelRes.body})`);

		const soloPnlRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl?from=2026-08-01&to=2026-08-31",
			headers: {
				[CLINIC_TOKEN_HEADER]: soloClinicToken,
				[STAFF_TOKEN_HEADER]: soloDoctorToken,
			},
		});
		assert.equal(soloPnlRes.statusCode, 200, `solo_doctor P&L must return 200, got ${soloPnlRes.statusCode} (${soloPnlRes.body})`);
	});

	test("NODE_ENV=production: foreign organizationId token and foreign tenant resources are rejected (401/403/404)", async () => {
		const foreignOrgToken = signToken(
			{
				userId: OWNER_USER_ID,
				organizationId: FOREIGN_ORG_ID,
				role: "owner",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
				sessionId: ownerSessionId,
			},
			authTokenSecret(),
		);
		for (const url of [
			"/api/hardware/devices?scope=configured",
			"/api/finance/family",
			"/api/expenses",
			"/api/export/patients?format=json",
			"/api/reports/pnl?from=2026-08-01&to=2026-08-31",
			"/api/fiscal/queue",
		]) {
			const mismatchRes = await app.inject({
				method: "GET",
				url,
				headers: {
					[STAFF_TOKEN_HEADER]: foreignOrgToken,
					"x-organization-id": FOREIGN_ORG_ID,
				},
			});
			assert.equal(
				mismatchRes.statusCode === 401 || mismatchRes.statusCode === 403,
				true,
				`${url}: expected 401/403 on mismatched org staffToken, got ${mismatchRes.statusCode} (${mismatchRes.body})`,
			);
		}

		for (const probe of FOREIGN_TENANT_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 403 || res.statusCode === 404,
				true,
				`${probe.label}: expected 403/404 for foreign resource, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: active owner staffToken + clinicToken pass authentication on every hardened route and return 200 on core reads", async () => {
		for (const probe of ALL_HARDENED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${probe.label}: valid active owner returned 401 (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				false,
				`${probe.label}: valid active owner hit StaffAuthRequired`,
			);
			assert.equal(
				res.body.includes("AuthRequired"),
				false,
				`${probe.label}: valid active owner hit AuthRequired`,
			);
		}

		for (const url of [
			"/api/hardware/devices?scope=configured",
			"/api/finance/family",
			`/api/finance/family/${OWN_FAMILY_GROUP_ID}`,
			`/api/finance/family/${OWN_FAMILY_GROUP_ID}/history`,
			"/api/fiscal/queue",
			"/api/expenses",
			"/api/export/patients?format=json",
			"/api/export/leads?format=json",
			"/api/reports/pnl?from=2026-08-01&to=2026-08-31",
		]) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
				},
			});
			assert.equal(res.statusCode, 200, `${url}: expected 200 for active owner, got ${res.statusCode} (${res.body})`);
		}
	});
});
