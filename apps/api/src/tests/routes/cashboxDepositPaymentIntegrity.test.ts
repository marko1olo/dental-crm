/**
 * apps/api/src/tests/routes/cashboxDepositPaymentIntegrity.test.ts
 *
 * Red Team Integration Tests for Defect [FIN-05]:
 * Blocking Unauthorized Deposit Spendings with 400 Bad Request InsufficientDepositBalance.
 */

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	cashBoxes,
	cashOperations,
	familyGroups,
	fiscalReceiptQueue,
	organizations,
	payments,
	patients,
	patientRelationships,
	users,
} from "../../db/schema.js";
import { processCashboxPayment } from "../../routes/cashbox/cashboxPaymentProcessor.js";
import { processFamilyRefund } from "../../services/familyWallet/modules/familyRefundOperation.js";
import {
	fixtureUuid,
	withFixtureTenant,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

describe("FIN-05: Cashbox Deposit Integrity & Unauthorized Spend Blocking", () => {
	it("blocks deposit payment with 400 InsufficientDepositBalance when patient has 0 balance", async () => {
		const orgId = fixtureUuid("fin05Zero", 1);
		const patientId = fixtureUuid("fin05Zero", 2);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Без Депозитов Тест",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Бедняков Василий Васильевич",
					phone: "+79009998877",
				});
			});

			// Пациент пытается «оплатить с депозита» 25 000 ₽, имея баланс 0 ₽
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountRub: 25000,
				method: "deposit",
				clientMutationId: `mut-dep-zero-${Date.now()}`,
			});

			assert.equal(outcome.statusCode, 400, "Must return HTTP 400 Bad Request");
			assert.equal(outcome.body.error, "InsufficientDepositBalance");
			assert.ok(
				outcome.body.message.includes("Недостаточно средств на депозите пациента"),
				`Message must explain shortage, got: ${outcome.body.message}`,
			);
			assert.ok(
				outcome.body.message.includes("Доступно: 0.00 ₽"),
				`Message must show 0.00 ₽ available, got: ${outcome.body.message}`,
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("successfully executes deposit payment when patient has family wallet balance and decrements it", async () => {
		const orgId = fixtureUuid("fin05Family", 1);
		const patientId = fixtureUuid("fin05Family", 2);
		const familyId = fixtureUuid("fin05Family", 3);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Семейных Депозитов Тест",
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Ивановых",
					balance: "50000.00",
					headPatientId: patientId,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Иванов Иван Иванович",
					phone: "+79005556677",
					familyGroupId: familyId,
				});
			});

			// Оплата 20 000 ₽ методом deposit
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountRub: 20000,
				method: "deposit",
				clientMutationId: `mut-dep-fam-${Date.now()}`,
				cashierFullName: "Кассир Петрова",
			});

			assert.equal(outcome.statusCode, 200, "Must return HTTP 200 OK");
			if (outcome.statusCode === 200) {
				assert.equal(outcome.body.success, true);
				assert.equal(outcome.body.data.amountRub, 20000);
				assert.equal(outcome.body.data.method, "family_wallet");
			}

			// Проверяем, что семейный баланс уменьшился ровно на 20 000 ₽ (стал 30 000 ₽)
			const [updatedFamily] = await withTenantReadCtx(orgId, (tx) =>
				tx.select().from(familyGroups).where(eq(familyGroups.id, familyId)),
			);
			assert.equal(Number(updatedFamily?.balance), 30000, "Family balance must be 30 000 ₽");

			// Проверяем фиксацию в кассовом аудите cashOperations
			const [op] = await withTenantReadCtx(orgId, (tx) =>
				tx.select().from(cashOperations).where(eq(cashOperations.patientId, patientId)),
			);
			assert.ok(op, "Cash operation must be recorded");
			assert.equal(Number(op?.amountKopecks), 2000000);
			assert.ok(op?.reasonText?.includes("Зачёт аванса/депозита"));
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("successfully executes deposit payment from advanceDepositTaggings and marks it spent", async () => {
		const orgId = fixtureUuid("fin05Advance", 1);
		const patientId = fixtureUuid("fin05Advance", 2);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Авансовых Депозитов Тест",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Смирнова Елена Сергеевна",
					phone: "+79007778899",
				});
				// Зачисляем аванс 15 000 ₽
				await tx.insert(advanceDepositTaggings).values({
					organizationId: orgId,
					patientName: "Смирнова Елена Сергеевна",
					depositAmountKopecks: 1500000n,
					taggedTargetType: "patient_deposit",
					taggedTargetName: "Аванс за ортодонтию",
					allocationStatus: "unallocated",
				});
			});

			// Оплачиваем 10 000 ₽ методом deposit
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountRub: 10000,
				method: "deposit",
				clientMutationId: `mut-dep-adv-${Date.now()}`,
			});

			assert.equal(outcome.statusCode, 200);

			// Проверяем, что остаток аванса уменьшился до 5 000 ₽
			const [adv] = await withTenantReadCtx(orgId, (tx) =>
				tx
					.select()
					.from(advanceDepositTaggings)
					.where(eq(advanceDepositTaggings.patientName, "Смирнова Елена Сергеевна")),
			);
			assert.equal(Number(adv?.depositAmountKopecks), 500000, "Remaining advance must be 5 000 ₽");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("blocks split payment when deposit component exceeds available deposit balance", async () => {
		const orgId = fixtureUuid("fin05SplitShortage", 1);
		const patientId = fixtureUuid("fin05SplitShortage", 2);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Сплит Депозитов Тест",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Петров Сергей Николаевич",
					phone: "+79004445566",
				});
				// У пациента аванс 5 000 ₽
				await tx.insert(advanceDepositTaggings).values({
					organizationId: orgId,
					patientName: "Петров Сергей Николаевич",
					depositAmountKopecks: 500000n,
					taggedTargetType: "patient_deposit",
					taggedTargetName: "Аванс 5 000 ₽",
					allocationStatus: "unallocated",
				});
			});

			// Попытка сплит-оплаты: 10 000 ₽ нал + 15 000 ₽ депозит (при доступных 5 000 ₽)
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountRub: 25000,
				method: "split",
				cashAmountKopecks: 1000000,
				depositAmountKopecks: 1500000, // требуется 15 000 ₽, а доступно только 5 000 ₽
				clientMutationId: `mut-split-fail-${Date.now()}`,
			});

			assert.equal(outcome.statusCode, 400);
			assert.equal(outcome.body.error, "InsufficientDepositBalance");
			assert.ok(outcome.body.message.includes("Доступно: 5000.00 ₽"));
			assert.ok(outcome.body.message.includes("требуется: 15000.00 ₽"));
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("allows 100% warranty payments with 0 ₽ without touching deposit balances (Mandate 8e)", async () => {
		const orgId = fixtureUuid("fin05Warranty", 1);
		const patientId = fixtureUuid("fin05Warranty", 2);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Врачебной Автономии Тест",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Соколова Анна Михайловна",
					phone: "+79001239876",
				});
			});

			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountRub: 0,
				method: "warranty",
				isWarranty: true,
				note: "Гарантийная переделка пломбы зуба 46",
				clientMutationId: `mut-warr-${Date.now()}`,
			});

			assert.equal(outcome.statusCode, 200);
			if (outcome.statusCode === 200) {
				assert.equal(outcome.body.data.method, "warranty");
				assert.equal(outcome.body.data.amountRub, 0);
			}
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("enqueues receipt to fiscalReceiptQueue with pending_print status on commercial payment", async () => {
		const orgId = fixtureUuid("fin05Fiscal", 1);
		const patientId = fixtureUuid("fin05Fiscal", 2);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Фискальной Очереди Тест",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Петров Петр Петрович",
					phone: "+79007778899",
				});
			});

			const clientMutationId = `mut-fisc-${Date.now()}`;
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountRub: 5500,
				method: "card",
				clientMutationId,
			});

			assert.equal(outcome.statusCode, 200);
			if (outcome.statusCode === 200) {
				assert.equal(outcome.body.data.status, "paid");
				assert.ok(outcome.body.data.fiscalReceiptQueueId, "Must return fiscalReceiptQueueId");

				const [queueItem] = await withTenantReadCtx(orgId, (tx) =>
					tx
						.select()
						.from(fiscalReceiptQueue)
						.where(eq(fiscalReceiptQueue.id, String(outcome.body.data.fiscalReceiptQueueId))),
				);

				assert.ok(queueItem, "Receipt must be enqueued in database table fiscalReceiptQueue");
				assert.equal(queueItem.status, "pending_print");
				assert.equal(queueItem.receiptType, "income");
				assert.equal(queueItem.organizationId, orgId);
				assert.equal((queueItem.payloadJson as Record<string, unknown>).amountRub, 5500);
			}
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("blocks deposit payment with 403 UnauthorizedFamilySpend when member has canSpendFamilyWallet === false (DEF-FAM-01)", async () => {
		const orgId = fixtureUuid("fin05BannedMember", 1);
		const headPatientId = fixtureUuid("fin05BannedMember", 2);
		const memberPatientId = fixtureUuid("fin05BannedMember", 3);
		const familyId = fixtureUuid("fin05BannedMember", 4);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Запрета Семейных Трат Тест",
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Петровых",
					balance: "100000.00",
					headPatientId: headPatientId,
				});
				await tx.insert(patients).values([
					{
						id: headPatientId,
						organizationId: orgId,
						fullName: "Петров Петр Петрович",
						phone: "+79001110011",
						familyGroupId: familyId,
					},
					{
						id: memberPatientId,
						organizationId: orgId,
						fullName: "Петров Младший Петрович",
						phone: "+79001110022",
						familyGroupId: familyId,
					},
				]);
				// Явный запрет на списание семейного кошелька
				await tx.insert(patientRelationships).values({
					organizationId: orgId,
					patientId: memberPatientId,
					relatedPatientId: headPatientId,
					relationshipType: "child",
					canSpendFamilyWallet: false,
				});
			});

			const outcome = await processCashboxPayment(orgId, {
				patientId: memberPatientId,
				amountRub: 5000,
				method: "deposit",
				clientMutationId: `mut-banned-member-${Date.now()}`,
			});

			assert.equal(outcome.statusCode, 403, "Must return HTTP 403 Forbidden");
			assert.equal(outcome.body.error, "UnauthorizedFamilySpend");
			assert.ok(
				outcome.body.message.includes("canSpendFamilyWallet = false"),
				`Message must indicate explicit spending ban, got: ${outcome.body.message}`,
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("blocks deposit payment with 403 UnauthorizedFamilySpend when spend limit is exceeded (DEF-FAM-01 / DEF-FAM-04)", async () => {
		const orgId = fixtureUuid("fin05LimitExceeded", 1);
		const headPatientId = fixtureUuid("fin05LimitExceeded", 2);
		const memberPatientId = fixtureUuid("fin05LimitExceeded", 3);
		const familyId = fixtureUuid("fin05LimitExceeded", 4);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Лимитов Семейных Трат Тест",
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Сидоровых",
					balance: "100000.00",
					headPatientId: headPatientId,
				});
				await tx.insert(patients).values([
					{
						id: headPatientId,
						organizationId: orgId,
						fullName: "Сидоров Сидор Сидорович",
						phone: "+79002220011",
						familyGroupId: familyId,
					},
					{
						id: memberPatientId,
						organizationId: orgId,
						fullName: "Сидорова Светлана Сидоровна",
						phone: "+79002220022",
						familyGroupId: familyId,
					},
				]);
				// Лимит 10 000 ₽ (1 000 000 копеек)
				await tx.insert(patientRelationships).values({
					organizationId: orgId,
					patientId: memberPatientId,
					relatedPatientId: headPatientId,
					relationshipType: "child",
					canSpendFamilyWallet: true,
					spendLimitKopecks: 1000000n,
				});
			});

			// Попытка списать 15 000 ₽ при лимите 10 000 ₽
			const outcome = await processCashboxPayment(orgId, {
				patientId: memberPatientId,
				amountRub: 15000,
				method: "deposit",
				clientMutationId: `mut-limit-exceeded-${Date.now()}`,
			});

			assert.equal(outcome.statusCode, 403, "Must return HTTP 403 Forbidden");
			assert.equal(outcome.body.error, "UnauthorizedFamilySpend");
			assert.ok(
				outcome.body.message.includes("Превышен установленный лимит списания"),
				`Message must indicate spend limit breach, got: ${outcome.body.message}`,
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("blocks deposit payment with 403 UnauthorizedFamilySpend when non-member has no kinship or family link (DEF-FAM-01)", async () => {
		const orgId = fixtureUuid("fin05Unrelated", 1);
		const headPatientId = fixtureUuid("fin05Unrelated", 2);
		const unrelatedPatientId = fixtureUuid("fin05Unrelated", 3);
		const familyId = fixtureUuid("fin05Unrelated", 4);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Чужака Тест",
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Кузнецовых",
					balance: "80000.00",
					headPatientId: headPatientId,
				});
				await tx.insert(patients).values([
					{
						id: headPatientId,
						organizationId: orgId,
						fullName: "Кузнецов Кузьма Кузьмич",
						phone: "+79003330011",
						familyGroupId: familyId,
					},
					{
						id: unrelatedPatientId,
						organizationId: orgId,
						fullName: "Посторонний Прохор Прохорович",
						phone: "+79003330099",
						// Не состоит в семье!
					},
				]);
			});

			// Чужак пытается списать средства с депозита (указывая deposit), но у него нет ни своего депозита, ни связи
			const outcome = await processCashboxPayment(orgId, {
				patientId: unrelatedPatientId,
				amountRub: 3000,
				method: "deposit",
				clientMutationId: `mut-unrelated-${Date.now()}`,
			});

			// Должен вернуть либо 400 (нет баланса), либо 403 (если пытался адресовать семью)
			assert.ok(
				outcome.statusCode === 400 || outcome.statusCode === 403,
				`Must reject unauthorized deposit spend with 400 or 403, got ${outcome.statusCode}`,
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("processFamilyRefund rejects refund when requested patient is not head of family (DEF-FAM-02)", async () => {
		const orgId = fixtureUuid("fin05RefundTarget", 1);
		const headPatientId = fixtureUuid("fin05RefundTarget", 2);
		const memberPatientId = fixtureUuid("fin05RefundTarget", 3);
		const familyId = fixtureUuid("fin05RefundTarget", 4);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Возврата Депозита Тест",
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Волковых",
					balance: "50000.00",
					headPatientId: headPatientId,
				});
				await tx.insert(patients).values([
					{
						id: headPatientId,
						organizationId: orgId,
						fullName: "Волков Владимир Владимирович",
						phone: "+79004440011",
						familyGroupId: familyId,
					},
					{
						id: memberPatientId,
						organizationId: orgId,
						fullName: "Волков Младший Владимирович",
						phone: "+79004440022",
						familyGroupId: familyId,
					},
				]);
			});

			// Попытка оформить возврат остатка депозита на имя члена семьи (не главы)
			await assert.rejects(
				async () => {
					await processFamilyRefund({
						organizationId: orgId,
						familyGroupId: familyId,
						amountRub: 10000,
						patientId: memberPatientId, // НЕ ГЛАВА!
						clientMutationId: `mut-refund-not-owner-${Date.now()}`,
						reasonText: "Возврат по требованию члена семьи",
					});
				},
				(err: any) => {
					assert.equal(err.code, "UNAUTHORIZED_FAMILY_REFUND_RECIPIENT");
					assert.equal(err.statusCode, 403);
					assert.ok(
						err.message.includes("Возврат семейного депозита разрешен строго владельцу счета"),
					);
					return true;
				},
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});
});

describe("S12-02: Deposit self-funding guard & advance topup clamp", () => {
	it("(а) blocks self-funded deposit: isAdvanceDeposit + method=deposit with 0 prior balance returns 400 and creates no tagging", async () => {
		const orgId = fixtureUuid("s1202SelfFund", 1);
		const patientId = fixtureUuid("s1202SelfFund", 2);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Само-Финансирования Тест",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Аносов Всеволод Кириллович",
					phone: "+79001230001",
				});
			});

			// Пациент без депозита: «пополнить депозит и сразу оплатить с него же» —
			// депозит не имеет права оплатить сам себя
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountKopecks: 100000,
				method: "deposit",
				isAdvanceDeposit: true,
				clientMutationId: `mut-s1202a-${Date.now()}`,
			});

			assert.equal(outcome.statusCode, 400, "Must return HTTP 400 Bad Request");
			if (outcome.statusCode === 400) {
				assert.equal(outcome.body.error, "InsufficientDepositBalance");
			}

			// tagging не создан: платёж отклонён целиком
			const rows = await withTenantReadCtx(orgId, (tx) =>
				tx
					.select()
					.from(advanceDepositTaggings)
					.where(eq(advanceDepositTaggings.patientId, patientId)),
			);
			assert.equal(rows.length, 0, "No tagging may be created for a rejected self-funded payment");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("(б) clamps topup to the remainder: deposit 40 000 ₽ of 100 000 ₽ payment leaves exactly 60 000 ₽ unallocated", async () => {
		const orgId = fixtureUuid("s1202Clamp", 1);
		const patientId = fixtureUuid("s1202Clamp", 2);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Клэмпа Депозита Тест",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Белова Дарья Максимовна",
					phone: "+79001230002",
				});
				// Предыдущий депозит пациента: ровно 40 000 ₽ — покрывает depositAmountKopecks
				await tx.insert(advanceDepositTaggings).values({
					organizationId: orgId,
					patientId,
					patientName: "Белова Дарья Максимовна",
					depositAmountKopecks: 40000n,
					taggedTargetType: "patient_deposit",
					taggedTargetName: "Предыдущий аванс 40 000 ₽",
					allocationStatus: "unallocated",
				});
			});

			// Платёж 100 000 ₽: из них 40 000 ₽ — списание с депозита, пополнить можно только остаток
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountKopecks: 100000,
				depositAmountKopecks: 40000,
				method: "card",
				isAdvanceDeposit: true,
				clientMutationId: `mut-s1202b-${Date.now()}`,
			});

			assert.equal(outcome.statusCode, 200, `Must return HTTP 200 OK, got: ${JSON.stringify(outcome)}`);

			const rows = await withTenantReadCtx(orgId, (tx) =>
				tx
					.select()
					.from(advanceDepositTaggings)
					.where(eq(advanceDepositTaggings.patientId, patientId)),
			);
			assert.equal(rows.length, 2, "Exactly seeded + clamped topup taggings expected");

			const seeded = rows.find((r) => r.taggedTargetName === "Предыдущий аванс 40 000 ₽");
			const topup = rows.find((r) => r.taggedTargetName !== "Предыдущий аванс 40 000 ₽");
			assert.ok(seeded, "Seeded tagging must exist");
			assert.ok(topup, "Clamped topup tagging must exist");

			// Списание 40 000 ₽ погасило предыдущий аванс
			assert.equal(seeded?.allocationStatus, "spent");
			assert.equal(BigInt(seeded?.depositAmountKopecks ?? 0n), 0n);

			// В unallocated попал только остаток: total 100 000 − deposit 40 000
			assert.equal(topup?.allocationStatus, "unallocated");
			assert.equal(BigInt(topup?.depositAmountKopecks ?? 0n), 60000n);

			// Денежный инвариант: sum(unallocated) + spent == totalKopecks платежа
			const unallocatedSum = rows
				.filter((r) => r.allocationStatus === "unallocated")
				.reduce((acc, r) => acc + BigInt(r.depositAmountKopecks ?? 0n), 0n);
			const spentSum = rows
				.filter((r) => r.allocationStatus === "spent")
				.reduce((acc, r) => acc + 40000n, 0n); // спенсенные строки хранят 0 — учитываем исходные суммы
			assert.equal(unallocatedSum + spentSum, 100000n, "sum(unallocated) + spent must equal payment total");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("(в) regression: plain topup without deposit spend writes the full total into taggings", async () => {
		const orgId = fixtureUuid("s1202FullTopup", 1);
		const patientId = fixtureUuid("s1202FullTopup", 2);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Полного Пополнения Тест",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Гаврилов Тимур Артурович",
					phone: "+79001230003",
				});
			});

			// Обычное пополнение депозита без списаний — в taggings идёт полный платёж
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountKopecks: 100000,
				method: "card",
				isAdvanceDeposit: true,
				clientMutationId: `mut-s1202c-${Date.now()}`,
			});

			assert.equal(outcome.statusCode, 200, `Must return HTTP 200 OK, got: ${JSON.stringify(outcome)}`);

			const rows = await withTenantReadCtx(orgId, (tx) =>
				tx
					.select()
					.from(advanceDepositTaggings)
					.where(eq(advanceDepositTaggings.patientId, patientId)),
			);
			assert.equal(rows.length, 1, "Exactly one topup tagging expected");
			assert.equal(rows[0]?.allocationStatus, "unallocated");
			assert.equal(BigInt(rows[0]?.depositAmountKopecks ?? 0n), 100000n, "Full total must be topped up");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});
});

describe("C2b: Family topup guard ignores the payment's own credit (S12-02 mirror)", () => {
	it("(а) blocks family topup + family spend in one payment with 0 prior balance: the payment's own credit is not counted", async () => {
		const orgId = fixtureUuid("c2bFamSelfFund", 1);
		const patientId = fixtureUuid("c2bFamSelfFund", 2);
		const familyId = fixtureUuid("c2bFamSelfFund", 3);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Семейного Само-Финансирования Тест",
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Аносовых",
					balance: "0.00",
					headPatientId: patientId,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Аносов Всеволод Кириллович",
					phone: "+79001230011",
					familyGroupId: familyId,
				});
			});

			// Семейный топап и списание с семейного кошелька в одном платеже при нуле
			// на балансе: платёж не имеет права пройти семейный гард своим же
			// только что созданным кредитом (зеркало персонального S12-02)
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountKopecks: 100000,
				familyGroupId: familyId,
				depositAmountKopecks: 100000,
				method: "card",
				isAdvanceDeposit: true,
				clientMutationId: `mut-c2b-a-${Date.now()}`,
			});

			assert.equal(
				outcome.statusCode,
				402,
				`Must return HTTP 402 InsufficientFamilyBalance, got: ${JSON.stringify(outcome)}`,
			);
			if (outcome.statusCode === 402) {
				assert.equal(outcome.body.error, "InsufficientFamilyBalance");
			}

			// Кредит отклонённого платежа не должен был попасть на семейный баланс
			const [fg] = await withTenantReadCtx(orgId, (tx) =>
				tx.select().from(familyGroups).where(eq(familyGroups.id, familyId)),
			);
			assert.equal(
				BigInt(fg?.balanceKopecks ?? 0n),
				0n,
				"Family balance must stay 0 after the rejected self-funded payment",
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("(б) with nonzero prior balance: a spend larger than the real available balance is rejected even though the payment tops up the wallet", async () => {
		const orgId = fixtureUuid("c2bFamGuard", 1);
		const patientId = fixtureUuid("c2bFamGuard", 2);
		const familyId = fixtureUuid("c2bFamGuard", 3);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Семейного Гарда Тест",
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Беловых",
					balance: "400.00",
					headPatientId: patientId,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Белова Дарья Максимовна",
					phone: "+79001230012",
					familyGroupId: familyId,
				});
			});

			// Реально доступно 400.00 ₽; платёж топапит кошелёк на 1000.00 ₽ и сразу
			// тратит 600.00 ₽ — без исключения собственного кредита гард увидел бы
			// 1400.00 ₽ и пропустил бы списание сверх реального баланса
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountKopecks: 100000,
				familyGroupId: familyId,
				depositAmountKopecks: 60000,
				method: "card",
				isAdvanceDeposit: true,
				clientMutationId: `mut-c2b-b-${Date.now()}`,
			});

			assert.equal(
				outcome.statusCode,
				402,
				`Must return HTTP 402 InsufficientFamilyBalance, got: ${JSON.stringify(outcome)}`,
			);
			if (outcome.statusCode === 402) {
				assert.equal(outcome.body.error, "InsufficientFamilyBalance");
				assert.ok(
					outcome.body.message.includes("Доступно: 400.00 ₽"),
					`Available must be reported without the payment's own credit, got: ${outcome.body.message}`,
				);
			}

			const [fg] = await withTenantReadCtx(orgId, (tx) =>
				tx.select().from(familyGroups).where(eq(familyGroups.id, familyId)),
			);
			assert.equal(
				BigInt(fg?.balanceKopecks ?? 0n),
				40000n,
				"Family balance must be unchanged after the rejected payment",
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("(в) balance invariant: credited − spent equals the family balance change for a legitimate topup + spend", async () => {
		const orgId = fixtureUuid("c2bFamInvariant", 1);
		const patientId = fixtureUuid("c2bFamInvariant", 2);
		const familyId = fixtureUuid("c2bFamInvariant", 3);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Семейного Инварианта Тест",
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Гавриловых",
					balance: "300.00",
					headPatientId: patientId,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Гаврилов Тимур Артурович",
					phone: "+79001230013",
					familyGroupId: familyId,
				});
			});

			// Легитимная комбинация: топап 1000.00 ₽, из них 300.00 ₽ — трата с семейного.
			// Кредитируется только остаток (700.00 ₽), затем списывается 300.00 ₽.
			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountKopecks: 100000,
				familyGroupId: familyId,
				depositAmountKopecks: 30000,
				method: "card",
				isAdvanceDeposit: true,
				clientMutationId: `mut-c2b-v-${Date.now()}`,
			});

			assert.equal(
				outcome.statusCode,
				200,
				`Legitimate combination with sufficient prior balance must pass, got: ${JSON.stringify(outcome)}`,
			);

			const [fg] = await withTenantReadCtx(orgId, (tx) =>
				tx.select().from(familyGroups).where(eq(familyGroups.id, familyId)),
			);
			const prevBal = 30000n;
			const credited = 70000n; // clamped: total 100000 − spend 30000
			const spent = 30000n;
			const finalBal = BigInt(fg?.balanceKopecks ?? 0n);
			assert.equal(
				finalBal,
				prevBal + credited - spent,
				`Invariant credited − spent must equal the balance change: balance ${finalBal}, expected ${prevBal + credited - spent}`,
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("(г) regression: plain family topup without a spend credits the full total", async () => {
		const orgId = fixtureUuid("c2bFamFullTopup", 1);
		const patientId = fixtureUuid("c2bFamFullTopup", 2);
		const familyId = fixtureUuid("c2bFamFullTopup", 3);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Полного Семейного Пополнения Тест",
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Дмитриевых",
					balance: "0.00",
					headPatientId: patientId,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Дмитриев Артём Сергеевич",
					phone: "+79001230014",
					familyGroupId: familyId,
				});
			});

			const outcome = await processCashboxPayment(orgId, {
				patientId,
				amountKopecks: 100000,
				familyGroupId: familyId,
				method: "card",
				isAdvanceDeposit: true,
				clientMutationId: `mut-c2b-g-${Date.now()}`,
			});

			assert.equal(
				outcome.statusCode,
				200,
				`Plain family topup must succeed, got: ${JSON.stringify(outcome)}`,
			);

			const [fg] = await withTenantReadCtx(orgId, (tx) =>
				tx.select().from(familyGroups).where(eq(familyGroups.id, familyId)),
			);
			assert.equal(
				BigInt(fg?.balanceKopecks ?? 0n),
				100000n,
				"Full payment total must be credited when there is no family spend component",
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
