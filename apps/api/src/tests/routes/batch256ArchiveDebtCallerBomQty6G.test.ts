import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { inMemoryBlacklist } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { patientAccountBalancesRub } from "../../db/patientsQueryModules/patientBalanceAndDebtsQuery.js";
import {
	getServiceBomFromDb,
	upsertServiceBomInDb,
} from "../../db/pricelistModules/pricelistBomQueries.js";
import * as schema from "../../db/schema.js";
import {
	getDailySmsQuota,
	incrementDailySmsQuota,
} from "../../db/uisSmsChatQuotasQuery.js";
import { registerPatientAdministrativeRoutes } from "../../routes/patients/administrativeRoutes.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	DEFAULT_323_FZ_ARCHIVE_REASONS,
	PatientArchiveBalanceUnverifiedError,
	PatientArchiveReasonService,
} from "../../services/patients/PatientArchiveReasonService.js";
import { CallerLookupService } from "../../services/telephony/callerLookupService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `b256ArchiveCallerBom-${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const ADMIN_A = fixtureUuid(NS, 4);

const PAT_CLEAN = fixtureUuid(NS, 10);
const PAT_FRAC_QTY = fixtureUuid(NS, 11);
const PAT_RANGE_ERR = fixtureUuid(NS, 12);
const PAT_FAMILY_OVERFLOW = fixtureUuid(NS, 13);
const PAT_INSTALL_OVERFLOW = fixtureUuid(NS, 14);
const PAT_INSTALL_SUM_OVERFLOW = fixtureUuid(NS, 15);
const PAT_PLAN_OVERFLOW = fixtureUuid(NS, 16);

const FAM_OVERFLOW = fixtureUuid(NS, 20);
const INST_SINGLE = fixtureUuid(NS, 21);
const INST_SUM_1 = fixtureUuid(NS, 22);
const INST_SUM_2 = fixtureUuid(NS, 23);

const PLAN_A = fixtureUuid(NS, 30);
const PLAN_ITEM_A = fixtureUuid(NS, 31);

const INV_BIG_1 = fixtureUuid(NS, 40);
const INV_BIG_2 = fixtureUuid(NS, 41);
const INV_FRAC = fixtureUuid(NS, 42);
const INV_ORG_B = fixtureUuid(NS, 43);

const SVC_TECH = fixtureUuid(NS, 50);
const SVC_RULES = fixtureUuid(NS, 51);
const SVC_BIG = fixtureUuid(NS, 52);
const SVC_FRAC = fixtureUuid(NS, 53);
const CARD_TECH = fixtureUuid(NS, 54);
const RULE_OWN = fixtureUuid(NS, 55);
const RULE_CROSS = fixtureUuid(NS, 56);
const RULE_ZERO_QTY = fixtureUuid(NS, 57);

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const OVERFLOW_POS = MAX_SAFE + 1n;
const HALF_BIG_ODD_1 = 5_000_000_000_000_001n;
const HALF_BIG_ODD_2 = 5_000_000_000_000_002n;
const EXACT_BIG_SUM = 10_000_000_000_000_003n; // IEEE-754 number would corrupt this to ...004
const FIXED_NOW = new Date("2026-12-30T10:00:00.000Z");

describe(
	"Batch256 — Archive debt fail-closed, CallerLookup null balance, BOM strict qty/BigInt, SMS quota safe int (PG18 + FORCE RLS)",
	{ concurrency: 1 },
	() => {
		let app: FastifyInstance;
		let staffHeaders: Record<string, string> = {};

		before(async () => {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_B,
					name: "Batch256 Org B (Isolation)",
				});
				await tx.insert(schema.inventoryItems).values({
					id: INV_ORG_B,
					organizationId: ORG_B,
					name: "Чужой материал Org B",
					category: "material",
					unit: "шт",
					pricePerUnit: "0.00",
					pricePerUnitKopecks: 999900n,
					unitCostKopecks: 999900n,
				});
			});

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_A,
					name: "Batch256 Org A",
				});
				await tx.insert(schema.clinics).values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал A Batch256",
					timezone: "Europe/Moscow",
				});
				await tx.insert(schema.users).values({
					id: ADMIN_A,
					organizationId: ORG_A,
					fullName: "Администратор Batch256",
					role: "admin",
					isActive: true,
				});
				await tx.insert(schema.familyGroups).values({
					id: FAM_OVERFLOW,
					organizationId: ORG_A,
					name: "Семья Переполнение",
					balance: "0.00",
					balanceKopecks: OVERFLOW_POS,
				});
				await tx.insert(schema.patients).values([
					{
						id: PAT_CLEAN,
						organizationId: ORG_A,
						fullName: "Пациент Чистый Баланс",
						phone: "+79990002561",
						status: "active",
					},
					{
						id: PAT_FRAC_QTY,
						organizationId: ORG_A,
						fullName: "Пациент Непроверенный Баланс",
						phone: "+79990002562",
						status: "active",
					},
					{
						id: PAT_RANGE_ERR,
						organizationId: ORG_A,
						fullName: "Пациент Переполнение Сальдо",
						phone: "+79990002563",
						status: "active",
					},
					{
						id: PAT_FAMILY_OVERFLOW,
						organizationId: ORG_A,
						fullName: "Пациент Семейное Переполнение",
						phone: "+79990002564",
						status: "active",
						familyGroupId: FAM_OVERFLOW,
					},
					{
						id: PAT_INSTALL_OVERFLOW,
						organizationId: ORG_A,
						fullName: "Пациент Рассрочка Переполнение",
						phone: "+79990002565",
						status: "active",
					},
					{
						id: PAT_INSTALL_SUM_OVERFLOW,
						organizationId: ORG_A,
						fullName: "Пациент Сумма Рассрочек Переполнение",
						phone: "+79990002566",
						status: "active",
					},
					{
						id: PAT_PLAN_OVERFLOW,
						organizationId: ORG_A,
						fullName: "Пациент План Переполнение",
						phone: "+79990002567",
						status: "active",
					},
				]);

				// Payment amountKopecks overflow passes PG18 bigint and triggers MoneyPrecisionError
				// -> patientAccountBalancesRub genuinely returns null in real PG18!
				await tx.insert(schema.payments).values({
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					patientId: PAT_FRAC_QTY,
					amountKopecks: OVERFLOW_POS,
					method: "card",
					status: "paid",
				});
				await tx.insert(schema.treatmentItems).values({
					organizationId: ORG_A,
					patientId: PAT_RANGE_ERR,
					title: "Позиция с переполнением bigint",
					quantity: "1",
					unitPriceKopecks: OVERFLOW_POS,
					priceKopecks: OVERFLOW_POS,
					discountKopecks: 0n,
					status: "completed",
				});

				await tx.insert(schema.installmentContracts).values([
					{
						id: INST_SINGLE,
						organizationId: ORG_A,
						patientId: PAT_INSTALL_OVERFLOW,
						contractNumber: "B256-INST-1",
						totalAmountKopecks: OVERFLOW_POS,
						downPaymentKopecks: 0n,
						monthsCount: 6,
						paidAmountKopecks: 0n,
						remainingAmountKopecks: OVERFLOW_POS,
						status: "active",
					},
					{
						id: INST_SUM_1,
						organizationId: ORG_A,
						patientId: PAT_INSTALL_SUM_OVERFLOW,
						contractNumber: "B256-INST-S1",
						totalAmountKopecks: HALF_BIG_ODD_1,
						downPaymentKopecks: 0n,
						monthsCount: 6,
						paidAmountKopecks: 0n,
						remainingAmountKopecks: HALF_BIG_ODD_1,
						status: "active",
					},
					{
						id: INST_SUM_2,
						organizationId: ORG_A,
						patientId: PAT_INSTALL_SUM_OVERFLOW,
						contractNumber: "B256-INST-S2",
						totalAmountKopecks: HALF_BIG_ODD_2,
						downPaymentKopecks: 0n,
						monthsCount: 6,
						paidAmountKopecks: 0n,
						remainingAmountKopecks: HALF_BIG_ODD_2,
						status: "overdue",
					},
				]);

				await tx.insert(schema.treatmentPlans).values({
					id: PLAN_A,
					organizationId: ORG_A,
					patientId: PAT_PLAN_OVERFLOW,
					title: "План Batch256",
					name: "План Batch256",
					status: "Active",
					totalPrice: "0",
					totalPriceKopecks: OVERFLOW_POS,
				});
				await tx.insert(schema.treatmentPlanItemsNew).values({
					id: PLAN_ITEM_A,
					organizationId: ORG_A,
					planId: PLAN_A,
					priceId: "SVC-B256",
					name: "Этап 1",
					quantity: 1,
					price: "0",
					discount: "0",
					priceKopecks: 0n,
					discountKopecks: 0n,
				});

				await tx.insert(schema.inventoryItems).values([
					{
						id: INV_BIG_1,
						organizationId: ORG_A,
						name: "Материал большой 1",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: HALF_BIG_ODD_1,
						unitCostKopecks: 0n,
					},
					{
						id: INV_BIG_2,
						organizationId: ORG_A,
						name: "Материал большой 2",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: HALF_BIG_ODD_2,
						unitCostKopecks: 0n,
					},
					{
						id: INV_FRAC,
						organizationId: ORG_A,
						name: "Материал дробный",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: 250000n,
						unitCostKopecks: 0n,
					},
				]);

				await tx.insert(schema.serviceCatalogItems).values([
					{
						id: SVC_TECH,
						organizationId: ORG_A,
						code: "B256-TECH",
						title: "Услуга техкарта",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100000n,
						basePriceKopecks: 100000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						id: SVC_RULES,
						organizationId: ORG_A,
						code: "B256-RULES",
						title: "Услуга правила",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100000n,
						basePriceKopecks: 100000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						id: SVC_BIG,
						organizationId: ORG_A,
						code: "B256-BIG",
						title: "Услуга BigInt",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100000n,
						basePriceKopecks: 100000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						id: SVC_FRAC,
						organizationId: ORG_A,
						code: "B256-FRAC",
						title: "Услуга дробный расход",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100000n,
						basePriceKopecks: 100000n,
						durationMinutes: 30,
						isActive: true,
					},
				]);

				await tx.insert(schema.procedureTechCards).values({
					id: CARD_TECH,
					organizationId: ORG_A,
					serviceId: SVC_TECH,
					serviceCode: "B256-TECH",
					title: "Техкарта B256",
					status: "active",
				});
				await tx.insert(schema.procedureTechCardItems).values({
					techCardId: CARD_TECH,
					inventoryItemId: INV_FRAC,
					quantity: "1.0000",
					unit: "шт",
				});

				await tx.insert(schema.procedureMaterialRules).values([
					{
						id: RULE_OWN,
						organizationId: ORG_A,
						serviceId: SVC_RULES,
						inventoryItemId: INV_FRAC,
						materialName: "Материал дробный",
						requiredQty: "2.0000",
						quantityToDeduct: "0.5000",
						unit: "шт",
					},
					{
						id: RULE_CROSS,
						organizationId: ORG_A,
						serviceId: SVC_RULES,
						materialItemId: INV_ORG_B,
						materialName: "Ссылка на чужой склад",
						requiredQty: "1.0000",
						quantityToDeduct: "1.0000",
						unit: "шт",
					},
				]);
			});

			const session = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: ADMIN_A,
					fullName: "Администратор Batch256",
					role: "admin",
				},
			});
			staffHeaders = {
				"x-dente-staff-token": session.staffToken,
			};

			app = createTenantTestApp();
			registerPatientAdministrativeRoutes(app);
			await app.ready();
		});

		after(async () => {
			inMemoryBlacklist.clear();
			invalidateStaffSessionCache(ADMIN_A, ORG_A);
			if (app) await app.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		});

		it("1. PatientArchiveReasonService: fail-closed when balance is null (HTTP 409 even with forceArchive), RangeError on family/installment overflow, clean 043/u copy", async () => {
			// No 043/u bureaucratic cipher in default reasons or archive block legalBasis
			for (const reason of DEFAULT_323_FZ_ARCHIVE_REASONS) {
				assert.equal(reason.name.includes("043/у"), false, `043/у leaked in name: ${reason.code}`);
				assert.equal(
					reason.description.includes("043/у"),
					false,
					`043/у leaked in description: ${reason.code}`,
				);
				assert.equal(
					reason.legalBasis.includes("043/у"),
					false,
					`043/у leaked in legalBasis: ${reason.code}`,
				);
			}

			// Null balance (MoneyPrecisionError in patientAccountBalancesRub) must block archiving even with forceArchive: true
			await withFixtureTenant(ORG_A, async (tx) => {
				const rawBalances = await patientAccountBalancesRub(ORG_A, [PAT_FRAC_QTY], tx);
				assert.equal(rawBalances.get(PAT_FRAC_QTY), null, "PG18 payment overflow must yield null balance");
				await assert.rejects(
					() => PatientArchiveReasonService.inspectArchivePreconditions(ORG_A, PAT_FRAC_QTY, tx),
					PatientArchiveBalanceUnverifiedError,
				);
			});

			const httpBlocked = await app.inject({
				method: "POST",
				url: `/api/patients/${PAT_FRAC_QTY}/archive`,
				headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
				payload: { archiveReason: "Переезд", forceArchive: true },
			});
			assert.equal(httpBlocked.statusCode, 409, httpBlocked.body);
			const body = JSON.parse(httpBlocked.body) as {
				error?: string;
				canForceArchive?: boolean;
				message?: string;
			};
			assert.equal(body.error, "PatientArchiveBalanceUnverified");
			assert.equal(body.canForceArchive, false);
			assert.ok(body.message && body.message.includes("баланс"));

			await withFixtureTenant(ORG_A, async (tx) => {
				const [row] = await tx
					.select({ status: schema.patients.status })
					.from(schema.patients)
					.where(and(eq(schema.patients.organizationId, ORG_A), eq(schema.patients.id, PAT_FRAC_QTY)));
				assert.equal(row?.status, "active", "Patient with unverified balance must remain active");

				// Family group bigint overflow -> RangeError
				await assert.rejects(
					() =>
						PatientArchiveReasonService.inspectArchivePreconditions(
							ORG_A,
							PAT_FAMILY_OVERFLOW,
							tx,
							FAM_OVERFLOW,
						),
					RangeError,
				);

				// Single installment bigint overflow -> RangeError
				await assert.rejects(
					() =>
						PatientArchiveReasonService.inspectArchivePreconditions(
							ORG_A,
							PAT_INSTALL_OVERFLOW,
							tx,
						),
					RangeError,
				);

				// Two individually safe installments whose sum exceeds MAX_SAFE_INTEGER -> RangeError
				await assert.rejects(
					() =>
						PatientArchiveReasonService.inspectArchivePreconditions(
							ORG_A,
							PAT_INSTALL_SUM_OVERFLOW,
							tx,
						),
					RangeError,
				);

				// Clean patient with measured 0 balance still passes preconditions
				const cleanPre = await PatientArchiveReasonService.inspectArchivePreconditions(
					ORG_A,
					PAT_CLEAN,
					tx,
				);
				assert.equal(cleanPre.accountBalanceKopecks, 0);
				assert.equal(cleanPre.hasBlockers, false);
			});

			// Clean patient archives and checkBookingBlock legalBasis contains no 043/u
			const archiveOk = await app.inject({
				method: "POST",
				url: `/api/patients/${PAT_CLEAN}/archive`,
				headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
				payload: { reasonCode: "OTHER" },
			});
			assert.equal(archiveOk.statusCode, 200, archiveOk.body);

			inMemoryBlacklist.clear();
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.delete(schema.patientArchiveReasonsAndBlacklists)
					.where(
						and(
							eq(schema.patientArchiveReasonsAndBlacklists.organizationId, ORG_A),
							eq(schema.patientArchiveReasonsAndBlacklists.patientId, PAT_CLEAN),
						),
					);
				const block = await PatientArchiveReasonService.checkBookingBlock(ORG_A, PAT_CLEAN, tx);
				assert.equal(block.isBlocked, true);
				assert.equal(block.legalBasis?.includes("043/у"), false);
			});
		});

		it("2. CallerLookupService: null balance on precision/quantity error or RangeError (never 0), RangeError on treatment plan kopecks overflow", async () => {
			// A) patientAccountBalancesRub returns null (MoneyPrecisionError) -> balanceRub: null (NOT 0!)
			const warningsA: string[] = [];
			const fracRes = await CallerLookupService.lookupCaller({
				organizationId: ORG_A,
				patientId: PAT_FRAC_QTY,
				logger: {
					warn: (_obj, msg) => {
						warningsA.push(msg ?? "");
					},
					error: () => {},
				},
			});
			assert.equal(fracRes.found, true);
			assert.equal(fracRes.financialSummary.balanceRub, null);
			assert.equal(fracRes.financialSummary.debtRub, null);
			assert.equal(fracRes.financialSummary.hasDebt, false);
			assert.equal(fracRes.financialSummary.formattedBalance, "Не рассчитан");
			assert.equal(fracRes.financialSummary.formattedDebt, "Не рассчитан");
			assert.ok(warningsA.length >= 1, "Warning must be logged when balance is null");

			// B) patientAccountBalancesRub throws RangeError (unitPriceKopecks overflow) -> balanceRub: null (NOT 0!)
			const warningsB: string[] = [];
			const rangeRes = await CallerLookupService.lookupCaller({
				organizationId: ORG_A,
				patientId: PAT_RANGE_ERR,
				logger: {
					warn: (_obj, msg) => {
						warningsB.push(msg ?? "");
					},
					error: () => {},
				},
			});
			assert.equal(rangeRes.found, true);
			assert.equal(rangeRes.financialSummary.balanceRub, null);
			assert.equal(rangeRes.financialSummary.debtRub, null);
			assert.equal(rangeRes.financialSummary.formattedBalance, "Не рассчитан");
			assert.ok(warningsB.length >= 1, "Warning must be logged on RangeError during balance lookup");

			// C) plan.totalPriceKopecks overflow -> RangeError propagates (not swallowed!)
			await assert.rejects(
				() =>
					CallerLookupService.lookupCaller({
						organizationId: ORG_A,
						patientId: PAT_PLAN_OVERFLOW,
					}),
				RangeError,
			);

			// D) item.priceKopecks overflow (when plan.totalPriceKopecks = 0n) -> RangeError
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.update(schema.treatmentPlans)
					.set({ totalPriceKopecks: 0n })
					.where(eq(schema.treatmentPlans.id, PLAN_A));
				await tx
					.update(schema.treatmentPlanItemsNew)
					.set({ priceKopecks: OVERFLOW_POS, discountKopecks: 0n, quantity: 1 })
					.where(eq(schema.treatmentPlanItemsNew.id, PLAN_ITEM_A));
			});
			await assert.rejects(
				() =>
					CallerLookupService.lookupCaller({
						organizationId: ORG_A,
						patientId: PAT_PLAN_OVERFLOW,
					}),
				RangeError,
			);

			// E) item.discountKopecks overflow -> RangeError
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.update(schema.treatmentPlanItemsNew)
					.set({ priceKopecks: 1000n, discountKopecks: OVERFLOW_POS, quantity: 1 })
					.where(eq(schema.treatmentPlanItemsNew.id, PLAN_ITEM_A));
			});
			await assert.rejects(
				() =>
					CallerLookupService.lookupCaller({
						organizationId: ORG_A,
						patientId: PAT_PLAN_OVERFLOW,
					}),
				RangeError,
			);

			// F) item price * qty overflow (each individually safe) -> RangeError
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.update(schema.treatmentPlanItemsNew)
					.set({ priceKopecks: HALF_BIG_ODD_1, discountKopecks: 0n, quantity: 2 })
					.where(eq(schema.treatmentPlanItemsNew.id, PLAN_ITEM_A));
			});
			await assert.rejects(
				() =>
					CallerLookupService.lookupCaller({
						organizationId: ORG_A,
						patientId: PAT_PLAN_OVERFLOW,
					}),
				RangeError,
			);

			// G) Measured zero balance for active patient without monetary rows stays 0 (not null)
			const cleanCaller = await CallerLookupService.lookupCaller({
				organizationId: ORG_A,
				patientId: PAT_FAMILY_OVERFLOW,
			});
			assert.equal(cleanCaller.found, true);
			assert.equal(cleanCaller.financialSummary.balanceRub, 0);
			assert.equal(cleanCaller.financialSummary.formattedBalance, "0 ₽");
		});

		it("3. pricelistBomQueries: rejects 0/negative/NaN quantities, joins procedureMaterialRules with org isolation, preserves BigInt sum precision, enforces FORCE RLS", async () => {
			await withFixtureTenant(ORG_A, async (tx) => {
				// Reject 0 / negative / NaN / Infinity in upsertServiceBomInDb
				for (const badQty of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
					await assert.rejects(
						() =>
							upsertServiceBomInDb(
								ORG_A,
								SVC_FRAC,
								{
									items: [{ inventoryItemId: INV_FRAC, quantity: badQty }],
								},
								tx,
							),
						RangeError,
						`Expected RangeError for upsert quantity=${String(badQty)}`,
					);
				}

				// Fractional qty exact check: 0.1 * 250000 kopecks = 25000 kopecks = 250 RUB
				const fracBom = await upsertServiceBomInDb(
					ORG_A,
					SVC_FRAC,
					{
						items: [{ inventoryItemId: INV_FRAC, quantity: 0.1 }],
					},
					tx,
				);
				assert.equal(fracBom.items[0]?.costRub, 250);
				assert.equal(fracBom.totalMaterialsCostRub, 250);

				// BigInt accumulator precision beyond MAX_SAFE_INTEGER: 5...001 + 5...002 === 10...003 (not 10...004!)
				await upsertServiceBomInDb(
					ORG_A,
					SVC_BIG,
					{
						items: [
							{ inventoryItemId: INV_BIG_1, quantity: 1 },
							{ inventoryItemId: INV_BIG_2, quantity: 1 },
						],
					},
					tx,
				);
				const [svcBigRow] = await tx
					.select({ materialsCostKopecks: schema.serviceCatalogItems.materialsCostKopecks })
					.from(schema.serviceCatalogItems)
					.where(
						and(
							eq(schema.serviceCatalogItems.organizationId, ORG_A),
							eq(schema.serviceCatalogItems.id, SVC_BIG),
						),
					);
				assert.equal(svcBigRow?.materialsCostKopecks, EXACT_BIG_SUM);

				// procedureTechCardItems invalid quantity (0 and negative) -> RangeError (never silent 1!)
				for (const badDbQty of ["0.0000", "-1.0000"]) {
					await tx
						.update(schema.procedureTechCardItems)
						.set({ quantity: badDbQty })
						.where(eq(schema.procedureTechCardItems.techCardId, CARD_TECH));
					await assert.rejects(() => getServiceBomFromDb(ORG_A, SVC_TECH, tx), RangeError);
				}
				await tx
					.update(schema.procedureTechCardItems)
					.set({ quantity: "1.0000" })
					.where(eq(schema.procedureTechCardItems.techCardId, CARD_TECH));

				// procedureMaterialRules joins inventory_items with org isolation: own item = 0.5 * 2500 = 1250 RUB, cross-tenant item = 0 RUB
				const rulesBom = await getServiceBomFromDb(ORG_A, SVC_RULES, tx);
				assert.ok(rulesBom);
				const ownRule = rulesBom.items.find((it) => it.id === RULE_OWN);
				const crossRule = rulesBom.items.find((it) => it.id === RULE_CROSS);
				assert.equal(ownRule?.costRub, 1250);
				assert.equal(crossRule?.costRub, 0);
				assert.equal(rulesBom.totalMaterialsCostRub, 1250);

				// procedureMaterialRules quantityToDeduct = "0.0000" must NOT fall back to requiredQty ("2.0000") or 1
				await tx.insert(schema.procedureMaterialRules).values({
					id: RULE_ZERO_QTY,
					organizationId: ORG_A,
					serviceId: SVC_RULES,
					inventoryItemId: INV_FRAC,
					requiredQty: "2.0000",
					quantityToDeduct: "0.0000",
					unit: "шт",
				});
				await assert.rejects(() => getServiceBomFromDb(ORG_A, SVC_RULES, tx), RangeError);
				await tx
					.delete(schema.procedureMaterialRules)
					.where(eq(schema.procedureMaterialRules.id, RULE_ZERO_QTY));
			});

			// FORCE RLS cross-tenant isolation
			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_B,
					selectTables: [
						"service_catalog_items",
						"procedure_tech_cards",
						"procedure_tech_card_items",
						"procedure_material_rules",
						"inventory_items",
					],
				},
				async (tx) => {
					const cross = await getServiceBomFromDb(ORG_A, SVC_TECH, tx);
					assert.equal(cross, null);
				},
			);
		});

		it("4. uisSmsChatQuotasQuery: rejects fractional, negative, NaN, Infinity, unsafe smsCostKopecks; preserves exact bigint sum on conflict", async () => {
			await withFixtureTenant(ORG_A, async (tx) => {
				for (const badCost of [
					12.5,
					-100,
					Number.NaN,
					Number.POSITIVE_INFINITY,
					Number.NEGATIVE_INFINITY,
					Number.MAX_SAFE_INTEGER + 1,
				]) {
					await assert.rejects(
						() => incrementDailySmsQuota(ORG_A, tx, badCost, FIXED_NOW),
						RangeError,
						`Expected RangeError for smsCostKopecks=${String(badCost)}`,
					);
				}

				await incrementDailySmsQuota(ORG_A, tx, 0, FIXED_NOW);
				await incrementDailySmsQuota(ORG_A, tx, Number.MAX_SAFE_INTEGER, FIXED_NOW);
				await incrementDailySmsQuota(ORG_A, tx, 1, FIXED_NOW);

				const [rawRow] = await tx
					.select({
						smsSentCount: schema.uisSmsChatQuotas.smsSentCount,
						costKopecks: schema.uisSmsChatQuotas.costKopecks,
					})
					.from(schema.uisSmsChatQuotas)
					.where(eq(schema.uisSmsChatQuotas.organizationId, ORG_A));
				assert.equal(rawRow?.smsSentCount, 3);
				assert.equal(rawRow?.costKopecks, MAX_SAFE + 1n);

				await assert.rejects(() => getDailySmsQuota(ORG_A, tx, FIXED_NOW), RangeError);
			});
		});
	},
);
