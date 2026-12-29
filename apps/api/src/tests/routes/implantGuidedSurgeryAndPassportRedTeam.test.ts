import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	idempotencyKeys,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patientImplantInstallations,
	patientInvoices,
	patients,
	serviceCatalogItems,
	syncIdempotencyRecords,
	toothStateHistory,
	toothStates,
	treatmentItems,
	users,
	visits,
	warrantyCertificates,
} from "../../db/schema.js";
import { registerClinicalImplantRoutes } from "../../routes/clinicalImplants/index.js";
import { registerIsqRoute } from "../../routes/clinicalImplants/isqRoute.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { generateUuidV7 } from "@dental/shared";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "implantGuidedSurgeryAndPassportRedTeam";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const DOCTOR_ID = fixtureUuid(FIXTURE, 10);
const PATIENT_ID = fixtureUuid(FIXTURE, 20);
const VISIT_ID = fixtureUuid(FIXTURE, 30);
const INVENTORY_IMPLANT_ID = fixtureUuid(FIXTURE, 40);

describe("RED TEAM FIXER: GUIDED SURGERY, IMPLANT PASSPORT & IDEMPOTENCY VERIFICATION", () => {
	let app: FastifyInstance;
	let tokenDoctor: string;
	let dbAvailable = true;
	const sharedInstallIdempKey = generateUuidV7();

	before(async () => {
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.execute(sql`SELECT 1`);
			});
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
				console.warn("[FIXER_TEST] Database unavailable, skipping integration suite");
				return;
			}
			throw err;
		}

		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_ID));
		});

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника DENTE Red Team Implantology",
				email: "dente_implants@test.local",
			}).onConflictDoNothing();

			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				email: "surgeon_implants@test.local",
				fullName: "Др. Навигаторов С.В.",
				role: "doctor",
				isActive: true,
			}).onConflictDoNothing();

			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Кузнецов Алексей Петрович",
				birthDate: "1985-04-12",
			}).onConflictDoNothing();

			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				status: "draft",
				objectiveStatus: "Плановая дентальная имплантация по навигационному шаблону",
			});

			// Склад: винт имплантата Osstem TS III SA
			await tx.insert(inventoryItems).values({
				id: INVENTORY_IMPLANT_ID,
				organizationId: ORG_ID,
				name: "Дентальный имплантат Osstem TS III SA Ø4.0 L10",
				sku: "TS3S4010S",
				category: "implant_screw",
				stockQuantity: "5.000",
				pricePerUnitKopecks: 1_450_000n,
				unitCostKopecks: 1_450_000n,
				lotNumber: "LOT-OSS-2026-99",
				expirationDate: "2029-12-31",
				unit: "шт",
			});
		});

		const secret = authTokenSecret();
		tokenDoctor = signToken(
			{
				userId: DOCTOR_ID,
				email: "surgeon_implants@test.local",
				role: "doctor",
				organizationId: ORG_ID,
				isStaff: true,
			},
			secret,
			3600,
		);

		app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await registerClinicalImplantRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		if (dbAvailable) {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_ID));
			});
			await purgeFixtureOrganizations([ORG_ID]);
		}
	});

	it("1. Сохраняет физические колонки паспорта и параметры навигационной хирургии без JSON-in-Text антипаттерна", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 недоступен для интеграционного теста имплантации");

		const diarySoap = "ДНЕВНИК ОПЕРАЦИИ:\nРазрез по гребню, фиксация шаблона SG-2026-T46, препарирование ложа фрезами с охлаждением 0.9% NaCl, установка имплантата с торком 40 Н·см.";
		const idempKey = sharedInstallIdempKey;

		const installRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
				"Idempotency-Key": idempKey,
			},
			body: {
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				toothNumberFdi: 46,
				implantBrand: "osstem",
				inventoryItemId: INVENTORY_IMPLANT_ID,
				implantDiameterMm: 4.0,
				implantLengthMm: 10.0,
				catalogArticle: "TS3S4010S",
				lotNumber: "LOT-OSS-2026-99",
				serialNumber: "SN-OSS-46461",
				expirationDate: "2029-12-31",
				connectionType: "internal_hex",
				boneDensityClass: "D2",
				finalInsertionTorqueNcm: 40,
				baselineIsqMesiodistal: 75,
				baselineIsqBuccolingual: 75,
				isGuidedSurgery: true,
				guidedSleeveDiameterMm: 5.0,
				guidedSleeveOffsetMm: 2.0,
				surgicalGuideTemplateId: "SG-2026-T46",
				sutureMaterial: "Викрил 4-0",
				notes: diarySoap,
				idempotencyKey: idempKey,
			},
		});

		assert.equal(installRes.statusCode, 201);
		const installBody = installRes.json();
		assert.equal(installBody.success, true);
		const installationId = installBody.installation?.id;
		assert.ok(installationId, "Идентификатор установки должен быть возвращен");

		// Проверяем прямое физическое состояние таблицы в PostgreSQL 18
		const [rawRow] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientImplantInstallations)
				.where(eq(patientImplantInstallations.id, installationId))
				.limit(1),
		);

		assert.ok(rawRow, "Запись установки должна присутствовать в БД");
		assert.equal(rawRow.catalogArticle, "TS3S4010S", "Физическая колонка catalogArticle должна содержать артикул");
		assert.equal(rawRow.expirationDate, "2029-12-31", "Физическая колонка expirationDate должна содержать дату");
		assert.equal(rawRow.connectionType, "internal_hex", "Физическая колонка connectionType должна содержать тип соединения");
		assert.equal(rawRow.isGuidedSurgery, true, "isGuidedSurgery должно быть true");
		assert.equal(Number(rawRow.guidedSleeveDiameterMm), 5.0, "guidedSleeveDiameterMm должно быть 5.0");
		assert.equal(Number(rawRow.guidedSleeveOffsetMm), 2.0, "guidedSleeveOffsetMm должно быть 2.0");
		assert.equal(rawRow.surgicalGuideTemplateId, "SG-2026-T46", "surgicalGuideTemplateId должно совпадать");
		assert.equal(rawRow.notes, diarySoap, "notes должно содержать чистый клинический текст врача, а НЕ JSON!");
		assert.ok(rawRow.financialsJsonb, "financialsJsonb должен быть отдельным jsonb объектом");

		// Проверяем выдачу паспорта имплантата
		const passportRes = await app.inject({
			method: "GET",
			url: `/api/clinical/implants/${installationId}/passport`,
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
			},
		});

		assert.equal(passportRes.statusCode, 200);
		const passportBody = passportRes.json();
		assert.equal(passportBody.success, true);
		const passport = passportBody.passport;

		assert.equal(passport.sku, "TS3S4010S", "Паспорт должен содержать артикул SKU");
		assert.equal(passport.expirationDate, "2029-12-31", "Паспорт должен содержать срок годности");
		assert.equal(passport.connectionType, "internal_hex", "Паспорт должен содержать тип соединения");
		assert.equal(passport.isGuidedSurgery, true, "Паспорт должен подтверждать навигационную установку");
		assert.equal(passport.guidedSleeveDiameterMm, 5.0, "Паспорт должен содержать диаметр втулки");
		assert.equal(passport.guidedSleeveOffsetMm, 2.0, "Паспорт должен содержать оффсет втулки");
		assert.equal(passport.surgicalGuideTemplateId, "SG-2026-T46", "Паспорт должен содержать ID шаблона");
		assert.equal(passport.notes, diarySoap, "Паспорт должен возвращать клиническую заметку врача");
	});

	it("2. Идемпотентность: повторный запрос с тем же Idempotency-Key не дублирует установку и списание", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 недоступен для интеграционного теста имплантации");

		const diarySoap = "ДНЕВНИК ОПЕРАЦИИ:\nРазрез по гребню, фиксация шаблона SG-2026-T46, препарирование ложа фрезами с охлаждением 0.9% NaCl, установка имплантата с торком 40 Н·см.";
		const idempKey = sharedInstallIdempKey;

		// Отправляем точный повторный запрос, симулируя повторный клик или ретрай сети
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
				"Idempotency-Key": idempKey,
			},
			body: {
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				toothNumberFdi: 46,
				implantBrand: "osstem",
				inventoryItemId: INVENTORY_IMPLANT_ID,
				implantDiameterMm: 4.0,
				implantLengthMm: 10.0,
				catalogArticle: "TS3S4010S",
				lotNumber: "LOT-OSS-2026-99",
				serialNumber: "SN-OSS-46461",
				expirationDate: "2029-12-31",
				connectionType: "internal_hex",
				boneDensityClass: "D2",
				finalInsertionTorqueNcm: 40,
				baselineIsqMesiodistal: 75,
				baselineIsqBuccolingual: 75,
				isGuidedSurgery: true,
				guidedSleeveDiameterMm: 5.0,
				guidedSleeveOffsetMm: 2.0,
				surgicalGuideTemplateId: "SG-2026-T46",
				sutureMaterial: "Викрил 4-0",
				notes: diarySoap,
				idempotencyKey: idempKey,
			},
		});

		assert.equal(replayRes.statusCode, 201);
		assert.equal(replayRes.headers["x-idempotency-replayed"], "true", "Запрос должен быть распознан как повторный");

		// Проверяем, что в базе по-прежнему ровно 1 запись для зуба 46 у данного пациента
		const countRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientImplantInstallations)
				.where(
					and(
						eq(patientImplantInstallations.organizationId, ORG_ID),
						eq(patientImplantInstallations.patientId, PATIENT_ID),
						eq(patientImplantInstallations.toothNumberFdi, 46),
					),
				),
		);

		assert.equal(countRows.length, 1, "В базе должна остаться ровно 1 запись об установке, дубликат исключен");
	});

	it("3. Создание гарантийного паспорта в ACID-транзакции установки и безопасный GET без скрытых мутаций", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 недоступен для интеграционного теста имплантации");

		// Находим установку из предыдущего шага
		const [installation] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientImplantInstallations)
				.where(
					and(
						eq(patientImplantInstallations.organizationId, ORG_ID),
						eq(patientImplantInstallations.patientId, PATIENT_ID),
					),
				)
				.limit(1),
		);

		assert.ok(installation, "Установка имплантата должна существовать");

		// Проверяем, что сертификат гарантии УЖЕ создан в БД (в момент установки, а не при GET)
		const canonicalPassportId = `IMP-PASSPORT-${installation.toothNumberFdi}-${installation.id.slice(0, 8).toUpperCase()}`;
		const [certBeforeGet] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.certificateNumber, canonicalPassportId),
						eq(warrantyCertificates.organizationId, ORG_ID),
					),
				)
				.limit(1),
		);

		assert.ok(certBeforeGet, "Гарантийный сертификат должен быть создан в момент регистрации установки имплантата");
		assert.equal(certBeforeGet.status, "active");
		assert.equal(certBeforeGet.warrantyMonths, 120);

		// Делаем GET запрос паспорта
		const passportRes = await app.inject({
			method: "GET",
			url: `/api/clinical/implants/${installation.id}/passport`,
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
			},
		});

		assert.equal(passportRes.statusCode, 200);
		const passportBody = passportRes.json();
		assert.equal(passportBody.success, true);
		assert.ok(passportBody.passport.warrantyCertificate, "Паспорт должен возвращать гарантийный сертификат");
		assert.equal(
			passportBody.passport.patientCardNumber.startsWith("ЭМК-"),
			true,
			`Клинический номер карты должен иметь формат ЭМК-XXXX, получено: ${passportBody.passport.patientCardNumber}`,
		);
	});

	it("4. Контроль стабильности ISQ: запрет ложного хардкода 70 и точный расчет среднего", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 недоступен для интеграционного теста имплантации");

		const [installation] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientImplantInstallations)
				.where(
					and(
						eq(patientImplantInstallations.organizationId, ORG_ID),
						eq(patientImplantInstallations.patientId, PATIENT_ID),
					),
				)
				.limit(1),
		);

		assert.ok(installation, "Установка имплантата должна существовать");

		// Тест 4а: Отправка запроса с пустыми/невалидными замерами должна отвергаться с кодом 400
		const badIsqRes = await app.inject({
			method: "POST",
			url: `/api/clinical/implants/${installation.id}/isq`,
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
				"Idempotency-Key": generateUuidV7(),
			},
			body: {
				daysPostOp: 0,
				isqMesiodistal: 0, // невалидное нулевое значение
				isqBuccolingual: 0,
			},
		});

		// Либо Zod схема отвергает 0 (min 1), либо наш гейт isqMean === null возвращает 400
		assert.equal(badIsqRes.statusCode, 400, "Пустые или нулевые замеры ISQ обязаны возвращать 400 ValidationError");

		// Тест 4б: Отправка реальных замеров (например, 74 и 76)
		const validIsqRes = await app.inject({
			method: "POST",
			url: `/api/clinical/implants/${installation.id}/isq`,
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
				"Idempotency-Key": generateUuidV7(),
			},
			body: {
				daysPostOp: 14,
				isqMesiodistal: 74,
				isqBuccolingual: 76,
			},
		});

		assert.equal(validIsqRes.statusCode, 201);
		const isqBody = validIsqRes.json();
		assert.equal(isqBody.success, true);
		assert.equal(Number(isqBody.measurement.isqMean), 75, "Среднее значение ISQ должно быть строго (74 + 76) / 2 = 75.00");
		assert.notEqual(isqBody.measurement.isqMean, "70", "Хардкод 70 исключен");
	});

	it("5. ISQ route требует Idempotency-Key (UUID) и отклоняет clinicToken без токена сотрудника", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 недоступен для интеграционного теста ISQ");

		const [installation] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: patientImplantInstallations.id })
				.from(patientImplantInstallations)
				.where(
					and(
						eq(patientImplantInstallations.organizationId, ORG_ID),
						eq(patientImplantInstallations.patientId, PATIENT_ID),
					),
				)
				.limit(1),
		);
		assert.ok(installation, "Установка имплантата должна существовать");

		const bareApp = createTenantTestApp();
		registerIsqRoute(bareApp);
		await bareApp.ready();
		try {
			// Без idempotencyPlugin: сам isqRoute обязан требовать заголовок Idempotency-Key
			const missingKeyRes = await bareApp.inject({
				method: "POST",
				url: `/api/clinical/implants/${installation.id}/isq`,
				headers: {
					"x-dente-clinic-token": tokenDoctor,
					"x-dente-staff-token": tokenDoctor,
				},
				body: { daysPostOp: 21, isqMesiodistal: 72, isqBuccolingual: 74 },
			});
			assert.equal(missingKeyRes.statusCode, 400, "Отсутствующий Idempotency-Key обязан возвращать 400");
			assert.equal(missingKeyRes.json().error, "IdempotencyKeyRequired");

			const badKeyRes = await bareApp.inject({
				method: "POST",
				url: `/api/clinical/implants/${installation.id}/isq`,
				headers: {
					"x-dente-clinic-token": tokenDoctor,
					"x-dente-staff-token": tokenDoctor,
					"Idempotency-Key": "not-a-valid-uuid",
				},
				body: { daysPostOp: 21, isqMesiodistal: 72, isqBuccolingual: 74 },
			});
			assert.equal(badKeyRes.statusCode, 400, "Не-UUID Idempotency-Key обязан возвращать 400");
			assert.equal(badKeyRes.json().error, "InvalidIdempotencyKey");

			const clinicOnlyToken = signToken(
				{ organizationId: ORG_ID },
				authTokenSecret(),
				3600,
			);
			const clinicOnlyRes = await bareApp.inject({
				method: "POST",
				url: `/api/clinical/implants/${installation.id}/isq`,
				headers: {
					"x-dente-clinic-token": clinicOnlyToken,
					"Idempotency-Key": generateUuidV7(),
				},
				body: { daysPostOp: 21, isqMesiodistal: 72, isqBuccolingual: 74 },
			});
			assert.equal(clinicOnlyRes.statusCode, 401, "clinicToken без staffToken обязан получать 401");
			assert.equal(clinicOnlyRes.json().error, "StaffAuthRequired");

			const validKey = generateUuidV7();
			const okRes = await bareApp.inject({
				method: "POST",
				url: `/api/clinical/implants/${installation.id}/isq`,
				headers: {
					"x-dente-clinic-token": tokenDoctor,
					"x-dente-staff-token": tokenDoctor,
					"Idempotency-Key": validKey,
				},
				body: { daysPostOp: 21, isqMesiodistal: 72, isqBuccolingual: 74 },
			});
			assert.equal(okRes.statusCode, 201, `Ожидался 201 с валидным UUIDv7 ключом, получено ${okRes.statusCode}: ${okRes.body}`);
			assert.equal(Number(okRes.json().measurement.isqMean), 73);
		} finally {
			await bareApp.close();
		}
	});

	it("6. Без boneDensityClass/connectionType сохраняется SQL NULL (без D2/internal_hex), без implantBrand — 400 (без osstem)", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 недоступен");

		const missingBrandRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
				"Idempotency-Key": generateUuidV7(),
			},
			body: {
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				toothNumberFdi: 35,
				inventoryItemId: INVENTORY_IMPLANT_ID,
				implantDiameterMm: 4.0,
				implantLengthMm: 10.0,
				finalInsertionTorqueNcm: 35,
			},
		});
		assert.equal(
			missingBrandRes.statusCode,
			400,
			`Expected 400 when implantBrand omitted, got ${missingBrandRes.statusCode}: ${missingBrandRes.body}`,
		);
		assert.equal(missingBrandRes.json().error, "ImplantInstallationValidationError");

		const nullableRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
				"Idempotency-Key": generateUuidV7(),
			},
			body: {
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				toothNumberFdi: 36,
				implantBrand: "straumann",
				inventoryItemId: INVENTORY_IMPLANT_ID,
				implantDiameterMm: 4.1,
				implantLengthMm: 10.0,
				finalInsertionTorqueNcm: 38,
			},
		});
		assert.equal(nullableRes.statusCode, 201, nullableRes.body);
		const createdId = nullableRes.json().installation?.id;
		assert.ok(createdId);

		const [stored] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({
					boneDensityClass: patientImplantInstallations.boneDensityClass,
					connectionType: patientImplantInstallations.connectionType,
				})
				.from(patientImplantInstallations)
				.where(eq(patientImplantInstallations.id, createdId))
				.limit(1),
		);
		assert.equal(stored?.boneDensityClass, null, "bone_density_class must be SQL NULL when omitted");
		assert.equal(stored?.connectionType, null, "connection_type must be SQL NULL when omitted");

		const passportRes = await app.inject({
			method: "GET",
			url: `/api/clinical/implants/${createdId}/passport`,
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
			},
		});
		assert.equal(passportRes.statusCode, 200);
		assert.equal(passportRes.json().passport.boneDensityClass, null);
		assert.equal(passportRes.json().passport.connectionType, null);
	});

	it("7. Гарантийный сертификат имплантата сохраняет lotNumber: null вместо 'б/н' при пустой партии", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 недоступен");

		const noLotInvId = fixtureUuid(FIXTURE, 41);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(inventoryItems)
				.values({
					id: noLotInvId,
					organizationId: ORG_ID,
					name: "Дентальный имплантат БезПартии Ø4.0 L10",
					sku: "NOLOT4010",
					category: "implant_screw",
					stockQuantity: "3.000",
					pricePerUnitKopecks: 1_200_000n,
					unitCostKopecks: 1_200_000n,
					lotNumber: null,
					expirationDate: null,
					unit: "шт",
				})
				.onConflictDoNothing();
		});

		const installNoLotRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: {
				"x-dente-clinic-token": tokenDoctor,
				"x-dente-staff-token": tokenDoctor,
				"Idempotency-Key": generateUuidV7(),
			},
			body: {
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				toothNumberFdi: 45,
				implantBrand: "straumann",
				inventoryItemId: noLotInvId,
				implantDiameterMm: 4.0,
				implantLengthMm: 10.0,
				finalInsertionTorqueNcm: 35,
			},
		});
		assert.equal(installNoLotRes.statusCode, 201, installNoLotRes.body);
		const instId = String(installNoLotRes.json().installation?.id ?? "");
		assert.ok(instId);

		const certNum = `IMP-PASSPORT-45-${instId.slice(0, 8).toUpperCase()}`;
		const [cert] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ itemsJson: warrantyCertificates.itemsJson })
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_ID),
						eq(warrantyCertificates.certificateNumber, certNum),
					),
				)
				.limit(1),
		);
		assert.ok(cert, "Гарантийный сертификат должен быть создан");
		const items = Array.isArray(cert.itemsJson) ? (cert.itemsJson as Array<{ lotNumber?: string | null }>) : [];
		assert.equal(items[0]?.lotNumber, null);
		assert.notEqual(items[0]?.lotNumber, "б/н");
	});
});
