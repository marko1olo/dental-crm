/**
 * Batch 264 P1 — Zero phantom `"Стоматологическая клиника"` / `"ООО Стоматология"` across the last 7 prod files:
 * 1. `routes/appointments/queries/appointmentDefaults.ts`: `resolveDefaultChairForCreate` skips inserting a clinic
 *    row when `org.name` is empty/whitespace (returns `undefined`, 0 rows inserted), and uses trimmed `org.name` when valid.
 * 2. `routes/financialPnl.ts`: `GET /api/reports/pnl` returns `clinicName: ""` on blank `clinic.name` + `org.name`,
 *    and resolves trimmed `clinic.name || org.name`.
 * 3. `routes/integrations/aggregators/yandexMedicineYmlFeed.ts` (+ `aggregatorsRoutes.ts`): throws/returns
 *    `409 ClinicNameRequired` when both `clinic.name` and `org.name` are blank (nothing cached); outputs real names otherwise.
 * 4. `routes/integrations/prodoctorov/prodoctorovSlotsSync.ts` (+ `prodoctorovRouteHandlers.ts`): throws/returns
 *    `409 ClinicNameRequired` before writing `prodoctorov_sync_exports` when both names are blank; eliminates both
 *    `"Стоматологическая клиника"` and `"ООО Стоматология"`.
 * 5. `routes/publicBooking/bookingModules/publicBookingMutations.ts`: returns `409 ClinicNameRequired` before
 *    writing appointment/CRM lead when both names are blank; returns trimmed `clinic.name || org.name` otherwise.
 * 6. `services/imports/dryRunReconciliationReport.ts`: `tortureImportRequestSchema` defaults/trims blank `clinicName`
 *    to `""` and PDF omits empty `"Клиника:   |  "` prefix instead of phantom text.
 * 7. `services/settings/clinicBrandingService.ts`: `resolveClinicBrandingInTx` & `toPublicBrandingSummary` return `""`
 *    on blank config (no cross-tenant leak under FORCE RLS, no phantom written by unrelated PATCH).
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { formatDateKeyInTimeZone, generateUuidV7, wallClockToUtcInTimeZone } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { extractText, getDocumentProxy } from "unpdf";
import { withSuperuserBypass, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	crmLeads,
	medflexIntegrations,
	organizations,
	prodoctorovSyncExports,
	publicRouteIndex,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { resolveDefaultChairForCreate } from "../../routes/appointments/queries/appointmentDefaults.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { saveAggregatorSettingsInTx, indexAggregatorPublicRoutes } from "../../routes/integrations/aggregators/aggregatorConfigService.js";
import { registerAggregatorsRouteEndpoints } from "../../routes/integrations/aggregators/aggregatorsRoutes.js";
import { AggregatorGatewayError } from "../../routes/integrations/aggregators/aggregatorTransport.js";
import {
	generateYandexMedicineYmlFeed,
	invalidateYandexMedicineYmlCache,
} from "../../routes/integrations/aggregators/yandexMedicineYmlFeed.js";
import { registerProdoctorovRouteEndpoints } from "../../routes/integrations/prodoctorov/prodoctorovRouteHandlers.js";
import {
	generatePricelistXml,
	ProdoctorovClinicNameRequiredError,
} from "../../routes/integrations/prodoctorov/prodoctorovSlotsSync.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/publicBookingHandlers.js";
import { registerBrandingRoutes } from "../../routes/settings/brandingRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	buildDryRunReconciliationFromSanitized,
	buildDryRunReconciliationPdfBuffer,
	runTortureSanitizationAndReconcile,
	tortureImportRequestSchema,
} from "../../services/imports/dryRunReconciliationReport.js";
import {
	resolveClinicBrandingInTx,
	toPublicBrandingSummary,
	updateClinicBrandingInTx,
} from "../../services/settings/clinicBrandingService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch264PhantomClinicNameWave26G";
const PHANTOM_CLINIC = "Стоматологическая клиника";
const PHANTOM_COMPANY = "ООО Стоматология";
const VALID_ORG_NAME = "Клиника «Аврора»";
const VALID_BRANCH_NAME = "Филиал Сибирский";
const TZ = "Europe/Moscow";

const ORG_EMPTY = fixtureUuid(NS, 1);
const ORG_NO_CLINIC_EMPTY = fixtureUuid(NS, 2);
const ORG_VALID_NO_CLINIC = fixtureUuid(NS, 3);
const ORG_BRANCH_ONLY = fixtureUuid(NS, 4);
const ORG_NAME_ONLY = fixtureUuid(NS, 5);

const CLINIC_EMPTY = fixtureUuid(NS, 11);
const CLINIC_BRANCH = fixtureUuid(NS, 14);
const CLINIC_NAME_ONLY = fixtureUuid(NS, 15);

const CHAIR_EMPTY = fixtureUuid(NS, 21);
const CHAIR_BRANCH = fixtureUuid(NS, 24);
const CHAIR_NAME_ONLY = fixtureUuid(NS, 25);

const OWNER_EMPTY = fixtureUuid(NS, 31);
const OWNER_VALID = fixtureUuid(NS, 33);
const OWNER_BRANCH = fixtureUuid(NS, 34);
const OWNER_NAME_ONLY = fixtureUuid(NS, 35);

const DOC_EMPTY = fixtureUuid(NS, 41);
const DOC_BRANCH = fixtureUuid(NS, 44);
const DOC_NAME_ONLY = fixtureUuid(NS, 45);

const SRV_EMPTY = fixtureUuid(NS, 51);
const SRV_BRANCH = fixtureUuid(NS, 54);
const SRV_NAME_ONLY = fixtureUuid(NS, 55);

const SLUG_EMPTY = "b264-empty-yml";
const SLUG_BRANCH = "b264-branch-yml";
const SLUG_ORG_ONLY = "b264-org-only-yml";

const MF_EXT_EMPTY = "b264-mf-empty";
const MF_EXT_BRANCH = "b264-mf-branch";
const MF_EXT_ORG_ONLY = "b264-mf-org-only";

const FULL_WEEK_HOURS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
	weekday,
	enabled: true,
	start: "09:00",
	end: "20:00",
}));

const FULL_WEEK_CLINIC_SCHEDULE = {
	workdayStart: "09:00",
	workdayEnd: "20:00",
	workingDays: [1, 2, 3, 4, 5, 6, 7],
	days: {
		monday: { enabled: true, start: "09:00", end: "20:00" },
		tuesday: { enabled: true, start: "09:00", end: "20:00" },
		wednesday: { enabled: true, start: "09:00", end: "20:00" },
		thursday: { enabled: true, start: "09:00", end: "20:00" },
		friday: { enabled: true, start: "09:00", end: "20:00" },
		saturday: { enabled: true, start: "09:00", end: "20:00" },
		sunday: { enabled: true, start: "09:00", end: "20:00" },
	},
};

function authHeaders(clinicToken: string, staffToken: string): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
	};
}

describe("Batch264 P1: zero phantom clinic name across last 7 prod files", { concurrency: 1 }, () => {
	const allOrgIds = [
		ORG_EMPTY,
		ORG_NO_CLINIC_EMPTY,
		ORG_VALID_NO_CLINIC,
		ORG_BRANCH_ONLY,
		ORG_NAME_ONLY,
	];
	let app: FastifyInstance;
	let clinicTokenEmpty = "";
	let staffTokenEmpty = "";
	let clinicTokenValid = "";
	let staffTokenValid = "";
	let clinicTokenBranch = "";
	let staffTokenBranch = "";
	let clinicTokenOrgOnly = "";
	let staffTokenOrgOnly = "";
	let futureStartsAtIso = "";
	let futureEndsAtIso = "";
	const prevAllowHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;

	async function seedClinicOrg(params: {
		orgId: string;
		orgName: string;
		clinicId?: string;
		clinicName?: string;
		chairId?: string;
		ownerId?: string;
		doctorId?: string;
		serviceId?: string;
		ymlSlug?: string;
		medflexExtId?: string;
	}): Promise<{ clinicToken: string; staffToken: string }> {
		await withFixtureTenant(params.orgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: params.orgId,
					name: params.orgName,
					clinicMode: "small_clinic",
					clinicSchedule: FULL_WEEK_CLINIC_SCHEDULE,
				})
				.onConflictDoNothing();

			if (params.clinicId && params.clinicName !== undefined) {
				await tx
					.insert(clinics)
					.values({
						id: params.clinicId,
						organizationId: params.orgId,
						name: params.clinicName,
						timezone: TZ,
					})
					.onConflictDoNothing();
			}

			if (params.clinicId && params.chairId) {
				await tx
					.insert(chairs)
					.values({
						id: params.chairId,
						organizationId: params.orgId,
						clinicId: params.clinicId,
						name: "Кабинет 1",
						isActive: true,
					})
					.onConflictDoNothing();
			}

			if (params.ownerId) {
				await tx
					.insert(users)
					.values({
						id: params.ownerId,
						organizationId: params.orgId,
						fullName: "Руководитель B264",
						role: "owner",
						isActive: true,
					})
					.onConflictDoNothing();
			}

			if (params.doctorId) {
				await tx
					.insert(users)
					.values({
						id: params.doctorId,
						organizationId: params.orgId,
						fullName: "Соколова Елена Петровна",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						specialties: ["therapist"],
						workingHours: FULL_WEEK_HOURS,
					})
					.onConflictDoNothing();
			}

			if (params.serviceId) {
				await tx
					.insert(serviceCatalogItems)
					.values({
						id: params.serviceId,
						organizationId: params.orgId,
						code: "A16.07.002",
						order804nCode: "A16.07.002",
						title: "Консультация стоматолога",
						category: "consultation",
						specialty: "therapist",
						priceKopecks: 200_000n,
						basePriceKopecks: 200_000n,
						durationMinutes: 30,
						isActive: true,
					})
					.onConflictDoNothing();
			}

			if (params.medflexExtId) {
				await tx
					.insert(medflexIntegrations)
					.values({
						organizationId: params.orgId,
						clinicExternalId: params.medflexExtId,
						apiKey: "b264-test-api-key",
						webhookSecret: "b264-test-webhook-secret",
						isActive: true,
						autoConfirmBookings: true,
					})
					.onConflictDoNothing();
			}
		});

		if (params.ymlSlug && params.ownerId) {
			const saved = await withTenantWriteCtx(params.orgId, (tx) =>
				saveAggregatorSettingsInTx(tx, {
					organizationId: params.orgId,
					actorUserId: params.ownerId ?? null,
					body: {
						channel: "yandex_maps",
						isEnabled: true,
						orgSlug: params.ymlSlug,
						autoConfirmBookings: true,
						yandexBusinessPaidContract: false,
						commissionModel: "none",
						commissionKopecks: 0,
						commissionBps: 0,
						slotHorizonDays: 14,
					},
				}),
			);
			await indexAggregatorPublicRoutes(params.orgId, saved.publicIndexTokens);
		}

		let staffToken = "";
		if (params.ownerId) {
			staffToken = (
				await issueStaffSession({
					organizationId: params.orgId,
					user: {
						id: params.ownerId,
						fullName: "Руководитель B264",
						role: "owner",
					},
				})
			).staffToken;
		}
		const clinicToken = signToken(
			{ organizationId: params.orgId },
			authTokenSecret(),
			3600,
		);
		return { clinicToken, staffToken };
	}

	before(async () => {
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		const targetDateYmd = formatDateKeyInTimeZone(
			new Date(Date.now() + 3 * 86_400_000),
			TZ,
		);
		const startUtc = wallClockToUtcInTimeZone(targetDateYmd, 12, 0, TZ);
		assert.ok(startUtc !== null);
		futureStartsAtIso = startUtc.toISOString();
		futureEndsAtIso = new Date(startUtc.getTime() + 30 * 60_000).toISOString();

		await withSuperuserBypass(async (tx) => {
			for (const orgId of allOrgIds) {
				await tx.delete(publicRouteIndex).where(eq(publicRouteIndex.organizationId, orgId));
			}
		});
		await purgeFixtureOrganizations(allOrgIds);

		const emptyAuth = await seedClinicOrg({
			orgId: ORG_EMPTY,
			orgName: "   ",
			clinicId: CLINIC_EMPTY,
			clinicName: "   ",
			chairId: CHAIR_EMPTY,
			ownerId: OWNER_EMPTY,
			doctorId: DOC_EMPTY,
			serviceId: SRV_EMPTY,
			ymlSlug: SLUG_EMPTY,
			medflexExtId: MF_EXT_EMPTY,
		});
		clinicTokenEmpty = emptyAuth.clinicToken;
		staffTokenEmpty = emptyAuth.staffToken;

		await seedClinicOrg({
			orgId: ORG_NO_CLINIC_EMPTY,
			orgName: "   ",
		});

		const validNoClinicAuth = await seedClinicOrg({
			orgId: ORG_VALID_NO_CLINIC,
			orgName: `  ${VALID_ORG_NAME}  `,
			ownerId: OWNER_VALID,
		});
		clinicTokenValid = validNoClinicAuth.clinicToken;
		staffTokenValid = validNoClinicAuth.staffToken;

		const branchAuth = await seedClinicOrg({
			orgId: ORG_BRANCH_ONLY,
			orgName: "   ",
			clinicId: CLINIC_BRANCH,
			clinicName: `  ${VALID_BRANCH_NAME}  `,
			chairId: CHAIR_BRANCH,
			ownerId: OWNER_BRANCH,
			doctorId: DOC_BRANCH,
			serviceId: SRV_BRANCH,
			ymlSlug: SLUG_BRANCH,
			medflexExtId: MF_EXT_BRANCH,
		});
		clinicTokenBranch = branchAuth.clinicToken;
		staffTokenBranch = branchAuth.staffToken;

		const orgOnlyAuth = await seedClinicOrg({
			orgId: ORG_NAME_ONLY,
			orgName: `  ${VALID_ORG_NAME}  `,
			clinicId: CLINIC_NAME_ONLY,
			clinicName: "   ",
			chairId: CHAIR_NAME_ONLY,
			ownerId: OWNER_NAME_ONLY,
			doctorId: DOC_NAME_ONLY,
			serviceId: SRV_NAME_ONLY,
			ymlSlug: SLUG_ORG_ONLY,
			medflexExtId: MF_EXT_ORG_ONLY,
		});
		clinicTokenOrgOnly = orgOnlyAuth.clinicToken;
		staffTokenOrgOnly = orgOnlyAuth.staffToken;

		app = await createIdempotentTenantTestApp();
		await registerFinancialPnlRoutes(app);
		await registerAggregatorsRouteEndpoints(app);
		await registerProdoctorovRouteEndpoints(app);
		await app.register(registerPublicBookingRoutes, { prefix: "/api/public/booking" });
		registerBrandingRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const orgId of allOrgIds) {
			invalidateYandexMedicineYmlCache(orgId);
		}
		invalidateStaffSessionCache(OWNER_EMPTY, ORG_EMPTY);
		invalidateStaffSessionCache(OWNER_VALID, ORG_VALID_NO_CLINIC);
		invalidateStaffSessionCache(OWNER_BRANCH, ORG_BRANCH_ONLY);
		invalidateStaffSessionCache(OWNER_NAME_ONLY, ORG_NAME_ONLY);
		await app?.close();
		await withSuperuserBypass(async (tx) => {
			for (const orgId of allOrgIds) {
				await tx.delete(publicRouteIndex).where(eq(publicRouteIndex.organizationId, orgId));
			}
		});
		await purgeFixtureOrganizations(allOrgIds);
		if (prevAllowHeaderOrg === undefined) {
			delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		} else {
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = prevAllowHeaderOrg;
		}
	});

	test("1. appointmentDefaults: skips inserting phantom clinic when org.name is blank; creates clinic with trimmed org.name when valid", async () => {
		const emptyChairId = await withTenantWriteCtx(ORG_NO_CLINIC_EMPTY, (tx) =>
			resolveDefaultChairForCreate(tx, ORG_NO_CLINIC_EMPTY),
		);
		assert.equal(emptyChairId, undefined);

		const emptyCounts = await withTenantReadCtx(ORG_NO_CLINIC_EMPTY, async (tx) => ({
			clinics: (await tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, ORG_NO_CLINIC_EMPTY))).length,
			chairs: (await tx.select({ id: chairs.id }).from(chairs).where(eq(chairs.organizationId, ORG_NO_CLINIC_EMPTY))).length,
		}));
		assert.deepEqual(emptyCounts, { clinics: 0, chairs: 0 });

		const validChairId = await withTenantWriteCtx(ORG_VALID_NO_CLINIC, (tx) =>
			resolveDefaultChairForCreate(tx, ORG_VALID_NO_CLINIC),
		);
		assert.ok(validChairId);

		const secondCallChairId = await withTenantWriteCtx(ORG_VALID_NO_CLINIC, (tx) =>
			resolveDefaultChairForCreate(tx, ORG_VALID_NO_CLINIC),
		);
		assert.equal(secondCallChairId, validChairId);

		const validClinics = await withTenantReadCtx(ORG_VALID_NO_CLINIC, (tx) =>
			tx.select({ name: clinics.name }).from(clinics).where(eq(clinics.organizationId, ORG_VALID_NO_CLINIC)),
		);
		assert.equal(validClinics.length, 1);
		assert.equal(validClinics[0]?.name, VALID_ORG_NAME);
		assert.equal(validClinics[0]?.name.includes(PHANTOM_CLINIC), false);
	});

	test("2. financialPnl: returns empty string on blank names and resolves trimmed clinic.name || org.name", async () => {
		const emptyRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl?from=2026-12-01&to=2026-12-31",
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty),
		});
		assert.equal(emptyRes.statusCode, 200, emptyRes.body);
		assert.equal(emptyRes.json().data.clinicName, "");
		assert.equal(emptyRes.body.includes(PHANTOM_CLINIC), false);

		const branchRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl?from=2026-12-01&to=2026-12-31",
			headers: authHeaders(clinicTokenBranch, staffTokenBranch),
		});
		assert.equal(branchRes.statusCode, 200, branchRes.body);
		assert.equal(branchRes.json().data.clinicName, VALID_BRANCH_NAME);
		assert.equal(branchRes.body.includes(PHANTOM_CLINIC), false);

		const orgOnlyRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl?from=2026-12-01&to=2026-12-31",
			headers: authHeaders(clinicTokenOrgOnly, staffTokenOrgOnly),
		});
		assert.equal(orgOnlyRes.statusCode, 200, orgOnlyRes.body);
		assert.equal(orgOnlyRes.json().data.clinicName, VALID_ORG_NAME);
		assert.equal(orgOnlyRes.body.includes(PHANTOM_CLINIC), false);
	});

	test("3. yandexMedicineYmlFeed: rejects blank names with 409 ClinicNameRequired (direct & HTTP); renders real clinic/org names", async () => {
		await assert.rejects(
			() =>
				withTenantReadCtx(ORG_EMPTY, (tx) =>
					generateYandexMedicineYmlFeed(tx, {
						organizationId: ORG_EMPTY,
						orgSlug: SLUG_EMPTY,
						bypassCache: true,
					}),
				),
			(err: unknown) =>
				err instanceof AggregatorGatewayError &&
				err.statusCode === 409 &&
				err.code === "ClinicNameRequired",
		);

		const emptyHttp = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_EMPTY}/yandex-medicine.yml?refresh=1`,
		});
		assert.equal(emptyHttp.statusCode, 409, emptyHttp.body);
		assert.equal(emptyHttp.json().error, "ClinicNameRequired");
		assert.equal(emptyHttp.body.includes(PHANTOM_CLINIC), false);

		const branchHttp = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_BRANCH}/yandex-medicine.yml?refresh=1`,
		});
		assert.equal(branchHttp.statusCode, 200, branchHttp.body);
		assert.ok(branchHttp.body.includes(`<name>${VALID_BRANCH_NAME}</name>`));
		assert.ok(branchHttp.body.includes(`<company>${VALID_BRANCH_NAME}</company>`));
		assert.equal(branchHttp.body.includes(PHANTOM_CLINIC), false);

		const orgOnlyHttp = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_ORG_ONLY}/yandex-medicine.yml?refresh=1`,
		});
		assert.equal(orgOnlyHttp.statusCode, 200, orgOnlyHttp.body);
		assert.ok(orgOnlyHttp.body.includes(`<name>${VALID_ORG_NAME}</name>`));
		assert.ok(orgOnlyHttp.body.includes(`<company>${VALID_ORG_NAME}</company>`));
		assert.equal(orgOnlyHttp.body.includes(PHANTOM_CLINIC), false);
	});

	test("4. prodoctorovSlotsSync: rejects blank names with 409 ClinicNameRequired before writing sync status; removes both phantoms", async () => {
		await assert.rejects(
			() => withTenantReadCtx(ORG_EMPTY, (tx) => generatePricelistXml(tx, ORG_EMPTY)),
			(err: unknown) =>
				err instanceof ProdoctorovClinicNameRequiredError &&
				err.statusCode === 409 &&
				err.code === "ClinicNameRequired",
		);

		const scopedEmpty = await app.inject({
			method: "GET",
			url: `/api/integrations/prodoctorov/${MF_EXT_EMPTY}/pricelist.xml`,
		});
		assert.equal(scopedEmpty.statusCode, 409, scopedEmpty.body);
		assert.equal(scopedEmpty.json().error, "ClinicNameRequired");
		assert.equal(scopedEmpty.body.includes(PHANTOM_CLINIC), false);
		assert.equal(scopedEmpty.body.includes(PHANTOM_COMPANY), false);

		const queryEmpty = await app.inject({
			method: "GET",
			url: `/api/integrations/medflex/pricelist.xml?clinicExternalId=${MF_EXT_EMPTY}`,
		});
		assert.equal(queryEmpty.statusCode, 409, queryEmpty.body);
		assert.equal(queryEmpty.json().error, "ClinicNameRequired");
		assert.equal(queryEmpty.body.includes(PHANTOM_CLINIC), false);
		assert.equal(queryEmpty.body.includes(PHANTOM_COMPANY), false);

		const bareBearerEmpty = await app.inject({
			method: "GET",
			url: "/api/integrations/medflex/pricelist.xml",
			headers: { authorization: `Bearer ${clinicTokenEmpty}` },
		});
		assert.equal(bareBearerEmpty.statusCode, 401, bareBearerEmpty.body);
		assert.equal(bareBearerEmpty.json().error, "StaffAuthRequired");

		const bareHeaderEmpty = await app.inject({
			method: "GET",
			url: "/api/integrations/medflex/pricelist.xml",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenEmpty },
		});
		assert.equal(bareHeaderEmpty.statusCode, 401, bareHeaderEmpty.body);
		assert.equal(bareHeaderEmpty.json().error, "StaffAuthRequired");

		const authedEmpty = await app.inject({
			method: "GET",
			url: "/api/integrations/medflex/pricelist.xml",
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty),
		});
		assert.equal(authedEmpty.statusCode, 409, authedEmpty.body);
		assert.equal(authedEmpty.json().error, "ClinicNameRequired");

		const syncRows = await withTenantReadCtx(ORG_EMPTY, (tx) =>
			tx
				.select({ id: prodoctorovSyncExports.id })
				.from(prodoctorovSyncExports)
				.where(eq(prodoctorovSyncExports.organizationId, ORG_EMPTY)),
		);
		assert.equal(syncRows.length, 0);

		const branchRes = await app.inject({
			method: "GET",
			url: `/api/integrations/prodoctorov/${MF_EXT_BRANCH}/pricelist.xml`,
		});
		assert.equal(branchRes.statusCode, 200, branchRes.body);
		assert.ok(branchRes.body.includes(`<name>${VALID_BRANCH_NAME}</name>`));
		assert.ok(branchRes.body.includes(`<company>${VALID_BRANCH_NAME}</company>`));
		assert.equal(branchRes.body.includes(PHANTOM_CLINIC), false);
		assert.equal(branchRes.body.includes(PHANTOM_COMPANY), false);

		const orgOnlyRes = await app.inject({
			method: "GET",
			url: `/api/integrations/prodoctorov/${MF_EXT_ORG_ONLY}/pricelist.xml`,
		});
		assert.equal(orgOnlyRes.statusCode, 200, orgOnlyRes.body);
		assert.ok(orgOnlyRes.body.includes(`<name>${VALID_ORG_NAME}</name>`));
		assert.ok(orgOnlyRes.body.includes(`<company>${VALID_ORG_NAME}</company>`));
		assert.equal(orgOnlyRes.body.includes(PHANTOM_CLINIC), false);
		assert.equal(orgOnlyRes.body.includes(PHANTOM_COMPANY), false);
	});

	test("5. publicBookingMutations: rejects blank names with 409 ClinicNameRequired before persisting appointment or lead; returns real name", async () => {
		const emptyRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_EMPTY}/book`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				doctorId: DOC_EMPTY,
				startsAt: futureStartsAtIso,
				endsAt: futureEndsAtIso,
				patientName: "Тестов Иван",
				patientPhone: "+79991112233",
			},
		});
		assert.equal(emptyRes.statusCode, 409, emptyRes.body);
		assert.equal(emptyRes.json().error, "ClinicNameRequired");
		assert.equal(emptyRes.body.includes(PHANTOM_CLINIC), false);

		const emptyPersisted = await withTenantReadCtx(ORG_EMPTY, async (tx) => ({
			appointments: (await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_EMPTY))).length,
			leads: (await tx.select({ id: crmLeads.id }).from(crmLeads).where(eq(crmLeads.organizationId, ORG_EMPTY))).length,
		}));
		assert.deepEqual(emptyPersisted, { appointments: 0, leads: 0 });

		const branchRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_BRANCH_ONLY}/book`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				doctorId: DOC_BRANCH,
				startsAt: futureStartsAtIso,
				endsAt: futureEndsAtIso,
				patientName: "Тестов Пётр",
				patientPhone: "+79991112244",
			},
		});
		assert.equal(branchRes.statusCode, 200, branchRes.body);
		assert.equal(branchRes.json().booking.clinicName, VALID_BRANCH_NAME);
		assert.equal(branchRes.body.includes(PHANTOM_CLINIC), false);

		const orgOnlyRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_NAME_ONLY}/book`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				doctorId: DOC_NAME_ONLY,
				startsAt: futureStartsAtIso,
				endsAt: futureEndsAtIso,
				patientName: "Тестова Мария",
				patientPhone: "+79991112255",
			},
		});
		assert.equal(orgOnlyRes.statusCode, 200, orgOnlyRes.body);
		assert.equal(orgOnlyRes.json().booking.clinicName, VALID_ORG_NAME);
		assert.equal(orgOnlyRes.body.includes(PHANTOM_CLINIC), false);
	});

	test("6. dryRunReconciliationReport: schema defaults/trims blank clinicName to empty string and PDF omits broken label", async () => {
		const defaultParsed = tortureImportRequestSchema.parse({});
		assert.equal(defaultParsed.clinicName, "");
		assert.equal(tortureImportRequestSchema.parse({ clinicName: "   " }).clinicName, "");
		assert.equal(
			tortureImportRequestSchema.parse({ clinicName: `  ${VALID_ORG_NAME}  ` }).clinicName,
			VALID_ORG_NAME,
		);

		const { sanitized, reconciliation } = await runTortureSanitizationAndReconcile(defaultParsed);
		assert.equal(reconciliation.clinicName, "");

		const emptyPdf = buildDryRunReconciliationPdfBuffer(reconciliation);
		const emptyDoc = await getDocumentProxy(new Uint8Array(emptyPdf));
		const emptyText = (await extractText(emptyDoc, { mergePages: true })).text;
		assert.equal(emptyText.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyText.includes("Клиника:"), false);

		const validReport = buildDryRunReconciliationFromSanitized({
			clinicName: VALID_ORG_NAME,
			sourceSystem: "ident",
			sanitized,
		});
		const validPdf = buildDryRunReconciliationPdfBuffer(validReport);
		const validDoc = await getDocumentProxy(new Uint8Array(validPdf));
		const validText = (await extractText(validDoc, { mergePages: true })).text;
		assert.ok(validText.includes(`Клиника: ${VALID_ORG_NAME}`));
	});

	test("7. clinicBrandingService: returns empty clinicName on blank config under FORCE RLS and real name when configured", async () => {
		const emptyBrandingRes = await app.inject({
			method: "GET",
			url: "/api/settings/branding",
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty),
		});
		assert.equal(emptyBrandingRes.statusCode, 200, emptyBrandingRes.body);
		assert.equal(emptyBrandingRes.json().branding.clinicName, "");
		assert.equal(emptyBrandingRes.json().branding.clinicLegalName, "");
		assert.equal(emptyBrandingRes.body.includes(PHANTOM_CLINIC), false);

		const emptySummary = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_EMPTY,
				selectTables: ["organizations", "clinics", "clinic_settings_v2"],
			},
			async (tx) => toPublicBrandingSummary(await resolveClinicBrandingInTx(tx, ORG_EMPTY)),
		);
		assert.equal(emptySummary.clinicName, "");

		const updatedEmpty = await withTenantWriteCtx(ORG_EMPTY, (tx) =>
			updateClinicBrandingInTx(tx, ORG_EMPTY, { slogan: "Бережное лечение" }, OWNER_EMPTY),
		);
		assert.equal(updatedEmpty.clinicName, "");
		assert.equal(updatedEmpty.clinicLegalName, "");
		assert.equal(updatedEmpty.slogan, "Бережное лечение");

		const branchBranding = await withTenantReadCtx(ORG_BRANCH_ONLY, (tx) =>
			resolveClinicBrandingInTx(tx, ORG_BRANCH_ONLY),
		);
		assert.equal(branchBranding.clinicName, VALID_BRANCH_NAME);
		assert.equal(branchBranding.clinicLegalName, VALID_BRANCH_NAME);

		const validBranding = await withTenantReadCtx(ORG_VALID_NO_CLINIC, (tx) =>
			resolveClinicBrandingInTx(tx, ORG_VALID_NO_CLINIC),
		);
		assert.equal(validBranding.clinicName, VALID_ORG_NAME);
		assert.equal(validBranding.clinicLegalName, VALID_ORG_NAME);
		assert.ok(clinicTokenValid.length > 0 && staffTokenValid.length > 0);
	});
});
