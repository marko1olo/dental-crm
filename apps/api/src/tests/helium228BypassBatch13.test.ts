import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import {
	clinics,
	organizations,
	patients,
	patientTaskTickets,
	scheduleTimeReservations,
	staffChatChannels,
	staffChatMessages,
	users,
} from "../db/schema.js";
import { registerScheduleTimeReservationsRoutes } from "../routes/scheduleModules/scheduleTimeReservationsRoutes.js";
import { registerScheduleWorkplacesRoutes } from "../routes/scheduleModules/scheduleWorkplacesRoutes.js";
import { registerAuditRollbackRoutes } from "../routes/settingsV2/auditRollbackRoutes.js";
import { registerClinicPublicLookupRoutes } from "../routes/settingsV2/clinicPublicLookupRoutes.js";
import { registerConfigBundleRoutes } from "../routes/settingsV2/configBundleRoutes.js";
import { registerConnectionTestersRoutes } from "../routes/settingsV2/connectionTestersRoutes.js";
import { registerResolvedAndBatchRoutes } from "../routes/settingsV2/resolvedAndBatchRoutes.js";
import { registerWorkstationsRoutes } from "../routes/settingsV2/workstationsRoutes.js";
import { registerStaffChatChannelRoutes } from "../routes/staffChat/channelRoutes.js";
import { registerStaffChatIntercomRoutes } from "../routes/staffChat/intercomRoutes.js";
import { registerStaffChatMessageRoutes } from "../routes/staffChat/messageRoutes.js";
import { registerSyncRoutes } from "../routes/sync/index.js";
import { registerDiagnosticsBundleRoutes } from "../routes/systemRoutes/diagnosticsBundleRoutes.js";
import { registerSystemConfigRoutes } from "../routes/systemRoutes/systemConfigHandlers.js";
import { registerSystemSessionRoutes } from "../routes/systemRoutes/systemSessionHandlers.js";
import { registerTasksRoutes } from "../routes/tasks.js";
import { registerBookingHubRoutes } from "../routes/v3b4/bookingHubRoutes.js";
import { registerCurrencyRoutes } from "../routes/v3b4/currencyRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import {
	issueStaffSession,
	revokeAllStaffSessionsForUser,
} from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const FIXTURE_NS = "helium228BypassBatch13";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const CLINIC_ID = fixtureUuid(FIXTURE_NS, 10);
const FOREIGN_CLINIC_ID = fixtureUuid(FIXTURE_NS, 11);

const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 20);
const DOCTOR_USER_ID = fixtureUuid(FIXTURE_NS, 21);
const ADMIN_USER_ID = fixtureUuid(FIXTURE_NS, 22);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 23);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 24);

const OWN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 30);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 31);
const FOREIGN_RESERVATION_ID = fixtureUuid(FIXTURE_NS, 32);
const FOREIGN_TASK_ID = fixtureUuid(FIXTURE_NS, 33);
const FOREIGN_CHANNEL_ID = fixtureUuid(FIXTURE_NS, 34);
const FOREIGN_MESSAGE_ID = fixtureUuid(FIXTURE_NS, 35);

const DUMMY_UUID = "00000000-0000-4000-8000-000000000228";
const ADMIN_SECRET = "h228-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h228-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_CLINIC_ENCRYPTION_KEY = "h228-clinic-encryption-key-32bytes-fixture!!";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const STAFF_STRICT_PROBES: readonly RouteProbe[] = [
	// settingsV2/auditRollbackRoutes.ts (2)
	{ label: "settingsV2 audit list", method: "GET", url: "/api/settings/v2/audit" },
	{
		label: "settingsV2 audit rollback",
		method: "POST",
		url: `/api/settings/v2/audit/${DUMMY_UUID}/rollback`,
		payload: { reason: "h228 probe" },
	},
	// settingsV2/configBundleRoutes.ts (5)
	{ label: "config-bundle export", method: "GET", url: "/api/settings/v2/config-bundle/export" },
	{
		label: "config-bundle preview-diff",
		method: "POST",
		url: "/api/settings/v2/config-bundle/preview-diff",
		payload: {},
	},
	{
		label: "config-bundle apply",
		method: "POST",
		url: "/api/settings/v2/config-bundle/apply",
		payload: {},
	},
	{
		label: "config-bundle audit-snapshots",
		method: "GET",
		url: "/api/settings/v2/config-bundle/audit-snapshots",
	},
	{
		label: "config-bundle audit-snapshots export",
		method: "GET",
		url: `/api/settings/v2/config-bundle/audit-snapshots/${DUMMY_UUID}/export?format=json`,
	},
	// settingsV2/resolvedAndBatchRoutes.ts (write route)
	{
		label: "settingsV2 batch put",
		method: "PUT",
		url: "/api/settings/v2/batch",
		payload: { items: [{ scopeType: "org", key: "clinic.display_name", value: "Test" }] },
	},
	// systemRoutes/diagnosticsBundleRoutes.ts (2)
	{ label: "system diagnostics-bundle", method: "POST", url: "/api/system/diagnostics-bundle" },
	{ label: "system support-bundle", method: "POST", url: "/api/system/support-bundle" },
	// v3b4/bookingHubRoutes.ts (write routes)
	{
		label: "booking-channels put",
		method: "PUT",
		url: "/api/integrations/booking-channels/prodoctorov_medflex",
		payload: {},
	},
	{
		label: "booking-channels resync-slots",
		method: "POST",
		url: "/api/integrations/booking-channels/prodoctorov_medflex/resync-slots",
		payload: {},
	},
	// v3b4/currencyRoutes.ts (write routes)
	{
		label: "currency put settings",
		method: "PUT",
		url: "/api/settings/clinic/currency",
		payload: {},
	},
	{
		label: "currency post exchange-snapshots",
		method: "POST",
		url: "/api/currency/exchange-snapshots",
		payload: {},
	},
];

const CLINIC_OR_STAFF_PROBES: readonly RouteProbe[] = [
	// scheduleModules/scheduleTimeReservationsRoutes.ts (3)
	{ label: "schedule time-reservations get", method: "GET", url: "/api/schedule/time-reservations" },
	{
		label: "schedule time-reservations post",
		method: "POST",
		url: "/api/schedule/time-reservations",
		payload: {
			chairName: "Все кресла",
			reservationType: "maintenance",
			startTime: "2027-06-01T10:00:00.000Z",
			endTime: "2027-06-01T11:00:00.000Z",
			note: "Проверка H228",
		},
	},
	{
		label: "schedule time-reservations delete",
		method: "DELETE",
		url: `/api/schedule/time-reservations/${DUMMY_UUID}`,
	},
	// scheduleModules/scheduleWorkplacesRoutes.ts (2)
	{ label: "schedule workplaces", method: "GET", url: "/api/schedule/workplaces" },
	{ label: "schedule slots", method: "GET", url: "/api/schedule/slots?date=2027-06-01" },
	// settingsV2/clinicPublicLookupRoutes.ts (canonical)
	{
		label: "settingsV2 clinic-public-lookup",
		method: "POST",
		url: "/api/settings/v2/clinic-public-lookup",
		payload: {},
	},
	// settingsV2/connectionTestersRoutes.ts (2)
	{ label: "settingsV2 test-connection list", method: "GET", url: "/api/settings/v2/test-connection" },
	{
		label: "settingsV2 test-connection target",
		method: "POST",
		url: "/api/settings/v2/test-connection/kkt",
		payload: {},
	},
	// settingsV2/resolvedAndBatchRoutes.ts (read route)
	{ label: "settingsV2 resolved get", method: "GET", url: "/api/settings/v2/resolved" },
	// settingsV2/workstationsRoutes.ts (2)
	{ label: "settingsV2 workstations get", method: "GET", url: "/api/settings/v2/workstations" },
	{
		label: "settingsV2 workstations heartbeat",
		method: "POST",
		url: "/api/settings/v2/workstations/heartbeat",
		payload: {
			deviceFingerprint: "h228-fp-001",
			displayName: "ПК Ресепшен H228",
			platform: "web_desktop",
		},
	},
	// staffChat/channelRoutes.ts (4)
	{ label: "staff-chat channels get", method: "GET", url: "/api/staff-chat/channels" },
	{
		label: "staff-chat channels direct post",
		method: "POST",
		url: "/api/staff-chat/channels/direct",
		payload: { targetUserId: DOCTOR_USER_ID },
	},
	{ label: "staff-chat locations get", method: "GET", url: "/api/staff-chat/locations" },
	{ label: "staff-chat members get", method: "GET", url: "/api/staff-chat/members" },
	// staffChat/intercomRoutes.ts (2)
	{ label: "staff-chat intercom-ping", method: "POST", url: "/api/staff-chat/intercom-ping", payload: {} },
	{ label: "staff-chat intercom-ack", method: "POST", url: "/api/staff-chat/intercom-ack", payload: {} },
	// staffChat/messageRoutes.ts (3)
	{ label: "staff-chat messages get", method: "GET", url: `/api/staff-chat/messages?channelId=${DUMMY_UUID}` },
	{ label: "staff-chat messages post", method: "POST", url: "/api/staff-chat/messages", payload: {} },
	{ label: "staff-chat read post", method: "POST", url: "/api/staff-chat/read", payload: {} },
	// sync/index.ts (8)
	{ label: "sync gateway", method: "POST", url: "/api/sync/gateway", payload: {} },
	{ label: "sync reconcile", method: "POST", url: "/api/sync/reconcile", payload: {} },
	{ label: "sync pull get", method: "GET", url: "/api/sync/pull" },
	{ label: "sync admin queue stats", method: "GET", url: "/api/sync/admin/queue/stats" },
	{ label: "sync admin dlq", method: "GET", url: "/api/sync/admin/dlq" },
	{ label: "sync admin replay", method: "POST", url: "/api/sync/admin/replay", payload: {} },
	{ label: "sync admin vectors", method: "GET", url: "/api/sync/admin/vectors" },
	{ label: "sync admin recover-stale", method: "POST", url: "/api/sync/admin/recover-stale", payload: {} },
	// systemRoutes/systemConfigHandlers.ts (1)
	{ label: "system local-bridges use-plans", method: "GET", url: "/api/system/local-bridges/use-plans" },
	// systemRoutes/systemSessionHandlers.ts (1)
	{
		label: "system single-session-enforcements",
		method: "GET",
		url: "/api/system/single-session-enforcements",
	},
	// tasks.ts (5)
	{ label: "tasks presets", method: "GET", url: "/api/tasks/presets" },
	{ label: "tasks list", method: "GET", url: "/api/tasks" },
	{
		label: "tasks post",
		method: "POST",
		url: "/api/tasks",
		payload: { title: "H228 задача", patientId: OWN_PATIENT_ID },
	},
	{
		label: "tasks patch",
		method: "PATCH",
		url: `/api/tasks/${DUMMY_UUID}`,
		payload: { status: "completed" },
	},
	{ label: "tasks delete", method: "DELETE", url: `/api/tasks/${DUMMY_UUID}` },
	// v3b4/bookingHubRoutes.ts (read)
	{ label: "booking-channels get", method: "GET", url: "/api/integrations/booking-channels" },
	// v3b4/currencyRoutes.ts (reads)
	{ label: "currency settings get", method: "GET", url: "/api/settings/clinic/currency" },
	{ label: "currency exchange-snapshots get", method: "GET", url: "/api/currency/exchange-snapshots" },
	{ label: "currency consolidate post", method: "POST", url: "/api/currency/consolidate", payload: {} },
];

const ALL_HARDENED_PROBES: readonly RouteProbe[] = [
	...STAFF_STRICT_PROBES,
	...CLINIC_OR_STAFF_PROBES,
];

const FOREIGN_TENANT_PROBES: readonly RouteProbe[] = [
	{
		label: "foreign time-reservation delete",
		method: "DELETE",
		url: `/api/schedule/time-reservations/${FOREIGN_RESERVATION_ID}`,
	},
	{
		label: "foreign task patch",
		method: "PATCH",
		url: `/api/tasks/${FOREIGN_TASK_ID}`,
		payload: { status: "completed" },
	},
	{
		label: "foreign task delete",
		method: "DELETE",
		url: `/api/tasks/${FOREIGN_TASK_ID}`,
	},
	{
		label: "foreign config-bundle export clinicId",
		method: "GET",
		url: `/api/settings/v2/config-bundle/export?clinicId=${FOREIGN_CLINIC_ID}`,
	},
	{
		label: "foreign intercom-ack",
		method: "POST",
		url: "/api/staff-chat/intercom-ack",
		payload: { messageId: FOREIGN_MESSAGE_ID, ackType: "on_my_way" },
	},
];

describe("Helium-228 allowAdminSecretBypass Batch 13 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let ownerSessionId = "";
	let doctorToken = "";
	let adminToken = "";
	let revokedStaffToken = "";

	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;
	const prevEncKey = process.env.CLINIC_ENCRYPTION_KEY;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_CLINIC_ENCRYPTION_KEY;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Helium-228 Batch 13 Clinic", inn: "7700000228", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_ID, organizationId: ORG_ID, name: "Филиал H228" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{ id: OWNER_USER_ID, organizationId: ORG_ID, fullName: "Владелец Б13", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
					{ id: DOCTOR_USER_ID, organizationId: ORG_ID, fullName: "Врач Б13", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
					{ id: ADMIN_USER_ID, organizationId: ORG_ID, fullName: "Админ Б13", role: "admin", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
					{ id: REVOKED_USER_ID, organizationId: ORG_ID, fullName: "Отозванный Б13", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({ id: OWN_PATIENT_ID, organizationId: ORG_ID, fullName: "Пациент Б13", phone: "+79000000228", status: "active" })
				.onConflictDoNothing();
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: FOREIGN_ORG_ID, name: "Helium-228 Foreign Clinic", inn: "7700000229", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: FOREIGN_CLINIC_ID, organizationId: FOREIGN_ORG_ID, name: "Чужой филиал H228" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_OWNER_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Владелец Б13",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({ id: FOREIGN_PATIENT_ID, organizationId: FOREIGN_ORG_ID, fullName: "Чужой Пациент Б13", phone: "+79000000229", status: "active" })
				.onConflictDoNothing();
			await tx
				.insert(scheduleTimeReservations)
				.values({
					id: FOREIGN_RESERVATION_ID,
					organizationId: FOREIGN_ORG_ID,
					chairName: "Чужое кресло",
					reservationType: "maintenance",
					startTime: "2027-06-01T10:00:00.000Z",
					endTime: "2027-06-01T11:00:00.000Z",
					bookingLocked: true,
					hatchingStyle: "diagonal_red",
					note: "Чужой резерв H228",
				})
				.onConflictDoNothing();
			await tx
				.insert(patientTaskTickets)
				.values({
					id: FOREIGN_TASK_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					title: "Чужая задача H228",
					status: "open",
					priority: "normal",
				})
				.onConflictDoNothing();
			await tx
				.insert(staffChatChannels)
				.values({
					id: FOREIGN_CHANNEL_ID,
					organizationId: FOREIGN_ORG_ID,
					type: "channel",
					slug: "general",
					name: "Чужой канал H228",
				})
				.onConflictDoNothing();
			await tx
				.insert(staffChatMessages)
				.values({
					id: FOREIGN_MESSAGE_ID,
					organizationId: FOREIGN_ORG_ID,
					channelId: FOREIGN_CHANNEL_ID,
					senderUserId: FOREIGN_OWNER_ID,
					senderName: "Чужой Владелец Б13",
					senderRole: "owner",
					messageType: "intercom_ping",
					content: "Чужой интерком H228",
					urgency: "normal",
				})
				.onConflictDoNothing();
		});

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: OWNER_USER_ID, fullName: "Владелец Б13", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		});
		ownerToken = ownerIssued.staffToken;
		ownerSessionId = ownerIssued.sessionId;

		doctorToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: DOCTOR_USER_ID, fullName: "Врач Б13", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;

		adminToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: ADMIN_USER_ID, fullName: "Админ Б13", role: "admin", isMedicalWorker: false, canSignMedicalRecords: false },
		})).staffToken;

		revokedStaffToken = (await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: REVOKED_USER_ID, fullName: "Отозванный Б13", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		})).staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_USER_ID,
			reason: "h228_regression_revoked_probe",
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});

		await registerScheduleTimeReservationsRoutes(app);
		await registerScheduleWorkplacesRoutes(app);
		registerAuditRollbackRoutes(app);
		registerClinicPublicLookupRoutes(app);
		registerConfigBundleRoutes(app);
		registerConnectionTestersRoutes(app);
		registerResolvedAndBatchRoutes(app);
		registerWorkstationsRoutes(app);
		registerStaffChatChannelRoutes(app);
		registerStaffChatIntercomRoutes(app);
		registerStaffChatMessageRoutes(app);
		await registerSyncRoutes(app);
		registerDiagnosticsBundleRoutes(app);
		registerSystemConfigRoutes(app);
		registerSystemSessionRoutes(app);
		await registerTasksRoutes(app);
		await registerBookingHubRoutes(app);
		await registerCurrencyRoutes(app);

		await app.ready();
	});

	after(async () => {
		await app?.close();
		for (const uid of [OWNER_USER_ID, DOCTOR_USER_ID, ADMIN_USER_ID, REVOKED_USER_ID]) {
			invalidateStaffSessionCache(uid, ORG_ID);
		}
		invalidateStaffSessionCache(FOREIGN_OWNER_ID, FOREIGN_ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		if (prevEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncKey;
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

	test("NODE_ENV=production: revoked staff session returns 401 across all 18 hardened modules even with valid admin secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "schedule time-reservations", method: "GET", url: "/api/schedule/time-reservations" },
			{ label: "schedule workplaces", method: "GET", url: "/api/schedule/workplaces" },
			{ label: "settingsV2 audit", method: "GET", url: "/api/settings/v2/audit" },
			{ label: "clinic-public-lookup", method: "POST", url: "/api/settings/v2/clinic-public-lookup", payload: {} },
			{ label: "config-bundle export", method: "GET", url: "/api/settings/v2/config-bundle/export" },
			{ label: "test-connection", method: "GET", url: "/api/settings/v2/test-connection" },
			{ label: "settingsV2 resolved", method: "GET", url: "/api/settings/v2/resolved" },
			{ label: "settingsV2 batch", method: "PUT", url: "/api/settings/v2/batch", payload: { items: [{ scopeType: "org", key: "clinic.display_name", value: "Test" }] } },
			{ label: "workstations", method: "GET", url: "/api/settings/v2/workstations" },
			{ label: "staff-chat channels", method: "GET", url: "/api/staff-chat/channels" },
			{ label: "staff-chat intercom-ping", method: "POST", url: "/api/staff-chat/intercom-ping", payload: {} },
			{ label: "staff-chat messages", method: "GET", url: `/api/staff-chat/messages?channelId=${DUMMY_UUID}` },
			{ label: "sync pull", method: "GET", url: "/api/sync/pull" },
			{ label: "diagnostics-bundle", method: "POST", url: "/api/system/diagnostics-bundle" },
			{ label: "local-bridges use-plans", method: "GET", url: "/api/system/local-bridges/use-plans" },
			{ label: "single-session-enforcements", method: "GET", url: "/api/system/single-session-enforcements" },
			{ label: "tasks list", method: "GET", url: "/api/tasks" },
			{ label: "booking-channels", method: "GET", url: "/api/integrations/booking-channels" },
			{ label: "currency settings", method: "GET", url: "/api/settings/clinic/currency" },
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

	test("NODE_ENV=production: valid admin secret does NOT bypass RBAC for doctor on settingsV2 batch or doctor/admin on diagnostics/support bundles", async () => {
		const doctorBatchOrgRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"x-dente-admin-secret": ADMIN_SECRET,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				items: [{ scopeType: "org", key: "clinic.display_name", value: "Forbidden" }],
			},
		});
		assert.equal(
			doctorBatchOrgRes.statusCode,
			403,
			`doctor settingsV2 batch org write: expected 403, got ${doctorBatchOrgRes.statusCode} (${doctorBatchOrgRes.body})`,
		);

		for (const [label, token] of [
			["doctor", doctorToken],
			["admin", adminToken],
		] as const) {
			for (const bundleUrl of ["/api/system/diagnostics-bundle", "/api/system/support-bundle"] as const) {
				const bundleRes = await app.inject({
					method: "POST",
					url: bundleUrl,
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: token,
						"x-dente-admin-secret": ADMIN_SECRET,
						"idempotency-key": generateUuidV7(),
					},
				});
				assert.equal(
					bundleRes.statusCode,
					403,
					`${label} ${bundleUrl}: expected 403, got ${bundleRes.statusCode} (${bundleRes.body})`,
				);
			}
		}
	});

	test("NODE_ENV=production: foreign organizationId token and foreign tenant resources are rejected (401/403/404); booking webhook remains reachable without staff token", async () => {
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
			"/api/schedule/workplaces",
			"/api/settings/v2/resolved",
			"/api/settings/v2/audit",
			"/api/staff-chat/channels",
			"/api/tasks",
			"/api/integrations/booking-channels",
			"/api/settings/clinic/currency",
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

		// Public booking webhook uses defineWebhookRoute (not staff auth): unknown channel clinic returns 404, never 401 AuthRequired
		const webhookRes = await app.inject({
			method: "POST",
			url: "/api/webhooks/booking/prodoctorov_medflex",
			headers: { "content-type": "application/json" },
			payload: {
				externalClinicId: "nonexistent-clinic-h228",
				externalBookingId: "bk-h228-1",
				action: "create",
				doctorUserId: DOCTOR_USER_ID,
				patient: {
					fullName: "Тестовый Пациент",
					phone: "+79990000228",
				},
				startsAt: "2027-06-10T10:00:00.000Z",
				endsAt: "2027-06-10T10:30:00.000Z",
			},
		});
		assert.equal(
			webhookRes.statusCode,
			404,
			`booking webhook must remain reachable (404 not found, not 401): got ${webhookRes.statusCode} (${webhookRes.body})`,
		);
	});

	test("NODE_ENV=production: active owner and doctor staffTokens pass auth across hardened routes", async () => {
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
			"/api/schedule/time-reservations",
			"/api/schedule/workplaces",
			"/api/settings/v2/audit",
			"/api/settings/v2/config-bundle/export",
			"/api/settings/v2/test-connection",
			"/api/settings/v2/resolved",
			"/api/settings/v2/workstations",
			"/api/staff-chat/channels",
			"/api/staff-chat/locations",
			"/api/staff-chat/members",
			"/api/system/local-bridges/use-plans",
			"/api/system/single-session-enforcements",
			"/api/tasks/presets",
			"/api/tasks",
			"/api/integrations/booking-channels",
			"/api/settings/clinic/currency",
			"/api/currency/exchange-snapshots",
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

		for (const url of [
			"/api/schedule/workplaces",
			"/api/settings/v2/resolved",
			"/api/tasks/presets",
			"/api/tasks",
			"/api/schedule/workplaces",
		]) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doctorToken,
				},
			});
			assert.equal(res.statusCode, 200, `${url}: expected 200 for active doctor, got ${res.statusCode} (${res.body})`);
		}

		// Bare clinicToken is rejected on post-login workbench routes (B453 hardened /api/settings/v2/resolved;
		// worktree peer hardened /api/system/single-session-enforcements)
		for (const url of [
			"/api/schedule/workplaces",
			"/api/settings/v2/resolved",
			"/api/system/single-session-enforcements",
		]) {
			const bareRes = await app.inject({
				method: "GET",
				url,
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			});
			assert.equal(bareRes.statusCode, 401, `${url}: ${bareRes.body}`);
		}

		// Clinic bootstrap read (no staff token, valid clinicToken only) still works for non-staff-strict reads
		for (const url of [
			"/api/settings/v2/workstations",
		]) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
				},
			});
			assert.equal(res.statusCode, 200, `${url}: clinicToken bootstrap read expected 200, got ${res.statusCode} (${res.body})`);
		}
	});
});
