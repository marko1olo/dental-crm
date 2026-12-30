import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { assertPatientNotBlocked } from "../../db/appointmentsQueryModules/emergencyBookingCheck.js";
import {
	checkPatientBookingBlockDetails,
	inMemoryBlacklist,
	setPatientArchiveStatusInDb,
} from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { patientAccountBalancesRub } from "../../db/patientsQueryModules/patientBalanceAndDebtsQuery.js";
import * as schema from "../../db/schema.js";
import {
	buildPatientLedgers,
	buildVisitLedger,
	MoneyPrecisionError,
} from "../../money/patientDebt.js";
import {
	procedureRuleRoutes,
	resolveRuleUnitCost,
} from "../../routes/inventory/procedureRuleRoutes.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { mergePatients } from "../../services/patients/patientMergeModules/patientMergeExecutor.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `b267ArchiveDebtRuleMerge-${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const ADMIN_A = fixtureUuid(NS, 4);
const ADMIN_B = fixtureUuid(NS, 5);

const PAT_BLACKLIST = fixtureUuid(NS, 10);
const PAT_ARCHIVED = fixtureUuid(NS, 11);
const PAT_CLEAN_BAL = fixtureUuid(NS, 12);
const PAT_INV_OVERFLOW = fixtureUuid(NS, 13);
const PAT_INV_SUM_OVERFLOW = fixtureUuid(NS, 14);

const MERGE_D = fixtureUuid(NS, 20);
const MERGE_B = fixtureUuid(NS, 21);
const MERGE_A = fixtureUuid(NS, 22);
const MERGE_C = fixtureUuid(NS, 23);

const SVC_RULE_OK = fixtureUuid(NS, 30);
const SVC_RULE_OVERFLOW = fixtureUuid(NS, 31);
const INV_RULE_OK = fixtureUuid(NS, 32);
const INV_RULE_OVERFLOW = fixtureUuid(NS, 33);
const RULE_OK = fixtureUuid(NS, 34);
const RULE_OVERFLOW = fixtureUuid(NS, 35);

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const OVERFLOW_POS = MAX_SAFE + 1n;
const OVERFLOW_NEG = -(MAX_SAFE + 1n);
const HALF_BIG_1 = 5_000_000_000_000_001n;
const HALF_BIG_2 = 5_000_000_000_000_002n;

describe(
	"Batch267 — Archive 043/u & badge cleanup, MoneyPrecisionError in DebtLedger, safe RuleUnitCost, transitive merge chain (PG18 + FORCE RLS)",
	{ concurrency: 1 },
	() => {
		let app: FastifyInstance;
		let headersA: Record<string, string> = {};
		let headersB: Record<string, string> = {};

		before(async () => {
			inMemoryBlacklist.clear();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_B,
					name: "Batch267 Org B",
				});
				await tx.insert(schema.users).values({
					id: ADMIN_B,
					organizationId: ORG_B,
					fullName: "Администратор B Batch267",
					role: "admin",
					isActive: true,
				});
			});

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_A,
					name: "Batch267 Org A",
				});
				await tx.insert(schema.clinics).values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал A Batch267",
					timezone: "Europe/Moscow",
				});
				await tx.insert(schema.users).values({
					id: ADMIN_A,
					organizationId: ORG_A,
					fullName: "Администратор A Batch267",
					role: "admin",
					isActive: true,
				});

				await tx.insert(schema.patients).values([
					{
						id: PAT_BLACKLIST,
						organizationId: ORG_A,
						fullName: "Запрет Записи Пациент",
						phone: "+79990002671",
						status: "active",
					},
					{
						id: PAT_ARCHIVED,
						organizationId: ORG_A,
						fullName: "Архивный Без Строки",
						phone: "+79990002672",
						status: "archived",
					},
					{
						id: PAT_CLEAN_BAL,
						organizationId: ORG_A,
						fullName: "Чистый Баланс Счёта",
						phone: "+79990002673",
						status: "active",
					},
					{
						id: PAT_INV_OVERFLOW,
						organizationId: ORG_A,
						fullName: "Переполнение Одного Счёта",
						phone: "+79990002674",
						status: "active",
					},
					{
						id: PAT_INV_SUM_OVERFLOW,
						organizationId: ORG_A,
						fullName: "Переполнение Суммы Счетов",
						phone: "+79990002675",
						status: "active",
					},
					{
						id: MERGE_C,
						organizationId: ORG_A,
						fullName: "Цепочка Цель C",
						phone: "+79990002676",
						status: "active",
					},
					{
						id: MERGE_A,
						organizationId: ORG_A,
						fullName: "Цепочка Дубль A",
						phone: "+79990002677",
						status: "active",
					},
					{
						id: MERGE_B,
						organizationId: ORG_A,
						fullName: "Цепочка Промежуточный B",
						phone: "+79990002678",
						status: "archived",
						mergedIntoPatientId: MERGE_A,
					},
					{
						id: MERGE_D,
						organizationId: ORG_A,
						fullName: "Цепочка Глубокий D",
						phone: "+79990002679",
						status: "archived",
						mergedIntoPatientId: MERGE_B,
					},
				]);

				await tx.insert(schema.patientInvoices).values([
					{
						organizationId: ORG_A,
						patientId: PAT_CLEAN_BAL,
						totalPriceKopecks: 500_000n,
						status: "issued",
					},
					{
						organizationId: ORG_A,
						patientId: PAT_INV_OVERFLOW,
						totalPriceKopecks: OVERFLOW_POS,
						status: "issued",
					},
					{
						organizationId: ORG_A,
						patientId: PAT_INV_SUM_OVERFLOW,
						totalPriceKopecks: HALF_BIG_1,
						status: "issued",
					},
					{
						organizationId: ORG_A,
						patientId: PAT_INV_SUM_OVERFLOW,
						totalPriceKopecks: HALF_BIG_2,
						status: "issued",
					},
				]);

				await tx.insert(schema.serviceCatalogItems).values([
					{
						id: SVC_RULE_OK,
						organizationId: ORG_A,
						code: "B267-RULE-OK",
						title: "Услуга нормальная себестоимость",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 300_000n,
						basePriceKopecks: 300_000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						id: SVC_RULE_OVERFLOW,
						organizationId: ORG_A,
						code: "B267-RULE-OVF",
						title: "Услуга переполнение себестоимости",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 300_000n,
						basePriceKopecks: 300_000n,
						durationMinutes: 30,
						isActive: true,
					},
				]);

				await tx.insert(schema.inventoryItems).values([
					{
						id: INV_RULE_OK,
						organizationId: ORG_A,
						name: "Материал нормальный",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: 250_000n,
						unitCostKopecks: 185_050n,
					},
					{
						id: INV_RULE_OVERFLOW,
						organizationId: ORG_A,
						name: "Материал переполнение",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: 100n,
						unitCostKopecks: OVERFLOW_POS,
					},
				]);

				await tx.insert(schema.procedureMaterialRules).values([
					{
						id: RULE_OK,
						organizationId: ORG_A,
						serviceId: SVC_RULE_OK,
						inventoryItemId: INV_RULE_OK,
						materialName: "Материал нормальный",
						requiredQty: "1.0000",
						quantityToDeduct: "1.0000",
						unit: "шт",
					},
					{
						id: RULE_OVERFLOW,
						organizationId: ORG_A,
						serviceId: SVC_RULE_OVERFLOW,
						inventoryItemId: INV_RULE_OVERFLOW,
						materialName: "Материал переполнение",
						requiredQty: "1.0000",
						quantityToDeduct: "1.0000",
						unit: "шт",
					},
				]);
			});

			const sessionA = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: ADMIN_A,
					fullName: "Администратор A Batch267",
					role: "admin",
				},
			});
			const sessionB = await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: ADMIN_B,
					fullName: "Администратор B Batch267",
					role: "admin",
				},
			});
			headersA = { "x-dente-staff-token": sessionA.staffToken };
			headersB = { "x-dente-staff-token": sessionB.staffToken };

			app = createTenantTestApp();
			await app.register(procedureRuleRoutes, { prefix: "/api/inventory" });
			await app.ready();
		});

		after(async () => {
			inMemoryBlacklist.clear();
			invalidateStaffSessionCache(ADMIN_A, ORG_A);
			invalidateStaffSessionCache(ADMIN_B, ORG_B);
			if (app) await app.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		});

		it("1. patientArchiveReasonsAndBlacklistsQuery + emergencyBookingCheck: zero 043/u, zero emoji, zero ALL CAPS, FORCE RLS", async () => {
			await withFixtureTenant(ORG_A, async (tx) => {
				await setPatientArchiveStatusInDb(
					ORG_A,
					PAT_BLACKLIST,
					true,
					"Запрет Записи Пациент",
					tx,
				);

				const [row] = await tx
					.select({
						warningBadge: schema.patientArchiveReasonsAndBlacklists.warningBadge,
					})
					.from(schema.patientArchiveReasonsAndBlacklists)
					.where(
						and(
							eq(schema.patientArchiveReasonsAndBlacklists.organizationId, ORG_A),
							eq(schema.patientArchiveReasonsAndBlacklists.patientId, PAT_BLACKLIST),
						),
					);
				assert.ok(row);
				assert.equal(row.warningBadge, "Чёрный список (запрет записи)");
				assert.equal(row.warningBadge.includes("⛔"), false);
				assert.equal(row.warningBadge.includes("ЧЕРНЫЙ СПИСОК"), false);
				assert.notEqual(row.warningBadge, row.warningBadge.toUpperCase());

				const details = await checkPatientBookingBlockDetails(
					ORG_A,
					PAT_ARCHIVED,
					tx,
				);
				assert.equal(details.isBlocked, true);
				assert.match(details.legalBasis ?? "", /834н/);
				assert.match(details.legalBasis ?? "", /медицинской карты приёма/);
				assert.equal((details.legalBasis ?? "").includes("043/у"), false);

				// emergencyBookingCheck reads from DB after clearing in-memory cache
				inMemoryBlacklist.clear();
				await assert.rejects(
					() => assertPatientNotBlocked(ORG_A, PAT_ARCHIVED, "archived", false, tx),
					(err: unknown) => {
						assert.ok(err instanceof Error);
						assert.equal(err.message.includes("043/у"), false);
						assert.match(err.message, /медицинской карты приёма/);
						return true;
					},
				);

				// Emergency override still bypasses archive block per art. 124 UK RF
				await assertPatientNotBlocked(ORG_A, PAT_ARCHIVED, "archived", true, tx);
			});

			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_B,
					selectTables: ["patient_archive_reasons_and_blacklists"],
				},
				async (tx) => {
					const leaked = await tx
						.select({ id: schema.patientArchiveReasonsAndBlacklists.id })
						.from(schema.patientArchiveReasonsAndBlacklists)
						.where(eq(schema.patientArchiveReasonsAndBlacklists.organizationId, ORG_A));
					assert.equal(leaked.length, 0);
				},
			);
		});

		it("2. patientDebtLedger + patientBalanceAndDebtsQuery: MoneyPrecisionError on standalone invoice & sum overflow isolates patient to null", async () => {
			// Single standalone invoice overflow across bigint, string, and unsafe number
			const badValues: Array<bigint | number | string> = [
				OVERFLOW_POS,
				OVERFLOW_NEG,
				OVERFLOW_POS.toString(),
				OVERFLOW_NEG.toString(),
				Number.MAX_SAFE_INTEGER + 1,
				Number.NEGATIVE_INFINITY,
				12.5,
				"12.34",
			];
			for (const badVal of badValues) {
				assert.throws(
					() =>
						buildPatientLedgers([], [], {
							organizationId: ORG_A,
							standaloneInvoices: [
								{
									id: "inv-ovf",
									patientId: "p-ovf",
									organizationId: ORG_A,
									status: "issued",
									totalPriceKopecks: badVal,
								},
							],
						}),
					MoneyPrecisionError,
					`Expected MoneyPrecisionError for totalPriceKopecks=${String(badVal)}`,
				);
			}

			// Two individually safe standalone invoices summing past MAX_SAFE_INTEGER
			assert.throws(
				() =>
					buildPatientLedgers([], [], {
						organizationId: ORG_A,
						standaloneInvoices: [
							{
								id: "inv-1",
								patientId: "p-sum",
								organizationId: ORG_A,
								status: "issued",
								totalPriceKopecks: HALF_BIG_1,
							},
							{
								id: "inv-2",
								patientId: "p-sum",
								organizationId: ORG_A,
								status: "issued",
								totalPriceKopecks: HALF_BIG_2,
							},
						],
					}),
				MoneyPrecisionError,
			);

			// Intermediate cancellation [MAX_SAFE, 2, -2]: exact BigInt sumKopecks (Batch283) preserves LSB without MoneyPrecisionError
			const cancelLedgers = buildPatientLedgers(
				[],
				[
					{
						patientId: "p-cancel",
						organizationId: ORG_A,
						status: "paid",
						amountKopecks: MAX_SAFE,
					},
					{
						patientId: "p-cancel",
						organizationId: ORG_A,
						status: "paid",
						amountKopecks: 2n,
					},
					{
						patientId: "p-cancel",
						organizationId: ORG_A,
						status: "refunded",
						amountKopecks: -2n,
					},
				],
				{ organizationId: ORG_A },
			);
			const cancelLedger = cancelLedgers.get("p-cancel");
			assert.ok(cancelLedger);
			assert.equal(cancelLedger.paidKopecks, Number.MAX_SAFE_INTEGER);
			assert.equal(cancelLedger.balanceKopecks, -Number.MAX_SAFE_INTEGER);

			// Balance subtraction overflow: MAX_SAFE charged minus (-1 refunded)
			assert.throws(
				() =>
					buildPatientLedgers(
						[],
						[
							{
								patientId: "p-diff",
								organizationId: ORG_A,
								status: "refunded",
								amountKopecks: -1n,
							},
						],
						{
							organizationId: ORG_A,
							standaloneInvoices: [
								{
									id: "inv-max",
									patientId: "p-diff",
									organizationId: ORG_A,
									status: "issued",
									totalPriceKopecks: MAX_SAFE,
								},
							],
						},
					),
				MoneyPrecisionError,
			);

			// buildVisitLedger rejects payment overflow and sum overflow with MoneyPrecisionError
			assert.throws(
				() =>
					buildVisitLedger(
						"v-1",
						[],
						[
							{
								patientId: "p-v",
								visitId: "v-1",
								organizationId: ORG_A,
								status: "paid",
								amountKopecks: OVERFLOW_POS,
							},
						],
						{ organizationId: ORG_A },
					),
				MoneyPrecisionError,
			);
			assert.throws(
				() =>
					buildVisitLedger(
						"v-1",
						[],
						[
							{
								patientId: "p-v",
								visitId: "v-1",
								organizationId: ORG_A,
								status: "paid",
								amountKopecks: HALF_BIG_1,
							},
							{
								patientId: "p-v",
								visitId: "v-1",
								organizationId: ORG_A,
								status: "paid",
								amountKopecks: HALF_BIG_2,
							},
						],
						{ organizationId: ORG_A },
					),
				MoneyPrecisionError,
			);

			// Live PG18: overflow patients are isolated to null while clean patient stays -5000 RUB
			await withFixtureTenant(ORG_A, async (tx) => {
				const balances = await patientAccountBalancesRub(
					ORG_A,
					[PAT_CLEAN_BAL, PAT_INV_OVERFLOW, PAT_INV_SUM_OVERFLOW],
					tx,
				);
				assert.equal(balances.get(PAT_CLEAN_BAL), -5000);
				assert.equal(balances.get(PAT_INV_OVERFLOW), null);
				assert.equal(balances.get(PAT_INV_SUM_OVERFLOW), null);
			});
		});

		it("3. procedureRuleRoutes resolveRuleUnitCost & HTTP routes: RangeError on overflow, normal bigint/0n/null, tenant 403", async () => {
			assert.deepEqual(
				resolveRuleUnitCost({ unitCostKopecks: 123_456n, pricePerUnitKopecks: 250_000n }),
				{ unitCostKopecks: 123_456, unitCostRub: "1234.56" },
			);
			assert.deepEqual(
				resolveRuleUnitCost({ unitCostKopecks: 0n, pricePerUnitKopecks: 250_000n }),
				{ unitCostKopecks: 250_000, unitCostRub: "2500.00" },
			);
			assert.deepEqual(
				resolveRuleUnitCost({ unitCostKopecks: null, pricePerUnitKopecks: null }),
				{ unitCostKopecks: 0, unitCostRub: "0.00" },
			);
			assert.deepEqual(
				resolveRuleUnitCost({ unitCostKopecks: null, pricePerUnitKopecks: 0n }),
				{ unitCostKopecks: 0, unitCostRub: "0.00" },
			);
			assert.deepEqual(
				resolveRuleUnitCost({ unitCostKopecks: 0n, pricePerUnitKopecks: MAX_SAFE }),
				{ unitCostKopecks: Number.MAX_SAFE_INTEGER, unitCostRub: "90071992547409.91" },
			);

			const overflowInputs: Array<{
				unitCostKopecks: number | bigint | null;
				pricePerUnitKopecks: number | bigint | null;
			}> = [
				{ unitCostKopecks: OVERFLOW_POS, pricePerUnitKopecks: 100n },
				{ unitCostKopecks: OVERFLOW_NEG, pricePerUnitKopecks: 100n },
				{ unitCostKopecks: 0n, pricePerUnitKopecks: OVERFLOW_POS },
				{ unitCostKopecks: 100n, pricePerUnitKopecks: OVERFLOW_POS },
				{ unitCostKopecks: null, pricePerUnitKopecks: OVERFLOW_NEG },
				{ unitCostKopecks: Number.NaN, pricePerUnitKopecks: 100n },
				{ unitCostKopecks: Number.POSITIVE_INFINITY, pricePerUnitKopecks: 100n },
				{ unitCostKopecks: 12.5, pricePerUnitKopecks: 100n },
				{ unitCostKopecks: Number.MAX_SAFE_INTEGER + 1, pricePerUnitKopecks: 100n },
			];
			for (const input of overflowInputs) {
				assert.throws(
					() => resolveRuleUnitCost(input),
					RangeError,
					`Expected RangeError for ${String(input.unitCostKopecks)}/${String(input.pricePerUnitKopecks)}`,
				);
			}

			// Live HTTP route: normal service rule returns exact kopecks & rub string
			const okRes = await app.inject({
				method: "GET",
				url: `/api/inventory/${ORG_A}/rules/${SVC_RULE_OK}`,
				headers: headersA,
			});
			assert.equal(okRes.statusCode, 200, okRes.body);
			const okRows = JSON.parse(okRes.body) as Array<{
				id: string;
				unitCostKopecks: number;
				unitCostRub: string;
			}>;
			assert.equal(okRows.length, 1);
			assert.equal(okRows[0]?.unitCostKopecks, 185_050);
			assert.equal(okRows[0]?.unitCostRub, "1850.50");

			// Live HTTP route: cross-tenant org denied with 403
			const crossRes = await app.inject({
				method: "GET",
				url: `/api/inventory/${ORG_A}/rules/${SVC_RULE_OK}`,
				headers: headersB,
			});
			assert.equal(crossRes.statusCode, 403, crossRes.body);

			// Live HTTP route: overflow bigint fails closed with 500 (never silently loses precision)
			const ovfRes = await app.inject({
				method: "GET",
				url: `/api/inventory/${ORG_A}/rules/${SVC_RULE_OVERFLOW}`,
				headers: headersA,
			});
			assert.equal(ovfRes.statusCode, 500, ovfRes.body);
		});

		it("4. patientMergeExecutor: zero 043/u in legalBasis and recursive chain compression D -> B -> A -> C", async () => {
			const res = await mergePatients({
				organizationId: ORG_A,
				primaryPatientId: MERGE_C,
				duplicatePatientId: MERGE_A,
				performedByUserId: ADMIN_A,
				reason: "Проверка цепочки слияний D->B->A->C",
			});
			assert.equal(res.ok, true, res.ok ? "" : res.reason);
			assert.equal(res.movedRows["patients.merged_into_patient_id"], 2);

			await withFixtureTenant(ORG_A, async (tx) => {
				const rows = await tx
					.select({
						id: schema.patients.id,
						status: schema.patients.status,
						mergedIntoPatientId: schema.patients.mergedIntoPatientId,
					})
					.from(schema.patients)
					.where(eq(schema.patients.organizationId, ORG_A));
				const byId = new Map(rows.map((r) => [r.id, r]));

				assert.equal(byId.get(MERGE_A)?.mergedIntoPatientId, MERGE_C);
				assert.equal(byId.get(MERGE_A)?.status, "archived");
				assert.equal(byId.get(MERGE_B)?.mergedIntoPatientId, MERGE_C);
				assert.equal(byId.get(MERGE_D)?.mergedIntoPatientId, MERGE_C);

				const [archiveRow] = await tx
					.select({
						reasonCode: schema.patientArchiveReasonsAndBlacklists.reasonCode,
						legalBasis: schema.patientArchiveReasonsAndBlacklists.legalBasis,
					})
					.from(schema.patientArchiveReasonsAndBlacklists)
					.where(
						and(
							eq(schema.patientArchiveReasonsAndBlacklists.organizationId, ORG_A),
							eq(schema.patientArchiveReasonsAndBlacklists.patientId, MERGE_A),
						),
					);
				assert.ok(archiveRow);
				assert.equal(archiveRow.reasonCode, "DUPLICATE_CARD_MERGED");
				assert.match(archiveRow.legalBasis ?? "", /834н/);
				assert.match(archiveRow.legalBasis ?? "", /медицинской карты приёма/);
				assert.equal((archiveRow.legalBasis ?? "").includes("043/у"), false);

				const [auditRow] = await tx
					.select({ reason: schema.auditEvents.reason })
					.from(schema.auditEvents)
					.where(
						and(
							eq(schema.auditEvents.organizationId, ORG_A),
							eq(schema.auditEvents.entityId, MERGE_C),
							eq(schema.auditEvents.action, "patient_merged"),
						),
					);
				assert.ok(auditRow);
				assert.match(
					auditRow.reason ?? "",
					/Перенаправлено ссылок предыдущих объединений: 2/,
				);
			});
		});
	},
);
