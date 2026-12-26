import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	periodontogramSnapshots,
	users,
} from "../db/schema.js";
import { registerPatientDuplicateRoutes } from "../routes/patientDuplicates.js";
import { registerInviteRoutes } from "../routes/patientRecall/inviteRoutes.js";
import { registerStatusRoutes } from "../routes/patientRecall/statusRoutes.js";
import { registerPediatricDiplomaRoutes } from "../routes/pediatric/pediatricDiplomaRoutes.js";
import { registerPediatricIndicesRoutes } from "../routes/pediatric/pediatricIndicesRoutes.js";
import { registerPeriodontogramRoutes } from "../routes/periodontogram/index.js";
import { registerPhotoBridgeSessionRoutes } from "../routes/photoBridgeModules/photoBridgeSessionRoutes.js";
import { registerRadiologyDicomRoutes } from "../routes/radiology/dicomReceiverRoutes.js";
import { registerRadiology3dRoutes } from "../routes/radiology3dRoutes.js";
import { registerClinicalWorkloadReportsRoutes } from "../routes/reports/clinicalWorkloadReportsRoutes.js";
import { registerDoctorPerformancePayrollRoutes } from "../routes/reports/doctorPerformancePayrollRoutes.js";
import { registerRevenueAndDebtReportsRoutes } from "../routes/reports/revenueAndDebtReportsRoutes.js";
import { registerScheduleClipboardRoutes } from "../routes/scheduleModules/scheduleClipboardRoutes.js";
import { registerScheduleDoctorShiftsRoutes } from "../routes/scheduleModules/scheduleDoctorShiftsRoutes.js";
import { resetKeyRingCacheForTests } from "../security/keyRing.js";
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

const FIXTURE_NS = "helium226BypassBatch12";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const SOLO_ORG_ID = fixtureUuid(FIXTURE_NS, 3);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 10);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 11);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 12);
const DOCTOR_USER_ID = fixtureUuid(FIXTURE_NS, 13);
const ADMIN_USER_ID = fixtureUuid(FIXTURE_NS, 14);
const REGISTRAR_USER_ID = fixtureUuid(FIXTURE_NS, 15);
const CURATOR_USER_ID = fixtureUuid(FIXTURE_NS, 16);
const MARKETER_USER_ID = fixtureUuid(FIXTURE_NS, 17);
const ACCOUNTANT_USER_ID = fixtureUuid(FIXTURE_NS, 18);
const NON_MED_OWNER_ID = fixtureUuid(FIXTURE_NS, 19);
const SOLO_DOCTOR_USER_ID = fixtureUuid(FIXTURE_NS, 20);
const OWN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 30);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 31);
const FOREIGN_SNAPSHOT_ID = fixtureUuid(FIXTURE_NS, 32);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000226";
const DUMMY_BRIDGE_TOKEN = "0123456789abcdef0123456789abcdef";
const ADMIN_SECRET = "h226-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h226-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_ENCRYPTION_KEY = "h226-prod-encryption-key-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
	readonly headers?: Record<string, string>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// patientDuplicates (1)
	{ label: "patient duplicates list", method: "GET", url: "/api/patients/duplicates" },
	{ label: "patient duplicates by id", method: "GET", url: `/api/patients/${DUMMY_UUID}/duplicates` },
	{ label: "patient duplicates merge", method: "POST", url: "/api/patients/duplicates/merge", payload: {} },
	{ label: "patient duplicates dismiss", method: "POST", url: "/api/patients/duplicates/dismiss", payload: {} },
	// patientRecall inviteRoutes + statusRoutes (2; candidateRoutes skipped — dirty peer file)
	{ label: "recalls invite", method: "POST", url: "/api/recalls/invite", payload: {} },
	{ label: "recall-candidates invite", method: "POST", url: "/api/patients/recall-candidates/invite", payload: {} },
	{ label: "recalls status patch", method: "PATCH", url: `/api/recalls/${DUMMY_UUID}/status`, payload: {} },
	// pediatric (2)
	{ label: "pediatric diploma get", method: "GET", url: `/api/patients/${DUMMY_UUID}/pediatric/bravery-diploma` },
	{ label: "pediatric diploma post", method: "POST", url: `/api/patients/${DUMMY_UUID}/pediatric/bravery-diploma`, payload: {} },
	{ label: "pediatric parent-memo get", method: "GET", url: `/api/patients/${DUMMY_UUID}/pediatric/parent-memo` },
	{ label: "pediatric parent-memo post", method: "POST", url: `/api/patients/${DUMMY_UUID}/pediatric/parent-memo`, payload: {} },
	{ label: "pediatric legal-rep get", method: "GET", url: `/api/patients/${DUMMY_UUID}/pediatric/legal-representative` },
	{ label: "pediatric legal-rep post", method: "POST", url: `/api/patients/${DUMMY_UUID}/pediatric/legal-representative`, payload: {} },
	{ label: "pediatric indices get", method: "GET", url: `/api/patients/${DUMMY_UUID}/pediatric/indices` },
	// periodontogram (5 files)
	{ label: "perio patient get", method: "GET", url: `/api/periodontogram/${OWN_PATIENT_ID}` },
	{ label: "perio patient post", method: "POST", url: `/api/periodontogram/${OWN_PATIENT_ID}`, payload: {} },
	{ label: "perio schedule spt recall", method: "POST", url: `/api/periodontogram/${OWN_PATIENT_ID}/schedule-spt-recall`, payload: {} },
	{ label: "perio patient snapshots get", method: "GET", url: `/api/periodontogram/patients/${OWN_PATIENT_ID}/snapshots` },
	{ label: "perio healing timeline get", method: "GET", url: `/api/periodontogram/patients/${OWN_PATIENT_ID}/healing-timeline` },
	{ label: "perio draft get", method: "GET", url: `/api/periodontogram/patients/${OWN_PATIENT_ID}/draft` },
	{ label: "perio draft post", method: "POST", url: `/api/periodontogram/patients/${OWN_PATIENT_ID}/draft`, payload: {} },
	{ label: "perio snapshot get", method: "GET", url: `/api/periodontogram/snapshots/${DUMMY_UUID}` },
	{ label: "perio snapshot close", method: "POST", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/close`, payload: {} },
	{ label: "perio snapshot delete", method: "DELETE", url: `/api/periodontogram/snapshots/${DUMMY_UUID}` },
	{ label: "perio tooth patch", method: "PATCH", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/teeth/11`, payload: {} },
	{ label: "perio teeth batch patch", method: "PATCH", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/teeth`, payload: { teeth: [] } },
	{ label: "perio sites batch patch", method: "PATCH", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/sites`, payload: { sites: [] } },
	{ label: "perio site single patch", method: "PATCH", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/teeth/11/sites/MV`, payload: {} },
	// photoBridgeSessionRoutes (1)
	{ label: "photo-bridge session post", method: "POST", url: "/api/photo-bridge/session", payload: {} },
	{ label: "photo-bridge poll get", method: "GET", url: `/api/photo-bridge/poll/${DUMMY_BRIDGE_TOKEN}` },
	// radiology/dicomReceiverRoutes (1; side-effect-free payloads for active owner pass)
	{ label: "dicom server status", method: "GET", url: "/api/radiology/dicom/server/status" },
	{ label: "dicom server start", method: "POST", url: "/api/radiology/dicom/server/start", payload: { port: 0 } },
	{ label: "dicom server stop", method: "POST", url: "/api/radiology/dicom/server/stop", headers: { "idempotency-key": "invalid-idem" }, payload: {} },
	{ label: "dicom bridge start", method: "POST", url: "/api/radiology/dicom/bridge/start", payload: { watchDirectory: "../../invalid" } },
	{ label: "dicom bridge stop", method: "POST", url: "/api/radiology/dicom/bridge/stop", headers: { "idempotency-key": "invalid-idem" }, payload: {} },
	{ label: "dicom bridge scan-now", method: "POST", url: "/api/radiology/dicom/bridge/scan-now", payload: { directoryPath: "../../invalid" } },
	{ label: "dicom ae-routes get", method: "GET", url: "/api/radiology/dicom/ae-routes" },
	{ label: "dicom ae-routes put", method: "PUT", url: "/api/radiology/dicom/ae-routes", payload: { routes: "invalid" } },
	{ label: "external-media scan", method: "POST", url: "/api/radiology/external-media/scan", payload: {} },
	{ label: "external-media import", method: "POST", url: "/api/radiology/external-media/import", payload: {} },
	// radiology3dRoutes (1)
	{ label: "cbct digital-plan get", method: "GET", url: `/api/imaging/cbct/${DUMMY_UUID}/digital-plan` },
	{ label: "cbct stl-registration put", method: "PUT", url: "/api/imaging/cbct/stl-registration", payload: {} },
	{ label: "cbct multi-implant-plan put", method: "PUT", url: `/api/imaging/cbct/${DUMMY_UUID}/multi-implant-plan`, payload: {} },
	{ label: "cbct sinus-gbr-assess post", method: "POST", url: "/api/imaging/cbct/sinus-gbr-assess", payload: {} },
	{ label: "cbct endo-critic post", method: "POST", url: "/api/imaging/cbct/endo-critic", payload: {} },
	{ label: "cbct sinus-gbr-critic post", method: "POST", url: "/api/imaging/cbct/sinus-gbr-critic", payload: {} },
	{ label: "cbct multi-implant-critic post", method: "POST", url: "/api/imaging/cbct/multi-implant-critic", payload: {} },
	{ label: "cbct surgical-guide send-to-lab", method: "POST", url: `/api/imaging/cbct/${DUMMY_UUID}/surgical-guide/send-to-lab`, payload: {} },
	// reports (3 files)
	{ label: "reports chairs", method: "GET", url: "/api/reports/chairs" },
	{ label: "reports appointments", method: "GET", url: "/api/reports/appointments" },
	{ label: "reports reminder-effect", method: "GET", url: "/api/reports/reminder-effect" },
	{ label: "reports patient-flow", method: "GET", url: "/api/reports/patient-flow" },
	{ label: "reports schedule-load", method: "GET", url: "/api/reports/schedule-load" },
	{ label: "reports doctors", method: "GET", url: "/api/reports/doctors" },
	{ label: "reports services", method: "GET", url: "/api/reports/services" },
	{ label: "reports revenue", method: "GET", url: "/api/reports/revenue" },
	{ label: "reports financial-summary", method: "GET", url: "/api/reports/financial-summary" },
	{ label: "reports receivables", method: "GET", url: "/api/reports/receivables" },
	{ label: "reports summary", method: "GET", url: "/api/reports/summary" },
	// scheduleModules (2; slotLeaseRoutes skipped — dirty peer file)
	{ label: "schedule clipboard get", method: "GET", url: "/api/schedule/clipboard-items" },
	{ label: "schedule clipboard post", method: "POST", url: "/api/schedule/clipboard-items", payload: {} },
	{ label: "schedule clipboard delete", method: "DELETE", url: `/api/schedule/clipboard-items/${DUMMY_UUID}` },
	{ label: "schedule clipboard paste", method: "POST", url: `/api/schedule/clipboard-items/${DUMMY_UUID}/paste`, payload: {} },
	{ label: "schedule urgent-requests get", method: "GET", url: "/api/schedule/urgent-schedule-requests" },
	{ label: "schedule urgent-requests resolve", method: "PATCH", url: `/api/schedule/urgent-schedule-requests/${DUMMY_UUID}/resolve`, payload: {} },
	{ label: "schedule shifts get", method: "GET", url: "/api/schedule/shifts" },
	{ label: "schedule shifts post", method: "POST", url: "/api/schedule/shifts", payload: {} },
];

const STAFF_REQUIRED_PROBES: readonly RouteProbe[] = [
	{ label: "pediatric diploma get", method: "GET", url: `/api/patients/${OWN_PATIENT_ID}/pediatric/bravery-diploma` },
	{ label: "pediatric diploma post", method: "POST", url: `/api/patients/${OWN_PATIENT_ID}/pediatric/bravery-diploma`, payload: {} },
	{ label: "pediatric indices get", method: "GET", url: `/api/patients/${OWN_PATIENT_ID}/pediatric/indices` },
	{ label: "perio draft post", method: "POST", url: `/api/periodontogram/patients/${OWN_PATIENT_ID}/draft`, payload: {} },
	{ label: "perio snapshot close", method: "POST", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/close`, payload: {} },
	{ label: "perio snapshot delete", method: "DELETE", url: `/api/periodontogram/snapshots/${DUMMY_UUID}` },
	{ label: "perio tooth patch", method: "PATCH", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/teeth/11`, payload: {} },
	{ label: "perio sites patch", method: "PATCH", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/sites`, payload: { sites: [] } },
	{ label: "dicom server start", method: "POST", url: "/api/radiology/dicom/server/start", payload: { port: 0 } },
	{ label: "dicom ae-routes put", method: "PUT", url: "/api/radiology/dicom/ae-routes", payload: { routes: [] } },
	{ label: "reports chairs", method: "GET", url: "/api/reports/chairs" },
	{ label: "reports doctors", method: "GET", url: "/api/reports/doctors" },
	{ label: "reports revenue", method: "GET", url: "/api/reports/revenue" },
	{ label: "reports financial-summary", method: "GET", url: "/api/reports/financial-summary" },
	{ label: "reports receivables", method: "GET", url: "/api/reports/receivables" },
	{ label: "reports summary", method: "GET", url: "/api/reports/summary" },
];

const PNL_PATHS = [
	"/api/reports/revenue",
	"/api/reports/financial-summary",
	"/api/reports/receivables",
	"/api/reports/summary",
] as const;

const PERIO_READ_PATHS = [
	`/api/periodontogram/${OWN_PATIENT_ID}`,
	`/api/periodontogram/patients/${OWN_PATIENT_ID}/snapshots`,
	`/api/periodontogram/patients/${OWN_PATIENT_ID}/healing-timeline`,
	`/api/periodontogram/patients/${OWN_PATIENT_ID}/draft`,
	`/api/periodontogram/snapshots/${DUMMY_UUID}`,
] as const;

const FOREIGN_TENANT_PROBES: readonly RouteProbe[] = [
	{ label: "foreign patient duplicates", method: "GET", url: `/api/patients/${FOREIGN_PATIENT_ID}/duplicates` },
	{ label: "foreign recall invite", method: "POST", url: "/api/recalls/invite", payload: { patientId: FOREIGN_PATIENT_ID, channel: "sms", body: "Тестовое приглашение на осмотр" } },
	{ label: "foreign recall status", method: "PATCH", url: `/api/recalls/${FOREIGN_PATIENT_ID}/status`, payload: { status: "confirmed" } },
	{ label: "foreign pediatric diploma", method: "GET", url: `/api/patients/${FOREIGN_PATIENT_ID}/pediatric/bravery-diploma` },
	{ label: "foreign pediatric memo", method: "GET", url: `/api/patients/${FOREIGN_PATIENT_ID}/pediatric/parent-memo` },
	{ label: "foreign pediatric legal-rep", method: "GET", url: `/api/patients/${FOREIGN_PATIENT_ID}/pediatric/legal-representative` },
	{ label: "foreign perio patient get", method: "GET", url: `/api/periodontogram/${FOREIGN_PATIENT_ID}` },
	{ label: "foreign perio snapshots get", method: "GET", url: `/api/periodontogram/patients/${FOREIGN_PATIENT_ID}/snapshots` },
	{ label: "foreign perio snapshot get", method: "GET", url: `/api/periodontogram/snapshots/${FOREIGN_SNAPSHOT_ID}` },
	{ label: "foreign perio snapshot close", method: "POST", url: `/api/periodontogram/snapshots/${FOREIGN_SNAPSHOT_ID}/close`, payload: {} },
	{ label: "foreign perio snapshot delete", method: "DELETE", url: `/api/periodontogram/snapshots/${FOREIGN_SNAPSHOT_ID}` },
	{ label: "foreign photo-bridge session", method: "POST", url: "/api/photo-bridge/session", payload: { patientId: FOREIGN_PATIENT_ID } },
];

describe("Helium-226 allowAdminSecretBypass Batch 12 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let soloClinicToken = "";
	let ownerToken = "";
	let ownerSessionId = "";
	let revokedToken = "";
	let doctorToken = "";
	let soloDoctorToken = "";
	let adminToken = "";
	let registrarToken = "";
	let curatorToken = "";
	let marketerToken = "";
	let accountantToken = "";
	let nonMedOwnerToken = "";

	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevEncryptionKey = process.env.CLINIC_ENCRYPTION_KEY;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID, SOLO_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Helium-226 Batch 12 Clinic", inn: "7700000226", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{ id: OWNER_USER_ID, organizationId: ORG_ID, fullName: "Владелец Б12", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
					{ id: REVOKED_USER_ID, organizationId: ORG_ID, fullName: "Отозванная Сессия Б12", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
					{ id: DOCTOR_USER_ID, organizationId: ORG_ID, fullName: "Врач Б12", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
					{ id: ADMIN_USER_ID, organizationId: ORG_ID, fullName: "Админ Б12", role: "admin", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: REGISTRAR_USER_ID, organizationId: ORG_ID, fullName: "Регистратор Б12", role: "registrar", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: CURATOR_USER_ID, organizationId: ORG_ID, fullName: "Куратор Б12", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: MARKETER_USER_ID, organizationId: ORG_ID, fullName: "Маркетолог Б12", role: "marketer", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: ACCOUNTANT_USER_ID, organizationId: ORG_ID, fullName: "Бухгалтер Б12", role: "accountant", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: NON_MED_OWNER_ID, organizationId: ORG_ID, fullName: "Владелец Инвестор Б12", role: "owner", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({ id: OWN_PATIENT_ID, organizationId: ORG_ID, fullName: "Свой Пациент Б12", phone: "+79000000226", status: "active" })
				.onConflictDoNothing();
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: FOREIGN_ORG_ID, name: "Helium-226 Foreign Clinic", inn: "7700000227", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({ id: FOREIGN_OWNER_ID, organizationId: FOREIGN_ORG_ID, fullName: "Чужой Владелец Б12", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({ id: FOREIGN_PATIENT_ID, organizationId: FOREIGN_ORG_ID, fullName: "Чужой Пациент Б12", phone: "+79000000227", status: "active" })
				.onConflictDoNothing();
			await tx
				.insert(periodontogramSnapshots)
				.values({
					id: FOREIGN_SNAPSHOT_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					status: "draft",
					recordedAt: new Date(),
					recordedByUserId: FOREIGN_OWNER_ID,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(SOLO_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: SOLO_ORG_ID, name: "Helium-226 Solo Clinic", inn: "7700000228", clinicMode: "solo_doctor" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({ id: SOLO_DOCTOR_USER_ID, organizationId: SOLO_ORG_ID, fullName: "Соло Врач Б12", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true })
				.onConflictDoNothing();
		});

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: OWNER_USER_ID, fullName: "Владелец Б12", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		});
		ownerToken = ownerIssued.staffToken;
		ownerSessionId = ownerIssued.sessionId;

		const revokedIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: REVOKED_USER_ID, fullName: "Отозванная Сессия Б12", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		});
		revokedToken = revokedIssued.staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_USER_ID,
			reason: "h226_regression_revoked_probe",
		});

		doctorToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: DOCTOR_USER_ID, fullName: "Врач Б12", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		adminToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: ADMIN_USER_ID, fullName: "Админ Б12", role: "admin", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		registrarToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: REGISTRAR_USER_ID, fullName: "Регистратор Б12", role: "registrar", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		curatorToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: CURATOR_USER_ID, fullName: "Куратор Б12", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		marketerToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: MARKETER_USER_ID, fullName: "Маркетолог Б12", role: "marketer", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		accountantToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: ACCOUNTANT_USER_ID, fullName: "Бухгалтер Б12", role: "accountant", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		nonMedOwnerToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: NON_MED_OWNER_ID, fullName: "Владелец Инвестор Б12", role: "owner", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;
		soloDoctorToken = (await issueStaffSession({
			organizationId: SOLO_ORG_ID,
			user: { id: SOLO_DOCTOR_USER_ID, fullName: "Соло Врач Б12", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		soloClinicToken = signToken({ organizationId: SOLO_ORG_ID }, authTokenSecret());

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});

		await registerPatientDuplicateRoutes(app);
		registerInviteRoutes(app);
		registerStatusRoutes(app);
		registerPediatricDiplomaRoutes(app);
		registerPediatricIndicesRoutes(app);
		await registerPeriodontogramRoutes(app);
		registerPhotoBridgeSessionRoutes(app);
		await registerRadiologyDicomRoutes(app);
		await registerRadiology3dRoutes(app);
		await registerClinicalWorkloadReportsRoutes(app);
		await registerDoctorPerformancePayrollRoutes(app);
		await registerRevenueAndDebtReportsRoutes(app);
		await registerScheduleClipboardRoutes(app);
		await registerScheduleDoctorShiftsRoutes(app);

		await app.ready();
	});

	after(async () => {
		await app?.close();
		for (const uid of [
			OWNER_USER_ID,
			REVOKED_USER_ID,
			DOCTOR_USER_ID,
			ADMIN_USER_ID,
			REGISTRAR_USER_ID,
			CURATOR_USER_ID,
			MARKETER_USER_ID,
			ACCOUNTANT_USER_ID,
			NON_MED_OWNER_ID,
		]) {
			invalidateStaffSessionCache(uid, ORG_ID);
		}
		invalidateStaffSessionCache(FOREIGN_OWNER_ID, FOREIGN_ORG_ID);
		invalidateStaffSessionCache(SOLO_DOCTOR_USER_ID, SOLO_ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID, SOLO_ORG_ID]);

		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevEncryptionKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncryptionKey;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with missing/forged/valid x-dente-admin-secret returns 401/403 (no OrgRequired)", async () => {
		for (const probe of HARDENED_PROBES) {
			for (const secretHeader of ["", "forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						...(probe.headers ?? {}),
						...(secretHeader ? { "x-dente-admin-secret": secretHeader } : {}),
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

		// Public mobile camera QR lookup remains reachable (410 expired, never 401).
		const publicRes = await app.inject({
			method: "GET",
			url: `/api/photo-bridge/session/${DUMMY_BRIDGE_TOKEN}`,
		});
		assert.equal(publicRes.statusCode, 410, `public photo-bridge session expected 410, got ${publicRes.statusCode}`);
	});

	test("NODE_ENV=production: clinicToken + valid x-dente-admin-secret without staffToken never grants privilege on protected routes", async () => {
		for (const probe of STAFF_REQUIRED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 401 || res.statusCode === 403,
				true,
				`${probe.label}: clinicToken + adminSecret must return 401/403, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: revoked staff session returns 401 across all Batch 12 modules even with valid admin secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "duplicates", method: "GET", url: "/api/patients/duplicates" },
			{ label: "recall invite", method: "POST", url: "/api/recalls/invite", payload: {} },
			{ label: "recall status", method: "PATCH", url: `/api/recalls/${DUMMY_UUID}/status`, payload: {} },
			{ label: "pediatric diploma", method: "GET", url: `/api/patients/${OWN_PATIENT_ID}/pediatric/bravery-diploma` },
			{ label: "pediatric indices", method: "GET", url: `/api/patients/${OWN_PATIENT_ID}/pediatric/indices` },
			{ label: "perio get", method: "GET", url: `/api/periodontogram/${OWN_PATIENT_ID}` },
			{ label: "perio close", method: "POST", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/close`, payload: {} },
			{ label: "perio site patch", method: "PATCH", url: `/api/periodontogram/snapshots/${DUMMY_UUID}/sites`, payload: { sites: [] } },
			{ label: "photo-bridge session", method: "POST", url: "/api/photo-bridge/session", payload: {} },
			{ label: "photo-bridge poll", method: "GET", url: `/api/photo-bridge/poll/${DUMMY_BRIDGE_TOKEN}` },
			{ label: "dicom status", method: "GET", url: "/api/radiology/dicom/server/status" },
			{ label: "cbct digital-plan", method: "GET", url: `/api/imaging/cbct/${DUMMY_UUID}/digital-plan` },
			{ label: "reports chairs", method: "GET", url: "/api/reports/chairs" },
			{ label: "reports doctors", method: "GET", url: "/api/reports/doctors" },
			{ label: "reports revenue", method: "GET", url: "/api/reports/revenue" },
			{ label: "schedule clipboard", method: "GET", url: "/api/schedule/clipboard-items" },
			{ label: "schedule shifts", method: "GET", url: "/api/schedule/shifts" },
		];
		for (const probe of sampleProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: revokedToken,
					"x-dente-admin-secret": ADMIN_SECRET,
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

	test("NODE_ENV=production: foreign org session mismatch and foreign tenant resources are rejected (401/403/404)", async () => {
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
			"/api/patients/duplicates",
			`/api/periodontogram/${OWN_PATIENT_ID}`,
			"/api/radiology/dicom/server/status",
			"/api/reports/revenue",
			"/api/schedule/shifts",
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

	test("NODE_ENV=production: RBAC (8n) blocks admin/registrar/curator/small_clinic doctor on P&L while allowing owner and solo_doctor", async () => {
		for (const [roleName, token] of [
			["admin", adminToken],
			["registrar", registrarToken],
			["curator", curatorToken],
			["doctor (small_clinic)", doctorToken],
		] as const) {
			for (const url of PNL_PATHS) {
				const res = await app.inject({
					method: "GET",
					url,
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: token,
					},
				});
				assert.equal(
					res.statusCode,
					403,
					`${roleName} on ${url}: expected 403, got ${res.statusCode} (${res.body})`,
				);
			}
		}

		for (const url of PNL_PATHS) {
			const ownerRes = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
				},
			});
			assert.equal(
				ownerRes.statusCode,
				200,
				`owner on ${url}: expected 200, got ${ownerRes.statusCode} (${ownerRes.body})`,
			);

			const soloRes = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: soloClinicToken,
					[STAFF_TOKEN_HEADER]: soloDoctorToken,
				},
			});
			assert.equal(
				soloRes.statusCode,
				200,
				`solo_doctor on ${url}: expected 200, got ${soloRes.statusCode} (${soloRes.body})`,
			);
		}
	});

	test("NODE_ENV=production: periodontogram/* denies non-clinical roles via evaluateClinicalAccess (403) and allows active doctor/owner", async () => {
		for (const [roleName, token] of [
			["admin", adminToken],
			["registrar", registrarToken],
			["curator", curatorToken],
			["marketer", marketerToken],
			["accountant", accountantToken],
			["owner (non-medical)", nonMedOwnerToken],
		] as const) {
			for (const url of PERIO_READ_PATHS) {
				const res = await app.inject({
					method: "GET",
					url,
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: token,
					},
				});
				assert.equal(
					res.statusCode,
					403,
					`${roleName} GET ${url}: expected 403, got ${res.statusCode} (${res.body})`,
				);
			}
		}

		// Non-medical owner must also be blocked on periodontogram writes
		const writeRes = await app.inject({
			method: "POST",
			url: `/api/periodontogram/patients/${OWN_PATIENT_ID}/draft`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: nonMedOwnerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {},
		});
		assert.equal(writeRes.statusCode, 403, `non-medical owner POST draft expected 403, got ${writeRes.statusCode}`);

		// Active doctor passes auth & evaluateClinicalAccess
		const docGetRes = await app.inject({
			method: "GET",
			url: `/api/periodontogram/${OWN_PATIENT_ID}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
			},
		});
		assert.equal(docGetRes.statusCode, 200, `doctor GET perio expected 200, got ${docGetRes.statusCode} (${docGetRes.body})`);
	});

	test("NODE_ENV=production: active owner passes authentication on every hardened Batch 12 route", async () => {
		for (const probe of HARDENED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					...(probe.headers ?? { "idempotency-key": generateUuidV7() }),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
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
	});
});
