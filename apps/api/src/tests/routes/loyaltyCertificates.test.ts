import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	giftCertificates,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { registerLoyaltyRoutes } from "../../routes/loyalty.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "loyaltyCertificatesTest";

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const PATIENT_ID = fixtureUuid(NAMESPACE, 2);
const INVOICE_ID = fixtureUuid(NAMESPACE, 3);
const RELATIVE_ID = fixtureUuid(NAMESPACE, 4);
const OWNER_ID = fixtureUuid(NAMESPACE, 5);

const clinicToken = signToken(
	{ organizationId: ORG_ID, role: "clinic" },
	authTokenSecret(),
	3600,
);
const ORG_HEADERS = {
	"x-dente-clinic-token": clinicToken,
	"x-organization-id": ORG_ID,
};

describe("Loyalty Gift Certificates — Statutory 54-FZ & Luhn Modulo-10 Integration", () => {
	let app: FastifyInstance;
	let staffHeaders: Record<string, string> = ORG_HEADERS;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Стоматология Подарочных Сертификатов",
			});

			await tx.insert(users).values({
				id: OWNER_ID,
				organizationId: ORG_ID,
				fullName: "Владелец Сертификатов",
				email: `owner-certs-${OWNER_ID.slice(0, 8)}@example.test`,
				role: "owner",
				isActive: true,
			});

			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Соколова Марина Владимировна",
				phone: "+79051234567",
				status: "active",
			});

			await tx.insert(patients).values({
				id: RELATIVE_ID,
				organizationId: ORG_ID,
				fullName: "Соколов Артем Сергеевич",
				phone: "+79059876543",
				status: "active",
			});
		});

		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				role: "owner",
				fullName: "Владелец Сертификатов",
			},
		});
		staffHeaders = {
			...ORG_HEADERS,
			[STAFF_TOKEN_HEADER]: session.staffToken,
			authorization: `Bearer ${session.staffToken}`,
		};

		app = createTenantTestApp();

		await registerLoyaltyRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Выпуск подарочного сертификата с 16-значным Luhn-номером и сохранением в БД", async () => {
		const issueRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/issue",
			headers: staffHeaders,
			payload: {
				purchaserPatientId: PATIENT_ID,
				purchaserName: "Соколова Марина Владимировна",
				recipientName: "Петров Сергей",
				nominalRub: 5000,
				expiresInDays: 365,
			},
		});

		assert.equal(issueRes.statusCode, 201, `Ошибка выпуска сертификата: ${issueRes.body}`);
		const body = issueRes.json();
		assert.equal(body.success, true);
		assert.ok(body.certificate.id);
		assert.match(body.certificate.serialNumber, /^7701-\d{4}-\d{4}-\d{4}$/);
		assert.equal(body.certificate.nominalRub, 5000);
		assert.equal(body.certificate.currentBalanceRub, 5000);
		assert.equal(body.certificate.status, "active");

		// Проверка записи в БД
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [cert] = await tx
				.select()
				.from(giftCertificates)
				.where(
					and(
						eq(giftCertificates.organizationId, ORG_ID),
						eq(giftCertificates.id, body.certificate.id),
					),
				);
			assert.ok(cert);
			assert.equal(Number(cert.nominalKopecks), 500000);
			assert.equal(Number(cert.currentBalanceKopecks), 500000);
			assert.equal(cert.recipientName, "Петров Сергей");

			// Проверка создания авансового платежа по 54-ФЗ
			const createdPayments = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.patientId, PATIENT_ID),
					),
				);
			assert.ok(createdPayments.length >= 1);
		});
	});

	test("2. Проверка сертификата и валидация контрольной суммы Luhn", async () => {
		// Выпускаем сертификат
		const issueRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/issue",
			headers: staffHeaders,
			payload: {
				nominalRub: 10000,
				recipientName: "Орлова Ольга",
			},
		});
		assert.equal(issueRes.statusCode, 201);
		const serial = issueRes.json().certificate.serialNumber;

		// Проверка корректного номера через канонический POST /api/loyalty/certificates/validate
		const verifyRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/validate",
			headers: staffHeaders,
			payload: { serialNumber: serial },
		});
		assert.equal(verifyRes.statusCode, 200);
		const verifyBody = verifyRes.json();
		assert.equal(verifyBody.valid, true);
		assert.equal(verifyBody.exists, true);
		assert.equal(verifyBody.certificate.nominalRub, 10000);

		// Проверка поврежденного номера (ошибка контрольной суммы)
		const invalidSerial = "7701-1111-2222-3333";
		const invalidRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/validate",
			headers: staffHeaders,
			payload: { serialNumber: invalidSerial },
		});
		assert.equal(invalidRes.statusCode, 400);

		// Удалённый дубль GET /api/loyalty/certificates/verify/:serial больше не зарегистрирован
		const removedGetRes = await app.inject({
			method: "GET",
			url: `/api/loyalty/certificates/verify/${serial}`,
			headers: staffHeaders,
		});
		assert.equal(removedGetRes.statusCode, 404);
	});

	test("3. Списание сертификата (частичное и полное) с фискальным тегом 1215 (зачёт аванса)", async () => {
		// Выпускаем сертификат на 3 000 руб
		const issueRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/issue",
			headers: staffHeaders,
			payload: {
				nominalRub: 3000,
				recipientName: "Тестовый Пациент",
			},
		});
		assert.equal(issueRes.statusCode, 201);
		const serial = issueRes.json().certificate.serialNumber;

		// Создаем счет на 2 000 руб
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: INVOICE_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				totalPriceKopecks: 200000n,
				status: "issued",
			});
		});

		// 1. Частичное списание: списываем 2 000 из 3 000 руб
		const redeemRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/redeem",
			headers: staffHeaders,
			payload: {
				serialNumber: serial,
				invoiceId: INVOICE_ID,
				invoiceAmountRub: 2000,
				amountToRedeemRub: 2000,
				patientId: PATIENT_ID,
			},
		});
		assert.equal(redeemRes.statusCode, 200, `Ошибка списания: ${redeemRes.body}`);
		const redeemBody = redeemRes.json();
		assert.equal(redeemBody.success, true);
		assert.equal(redeemBody.redeemedAmountRub, 2000);
		assert.equal(redeemBody.newBalanceRub, 1000);
		assert.equal(redeemBody.status, "active");
		assert.equal(redeemBody.invoicePaid, true);
		assert.equal(redeemBody.fiscal54FzSplit.tag1215AdvanceOffsetKop, 200000);

		// 2. Попытка анонимного списания без patientId и без invoiceId обязана отклоняться (400), не сжигая баланс
		const anonRedeemRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/redeem",
			headers: staffHeaders,
			payload: {
				serialNumber: serial,
				invoiceAmountRub: 1500,
				amountToRedeemRub: 1000,
			},
		});
		assert.equal(anonRedeemRes.statusCode, 400);

		// 3. Полное исчерпание остатка (1 000 руб) с явным patientId
		const secondRedeemRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/redeem",
			headers: staffHeaders,
			payload: {
				serialNumber: serial,
				invoiceAmountRub: 1500,
				amountToRedeemRub: 1000,
				patientId: PATIENT_ID,
			},
		});
		assert.equal(secondRedeemRes.statusCode, 200);
		const secondBody = secondRedeemRes.json();
		assert.equal(secondBody.success, true);
		assert.equal(secondBody.redeemedAmountRub, 1000);
		assert.equal(secondBody.newBalanceRub, 0);
		assert.equal(secondBody.status, "depleted");

		// 4. Попытка списания с исчерпанного сертификата должна отклоняться
		const depletedRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/redeem",
			headers: staffHeaders,
			payload: {
				serialNumber: serial,
				invoiceAmountRub: 500,
				patientId: PATIENT_ID,
			},
		});
		assert.equal(depletedRes.statusCode, 400);
	});

	test("4. Валидация несуществующего сертификата через POST /api/loyalty/certificates/validate возвращает 404 (ноль мок-денег)", async () => {
		// Сгенерируем валидный по Luhn номер, которого нет в базе
		// Префикс 7701, 11 цифр, 1 контрольная
		// 7701-0000-0000-0004
		// Проверим: 7*2=14->5, 7, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 -> sum = 13. 10-(13%10)=7.
		// 7701-0000-0000-0007:
		const nonExistentSerial = "7701-0000-0000-0007";

		const valRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/validate",
			headers: staffHeaders,
			payload: { serialNumber: nonExistentSerial },
		});

		assert.equal(valRes.statusCode, 404);
		const valBody = valRes.json();
		assert.equal(valBody.exists, false);
		assert.match(valBody.message, /не найден в базе данных клиники/);
	});

	test("5. Привязка родственника POST /api/loyalty/family/link по телефону / имени и защита от self-link", async () => {
		// 1. Попытка привязать пациента к самому себе должна отклоняться (400)
		const selfRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/link",
			headers: staffHeaders,
			payload: {
				primaryPatientId: PATIENT_ID,
				relativePatientId: PATIENT_ID,
				relationRole: "Ребенок",
			},
		});
		assert.equal(selfRes.statusCode, 400);
		assert.match(selfRes.json().message, /Нельзя привязать пациента к самому себе/);

		// 2. Привязка по телефону родственника (+79059876543)
		const linkByPhoneRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/link",
			headers: staffHeaders,
			payload: {
				primaryPatientId: PATIENT_ID,
				relativePatientId: "+7 (905) 987-65-43",
				relationRole: "Ребенок",
			},
		});
		assert.equal(linkByPhoneRes.statusCode, 200);
		const linkBody = linkByPhoneRes.json();
		assert.equal(linkBody.success, true);
		assert.equal(linkBody.relative.id, RELATIVE_ID);
		assert.equal(linkBody.relative.fullName, "Соколов Артем Сергеевич");
		assert.equal(typeof linkBody.relative.individualPointsBalance, "number");

		// 3. Запрос неизвестного пациента по телефону должен возвращать 404
		const unknownRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/link",
			headers: staffHeaders,
			payload: {
				primaryPatientId: PATIENT_ID,
				relativePatientId: "+7 (999) 999-99-99",
				relationRole: "Супруг",
			},
		});
		assert.equal(unknownRes.statusCode, 404);
		assert.match(unknownRes.json().message, /не найден в картотеке клиники/);
	});

	test("6. Каскадное списание из семейного пула бонусов (SEV-1.2: totalPooledPoints debit)", async () => {
		// 1. Начисляем баллы: спонсору (PATIENT_ID) 500 б., родственнику (RELATIVE_ID) 1 500 б.
		await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue",
			headers: {
				...staffHeaders,
				"Idempotency-Key": "00000000-0000-7000-8000-000000000601",
			},
			payload: {
				patientId: PATIENT_ID,
				amountPoints: 500,
				description: "Начисление спонсору",
			},
		});

		await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue",
			headers: {
				...staffHeaders,
				"Idempotency-Key": "00000000-0000-7000-8000-000000000602",
			},
			payload: {
				patientId: RELATIVE_ID,
				amountPoints: 1500,
				description: "Начисление родственнику",
			},
		});

		// 2. Проверяем семейный пул: сумма должна быть 2 000 бонусов
		const familyPoolRes = await app.inject({
			method: "GET",
			url: `/api/loyalty/family/${PATIENT_ID}`,
			headers: staffHeaders,
		});
		assert.equal(familyPoolRes.statusCode, 200);
		const familyPoolBody = familyPoolRes.json();
		assert.equal(familyPoolBody.hasFamilyGroup, true);
		assert.equal(familyPoolBody.totalPooledPoints, 2000, "Суммарный пул семьи должен составлять 2 000 бонусов");

		// 3. Списание 1 200 бонусов в пользу родственника со спонсором PATIENT_ID
		const debitRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/debit",
			headers: {
				...staffHeaders,
				"Idempotency-Key": "00000000-0000-7000-8000-000000000603",
			},
			payload: {
				sponsorPatientId: PATIENT_ID,
				targetPatientId: RELATIVE_ID,
				pointsToDebit: 1200,
				description: "Оплата части лечения из семейного пула",
			},
		});

		assert.equal(debitRes.statusCode, 200, `Ошибка списания семейного бонуса: ${debitRes.body}`);
		const debitBody = debitRes.json();
		assert.equal(debitBody.success, true);
		assert.equal(debitBody.redeemedPoints, 1200);

		// 4. Проверяем остаток в пуле: 2 000 - 1 200 = 800 бонусов
		const updatedPoolRes = await app.inject({
			method: "GET",
			url: `/api/loyalty/family/${PATIENT_ID}`,
			headers: staffHeaders,
		});
		assert.equal(updatedPoolRes.statusCode, 200);
		const updatedPoolBody = updatedPoolRes.json();
		assert.equal(updatedPoolBody.totalPooledPoints, 800, "В семейном пуле должно остаться ровно 800 бонусов");
	});

	test("7. [W12-FIN-03] Розничный выпуск сертификата идемпотентен без purchaserPatientId, а списание по invoiceId игнорирует поддельный invoiceAmountRub", async () => {
		const retailKey = "00000000-0000-7000-8000-000000000701";
		const retailIssue1 = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/issue",
			headers: {
				...staffHeaders,
				"Idempotency-Key": retailKey,
			},
			payload: {
				nominalRub: 4000,
				recipientName: "Розничный Покупатель",
			},
		});
		assert.equal(retailIssue1.statusCode, 201, retailIssue1.body);
		const cert1 = retailIssue1.json().certificate;

		const retailIssue2 = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/issue",
			headers: {
				...staffHeaders,
				"Idempotency-Key": retailKey,
			},
			payload: {
				nominalRub: 4000,
				recipientName: "Розничный Покупатель",
			},
		});
		assert.equal(retailIssue2.statusCode, 201, retailIssue2.body);
		const cert2 = retailIssue2.json().certificate;
		assert.equal(cert2.id, cert1.id, "Повторный розничный выпуск с тем же Idempotency-Key не должен плодить дубликаты");

		const spoofInvoiceId = fixtureUuid(NAMESPACE, 77);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: spoofInvoiceId,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				totalPriceKopecks: 120000n, // 1 200 ₽
				status: "issued",
			});
		});

		const redeemSpoofRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/redeem",
			headers: {
				...staffHeaders,
				"Idempotency-Key": "00000000-0000-7000-8000-000000000702",
			},
			payload: {
				serialNumber: cert1.serialNumber,
				invoiceId: spoofInvoiceId,
				invoiceAmountRub: 99999, // Попытка подмены суммы счета на клиенте
				patientId: PATIENT_ID,
			},
		});
		assert.equal(redeemSpoofRes.statusCode, 200, redeemSpoofRes.body);
		const redeemSpoofBody = redeemSpoofRes.json();
		assert.equal(redeemSpoofBody.redeemedAmountRub, 1200, "Сервер обязан списать сумму реального счета (1200), игнорируя invoiceAmountRub");
		assert.equal(redeemSpoofBody.newBalanceRub, 2800);
		assert.equal(redeemSpoofBody.invoicePaid, true);
	});

	test("8. GET /api/loyalty/family/:patientId возвращает 200 OK { group: null, members: [] } при отсутствии семьи и 404 для чужого/несуществующего пациента", async () => {
		const soloPatientId = fixtureUuid(NAMESPACE, 88);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(patients)
				.values({
					id: soloPatientId,
					organizationId: ORG_ID,
					fullName: "Одиночный Пациент Без Семьи",
					phone: "+79050008899",
					status: "active",
				})
				.onConflictDoNothing();
		});

		const emptyFamilyRes = await app.inject({
			method: "GET",
			url: `/api/loyalty/family/${soloPatientId}`,
			headers: staffHeaders,
		});
		assert.equal(emptyFamilyRes.statusCode, 200, emptyFamilyRes.body);
		const emptyFamilyBody = emptyFamilyRes.json();
		assert.equal(emptyFamilyBody.hasFamilyGroup, false);
		assert.equal(emptyFamilyBody.group, null);
		assert.deepEqual(emptyFamilyBody.members, []);

		const missingPatientId = fixtureUuid(NAMESPACE, 999);
		const missingRes = await app.inject({
			method: "GET",
			url: `/api/loyalty/family/${missingPatientId}`,
			headers: staffHeaders,
		});
		assert.equal(missingRes.statusCode, 404);
	});
});
