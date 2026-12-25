import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { organizations, patients, users } from "../db/schema.js";
import { registerLicensingRoutes } from "../routes/licensingRoutes.js";
import { registerManagerReportsRoutes } from "../routes/managerReportsRoutes.js";
import { registerMaxRoutes } from "../routes/max.js";
import { registerMessageTemplateRoutes } from "../routes/messageTemplates.js";
import { registerExpressImportRoutes } from "../routes/migrationRoutes/expressImportRoutes.js";
import { registerMigrationBundleRoutes } from "../routes/migrationRoutes/migrationBundleRoutes.js";
import { registerMigrationExecutionRoutes } from "../routes/migrationRoutes/migrationExecutionRoutes.js";
import { registerMigrationStatusRoutes } from "../routes/migrationRoutes/migrationStatusRoutes.js";
import { registerMigrationProgressRoutes } from "../routes/migrationRunRoutes/migrationProgressHandlers.js";
import { registerMigrationRunCoreRoutes } from "../routes/migrationRunRoutes/migrationRunHandlers.js";
import { registerMigrationValidationRoutes } from "../routes/migrationRunRoutes/migrationValidationHandlers.js";
import { registerOmnichannelBotRoutes } from "../routes/omnichannelBots/index.js";
import { registerOnboardingRoutes } from "../routes/onboarding/index.js";
import { registerAlignerRoutes } from "../routes/orthodontics/alignerRoutes.js";
import { registerArchwireRoutes } from "../routes/orthodontics/archwireRoutes.js";
import { registerCephRoutes } from "../routes/orthodontics/cephRoutes.js";
import { registerOutboxAndCampaignRoutes } from "../routes/outbox/outboxAndCampaignRoutes.js";
import { registerTemplateAndSettingsRoutes } from "../routes/outbox/templateAndSettingsRoutes.js";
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

const FIXTURE_NS = "helium225BypassBatch11";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const SOLO_ORG_ID = fixtureUuid(FIXTURE_NS, 3);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 10);
const DOCTOR_USER_ID = fixtureUuid(FIXTURE_NS, 11);
const ADMIN_USER_ID = fixtureUuid(FIXTURE_NS, 12);
const REGISTRAR_USER_ID = fixtureUuid(FIXTURE_NS, 13);
const CURATOR_USER_ID = fixtureUuid(FIXTURE_NS, 14);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 15);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 16);
const SOLO_DOCTOR_USER_ID = fixtureUuid(FIXTURE_NS, 17);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 20);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000225";
const ADMIN_SECRET = "h225-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h225-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_CLINIC_ENCRYPTION_KEY = "h225-prod-encryption-key-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// licensingRoutes (GET status hardened; PUT subscription tested separately as GOV-P0-2 Control Plane channel)
	{ label: "licensing status", method: "GET", url: "/api/licensing/status" },
	{
		label: "licensing offline-certificate",
		method: "POST",
		url: "/api/licensing/offline-certificate",
		payload: {},
	},
	// managerReportsRoutes
	{ label: "manager reports financial", method: "GET", url: "/api/v1/manager/reports/financial" },
	{ label: "manager reports chair-occupancy", method: "GET", url: "/api/v1/manager/reports/chair-occupancy" },
	{ label: "manager reports kpi", method: "GET", url: "/api/v1/manager/reports/kpi" },
	// max.ts
	{ label: "max settings get", method: "GET", url: "/api/max/settings" },
	{ label: "max settings put", method: "PUT", url: "/api/max/settings", payload: {} },
	{ label: "max status get", method: "GET", url: "/api/max/status" },
	{ label: "max send post", method: "POST", url: "/api/max/send", payload: {} },
	// messageTemplates.ts
	{ label: "message-templates list", method: "GET", url: "/api/v1/message-templates" },
	{ label: "message-templates detail", method: "GET", url: `/api/v1/message-templates/${DUMMY_UUID}` },
	{ label: "message-templates create", method: "POST", url: "/api/v1/message-templates", payload: {} },
	{ label: "message-templates update", method: "PUT", url: `/api/v1/message-templates/${DUMMY_UUID}`, payload: {} },
	{ label: "message-templates delete", method: "DELETE", url: `/api/v1/message-templates/${DUMMY_UUID}` },
	{ label: "message-templates render", method: "POST", url: "/api/v1/message-templates/render", payload: {} },
	// migrationRoutes (5 files)
	{ label: "migration express import", method: "POST", url: "/api/migration/import", payload: {} },
	{ label: "migration bundles list", method: "GET", url: "/api/migration/bundles" },
	{ label: "migration bundles create", method: "POST", url: "/api/migration/bundles", payload: {} },
	{ label: "migration bundle detail", method: "GET", url: `/api/migration/bundles/${DUMMY_UUID}` },
	{ label: "migration bundle sources", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/sources`, payload: {} },
	{ label: "migration bundle upload", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/upload`, payload: {} },
	{ label: "migration bundle execute", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/execute`, payload: {} },
	{ label: "migration bundle rollback", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/rollback`, payload: {} },
	{ label: "migration watermarks", method: "GET", url: "/api/migration/watermarks" },
	{ label: "migration bundle probe", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/probe`, payload: {} },
	{ label: "migration bundle clarify", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/clarify`, payload: {} },
	{ label: "migration bundle spec", method: "PUT", url: `/api/migration/bundles/${DUMMY_UUID}/spec`, payload: {} },
	{ label: "migration bundle events", method: "GET", url: `/api/migration/bundles/${DUMMY_UUID}/events?once=true` },
	{ label: "migration bundle reconciliation", method: "GET", url: `/api/migration/bundles/${DUMMY_UUID}/reconciliation` },
	{ label: "migration bundle reconciliation html", method: "GET", url: `/api/migration/bundles/${DUMMY_UUID}/reconciliation.html` },
	{ label: "migration bundle quarantine", method: "GET", url: `/api/migration/bundles/${DUMMY_UUID}/quarantine` },
	{ label: "migration bundle quarantine resolve", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/quarantine/resolve`, payload: {} },
	{ label: "migration analyze", method: "POST", url: "/api/migration/analyze", payload: {} },
	{ label: "migration run", method: "POST", url: "/api/migration/run", payload: {} },
	{ label: "migration rollback", method: "POST", url: "/api/migration/rollback", payload: {} },
	{ label: "migration runs list", method: "GET", url: "/api/migration/runs" },
	{ label: "migration run detail", method: "GET", url: `/api/migration/runs/${DUMMY_UUID}` },
	{ label: "migration run quarantine", method: "GET", url: `/api/migration/runs/${DUMMY_UUID}/quarantine` },
	{ label: "migration run reconciliation csv", method: "GET", url: `/api/migration/runs/${DUMMY_UUID}/reconciliation.csv` },
	// migrationRunRoutes (3 files)
	{ label: "migration run status", method: "GET", url: `/api/migration/${DUMMY_UUID}` },
	{ label: "migration run reconciliation", method: "GET", url: `/api/migration/${DUMMY_UUID}/reconciliation` },
	{ label: "migration worker status", method: "GET", url: "/api/migration/worker/status" },
	{ label: "migration map", method: "POST", url: `/api/migration/${DUMMY_UUID}/map`, payload: {} },
	{ label: "migration stage", method: "POST", url: `/api/migration/${DUMMY_UUID}/stage`, payload: {} },
	{ label: "migration execute", method: "POST", url: `/api/migration/${DUMMY_UUID}/execute`, payload: {} },
	{ label: "migration upload", method: "POST", url: "/api/migration/upload", payload: {} },
	{ label: "migration discover", method: "POST", url: "/api/migration/discover", payload: {} },
	{ label: "migration dicom inspect", method: "POST", url: "/api/migration/dicom/inspect", payload: {} },
	// omnichannelBots/index.ts
	{ label: "bots configs get", method: "GET", url: "/api/bots/configs" },
	{ label: "messengers overview", method: "GET", url: "/api/messengers/overview" },
	{ label: "bots configs post", method: "POST", url: "/api/bots/configs", payload: {} },
	{ label: "bots status", method: "GET", url: "/api/bots/bot-1/status" },
	{ label: "bots export-zip", method: "GET", url: "/api/bots/bot-1/export-zip" },
	{ label: "bots inbox", method: "GET", url: "/api/bots/inbox" },
	{ label: "bots inbox messages", method: "GET", url: "/api/bots/inbox/sender-1/messages" },
	{ label: "bots send-message", method: "POST", url: "/api/bots/send-message", payload: {} },
	{ label: "bots takeover", method: "POST", url: "/api/bots/chats/sender-1/takeover", payload: {} },
	{ label: "bots release", method: "POST", url: "/api/bots/chats/sender-1/release", payload: {} },
	{ label: "bots test-incoming", method: "POST", url: "/api/bots/test-incoming", payload: {} },
	{ label: "bots link-patient", method: "POST", url: "/api/bots/chats/sender-1/link-patient", payload: {} },
	{ label: "bots book-appointment", method: "POST", url: "/api/bots/chats/sender-1/book-appointment", payload: {} },
	// onboarding (2 files)
	{ label: "onboarding status", method: "GET", url: "/api/onboarding/status" },
	{ label: "onboarding complete", method: "POST", url: "/api/onboarding/complete", payload: { profile: { clinicName: "Тест" } } },
	{ label: "onboarding skip", method: "POST", url: "/api/onboarding/skip", payload: {} },
	{ label: "onboarding v2 ai-preview", method: "POST", url: "/api/onboarding/v2/ai-preview", payload: {} },
	{ label: "onboarding v2 complete", method: "POST", url: "/api/onboarding/v2/complete", payload: {} },
	{ label: "onboarding v2 checklist", method: "GET", url: "/api/onboarding/v2/checklist" },
	{ label: "onboarding v2 training-sandbox post", method: "POST", url: "/api/onboarding/v2/training-sandbox", payload: {} },
	{ label: "onboarding v2 training-sandbox delete", method: "DELETE", url: "/api/onboarding/v2/training-sandbox" },
	{ label: "onboarding v2 my-progress get", method: "GET", url: "/api/onboarding/v2/my-progress" },
	{ label: "onboarding v2 my-progress patch", method: "PATCH", url: "/api/onboarding/v2/my-progress", payload: {} },
	// orthodontics (3 files)
	{ label: "ortho progress", method: "GET", url: `/api/orthodontics/${DUMMY_UUID}/progress` },
	{ label: "ortho aligners issue-set", method: "POST", url: `/api/orthodontics/${DUMMY_UUID}/aligners/issue-set`, payload: {} },
	{ label: "ortho archwire-change", method: "POST", url: `/api/orthodontics/${DUMMY_UUID}/archwire-change`, payload: {} },
	{ label: "ortho ligatures-activate", method: "POST", url: `/api/orthodontics/${DUMMY_UUID}/ligatures-activate`, payload: {} },
	{ label: "ortho ceph detect-landmarks", method: "POST", url: "/api/orthodontics/ceph/detect-landmarks", payload: {} },
	{ label: "ortho ceph-analysis post", method: "POST", url: `/api/orthodontics/${DUMMY_UUID}/ceph-analysis`, payload: {} },
	{ label: "ortho ceph-analysis get", method: "GET", url: `/api/orthodontics/${DUMMY_UUID}/ceph-analysis` },
	// outbox (2 files)
	{ label: "outbox list", method: "GET", url: "/api/communications/outbox" },
	{ label: "outbox enqueue", method: "POST", url: "/api/communications/outbox", payload: {} },
	{ label: "outbox cancel", method: "POST", url: `/api/communications/outbox/${DUMMY_UUID}/cancel`, payload: {} },
	{ label: "outbox retry", method: "POST", url: `/api/communications/outbox/${DUMMY_UUID}/retry`, payload: {} },
	{ label: "outbox dispatch", method: "POST", url: "/api/communications/outbox/dispatch", payload: {} },
	{ label: "reminders run", method: "POST", url: "/api/communications/reminders/run", payload: {} },
	{ label: "campaigns list", method: "GET", url: "/api/communications/campaigns" },
	{ label: "campaigns create", method: "POST", url: "/api/communications/campaigns", payload: {} },
	{ label: "campaigns preview", method: "GET", url: `/api/communications/campaigns/${DUMMY_UUID}/preview` },
	{ label: "campaigns launch", method: "POST", url: `/api/communications/campaigns/${DUMMY_UUID}/launch`, payload: {} },
	{ label: "campaigns cancel", method: "POST", url: `/api/communications/campaigns/${DUMMY_UUID}/cancel`, payload: {} },
	{ label: "campaigns progress", method: "GET", url: `/api/communications/campaigns/${DUMMY_UUID}/progress` },
	{ label: "gateway status", method: "GET", url: "/api/communications/gateway-status" },
	{ label: "communications variables", method: "GET", url: "/api/communications/variables" },
	{ label: "communications templates list", method: "GET", url: "/api/communications/templates" },
	{ label: "communications templates create", method: "POST", url: "/api/communications/templates", payload: {} },
	{ label: "communications templates patch", method: "PATCH", url: `/api/communications/templates/${DUMMY_UUID}`, payload: {} },
	{ label: "communications templates preview", method: "POST", url: "/api/communications/templates/preview", payload: {} },
	{ label: "communications settings get", method: "GET", url: "/api/communications/settings" },
	{ label: "communications settings put", method: "PUT", url: "/api/communications/settings", payload: {} },
	{ label: "communications consents get", method: "GET", url: `/api/communications/consents/${DUMMY_UUID}` },
	{ label: "communications consents put", method: "PUT", url: `/api/communications/consents/${DUMMY_UUID}`, payload: {} },
];

const STAFF_REQUIRED_PROBES: readonly RouteProbe[] = [
	{ label: "licensing offline-certificate", method: "POST", url: "/api/licensing/offline-certificate", payload: {} },
	{ label: "manager reports financial", method: "GET", url: "/api/v1/manager/reports/financial" },
	{ label: "manager reports chair-occupancy", method: "GET", url: "/api/v1/manager/reports/chair-occupancy" },
	{ label: "manager reports kpi", method: "GET", url: "/api/v1/manager/reports/kpi" },
	{ label: "max settings put", method: "PUT", url: "/api/max/settings", payload: {} },
	{ label: "migration express import", method: "POST", url: "/api/migration/import", payload: {} },
	{ label: "migration bundles create", method: "POST", url: "/api/migration/bundles", payload: {} },
	{ label: "migration bundle sources", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/sources`, payload: {} },
	{ label: "migration bundle upload", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/upload`, payload: {} },
	{ label: "migration bundle execute", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/execute`, payload: {} },
	{ label: "migration bundle rollback", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/rollback`, payload: {} },
	{ label: "migration bundle probe", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/probe`, payload: {} },
	{ label: "migration bundle clarify", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/clarify`, payload: {} },
	{ label: "migration bundle spec", method: "PUT", url: `/api/migration/bundles/${DUMMY_UUID}/spec`, payload: {} },
	{ label: "migration bundle quarantine resolve", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/quarantine/resolve`, payload: {} },
	{ label: "migration run", method: "POST", url: "/api/migration/run", payload: {} },
	{ label: "migration rollback", method: "POST", url: "/api/migration/rollback", payload: {} },
	{ label: "migration map", method: "POST", url: `/api/migration/${DUMMY_UUID}/map`, payload: {} },
	{ label: "migration stage", method: "POST", url: `/api/migration/${DUMMY_UUID}/stage`, payload: {} },
	{ label: "migration execute", method: "POST", url: `/api/migration/${DUMMY_UUID}/execute`, payload: {} },
	{ label: "migration upload", method: "POST", url: "/api/migration/upload", payload: {} },
	{ label: "migration discover", method: "POST", url: "/api/migration/discover", payload: {} },
	{ label: "migration dicom inspect", method: "POST", url: "/api/migration/dicom/inspect", payload: {} },
	{ label: "onboarding complete", method: "POST", url: "/api/onboarding/complete", payload: {} },
	{ label: "onboarding skip", method: "POST", url: "/api/onboarding/skip", payload: {} },
	{ label: "onboarding v2 complete", method: "POST", url: "/api/onboarding/v2/complete", payload: {} },
	{ label: "onboarding v2 training-sandbox post", method: "POST", url: "/api/onboarding/v2/training-sandbox", payload: {} },
	{ label: "onboarding v2 training-sandbox delete", method: "DELETE", url: "/api/onboarding/v2/training-sandbox" },
	{ label: "onboarding v2 my-progress patch", method: "PATCH", url: "/api/onboarding/v2/my-progress", payload: {} },
];

const FOREIGN_TENANT_PROBES: readonly RouteProbe[] = [
	{ label: "foreign ortho progress", method: "GET", url: `/api/orthodontics/${FOREIGN_PATIENT_ID}/progress` },
	{ label: "foreign ortho ceph-analysis get", method: "GET", url: `/api/orthodontics/${FOREIGN_PATIENT_ID}/ceph-analysis` },
	{ label: "foreign ortho ceph-analysis post", method: "POST", url: `/api/orthodontics/${FOREIGN_PATIENT_ID}/ceph-analysis`, payload: { landmarks: {} } },
	{
		label: "foreign ortho aligners issue-set",
		method: "POST",
		url: `/api/orthodontics/${FOREIGN_PATIENT_ID}/aligners/issue-set`,
		payload: { alignerCount: 2, wearDaysPerAligner: 14 },
	},
	{
		label: "foreign ortho archwire-change",
		method: "POST",
		url: `/api/orthodontics/${FOREIGN_PATIENT_ID}/archwire-change`,
		payload: { arch: "upper", material: "NiTi", section: "0.014" },
	},
	{
		label: "foreign ortho ligatures-activate",
		method: "POST",
		url: `/api/orthodontics/${FOREIGN_PATIENT_ID}/ligatures-activate`,
		payload: {},
	},
	{
		label: "foreign outbox consents put",
		method: "PUT",
		url: `/api/communications/consents/${FOREIGN_PATIENT_ID}`,
		payload: { entries: [{ channel: "sms", scope: "service", state: "granted", source: "operator" }] },
	},
	{
		label: "foreign max send",
		method: "POST",
		url: "/api/max/send",
		payload: { patientId: FOREIGN_PATIENT_ID, message: "Проверка изоляции" },
	},
];

describe("Helium-225 allowAdminSecretBypass Batch 11 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let soloClinicToken = "";
	let ownerToken = "";
	let ownerSessionId = "";
	let doctorToken = "";
	let adminToken = "";
	let registrarToken = "";
	let curatorToken = "";
	let soloDoctorToken = "";
	let revokedStaffToken = "";
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevClinicEncKey = process.env.CLINIC_ENCRYPTION_KEY;
	const prevClinicEncKeys = process.env.CLINIC_ENCRYPTION_KEYS;
	const prevEncKeysJson = process.env.DENTE_ENCRYPTION_KEYS_JSON;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_CLINIC_ENCRYPTION_KEY;
		delete process.env.CLINIC_ENCRYPTION_KEYS;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID, SOLO_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Helium-225 Batch 11 Clinic", inn: "7700000225", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{ id: OWNER_USER_ID, organizationId: ORG_ID, fullName: "Владелец Б11", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
					{ id: DOCTOR_USER_ID, organizationId: ORG_ID, fullName: "Врач Б11", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
					{ id: ADMIN_USER_ID, organizationId: ORG_ID, fullName: "Администратор Б11", role: "admin", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: REGISTRAR_USER_ID, organizationId: ORG_ID, fullName: "Регистратор Б11", role: "registrar", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: CURATOR_USER_ID, organizationId: ORG_ID, fullName: "Куратор Б11", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: REVOKED_USER_ID, organizationId: ORG_ID, fullName: "Отозванная Сессия Б11", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(SOLO_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: SOLO_ORG_ID, name: "Helium-225 Solo Doctor Cabinet", inn: "7700000227", clinicMode: "solo_doctor" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: SOLO_DOCTOR_USER_ID,
					organizationId: SOLO_ORG_ID,
					fullName: "Соло Врач Б11",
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
				.values({ id: FOREIGN_ORG_ID, name: "Helium-225 Foreign Clinic", inn: "7700000226", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_OWNER_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Владелец Б11",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: FOREIGN_PATIENT_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Пациент Б11",
					phone: "+79000000225",
					status: "active",
				})
				.onConflictDoNothing();
		});

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: OWNER_USER_ID, fullName: "Владелец Б11", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		});
		ownerToken = ownerIssued.staffToken;
		ownerSessionId = ownerIssued.sessionId;

		doctorToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: DOCTOR_USER_ID, fullName: "Врач Б11", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;

		adminToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: ADMIN_USER_ID, fullName: "Администратор Б11", role: "admin", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;

		registrarToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: REGISTRAR_USER_ID, fullName: "Регистратор Б11", role: "registrar", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;

		curatorToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: CURATOR_USER_ID, fullName: "Куратор Б11", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;

		soloDoctorToken = (await issueStaffSession({
			organizationId: SOLO_ORG_ID,
			user: { id: SOLO_DOCTOR_USER_ID, fullName: "Соло Врач Б11", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;

		revokedStaffToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: REVOKED_USER_ID, fullName: "Отозванная Сессия Б11", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_USER_ID,
			reason: "h225_regression_revoked_probe",
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		soloClinicToken = signToken({ organizationId: SOLO_ORG_ID }, authTokenSecret());

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});

		await registerLicensingRoutes(app);
		await registerManagerReportsRoutes(app);
		await app.register(registerMaxRoutes);
		await registerMessageTemplateRoutes(app);
		await registerExpressImportRoutes(app);
		await registerMigrationBundleRoutes(app);
		await registerMigrationExecutionRoutes(app);
		await registerMigrationStatusRoutes(app);
		registerMigrationProgressRoutes(app);
		registerMigrationRunCoreRoutes(app);
		registerMigrationValidationRoutes(app);
		await registerOmnichannelBotRoutes(app);
		await registerOnboardingRoutes(app);
		registerAlignerRoutes(app);
		registerArchwireRoutes(app);
		registerCephRoutes(app);
		await registerOutboxAndCampaignRoutes(app);
		await registerTemplateAndSettingsRoutes(app);

		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_USER_ID, ORG_ID);
		invalidateStaffSessionCache(DOCTOR_USER_ID, ORG_ID);
		invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(REGISTRAR_USER_ID, ORG_ID);
		invalidateStaffSessionCache(CURATOR_USER_ID, ORG_ID);
		invalidateStaffSessionCache(REVOKED_USER_ID, ORG_ID);
		invalidateStaffSessionCache(SOLO_DOCTOR_USER_ID, SOLO_ORG_ID);
		invalidateStaffSessionCache(FOREIGN_OWNER_ID, FOREIGN_ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID, SOLO_ORG_ID]);
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevClinicEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevClinicEncKey;
		if (prevClinicEncKeys === undefined) delete process.env.CLINIC_ENCRYPTION_KEYS;
		else process.env.CLINIC_ENCRYPTION_KEYS = prevClinicEncKeys;
		if (prevEncKeysJson === undefined) delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		else process.env.DENTE_ENCRYPTION_KEYS_JSON = prevEncKeysJson;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with missing/forged/valid x-dente-admin-secret returns 401/403 without OrgRequired", async () => {
		for (const probe of HARDENED_PROBES) {
			for (const secretHeader of ["", "forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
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
	});

	test("NODE_ENV=production: PUT /api/licensing/subscription preserves GOV-P0-2 Control Plane channel", async () => {
		const payload = {
			planTier: "small_clinic",
			maxChairs: 3,
			maxStaff: 10,
			monthlyPriceKopecks: 990_000,
			features: ["cloud_sync"],
			gracePeriodDays: 14,
		};
		for (const secretHeader of ["", "forged-secret"]) {
			const unauthRes = await app.inject({
				method: "PUT",
				url: "/api/licensing/subscription",
				headers: {
					"content-type": "application/json",
					"idempotency-key": generateUuidV7(),
					...(secretHeader ? { "x-dente-admin-secret": secretHeader } : {}),
				},
				payload,
			});
			assert.equal(unauthRes.statusCode, 401, `expected 401 without valid secret, got ${unauthRes.statusCode}`);
			assert.equal(unauthRes.body.includes("OrgRequired"), false);
		}

		const ownerRes = await app.inject({
			method: "PUT",
			url: "/api/licensing/subscription",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload,
		});
		assert.equal(ownerRes.statusCode, 403, ownerRes.body);
		assert.equal(ownerRes.body.includes("SubscriptionManagedByControlPlane"), true);

		const cpRes = await app.inject({
			method: "PUT",
			url: "/api/licensing/subscription",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"x-dente-admin-secret": ADMIN_SECRET,
				"idempotency-key": generateUuidV7(),
			},
			payload,
		});
		assert.equal(cpRes.statusCode, 200, cpRes.body);
	});

	test("NODE_ENV=production: clinicToken + valid x-dente-admin-secret without staffToken is rejected on all staff-required routes", async () => {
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

	test("NODE_ENV=production: revoked staff session returns 401 across batch 11 modules even with valid admin secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "licensing status", method: "GET", url: "/api/licensing/status" },
			{ label: "manager reports financial", method: "GET", url: "/api/v1/manager/reports/financial" },
			{ label: "max settings get", method: "GET", url: "/api/max/settings" },
			{ label: "message-templates list", method: "GET", url: "/api/v1/message-templates" },
			{ label: "migration express import", method: "POST", url: "/api/migration/import", payload: {} },
			{ label: "migration bundles list", method: "GET", url: "/api/migration/bundles" },
			{ label: "migration bundle probe", method: "POST", url: `/api/migration/bundles/${DUMMY_UUID}/probe`, payload: {} },
			{ label: "migration analyze", method: "POST", url: "/api/migration/analyze", payload: {} },
			{ label: "migration runs list", method: "GET", url: "/api/migration/runs" },
			{ label: "migration worker status", method: "GET", url: "/api/migration/worker/status" },
			{ label: "migration map", method: "POST", url: `/api/migration/${DUMMY_UUID}/map`, payload: {} },
			{ label: "migration discover", method: "POST", url: "/api/migration/discover", payload: {} },
			{ label: "bots configs get", method: "GET", url: "/api/bots/configs" },
			{ label: "onboarding status", method: "GET", url: "/api/onboarding/status" },
			{ label: "onboarding v2 checklist", method: "GET", url: "/api/onboarding/v2/checklist" },
			{ label: "ortho progress", method: "GET", url: `/api/orthodontics/${DUMMY_UUID}/progress` },
			{ label: "ortho archwire-change", method: "POST", url: `/api/orthodontics/${DUMMY_UUID}/archwire-change`, payload: {} },
			{ label: "ortho ceph-analysis get", method: "GET", url: `/api/orthodontics/${DUMMY_UUID}/ceph-analysis` },
			{ label: "outbox list", method: "GET", url: "/api/communications/outbox" },
			{ label: "communications settings get", method: "GET", url: "/api/communications/settings" },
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

	test("NODE_ENV=production: foreign tenant session and foreign tenant resources are rejected (401/403/404)", async () => {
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
			"/api/licensing/status",
			"/api/v1/manager/reports/financial",
			"/api/v1/message-templates",
			"/api/migration/runs",
			"/api/onboarding/status",
			"/api/communications/outbox",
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

	test("NODE_ENV=production: active owner passes auth; Mandate 8n RBAC & MAX webhook auth are enforced", async () => {
		for (const probe of HARDENED_PROBES) {
			if (probe.url === "/api/onboarding/complete" || probe.url === "/api/onboarding/skip") {
				// Tested separately via empty/validation or explicit check below to avoid mutating ORG_ID flags mid-loop
				continue;
			}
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
				`${probe.label}: valid active owner staffToken returned 401 (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				false,
				`${probe.label}: valid active owner staffToken hit StaffAuthRequired`,
			);
			assert.equal(
				res.body.includes("AuthRequired"),
				false,
				`${probe.label}: valid active owner staffToken hit AuthRequired`,
			);
		}

		// Onboarding complete passes auth for owner (returns 200)
		const onboardingRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/complete",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: { profile: { clinicName: "Helium-225 Batch 11 Clinic" }, preset: "small_clinic" },
		});
		assert.equal(onboardingRes.statusCode, 200, onboardingRes.body);

		// Mandate 8n: owner & solo_doctor get 200 on managerReports; small_clinic doctor/admin/registrar/curator get 403
		for (const url of [
			"/api/v1/manager/reports/financial",
			"/api/v1/manager/reports/chair-occupancy",
			"/api/v1/manager/reports/kpi",
		]) {
			const ownerRep = await app.inject({
				method: "GET",
				url,
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
			});
			assert.equal(ownerRep.statusCode, 200, `owner ${url}: ${ownerRep.body}`);

			const soloRep = await app.inject({
				method: "GET",
				url,
				headers: { [CLINIC_TOKEN_HEADER]: soloClinicToken, [STAFF_TOKEN_HEADER]: soloDoctorToken },
			});
			assert.equal(soloRep.statusCode, 200, `solo_doctor ${url}: ${soloRep.body}`);

			for (const [roleName, token] of [
				["doctor", doctorToken],
				["admin", adminToken],
				["registrar", registrarToken],
				["curator", curatorToken],
			] as const) {
				const denied = await app.inject({
					method: "GET",
					url,
					headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: token },
				});
				assert.equal(denied.statusCode, 403, `${roleName} ${url}: expected 403, got ${denied.statusCode} (${denied.body})`);
			}
		}

		// Doctor denied on /api/max/*; registrar denied on migration discover/dicom & non-clinical roles denied on ortho
		const doctorMax = await app.inject({
			method: "GET",
			url: "/api/max/settings",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: doctorToken },
		});
		assert.equal(doctorMax.statusCode, 403, doctorMax.body);

		const webhookNoAuth = await app.inject({
			method: "POST",
			url: "/api/max/webhook",
			headers: { "content-type": "application/json" },
			payload: { payload: { text: "ping" } },
		});
		assert.equal(webhookNoAuth.statusCode, 401, webhookNoAuth.body);

		for (const probe of [
			{ label: "registrar ortho aligners issue-set", method: "POST" as const, url: `/api/orthodontics/${DUMMY_UUID}/aligners/issue-set`, payload: {} },
			{ label: "registrar ortho ceph-analysis post", method: "POST" as const, url: `/api/orthodontics/${DUMMY_UUID}/ceph-analysis`, payload: {} },
			{ label: "doctor migration discover", method: "POST" as const, url: "/api/migration/discover", payload: {} },
			{ label: "registrar migration dicom inspect", method: "POST" as const, url: "/api/migration/dicom/inspect", payload: {} },
		]) {
			const token = probe.label.startsWith("doctor ") ? doctorToken : registrarToken;
			const denied = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: token,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(denied.statusCode, 403, `${probe.label}: expected 403, got ${denied.statusCode} (${denied.body})`);
		}
	});
});
