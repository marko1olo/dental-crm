/**
 * batch181LegacyOrgHeaderCleanup6G.test.ts
 *
 * Batch181 6G behavioral & real PG18 FORCE RLS tests (zero any / ! / as unknown as / source-grep):
 * 1. OpenAPI & Zod header schemas across all cleaned route modules omit legacy
 *    "organizationid" and "x-organization-id" properties while preserving "idempotency-key".
 * 2. n3ConfigHeadersSchema ignores legacy "organizationid" and still rejects invalid "idempotency-key".
 * 3. templateSyncIdempotencyOptionsWithOrgIdContext (and its alias templateSyncRouteOptions)
 *    omit "organizationid" and "x-organization-id".
 * 4. Real PG18 + FORCE RLS (withTxLocalRlsTesterRole, NOSUPERUSER NOBYPASSRLS,
 *    DENTE_DEV_ALLOW_HEADER_ORG = "0"):
 *    - Unauthenticated requests carrying spoofed x-organization-id/organizationid -> 401.
 *    - Authenticated OWNER_A (real staff session) spoofing x-organization-id=ORG_B &
 *      organizationid=ORG_B across schedule reservations, prescriptions, patient duplicates,
 *      Sber POS, pricelist, sterilization equipment, staff deactivation, clinic profile,
 *      and N3.Health config NEVER reads or mutates ORG_B data.
 *    - Invalid idempotency-key on POST /api/egisz/n3health/config returns 400 without
 *      "organizationid" in the response body.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	electronicPrescriptions,
	organizations,
	patients,
	sberbankTransactions,
	scheduleTimeReservations,
	serviceCatalogItems,
	sterilizerEquipments,
	users,
} from "../../db/schema.js";
import {
	n3ConfigHeadersSchema,
	registerN3HealthRoutes,
} from "../../routes/egisz/n3HealthRoutes.js";
import { registerOutboxAndCampaignRoutes } from "../../routes/outbox/outboxAndCampaignRoutes.js";
import { registerPatientDuplicateRoutes } from "../../routes/patientDuplicates.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import { registerPrescriptionRoutes } from "../../routes/prescriptions.js";
import { registerPricelistRoutes } from "../../routes/pricelist/routeHandlers.js";
import { registerSanpinShiftAutofillRoutes } from "../../routes/sanpin/shiftAutofillRoutes.js";
import { registerSanpinSterilizationRoutes } from "../../routes/sanpin/sterilizationRoutes.js";
import { registerScheduleTimeReservationsRoutes } from "../../routes/scheduleModules/scheduleTimeReservationsRoutes.js";
import { registerClinicProfileRoutes } from "../../routes/settings/clinicProfileRoutes.js";
import { registerStaffMemberRoutes } from "../../routes/settings/staff/memberRoutes.js";
import { registerTelegramSettingsRoutes } from "../../routes/telegram/telegramManagementRoutes.js";
import { registerVisitDraftRoutes } from "../../routes/visits/visitDraftRoutes.js";
import { registerVisitWorkOrderRoutes } from "../../routes/visits/visitWorkOrderRoutes.js";
import { registerMediaHandlerRoutes } from "../../routes/whatsappModules/mediaHandlerRoutes.js";
import {
	registerTemplateManagerRoutes,
	templateSyncIdempotencyOptionsWithOrgIdContext,
	templateSyncRouteOptions,
} from "../../routes/whatsappModules/templateManagerRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch181LegacyOrgHeaderCleanup6G";

const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 11);
const OWNER_B = fixtureUuid(NS, 12);
const PATIENT_B_1 = fixtureUuid(NS, 21);
const PATIENT_B_2 = fixtureUuid(NS, 22);
const RESERVATION_B = fixtureUuid(NS, 31);
const PRESCRIPTION_B = fixtureUuid(NS, 41);
const SBER_TX_B = fixtureUuid(NS, 51);
const ORDER_B = "POS-B181-TENANT-B";
const SERVICE_B = fixtureUuid(NS, 61);
const EQUIP_B = fixtureUuid(NS, 71);

function extractHeaderProps(rawHeaders: unknown): Record<string, unknown> | null {
	if (!rawHeaders || typeof rawHeaders !== "object") return null;
	const props: unknown = Reflect.get(rawHeaders, "properties");
	if (!props || typeof props !== "object") return null;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(props)) {
		out[k] = v;
	}
	return out;
}

describe("Batch181 — Legacy organizationid / x-organization-id header cleanup (6G)", () => {
	test("1. All cleaned route OpenAPI & exported schemas omit legacy organizationid and x-organization-id", async () => {
		const capturedHeaders = new Map<string, Record<string, unknown>>();
		const schemaApp = Fastify({ logger: false });
		schemaApp.addHook("onRoute", (routeOptions) => {
			const props = extractHeaderProps(routeOptions.schema?.headers);
			if (props) {
				capturedHeaders.set(`${String(routeOptions.method)} ${routeOptions.url}`, props);
			}
		});

		try {
			await registerN3HealthRoutes(schemaApp);
			await registerOutboxAndCampaignRoutes(schemaApp);
			await registerPatientDuplicateRoutes(schemaApp);
			await registerSberPosWebhookRoutes(schemaApp);
			await registerPrescriptionRoutes(schemaApp);
			await registerPricelistRoutes(schemaApp);
			registerSanpinShiftAutofillRoutes(schemaApp);
			registerSanpinSterilizationRoutes(schemaApp);
			await registerScheduleTimeReservationsRoutes(schemaApp);
			registerClinicProfileRoutes(schemaApp);
			registerStaffMemberRoutes(schemaApp);
			registerTelegramSettingsRoutes(schemaApp, {
				preHandler: async () => {
					// noop for schema capture only
				},
			});
			registerVisitDraftRoutes(schemaApp);
			registerVisitWorkOrderRoutes(schemaApp);
			await registerMediaHandlerRoutes(schemaApp);
			await registerTemplateManagerRoutes(schemaApp);
			await schemaApp.ready();

			const expectedRoutesWithHeaderSchema = [
				"POST /api/communications/outbox/dispatch",
				"POST /api/communications/reminders/run",
				"POST /api/communications/campaigns/:campaignId/launch",
				"POST /api/patients/duplicates/dismiss",
				"POST /api/payments/sberbank/pos/initiate",
				"POST /api/payments/sberbank/pos/reconcile-rrn",
				"POST /api/payments/sberbank/pos/void",
				"POST /api/payments/sberbank/pos/transaction",
				"POST /api/prescriptions",
				"POST /api/pricelist",
				"DELETE /api/pricelist/:serviceId",
				"POST /api/registers/autofill-shift",
				"POST /api/registers/autofill-month",
				"POST /api/sanpin/sterilization",
				"POST /api/sanpin/sterilization/quick-norm",
				"POST /api/sanpin/sterilization/equipments",
				"PUT /api/sanpin/sterilization/equipments/:id",
				"DELETE /api/sanpin/sterilization/equipments/:id",
				"POST /api/sanpin/sterilization/autoclave-import",
				"PUT /api/settings/clinic/profile",
				"PATCH /api/settings/clinic/profile",
				"POST /api/settings/clinic/profile",
				"POST /api/settings/staff",
				"POST /api/settings/staff/:staffId/credentials",
				"PUT /api/settings/staff/:staffId/working-hours",
				"PUT /api/settings/staff/:staffId",
				"POST /api/settings/staff/:staffId/offboarding/reassign",
				"DELETE /api/settings/staff/:staffId",
				"PUT /api/settings/telegram",
				"POST /api/visits/:visitId/draft/accept",
				"POST /api/visits/:visitId/complete",
				"POST /api/v1/visits/:visitId/complete",
				"POST /api/visits/:visitId/complete-work-order",
				"POST /api/whatsapp/media/upload",
			];

			for (const routeKey of expectedRoutesWithHeaderSchema) {
				const props = capturedHeaders.get(routeKey);
				assert.ok(props !== undefined, `Expected header schema registered on ${routeKey}`);
				assert.equal("idempotency-key" in props, true, `${routeKey} must keep idempotency-key`);
				assert.equal("organizationid" in props, false, `${routeKey} must omit organizationid`);
				assert.equal(
					"x-organization-id" in props,
					false,
					`${routeKey} must omit x-organization-id`,
				);
			}

			for (const [routeKey, props] of capturedHeaders.entries()) {
				assert.equal(
					"organizationid" in props,
					false,
					`Captured route ${routeKey} must not declare organizationid`,
				);
				assert.equal(
					"x-organization-id" in props,
					false,
					`Captured route ${routeKey} must not declare x-organization-id`,
				);
			}

			const tmplProps = extractHeaderProps(
				templateSyncIdempotencyOptionsWithOrgIdContext.schema.headers,
			);
			assert.ok(tmplProps !== null);
			assert.equal("idempotency-key" in tmplProps, true);
			assert.equal("organizationid" in tmplProps, false);
			assert.equal("x-organization-id" in tmplProps, false);
			assert.equal(templateSyncRouteOptions, templateSyncIdempotencyOptionsWithOrgIdContext);
			assert.equal(
				templateSyncIdempotencyOptionsWithOrgIdContext.schema.description.includes(
					"organizationId",
				),
				false,
			);

			assert.equal(n3ConfigHeadersSchema.safeParse({ "idempotency-key": randomUUID() }).success, true);
			assert.equal(n3ConfigHeadersSchema.safeParse({ "idempotency-key": "invalid" }).success, false);
			assert.equal(
				n3ConfigHeadersSchema.safeParse({ organizationid: "not-a-uuid-ignored" }).success,
				true,
			);
		} finally {
			await schemaApp.close();
		}
	});

	describe("2. Real PG18 FORCE RLS spoof isolation across cleaned route domains", () => {
		let app: FastifyInstance;
		let clinicTokenA = "";
		let staffTokenA = "";
		const prevEnv = {
			DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
			DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
			DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		};

		before(async () => {
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

			invalidateRoleMatrixCache();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_A,
						name: "Batch181 Clinic A",
						clinicMode: "small_clinic",
						workspaceFeatureFlags: {},
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: {
							name: "Batch181 Clinic A",
							clinicMode: "small_clinic",
							workspaceFeatureFlags: {},
						},
					});
				await tx
					.insert(users)
					.values({
						id: OWNER_A,
						organizationId: ORG_A,
						fullName: "Владелец А",
						role: "owner",
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							fullName: "Владелец А",
							role: "owner",
							isActive: true,
						},
					});
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_B,
						name: "Batch181 Clinic B",
						clinicMode: "small_clinic",
						workspaceFeatureFlags: { b181Sentinel: "intact" },
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: {
							name: "Batch181 Clinic B",
							clinicMode: "small_clinic",
							workspaceFeatureFlags: { b181Sentinel: "intact" },
						},
					});
				await tx
					.insert(users)
					.values({
						id: OWNER_B,
						organizationId: ORG_B,
						fullName: "Владелец Б",
						role: "owner",
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							fullName: "Владелец Б",
							role: "owner",
							isActive: true,
						},
					});
				await tx
					.insert(patients)
					.values([
						{
							id: PATIENT_B_1,
							organizationId: ORG_B,
							fullName: "Пациент Б Один",
						},
						{
							id: PATIENT_B_2,
							organizationId: ORG_B,
							fullName: "Пациент Б Два",
						},
					])
					.onConflictDoNothing();
				await tx
					.insert(scheduleTimeReservations)
					.values({
						id: RESERVATION_B,
						organizationId: ORG_B,
						chairName: "Кресло Б",
						reservationType: "maintenance",
						startTime: "2026-12-30T10:00:00.000Z",
						endTime: "2026-12-30T11:00:00.000Z",
						note: "Резерв клиники Б",
					})
					.onConflictDoNothing();
				await tx
					.insert(electronicPrescriptions)
					.values({
						id: PRESCRIPTION_B,
						organizationId: ORG_B,
						patientId: PATIENT_B_1,
						prescribingDoctorId: OWNER_B,
						prescriptionNumber: "B181-RX-001",
						patientFullName: "Пациент Б Один",
						patientBirthDate: "1990-01-01",
						patientCardNumber: "B181-001",
						doctorFullName: "Владелец Б",
						expiresAt: new Date("2027-02-01T00:00:00.000Z"),
					})
					.onConflictDoNothing();
				await tx
					.insert(sberbankTransactions)
					.values({
						id: SBER_TX_B,
						organizationId: ORG_B,
						orderId: ORDER_B,
						amountKopecks: 150000n,
						status: "WAITING_FOR_CARD",
						patientId: PATIENT_B_1,
					})
					.onConflictDoNothing();
				await tx
					.insert(serviceCatalogItems)
					.values({
						id: SERVICE_B,
						organizationId: ORG_B,
						code: "B181-SVC-01",
						title: "Услуга клиники Б",
						priceKopecks: 200000n,
						basePriceKopecks: 200000n,
					})
					.onConflictDoNothing();
				await tx
					.insert(sterilizerEquipments)
					.values({
						id: EQUIP_B,
						organizationId: ORG_B,
						name: "Стерилизатор Б",
						brandModel: "Class-B Generic",
						serialNumber: "SN-B181-001",
					})
					.onConflictDoNothing();
			});

			clinicTokenA = signToken({ organizationId: ORG_A }, authTokenSecret(), 3600);
			const sessionA = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: OWNER_A,
					fullName: "Владелец А",
					role: "owner",
				},
			});
			staffTokenA = sessionA.staffToken;

			app = createTenantTestApp();
			await registerN3HealthRoutes(app);
			await registerScheduleTimeReservationsRoutes(app);
			await registerPrescriptionRoutes(app);
			await registerPatientDuplicateRoutes(app);
			await registerSberPosWebhookRoutes(app);
			await registerPricelistRoutes(app);
			registerSanpinSterilizationRoutes(app);
			registerClinicProfileRoutes(app);
			registerStaffMemberRoutes(app);
			await app.ready();
		});

		after(async () => {
			invalidateStaffSessionCache(OWNER_A, ORG_A);
			await app?.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
			for (const [k, v] of Object.entries(prevEnv)) {
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			invalidateRoleMatrixCache();
		});

		test("enforces tenant isolation under FORCE RLS when organizationid / x-organization-id are spoofed", async () => {
			// Verify under real NOSUPERUSER NOBYPASSRLS role that ORG_A sees 0 rows of ORG_B
			const visibleToA = await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_A,
					selectTables: [
						"schedule_time_reservations",
						"electronic_prescriptions",
						"sberbank_transactions",
						"service_catalog_items",
						"sterilizer_equipments",
					],
				},
				async (tx) => {
					const resRows = await tx
						.select({ id: scheduleTimeReservations.id })
						.from(scheduleTimeReservations)
						.where(eq(scheduleTimeReservations.id, RESERVATION_B));
					const rxRows = await tx
						.select({ id: electronicPrescriptions.id })
						.from(electronicPrescriptions)
						.where(eq(electronicPrescriptions.id, PRESCRIPTION_B));
					const sberRows = await tx
						.select({ id: sberbankTransactions.id })
						.from(sberbankTransactions)
						.where(eq(sberbankTransactions.id, SBER_TX_B));
					const svcRows = await tx
						.select({ id: serviceCatalogItems.id })
						.from(serviceCatalogItems)
						.where(eq(serviceCatalogItems.id, SERVICE_B));
					const eqRows = await tx
						.select({ id: sterilizerEquipments.id })
						.from(sterilizerEquipments)
						.where(eq(sterilizerEquipments.id, EQUIP_B));
					return resRows.length + rxRows.length + sberRows.length + svcRows.length + eqRows.length;
				},
			);
			assert.equal(visibleToA, 0);

			const spoofOnlyHeaders = {
				"x-organization-id": ORG_B,
				organizationid: ORG_B,
			};
			const authSpoofHeaders = {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenA,
				"x-organization-id": ORG_B,
				organizationid: ORG_B,
			};

			// Unauthenticated spoofed headers -> 401
			for (const req of [
				{ method: "GET" as const, url: "/api/schedule/time-reservations" },
				{ method: "GET" as const, url: `/api/prescriptions?patientId=${PATIENT_B_1}` },
				{ method: "GET" as const, url: `/api/payments/sberbank/pos/status/${ORDER_B}` },
				{ method: "POST" as const, url: "/api/egisz/n3health/config", payload: { timeoutMs: 12000 } },
				{ method: "PUT" as const, url: "/api/settings/clinic/profile", payload: { legalName: "Evil" } },
			]) {
				const res = await app.inject({
					method: req.method,
					url: req.url,
					headers: {
						...spoofOnlyHeaders,
						...(req.method !== "GET" ? { "idempotency-key": randomUUID() } : {}),
					},
					...(req.payload !== undefined ? { payload: req.payload } : {}),
				});
				assert.equal(res.statusCode, 401, `Unauth ${req.method} ${req.url} must return 401`);
			}

			// Schedule time reservations: GET hides ORG_B, DELETE returns 404
			const resList = await app.inject({
				method: "GET",
				url: "/api/schedule/time-reservations",
				headers: authSpoofHeaders,
			});
			assert.equal(resList.statusCode, 200, resList.body);
			assert.equal(resList.body.includes(RESERVATION_B), false);

			const resDelete = await app.inject({
				method: "DELETE",
				url: `/api/schedule/time-reservations/${RESERVATION_B}`,
				headers: { ...authSpoofHeaders, "idempotency-key": randomUUID() },
			});
			assert.equal(resDelete.statusCode, 404, resDelete.body);

			// Prescriptions: GET with ORG_B patientId returns empty list
			const rxList = await app.inject({
				method: "GET",
				url: `/api/prescriptions?patientId=${PATIENT_B_1}`,
				headers: authSpoofHeaders,
			});
			assert.equal(rxList.statusCode, 200, rxList.body);
			const rxJson: unknown = rxList.json();
			const rxItems: unknown =
				rxJson && typeof rxJson === "object" ? Reflect.get(rxJson, "prescriptions") : undefined;
			assert.ok(Array.isArray(rxItems));
			assert.equal(rxItems.length, 0);

			// Patient duplicates dismiss: foreign patients -> 404
			const dupDismiss = await app.inject({
				method: "POST",
				url: "/api/patients/duplicates/dismiss",
				headers: { ...authSpoofHeaders, "idempotency-key": randomUUID() },
				payload: { leftPatientId: PATIENT_B_1, rightPatientId: PATIENT_B_2 },
			});
			assert.equal(dupDismiss.statusCode, 404, dupDismiss.body);

			// Sber POS status & void: foreign orderId -> 404
			const sberStatus = await app.inject({
				method: "GET",
				url: `/api/payments/sberbank/pos/status/${ORDER_B}`,
				headers: authSpoofHeaders,
			});
			assert.equal(sberStatus.statusCode, 404, sberStatus.body);

			const sberVoid = await app.inject({
				method: "POST",
				url: "/api/payments/sberbank/pos/void",
				headers: { ...authSpoofHeaders, "idempotency-key": randomUUID() },
				payload: { orderId: ORDER_B, reason: "spoof test" },
			});
			assert.equal(sberVoid.statusCode, 404, sberVoid.body);

			// Pricelist GET & DELETE: foreign service -> 404
			const svcGet = await app.inject({
				method: "GET",
				url: `/api/pricelist/${SERVICE_B}`,
				headers: authSpoofHeaders,
			});
			assert.equal(svcGet.statusCode, 404, svcGet.body);

			const svcDel = await app.inject({
				method: "DELETE",
				url: `/api/pricelist/${SERVICE_B}`,
				headers: authSpoofHeaders,
			});
			assert.equal(svcDel.statusCode, 404, svcDel.body);

			// Sterilization equipment PUT: foreign equipment -> 404
			const equipPut = await app.inject({
				method: "PUT",
				url: `/api/sanpin/sterilization/equipments/${EQUIP_B}`,
				headers: authSpoofHeaders,
				payload: { name: "Spoofed Autoclave" },
			});
			assert.equal(equipPut.statusCode, 404, equipPut.body);

			// Staff DELETE: foreign owner -> 404
			const staffDel = await app.inject({
				method: "DELETE",
				url: `/api/settings/staff/${OWNER_B}`,
				headers: authSpoofHeaders,
			});
			assert.equal(staffDel.statusCode, 404, staffDel.body);

			// Clinic profile PUT with spoofed ORG_B header only updates ORG_A
			const profilePut = await app.inject({
				method: "PUT",
				url: "/api/settings/clinic/profile",
				headers: authSpoofHeaders,
				payload: { legalName: "Batch181 Clinic A Updated" },
			});
			assert.equal(profilePut.statusCode, 200, profilePut.body);

			// N3.Health config: malformed idempotency-key is rejected by unifiedAuthPerimeter -> 400 InvalidIdempotencyKey
			const n3BadKey = await app.inject({
				method: "POST",
				url: "/api/egisz/n3health/config",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: staffTokenA,
					"idempotency-key": "not-a-uuid",
				},
				payload: { timeoutMs: 15000 },
			});
			assert.equal(n3BadKey.statusCode, 400, n3BadKey.body);
			assert.equal(n3BadKey.body.includes("InvalidIdempotencyKey"), true);
			assert.equal(n3BadKey.body.includes("organizationid"), false);

			// Empty idempotency-key bypasses extractIdempotencyKey and hits n3ConfigHeadersSchema -> 400 ValidationError
			const n3EmptyKey = await app.inject({
				method: "POST",
				url: "/api/egisz/n3health/config",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: staffTokenA,
					"idempotency-key": "",
				},
				payload: { timeoutMs: 15000 },
			});
			assert.equal(n3EmptyKey.statusCode, 400, n3EmptyKey.body);
			const n3EmptyJson: unknown = n3EmptyKey.json();
			assert.equal(
				n3EmptyJson && typeof n3EmptyJson === "object"
					? Reflect.get(n3EmptyJson, "error")
					: undefined,
				"ValidationError",
			);
			assert.equal(
				n3EmptyJson && typeof n3EmptyJson === "object"
					? Reflect.get(n3EmptyJson, "message")
					: undefined,
				"Некорректный формат заголовка idempotency-key.",
			);
			assert.equal(n3EmptyKey.body.includes("organizationid"), false);

			// N3.Health config: valid call with spoofed ORG_B updates only ORG_A
			const n3SpoofSave = await app.inject({
				method: "POST",
				url: "/api/egisz/n3health/config",
				headers: { ...authSpoofHeaders, "idempotency-key": randomUUID() },
				payload: {
					authGuid: "11111111-2222-3333-4444-555555555555",
					idLpu: "22222222-3333-4444-5555-666666666666",
					clinicOid: "1.2.643.5.1.13.13.12.2.77.88181",
					eventLogToken: "synthetic-b181-token", // gitleaks:allow
					isVipnetChannelActive: false,
				},
			});
			assert.equal(n3SpoofSave.statusCode, 200, n3SpoofSave.body);

			// Confirm ORG_A received its own updates while ORG_B remains completely untouched
			await withTxLocalRlsTesterRole(
				{ tenantId: ORG_A, selectTables: ["organizations"] },
				async (tx) => {
					const [orgA] = await tx
						.select({
							name: organizations.name,
							flags: organizations.workspaceFeatureFlags,
						})
						.from(organizations)
						.where(eq(organizations.id, ORG_A));
					assert.equal(orgA?.name, "Batch181 Clinic A Updated");
					const n3Flag: unknown =
						orgA?.flags && typeof orgA.flags === "object"
							? Reflect.get(orgA.flags, "n3HealthVipnetConfig")
							: undefined;
					assert.ok(n3Flag && typeof n3Flag === "object", "ORG_A must receive its own N3 config");
				},
			);

			// Confirm ORG_B remains completely untouched under NOSUPERUSER NOBYPASSRLS
			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_B,
					selectTables: [
						"organizations",
						"schedule_time_reservations",
						"sberbank_transactions",
						"service_catalog_items",
						"sterilizer_equipments",
						"users",
					],
				},
				async (tx) => {
					const [orgB] = await tx
						.select({
							name: organizations.name,
							flags: organizations.workspaceFeatureFlags,
						})
						.from(organizations)
						.where(eq(organizations.id, ORG_B));
					assert.equal(orgB?.name, "Batch181 Clinic B");
					const b181Flag: unknown =
						orgB?.flags && typeof orgB.flags === "object"
							? Reflect.get(orgB.flags, "b181Sentinel")
							: undefined;
					assert.equal(b181Flag, "intact");

					const [resB] = await tx
						.select({ id: scheduleTimeReservations.id })
						.from(scheduleTimeReservations)
						.where(
							and(
								eq(scheduleTimeReservations.organizationId, ORG_B),
								eq(scheduleTimeReservations.id, RESERVATION_B),
							),
						);
					assert.equal(resB?.id, RESERVATION_B);

					const [sberB] = await tx
						.select({ status: sberbankTransactions.status })
						.from(sberbankTransactions)
						.where(
							and(
								eq(sberbankTransactions.organizationId, ORG_B),
								eq(sberbankTransactions.id, SBER_TX_B),
							),
						);
					assert.equal(sberB?.status, "WAITING_FOR_CARD");

					const [svcB] = await tx
						.select({ isActive: serviceCatalogItems.isActive })
						.from(serviceCatalogItems)
						.where(
							and(
								eq(serviceCatalogItems.organizationId, ORG_B),
								eq(serviceCatalogItems.id, SERVICE_B),
							),
						);
					assert.equal(svcB?.isActive, true);

					const [eqB] = await tx
						.select({ name: sterilizerEquipments.name })
						.from(sterilizerEquipments)
						.where(
							and(
								eq(sterilizerEquipments.organizationId, ORG_B),
								eq(sterilizerEquipments.id, EQUIP_B),
							),
						);
					assert.equal(eqB?.name, "Стерилизатор Б");

					const [ownerB] = await tx
						.select({ isActive: users.isActive })
						.from(users)
						.where(and(eq(users.organizationId, ORG_B), eq(users.id, OWNER_B)));
					assert.equal(ownerB?.isActive, true);
				},
			);
		});
	});
});
