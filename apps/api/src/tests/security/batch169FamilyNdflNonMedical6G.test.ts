import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, isNonMedicalGood } from "@dental/shared";
import {
	familyGroups,
	invoiceItems,
	organizations,
	patientInvoices,
	patientRelationships,
	patients,
	payments,
} from "../../db/schema.js";
import { generateFnsTaxCertificatesForFamilyLogic } from "../../services/familyWallet/familyFnsTaxService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch169FamilyNdflNonMedical6G";
const ORG_ID = fixtureUuid(NS, 1);
const FAMILY_ID = fixtureUuid(NS, 2);
const PAYER_ID = fixtureUuid(NS, 3);
const CHILD_ID = fixtureUuid(NS, 4);
const SPOUSE_ID = fixtureUuid(NS, 5);
const PARENT_ID = fixtureUuid(NS, 6);
const UNRELATED_ID = fixtureUuid(NS, 7);
const GOOD_ONLY_MEMBER_ID = fixtureUuid(NS, 8);
const INV_RETAIL_ONLY_ID = fixtureUuid(NS, 20);
const INV_MIXED_ID = fixtureUuid(NS, 21);

const CLINIC = {
	name: "ООО Тестовая Стоматология 169",
	inn: "7701234567",
	kpp: "770101001",
	ogrn: "1234567890123",
};

const SIGNATORY = {
	signatoryRole: "1" as const,
	fullName: { family: "Петров", given: "Алексей", patronymic: "Сергеевич" },
};

describe("Batch169 P0: ст. 219 НК РФ — исключение сопутствующих товаров в familyFnsTaxService", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: CLINIC.name,
				inn: CLINIC.inn,
				kpp: CLINIC.kpp,
				ogrn: CLINIC.ogrn,
				legalAddress: "г. Москва, ул. Тестовая, д. 169",
				signatoryName: "Петров Алексей Сергеевич",
			});

			await tx.insert(familyGroups).values({
				id: FAMILY_ID,
				organizationId: ORG_ID,
				name: "Семья Налоговый Тест 169",
				headPatientId: PAYER_ID,
				primaryPatientId: PAYER_ID,
			});

			await tx.insert(patients).values([
				{
					id: PAYER_ID,
					organizationId: ORG_ID,
					fullName: "Соколов Дмитрий Игоревич",
					birthDate: "1984-05-10",
					phone: "+79991690001",
					familyGroupId: FAMILY_ID,
				},
				{
					id: CHILD_ID,
					organizationId: ORG_ID,
					fullName: "Соколова Мария Дмитриевна",
					birthDate: "2016-02-14",
					phone: "+79991690002",
					familyGroupId: FAMILY_ID,
				},
				{
					id: SPOUSE_ID,
					organizationId: ORG_ID,
					fullName: "Соколова Елена Андреевна",
					birthDate: "1986-09-20",
					phone: "+79991690003",
					familyGroupId: FAMILY_ID,
				},
				{
					id: PARENT_ID,
					organizationId: ORG_ID,
					fullName: "Соколов Игорь Николаевич",
					birthDate: "1958-11-03",
					phone: "+79991690004",
					familyGroupId: FAMILY_ID,
				},
				{
					id: GOOD_ONLY_MEMBER_ID,
					organizationId: ORG_ID,
					fullName: "Соколова Ольга Дмитриевна",
					birthDate: "2014-07-08",
					phone: "+79991690005",
					familyGroupId: FAMILY_ID,
				},
				{
					id: UNRELATED_ID,
					organizationId: ORG_ID,
					fullName: "Воронцов Пётр Олегович",
					birthDate: "1991-01-19",
					phone: "+79991690006",
					familyGroupId: FAMILY_ID,
				},
			]);

			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					relatedPatientId: CHILD_ID,
					relationshipType: "child",
					isLegalRepresentative: true,
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					relatedPatientId: SPOUSE_ID,
					relationshipType: "spouse",
					isLegalRepresentative: false,
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					relatedPatientId: PARENT_ID,
					relationshipType: "parent",
					isLegalRepresentative: false,
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					relatedPatientId: GOOD_ONLY_MEMBER_ID,
					relationshipType: "child",
					isLegalRepresentative: true,
				},
			]);

			await tx.insert(patientInvoices).values([
				{
					id: INV_RETAIL_ONLY_ID,
					organizationId: ORG_ID,
					patientId: GOOD_ONLY_MEMBER_ID,
					status: "paid",
					totalPriceKopecks: 800_000n,
				},
				{
					id: INV_MIXED_ID,
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					status: "paid",
					totalPriceKopecks: 750_000n,
				},
			]);

			await tx.insert(invoiceItems).values([
				{
					organizationId: ORG_ID,
					invoiceId: INV_RETAIL_ONLY_ID,
					name: "Ирригатор стационарный",
					quantity: "1",
					unitPriceKopecks: 800_000n,
					totalPriceKopecks: 800_000n,
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_MIXED_ID,
					name: "Пломбирование зуба 26",
					quantity: "1",
					unitPriceKopecks: 600_000n,
					totalPriceKopecks: 600_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_MIXED_ID,
					name: "Зубная щётка электрическая",
					quantity: "1",
					unitPriceKopecks: 150_000n,
					totalPriceKopecks: 150_000n,
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
				},
			]);

			const date2025 = new Date("2025-06-15T12:00:00.000Z");
			const date2023 = new Date("2023-06-15T12:00:00.000Z");

			await tx.insert(payments).values([
				// PAYER (2025): mixed invoice (6000 med + 1500 brush) + mixed fiscalReceipt (5000 med + 2000 irrigator)
				// + partial mixed receipt (paid 3500 out of 5000 med + 2000 irrigator => 2500 med)
				// + 2 verbs containing "нить" (must NOT be excluded!)
				// + retail-only notes (щетки/пасты/ирригаторы/товары) + commodity subject
				// + irrigator refund (-2000, must NOT reduce med deduction!) + caries refund (-1000, MUST reduce!)
				// + advance topup / DMS / certificate / bonus (must stay excluded!)
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					invoiceId: INV_MIXED_ID,
					amountKopecks: 750_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Смешанный счёт",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 700_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Оплата визита",
					fiscalReceipt: {
						items: [
							{ name: "Лечение кариеса зуба 16", amountKopecks: 500_000, taxDeductionCode: "1" },
							{ name: "Портативный ирригатор", amountKopecks: 200_000, subject: "commodity", isMedicalTaxDeductible: false },
						],
					},
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 350_000n,
					method: "online",
					status: "paid",
					paidAt: date2025,
					note: "Частичная оплата смешанного чека",
					fiscalReceipt: {
						items: [
							{ name: "Профгигиена полости рта", amountKopecks: 500_000, taxDeductionCode: "1" },
							{ name: "Набор для домашнего отбеливания", amountKopecks: 200_000 },
						],
					},
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 2_300_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Комплекс: имплантация и паста",
					fiscalReceipt: {
						items: [
							{ name: "Дентальная имплантация", amountKopecks: 2_000_000, code804n: "A16.07.054" },
							{ name: "Зубная паста реминерализующая", amountKopecks: 300_000 },
						],
					},
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 400_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Выполнить лечение кариеса зуба 16",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 300_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Заменить старую пломбу",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 250_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Зубная щётка ультразвуковая",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 120_000n,
					method: "cash",
					status: "paid",
					paidAt: date2025,
					note: "Зубная паста фторсодержащая",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 600_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Оплата на стойке",
					fiscalReceipt: { calculationSubject: "commodity" },
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: -200_000n,
					method: "card",
					status: "refunded",
					paidAt: date2025,
					note: "Возврат: ирригатор",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: -100_000n,
					method: "card",
					status: "refunded",
					paidAt: date2025,
					note: "Возврат лечения кариеса",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					documentId: FAMILY_ID,
					amountKopecks: 5_000_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Пополнение семейного депозита",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 900_000n,
					method: "insurance",
					status: "paid",
					paidAt: date2025,
					note: "Оплата лечения по ДМС",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 500_000n,
					method: "certificate",
					status: "paid",
					paidAt: date2025,
					note: "Подарочный сертификат",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 150_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Списание бонусов за приём",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PAYER_ID,
					amountKopecks: 500_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Оплата чека возврата",
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				// GOOD_ONLY_MEMBER (2025): only retail invoice & retail notes => NO certificate!
				{
					organizationId: ORG_ID,
					patientId: GOOD_ONLY_MEMBER_ID,
					invoiceId: INV_RETAIL_ONLY_ID,
					amountKopecks: 800_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Покупка у стойки",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: GOOD_ONLY_MEMBER_ID,
					amountKopecks: 90_000n,
					method: "cash",
					status: "paid",
					paidAt: date2025,
					note: "Ёршик межзубный и ополаскиватель",
					clientMutationId: generateUuidV7(),
				},
				// CHILD (2025): 160 000 RUB med + 20 000 RUB irrigator => cap 150 000 RUB => refund 19 500 RUB
				{
					organizationId: ORG_ID,
					patientId: CHILD_ID,
					amountKopecks: 16_000_000n,
					method: "family_wallet",
					status: "paid",
					paidAt: date2025,
					note: "Ортодонтическое лечение",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: CHILD_ID,
					amountKopecks: 2_000_000n,
					method: "family_wallet",
					status: "paid",
					paidAt: date2025,
					note: "Ирригатор детский",
					clientMutationId: generateUuidV7(),
				},
				// SPOUSE (2025): 140 000 RUB med + 20 000 RUB brush => exact 140 000 RUB => refund 18 200 RUB (NOT 19 500!)
				{
					organizationId: ORG_ID,
					patientId: SPOUSE_ID,
					amountKopecks: 14_000_000n,
					method: "family_wallet",
					status: "paid",
					paidAt: date2025,
					note: "Эндодонтическое лечение",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: SPOUSE_ID,
					amountKopecks: 2_000_000n,
					method: "family_wallet",
					status: "paid",
					paidAt: date2025,
					note: "Зубная щетка премиум",
					clientMutationId: generateUuidV7(),
				},
				// PARENT (2023): 130 000 RUB med + 15 000 RUB paste => pre-2024 cap 120 000 RUB => refund 15 600 RUB
				{
					organizationId: ORG_ID,
					patientId: PARENT_ID,
					amountKopecks: 13_000_000n,
					method: "family_wallet",
					status: "paid",
					paidAt: date2023,
					note: "Терапевтическая санация",
					clientMutationId: generateUuidV7(),
				},
				{
					organizationId: ORG_ID,
					patientId: PARENT_ID,
					amountKopecks: 1_500_000n,
					method: "family_wallet",
					status: "paid",
					paidAt: date2023,
					note: "Зубная паста лечебная",
					clientMutationId: generateUuidV7(),
				},
				// UNRELATED (2025): no relationship row => excluded
				{
					organizationId: ORG_ID,
					patientId: UNRELATED_ID,
					amountKopecks: 700_000n,
					method: "family_wallet",
					status: "paid",
					paidAt: date2025,
					note: "Лечение кариеса",
					clientMutationId: generateUuidV7(),
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. isNonMedicalGood корректно ловит «ё» (щётка/ёршик) и не ломает глаголы с подстрокой «нить»", () => {
		assert.equal(isNonMedicalGood("Зубная щётка электрическая"), true);
		assert.equal(isNonMedicalGood("Ёршик межзубный"), true);
		assert.equal(isNonMedicalGood("Зубная нить вощёная"), true);
		assert.equal(isNonMedicalGood("Нити для гигиены полости рта"), true);
		assert.equal(isNonMedicalGood("Ирригатор стационарный"), true);
		assert.equal(isNonMedicalGood("Зубная паста"), true);

		assert.equal(isNonMedicalGood("Выполнить лечение кариеса"), false);
		assert.equal(isNonMedicalGood("Заменить старую пломбу"), false);
		assert.equal(isNonMedicalGood("Сохранить витальность пульпы"), false);
		assert.equal(isNonMedicalGood("Устранить дефект коронки"), false);
		assert.equal(isNonMedicalGood("Профессиональная чистка зубов"), false);
		assert.equal(isNonMedicalGood("Профессиональная гигиена полости рта"), false);
		assert.equal(isNonMedicalGood("Установка пломбы светоотверждаемой"), false);
	});

	it("2. 2025 год: исключает товары, смешанные чеки делит по BigInt, учитывает возвраты и сохраняет лимит 150 000 ₽", async () => {
		const certs = await generateFnsTaxCertificatesForFamilyLogic({
			organizationId: ORG_ID,
			familyGroupId: FAMILY_ID,
			taxYear: "2025",
			clinic: CLINIC,
			signatory: SIGNATORY,
		});

		const payerCert = certs.find((c) => c.patientId === PAYER_ID);
		assert.ok(payerCert, "Ожидалась справка для плательщика");
		// Code 01: 6000 (mixed invoice) + 5000 (mixed receipt) + 2500 (partial mixed receipt)
		//          + 4000 ("Выполнить...") + 3000 ("Заменить...") - 1000 (caries refund) = 19 500 RUB
		// Excluded: 1500 brush, 2000 irrigator, 1000 whitening kit, 3000 paste, 2500 brush, 1200 paste,
		//           6000 commodity, -2000 irrigator refund, 50000 advance, 9000 DMS, 5000 cert, 1500 bonus, 5000 income_return
		assert.equal(payerCert.code01AmountRub, 19500);
		assert.equal(payerCert.code02AmountRub, 20000);
		assert.equal(payerCert.grandTotalRub, 39500);
		// 13% от (19 500 + 20 000) = 5 135 ₽
		assert.equal(payerCert.estimated13PercentRefundRub, 5135);
		assert.ok(payerCert.xmlPayload.includes('КодУслуг="1" СумОпл="19500.00"'));
		assert.ok(payerCert.xmlPayload.includes('КодУслуг="2" СумОпл="20000.00"'));

		const goodOnlyCert = certs.find((c) => c.patientId === GOOD_ONLY_MEMBER_ID);
		assert.equal(goodOnlyCert, undefined, "Член семьи только с товарами не должен получать справку НДФЛ");

		const unrelatedCert = certs.find((c) => c.patientId === UNRELATED_ID);
		assert.equal(unrelatedCert, undefined, "Неподтверждённое родство должно быть исключено");

		const childCert = certs.find((c) => c.patientId === CHILD_ID);
		assert.ok(childCert);
		assert.equal(childCert.code01AmountRub, 160000);
		assert.equal(childCert.estimated13PercentRefundRub, 19500);

		const spouseCert = certs.find((c) => c.patientId === SPOUSE_ID);
		assert.ok(spouseCert);
		assert.equal(spouseCert.code01AmountRub, 140000);
		assert.equal(spouseCert.estimated13PercentRefundRub, 18200);
	});

	it("3. 2023 год: исключает зубную пасту и сохраняет дореформенный лимит 120 000 ₽", async () => {
		const certs = await generateFnsTaxCertificatesForFamilyLogic({
			organizationId: ORG_ID,
			familyGroupId: FAMILY_ID,
			taxYear: "2023",
			clinic: CLINIC,
			signatory: SIGNATORY,
		});

		assert.equal(certs.length, 1);
		const parentCert = certs[0];
		assert.ok(parentCert);
		assert.equal(parentCert.patientId, PARENT_ID);
		assert.equal(parentCert.code01AmountRub, 130000);
		assert.equal(parentCert.estimated13PercentRefundRub, 15600);
	});
});
