import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { managePricelistUiAndTemplatesTool } from "../../ai/configuratorTools/clinicDomainAdminTools.js";
import { handleApplyVisitBundle } from "../../ai/dentalTools/databaseModules/agentExcellenceTools.js";
import { handleManageBillingCashbox } from "../../ai/dentalTools/databaseModules/manageBillingCashboxTool.js";
import type { DentalToolContext } from "../../ai/dentalTools/types.js";
import { requireSafeKopecksNumber as safeJsonRequireSafe } from "../../core/safeJson.js";
import { endPool } from "../../db/client.js";
import {
	organizations,
	patientInvoices,
	patients,
	serviceCatalogItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { requireSafeKopecksNumber as procedureRuleRequireSafe } from "../../routes/inventory/procedureRuleRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	createSessionToken as createBudgetSessionToken,
	getSecretKey as budgetSecurityGetSecretKey,
	validateSessionToken as validateBudgetSessionToken,
} from "../../services/budget/budgetSecurityService.js";
import {
	LanMeshAutoJoinService,
	resetLanMeshAutoJoinServiceForTest,
} from "../../services/lanMeshAutoJoinService.js";
import {
	LanMeshService,
	resetLanMeshServiceForTest,
} from "../../services/lanMeshService.js";
import {
	createSessionToken as createPortalBudgetSessionToken,
	getSecretKey as portalBudgetGetSecretKey,
	validateSessionToken as validatePortalBudgetSessionToken,
} from "../../services/portalBudget/budgetTokenManager.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch312AiBigIntDedupAndBudgetMeshSecrets6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const USER_A = fixtureUuid(NS, 11);
const USER_B = fixtureUuid(NS, 12);
const PAT_A = fixtureUuid(NS, 21);
const PAT_B = fixtureUuid(NS, 22);
const INV_BIGINT = fixtureUuid(NS, 31);
const INV_HALF_UP = fixtureUuid(NS, 32);
const INV_FULL = fixtureUuid(NS, 33);
const INV_ZERO = fixtureUuid(NS, 34);
const INV_BAD_DISC = fixtureUuid(NS, 35);
const SVC_PRICE = fixtureUuid(NS, 41);

const HUGE_ODD_BIGINT_KOP = 15_000_000_000_000_003n;
const EXPECTED_15PCT_DISCOUNT_BIGINT = 2_250_000_000_000_000n;
const EXPECTED_15PCT_TOTAL_BIGINT = 12_750_000_000_000_003n;
const MAX_NUMERIC_12_2_KOP = 999_999_999_999;
const MAX_NUMERIC_12_2_DISC = 123_456_789_012;

const SECRET_ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"BUDGET_PUBLIC_SECRET_KEY",
	"DENTE_MESH_SECRET",
	"DENTE_CLINIC_ID",
] as const;

const VALID_LONG_AUTH_SECRET = "b312-auth-token-secret-valid-32-chars-min";
const VALID_LONG_BUDGET_SECRET = "b312-budget-public-secret-valid-32-chars";
const VALID_LONG_MESH_SECRET = "b312-lan-mesh-secret-valid-32-chars-long";

async function withSavedEnv(
	overrides: Partial<Record<(typeof SECRET_ENV_KEYS)[number], string | undefined>>,
	fn: () => Promise<void> | void,
): Promise<void> {
	const saved: Record<string, string | undefined> = {};
	for (const key of SECRET_ENV_KEYS) {
		saved[key] = process.env[key];
		if (Object.hasOwn(overrides, key)) {
			const next = overrides[key];
			if (next === undefined) {
				Reflect.deleteProperty(process.env, key);
			} else {
				process.env[key] = next;
			}
		}
	}
	resetAuthSecretCacheForTests();
	try {
		await fn();
	} finally {
		for (const key of SECRET_ENV_KEYS) {
			const prev = saved[key];
			if (prev === undefined) {
				Reflect.deleteProperty(process.env, key);
			} else {
				process.env[key] = prev;
			}
		}
		resetAuthSecretCacheForTests();
		resetLanMeshAutoJoinServiceForTest();
		resetLanMeshServiceForTest();
	}
}

function makeCtx(
	orgId: string,
	userId: string,
	patientId: string,
	tx?: DentalToolContext["db"],
): DentalToolContext {
	return {
		organizationId: orgId,
		userId,
		doctorId: userId,
		patientId,
		userRole: "owner",
		runtimeMode: "web_browser",
		clinicMode: "small_clinic",
		...(tx ? { db: tx } : {}),
	};
}

describe("Batch312: AI BigInt kopecks, SSOT re-exports & budget/mesh secret validation (6G)", () => {
	const prevNodeEnv = process.env.NODE_ENV;

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б312 Альфа",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: USER_A,
				organizationId: ORG_A,
				email: "owner-a@batch312.local",
				passwordHash: "synthetic-hash-b312-a",
				fullName: "Владелец Б312 Альфа",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Б312 Альфа",
				phone: "+79000000312",
			});
			await tx.insert(patientInvoices).values([
				{
					id: INV_BIGINT,
					organizationId: ORG_A,
					patientId: PAT_A,
					status: "draft",
					totalPriceKopecks: HUGE_ODD_BIGINT_KOP,
				},
				{
					id: INV_HALF_UP,
					organizationId: ORG_A,
					patientId: PAT_A,
					status: "draft",
					totalPriceKopecks: 15_050n,
				},
				{
					id: INV_FULL,
					organizationId: ORG_A,
					patientId: PAT_A,
					status: "draft",
					totalPriceKopecks: 15_050n,
				},
				{
					id: INV_ZERO,
					organizationId: ORG_A,
					patientId: PAT_A,
					status: "draft",
					totalPriceKopecks: 15_050n,
				},
				{
					id: INV_BAD_DISC,
					organizationId: ORG_A,
					patientId: PAT_A,
					status: "draft",
					totalPriceKopecks: 50_000n,
				},
			]);
			await tx.insert(serviceCatalogItems).values({
				id: SVC_PRICE,
				organizationId: ORG_A,
				code: "B312-SVC-01",
				title: "Услуга Б312",
				category: "therapy",
				priceKopecks: 150_000n,
				basePriceKopecks: 150_000n,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Б312 Бета",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: USER_B,
				organizationId: ORG_B,
				email: "owner-b@batch312.local",
				passwordHash: "synthetic-hash-b312-b",
				fullName: "Владелец Б312 Бета",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Пациент Б312 Бета",
				phone: "+79000000313",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		resetLanMeshAutoJoinServiceForTest();
		resetLanMeshServiceForTest();
		resetAuthSecretCacheForTests();
		if (prevNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
		else process.env.NODE_ENV = prevNodeEnv;
		await endPool();
	});

	it("1. manageBillingCashboxTool applies exact BigInt % discount without IEEE-754 drift and enforces tenant isolation", async () => {
		const ctxA = makeCtx(ORG_A, USER_A, PAT_A);
		const ctxB = makeCtx(ORG_B, USER_B, PAT_B);

		// Cross-tenant attempt must fail closed
		const crossTenant = (await handleManageBillingCashbox(
			{
				action: "apply_discount",
				invoiceId: INV_BIGINT,
				discountPercent: 15,
				reason: "Чужой счёт",
				confirmed: true,
			},
			ctxB,
		)) as { success: boolean; code?: string };
		assert.equal(crossTenant.success, false);
		assert.equal(crossTenant.code, "NOT_FOUND");

		// 15% of 15_000_000_000_000_003n: Number() drifts to ...004 giving 2_250_000_000_000_001n
		const hugeRes = (await handleManageBillingCashbox(
			{
				action: "apply_discount",
				invoiceId: INV_BIGINT,
				discountPercent: 15,
				reason: "Проверка точности BigInt",
				confirmed: true,
			},
			ctxA,
		)) as {
			success: boolean;
			discountKopecks: string;
			totalPriceKopecks: string;
		};
		assert.equal(hugeRes.success, true);
		assert.equal(hugeRes.discountKopecks, EXPECTED_15PCT_DISCOUNT_BIGINT.toString());
		assert.equal(hugeRes.totalPriceKopecks, EXPECTED_15PCT_TOTAL_BIGINT.toString());

		// Half-up rounding edge: 15% of 15_050n = 2257.5 -> 2258 (not trunc 2257)
		const halfUpRes = (await handleManageBillingCashbox(
			{
				action: "apply_discount",
				invoiceId: INV_HALF_UP,
				discountPercent: 15,
				reason: "Проверка half-up округления",
				confirmed: true,
			},
			ctxA,
		)) as { success: boolean; discountKopecks: string; totalPriceKopecks: string };
		assert.equal(halfUpRes.success, true);
		assert.equal(halfUpRes.discountKopecks, "2258");
		assert.equal(halfUpRes.totalPriceKopecks, "12792");

		// 100% and 0% boundary cases
		const fullRes = (await handleManageBillingCashbox(
			{
				action: "apply_discount",
				invoiceId: INV_FULL,
				discountPercent: 100,
				reason: "Полная скидка",
				confirmed: true,
			},
			ctxA,
		)) as { success: boolean; discountKopecks: string; totalPriceKopecks: string };
		assert.equal(fullRes.success, true);
		assert.equal(fullRes.discountKopecks, "15050");
		assert.equal(fullRes.totalPriceKopecks, "0");

		const zeroRes = (await handleManageBillingCashbox(
			{
				action: "apply_discount",
				invoiceId: INV_ZERO,
				discountPercent: 0,
				reason: "Нулевая скидка",
				confirmed: true,
			},
			ctxA,
		)) as { success: boolean; discountKopecks: string; totalPriceKopecks: string };
		assert.equal(zeroRes.success, true);
		assert.equal(zeroRes.discountKopecks, "0");
		assert.equal(zeroRes.totalPriceKopecks, "15050");

		// Invalid fixed discountKopecks bypassed past Zod must fail closed without touching DB
		for (const badDisc of [Number.NaN, 12.5, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
			await assert.rejects(
				() =>
					handleManageBillingCashbox(
						{
							action: "apply_discount",
							invoiceId: INV_BAD_DISC,
							discountKopecks: badDisc,
							reason: "Некорректная скидка",
							confirmed: true,
						},
						ctxA,
					),
				RangeError,
			);
		}
		const negRes = (await handleManageBillingCashbox(
			{
				action: "apply_discount",
				invoiceId: INV_BAD_DISC,
				discountKopecks: -100,
				reason: "Отрицательная скидка",
				confirmed: true,
			},
			ctxA,
		)) as { success: boolean };
		assert.equal(negRes.success, false);

		// Verify persisted PG18 values under FORCE RLS NOSUPERUSER NOBYPASSRLS
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: ["patient_invoices"],
			},
			async (tx) => {
				const rows = await tx
					.select({ id: patientInvoices.id, totalPriceKopecks: patientInvoices.totalPriceKopecks })
					.from(patientInvoices)
					.where(eq(patientInvoices.organizationId, ORG_A));
				const byId = new Map(rows.map((r) => [r.id, r.totalPriceKopecks]));
				assert.equal(byId.get(INV_BIGINT), EXPECTED_15PCT_TOTAL_BIGINT);
				assert.equal(byId.get(INV_HALF_UP), 12_792n);
				assert.equal(byId.get(INV_FULL), 0n);
				assert.equal(byId.get(INV_ZERO), 15_050n);
				assert.equal(byId.get(INV_BAD_DISC), 50_000n);
			},
		);
	});

	it("2. agentExcellenceTools persists max numeric(12,2) plan item & total without Number() conversion under FORCE RLS", async () => {
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				insertTables: ["treatment_plans", "treatment_plan_items_new"],
				updateTables: ["treatment_plans"],
				grantSyncLog: true,
			},
			async (tx) => {
				const ctx = makeCtx(ORG_A, USER_A, PAT_A, tx);
				const bundleRes = (await handleApplyVisitBundle(
					{
						patientId: PAT_A,
						planName: "План Б312 максимум",
						planItems: [
							{
								name: "Комплексная реабилитация",
								priceId: "custom",
								quantity: 1,
								unitPriceKopecks: MAX_NUMERIC_12_2_KOP,
								discountKopecks: MAX_NUMERIC_12_2_DISC,
								phase: 1,
							},
						],
						confirmed: true,
					},
					ctx,
				)) as { success: boolean; planId?: string; totalPriceKopecks: string };
				assert.equal(bundleRes.success, true);
				assert.ok(bundleRes.planId);
				assert.equal(bundleRes.totalPriceKopecks, "876543210987");

				const [itemRow] = await tx
					.select({
						price: treatmentPlanItemsNew.price,
						discount: treatmentPlanItemsNew.discount,
						priceKopecks: treatmentPlanItemsNew.priceKopecks,
						discountKopecks: treatmentPlanItemsNew.discountKopecks,
					})
					.from(treatmentPlanItemsNew)
					.where(
						and(
							eq(treatmentPlanItemsNew.organizationId, ORG_A),
							eq(treatmentPlanItemsNew.planId, bundleRes.planId),
						),
					);
				assert.equal(itemRow?.price, "9999999999.99");
				assert.equal(itemRow?.discount, "1234567890.12");
				assert.equal(itemRow?.priceKopecks, BigInt(MAX_NUMERIC_12_2_KOP));
				assert.equal(itemRow?.discountKopecks, BigInt(MAX_NUMERIC_12_2_DISC));

				const [planRow] = await tx
					.select({
						totalPrice: treatmentPlans.totalPrice,
						totalPriceKopecks: treatmentPlans.totalPriceKopecks,
					})
					.from(treatmentPlans)
					.where(and(eq(treatmentPlans.organizationId, ORG_A), eq(treatmentPlans.id, bundleRes.planId)));
				assert.equal(planRow?.totalPrice, "8765432109.87");
				assert.equal(planRow?.totalPriceKopecks, 876_543_210_987n);
			},
		);
	});

	it("3. clinicDomainAdminTools rejects NaN, float, Infinity, negative, and unsafe priceKopecks before DB UPDATE", async () => {
		const ctxA = makeCtx(ORG_A, USER_A, PAT_A);
		const invalidPrices = [
			Number.NaN,
			12.5,
			Number.POSITIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
			-100,
			Number.MAX_SAFE_INTEGER + 1,
		];

		for (const badPrice of invalidPrices) {
			const zodRes = managePricelistUiAndTemplatesTool.schema.safeParse({
				action: "update_service_price",
				serviceId: SVC_PRICE,
				priceKopecks: badPrice,
			});
			assert.equal(zodRes.success, false, `Zod must reject ${String(badPrice)}`);

			await assert.rejects(
				() =>
					managePricelistUiAndTemplatesTool.handler(
						{
							action: "update_service_price",
							serviceId: SVC_PRICE,
							priceKopecks: badPrice,
							limit: 20,
						},
						ctxA,
					),
				RangeError,
				`Handler must throw RangeError for ${String(badPrice)}`,
			);
		}

		// Verify DB row stayed untouched after rejected calls
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["service_catalog_items"] },
			async (tx) => {
				const [row] = await tx
					.select({ priceKopecks: serviceCatalogItems.priceKopecks })
					.from(serviceCatalogItems)
					.where(eq(serviceCatalogItems.id, SVC_PRICE));
				assert.equal(row?.priceKopecks, 150_000n);
			},
		);

		// Valid integer update succeeds and persists
		const updated = (await managePricelistUiAndTemplatesTool.handler(
			{
				action: "update_service_price",
				serviceId: SVC_PRICE,
				priceKopecks: 275_050,
				limit: 20,
			},
			ctxA,
		)) as { updatedService: { priceKopecks: bigint } };
		assert.equal(updated.updatedService.priceKopecks, 275_050n);
	});

	it("4. procedureRuleRoutes and budgetSecurityService re-export canonical SSOT functions by identity", () => {
		assert.equal(procedureRuleRequireSafe, safeJsonRequireSafe);
		assert.equal(procedureRuleRequireSafe(42_000n, "unitCostKopecks"), 42_000);
		assert.throws(
			() => procedureRuleRequireSafe(BigInt(Number.MAX_SAFE_INTEGER) + 1n, "unitCostKopecks"),
			RangeError,
		);
		assert.equal(budgetSecurityGetSecretKey, portalBudgetGetSecretKey);
	});

	it("5. budgetSecurityService & budgetTokenManager reject banned/short secrets and trim whitespace in production", async () => {
		// Banned literals rejected even in test mode
		await withSavedEnv(
			{
				NODE_ENV: "test",
				BUDGET_PUBLIC_SECRET_KEY: "dente_jwt_secret_demo",
				AUTH_TOKEN_SECRET: VALID_LONG_AUTH_SECRET,
			},
			() => {
				assert.throws(() => budgetSecurityGetSecretKey(), /публичному демо-значению/);
				assert.throws(() => portalBudgetGetSecretKey(), /публичному демо-значению/);
			},
		);

		// Short key rejected in production and when NODE_ENV is unset
		for (const envMode of ["production", undefined] as const) {
			await withSavedEnv(
				{
					NODE_ENV: envMode,
					BUDGET_PUBLIC_SECRET_KEY: "too-short-budget-key",
					AUTH_TOKEN_SECRET: VALID_LONG_AUTH_SECRET,
				},
				() => {
					assert.throws(() => budgetSecurityGetSecretKey(), /BUDGET_PUBLIC_SECRET_KEY слишком короткий/);
					assert.throws(() => portalBudgetGetSecretKey(), /BUDGET_PUBLIC_SECRET_KEY слишком короткий/);
				},
			);
		}

		// Whitespace-only env value is treated as unset (fails closed without AUTH_TOKEN_SECRET in prod)
		await withSavedEnv(
			{
				NODE_ENV: "production",
				BUDGET_PUBLIC_SECRET_KEY: "   ",
				AUTH_TOKEN_SECRET: undefined,
			},
			() => {
				assert.throws(() => budgetSecurityGetSecretKey(), /AUTH_TOKEN_SECRET обязателен/);
				assert.throws(() => portalBudgetGetSecretKey(), /AUTH_TOKEN_SECRET обязателен/);
			},
		);

		// Valid production key is identical across both modules and validates tokens
		await withSavedEnv(
			{
				NODE_ENV: "production",
				BUDGET_PUBLIC_SECRET_KEY: `  ${VALID_LONG_BUDGET_SECRET}  `,
				AUTH_TOKEN_SECRET: VALID_LONG_AUTH_SECRET,
			},
			() => {
				assert.equal(budgetSecurityGetSecretKey(), VALID_LONG_BUDGET_SECRET);
				assert.equal(portalBudgetGetSecretKey(), VALID_LONG_BUDGET_SECRET);
				const secTok = createBudgetSessionToken(PAT_A, "pbt_b312_token");
				assert.equal(validateBudgetSessionToken(secTok, PAT_A, "pbt_b312_token"), true);
				const portalTok = createPortalBudgetSessionToken(PAT_A, "pbt_b312_token");
				assert.equal(validatePortalBudgetSessionToken(portalTok, PAT_A, "pbt_b312_token"), true);
			},
		);
	});

	it("6. LanMeshAutoJoinService & LanMeshService reject banned/short DENTE_MESH_SECRET and config secrets fail-closed", async () => {
		// Banned DENTE_MESH_SECRET rejected in test and production
		for (const envMode of ["test", "production"] as const) {
			await withSavedEnv(
				{
					NODE_ENV: envMode,
					DENTE_MESH_SECRET: "changeme",
					AUTH_TOKEN_SECRET: VALID_LONG_AUTH_SECRET,
				},
				() => {
					assert.throws(() => new LanMeshAutoJoinService({ clinicId: "b312" }), /публичному демо-значению/);
					assert.throws(() => new LanMeshService({ clinicId: "b312", probeOnStart: false }), /публичному демо-значению/);
				},
			);
		}

		// Short DENTE_MESH_SECRET rejected in production and when NODE_ENV is unset
		for (const envMode of ["production", undefined] as const) {
			await withSavedEnv(
				{
					NODE_ENV: envMode,
					DENTE_MESH_SECRET: "short-mesh",
					AUTH_TOKEN_SECRET: VALID_LONG_AUTH_SECRET,
				},
				() => {
					assert.throws(() => new LanMeshAutoJoinService({ clinicId: "b312" }), /DENTE_MESH_SECRET слишком короткий/);
					assert.throws(() => new LanMeshService({ clinicId: "b312", probeOnStart: false }), /DENTE_MESH_SECRET слишком короткий/);
				},
			);
		}

		// Explicit config.secret / config.leaseSecret also validated
		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_MESH_SECRET: VALID_LONG_MESH_SECRET,
				AUTH_TOKEN_SECRET: VALID_LONG_AUTH_SECRET,
			},
			() => {
				assert.throws(
					() => new LanMeshAutoJoinService({ clinicId: "b312", secret: "secret" }),
					/публичному демо-значению/,
				);
				assert.throws(
					() => new LanMeshAutoJoinService({ clinicId: "b312", secret: "short-explicit" }),
					/DENTE_MESH_SECRET слишком короткий/,
				);
				assert.throws(
					() => new LanMeshService({ clinicId: "b312", leaseSecret: "secret", probeOnStart: false }),
					/публичному демо-значению/,
				);
				assert.throws(
					() => new LanMeshService({ clinicId: "b312", leaseSecret: "short-explicit", probeOnStart: false }),
					/DENTE_MESH_SECRET слишком короткий/,
				);
			},
		);

		// Whitespace-only DENTE_MESH_SECRET falls back to authTokenSecret() (fails closed without AUTH_TOKEN_SECRET in prod)
		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_MESH_SECRET: "   ",
				AUTH_TOKEN_SECRET: undefined,
			},
			() => {
				assert.throws(() => new LanMeshAutoJoinService({ clinicId: "b312" }), /AUTH_TOKEN_SECRET обязателен/);
				assert.throws(() => new LanMeshService({ clinicId: "b312", probeOnStart: false }), /AUTH_TOKEN_SECRET обязателен/);
			},
		);

		// Valid production DENTE_MESH_SECRET succeeds for both services and verifies signed lease heartbeat
		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_MESH_SECRET: VALID_LONG_MESH_SECRET,
				AUTH_TOKEN_SECRET: VALID_LONG_AUTH_SECRET,
			},
			() => {
				const autoJoin = new LanMeshAutoJoinService({ clinicId: "b312-prod" });
				const master = new LanMeshService({ clinicId: "b312-prod", role: "master", probeOnStart: false });
				const sat = new LanMeshService({ clinicId: "b312-prod", role: "doctor", probeOnStart: false });
				try {
					assert.match(autoJoin.getActivePinInfo().pin, /^\d{6}$/);
					const hb = master.getTopology().createLeaseHeartbeat(1_767_000_000_000);
					assert.equal(sat.getTopology().processMasterLeaseHeartbeat(hb, undefined, 1_767_000_001_000).accepted, true);
				} finally {
					autoJoin.stop();
					master.stop();
					sat.stop();
				}
			},
		);
	});
});
