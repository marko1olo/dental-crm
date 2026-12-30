import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { imagingStudies, organizations, patients, users, visits } from "../../db/schema.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerOrthodonticsRoutes } from "../../routes/orthodontics/index.js";
import { linkOrthoServiceToBillingSafely } from "../../routes/orthodontics/orthoBillingService.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "orthodonticsRoutes";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const PATIENT_ID = fixtureUuid(NAMESPACE, 2);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 3);
const OTHER_PATIENT_ID = fixtureUuid(NAMESPACE, 4);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 5);
const OTHER_DOCTOR_ID = fixtureUuid(NAMESPACE, 6);
const MARKETER_ID = fixtureUuid(NAMESPACE, 7);
const TEST_SECRET = "orthodontics-routes-rls-secret-".padEnd(48, "o");

let ORG_HEADERS: Record<string, string> = {};
let OTHER_ORG_HEADERS: Record<string, string> = {};
let MARKETER_HEADERS: Record<string, string> = {};

function restoreEnv(saved: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = value;
		}
	}
}

function postHeaders(base: Record<string, string> = ORG_HEADERS, idemKey = generateUuidV7()): Record<string, string> {
	return {
		...base,
		"idempotency-key": idemKey,
	};
}

describe("Orthodontics Routes & Autonomy API (Mandates 8e, 8k, 8s)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let databaseAvailable = true;
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		const clinicTokenOrg = signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600);
		const clinicTokenOther = signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600);

		app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await registerOrthodonticsRoutes(app);

		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

			await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: OTHER_ORG_ID,
					name: "Соседняя ортодонтическая клиника",
				});
				await tx.insert(users).values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Ортодонт Соседней Клиники",
					role: "doctor",
					isActive: true,
				});
				await tx.insert(patients).values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Соседов Ортодонт Чужович",
				});
			});

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_ID,
					name: "Тестовая ортодонтическая клиника",
				});
				await tx.insert(users).values([
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Ортодонт Основной Клиники",
						role: "doctor",
						isActive: true,
					},
					{
						id: MARKETER_ID,
						organizationId: ORG_ID,
						fullName: "Маркетолог Тестовой Клиники",
						role: "marketer",
						isActive: true,
					},
				]);
				await tx.insert(patients).values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Крылова Екатерина Васильевна",
				});
			});

			const doctorSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_ID, fullName: "Ортодонт Основной Клиники", role: "doctor" },
			});
			const otherDoctorSession = await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: { id: OTHER_DOCTOR_ID, fullName: "Ортодонт Соседней Клиники", role: "doctor" },
			});
			const marketerSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: MARKETER_ID, fullName: "Маркетолог Тестовой Клиники", role: "marketer" },
			});
			ORG_HEADERS = {
				[CLINIC_TOKEN_HEADER]: clinicTokenOrg,
				[STAFF_TOKEN_HEADER]: doctorSession.staffToken,
			};
			OTHER_ORG_HEADERS = {
				[CLINIC_TOKEN_HEADER]: clinicTokenOther,
				[STAFF_TOKEN_HEADER]: otherDoctorSession.staffToken,
			};
			MARKETER_HEADERS = {
				[CLINIC_TOKEN_HEADER]: clinicTokenOrg,
				[STAFF_TOKEN_HEADER]: marketerSession.staffToken,
			};
		} catch (error) {
			if (isDatabaseUnavailable(error)) {
				databaseAvailable = false;
				return;
			}
			throw error;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(MARKETER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		await app.close();
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		}
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	it("1. GET /api/orthodontics/:patientId/progress returns 200 with hasActiveTreatment: false when no active ortho treatment exists (DEF-ORTHO-02 / Мандат 8aj)", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const res = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PATIENT_ID}/progress`,
			headers: ORG_HEADERS,
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.hasActiveTreatment, false);
		assert.equal(body.progress, null);
		assert.equal(body.patientId, PATIENT_ID);
	});

	it("2. POST /api/orthodontics/:patientId/aligners/issue-set issues aligner set in 1 click (Mandate 8e)", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
			headers: postHeaders(),
			payload: {
				alignerCount: 2,
				wearDaysPerAligner: 14,
				totalAligners: 36,
				note: "Сдача капп №1-2",
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.issuedRange, "№1–2");
		assert.ok(body.nextVisitRecommendedDate);
		assert.ok(body.actionSummary.includes("Выдан сет элайнеров №1–2"));
		assert.equal(body.progress.currentAligner, 2);

		// Проверяем гидратацию: теперь GET возвращает 200 и актуальный прогресс
		const progressRes = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PATIENT_ID}/progress`,
			headers: ORG_HEADERS,
		});
		assert.equal(progressRes.statusCode, 200);
		const progressBody = JSON.parse(progressRes.body);
		assert.equal(progressBody.patientId, PATIENT_ID);
		assert.equal(progressBody.patientName, "Крылова Екатерина Васильевна");
		assert.equal(progressBody.currentAligner, 2);
	});

	it("3. POST /api/orthodontics/:patientId/archwire-change records archwire change in 1 click", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
			headers: postHeaders(),
			payload: {
				material: "CuNiTi",
				section: ".016",
				arch: "both",
				note: "Плановая смена дуг на нивелировании",
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.archwire, 'CuNiTi .016" (ВЧ + НЧ)');
		assert.ok(body.actionSummary.includes("Смена дуги: CuNiTi .016\" (ВЧ + НЧ)"));
		assert.equal(body.progress.archwire, 'CuNiTi .016" (ВЧ + НЧ)');
		assert.ok(body.deduction);
		assert.equal(body.deduction.success, true);

		// DEF-ORTHO-10: Для съемных пластинок или без смены дуги расходник не списывается (deduction: null)
		const plateRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
			headers: postHeaders(),
			payload: {
				material: "niti", // DEF-ORTHO-11: lowercase normalisation
				section: ".014",
				arch: "upper",
				applianceCategory: "plate",
				isWireChange: false,
				note: "Контроль пластинки без смены дуги",
			},
		});
		assert.equal(plateRes.statusCode, 200);
		const plateBody = JSON.parse(plateRes.body);
		assert.equal(plateBody.success, true);
		assert.equal(plateBody.archwire, 'NiTi .014" (ВЧ)');
		// DEF-ORTHO-01 / Red Team Досье: Проверка отсутствия перетирания раздельных дуг ВЧ и НЧ
		const upperRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
			headers: postHeaders(),
			payload: {
				material: "CuNiTi",
				section: ".018",
				arch: "upper",
				note: "Установка рабочей дуги ВЧ",
			},
		});
		assert.equal(upperRes.statusCode, 200);
		const upperBody = JSON.parse(upperRes.body);
		assert.equal(upperBody.upperArchwire, 'CuNiTi .018" (ВЧ)');

		const lowerRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
			headers: postHeaders(),
			payload: {
				material: "SS",
				section: ".019x.025",
				arch: "lower",
				note: "Установка стальной дуги НЧ",
			},
		});
		assert.equal(lowerRes.statusCode, 200);
		const lowerBody = JSON.parse(lowerRes.body);
		assert.equal(lowerBody.lowerArchwire, 'SS .019x.025" (НЧ)');
		// Проверяем, что дуга ВЧ не перетерлась, а сохранилась!
		assert.equal(lowerBody.progress.upperArchwire, 'CuNiTi .018" (ВЧ)');
		assert.equal(lowerBody.progress.lowerArchwire, 'SS .019x.025" (НЧ)');
		assert.ok(lowerBody.progress.archwire.includes("CuNiTi .018\" (ВЧ)"));
		assert.ok(lowerBody.progress.archwire.includes("SS .019x.025\" (НЧ)"));
	});

	it("4. POST /api/orthodontics/:patientId/ligatures-activate records activation & Power Chain", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/ligatures-activate`,
			headers: postHeaders(),
			payload: {
				powerChain: true,
				powerChainSpan: "13-23",
				note: "Закрытие трем во фронтальном отделе",
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.ok(body.actionSummary.includes("Установка цепочки Power Chain (сегмент 13-23)"));
	});

	it("5. POST /api/orthodontics/:patientId/stages/advance advances orthodontic stage without 8-photo blocker (Mandate 8e)", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/stages/advance`,
			headers: postHeaders(),
			payload: {
				nextStage: 2,
				stageTitle: "Рабочий этап: юстировка и закрытие промежутков",
				note: "Переход выполнен свободно врачом без обязательной загрузки 8 фото",
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.currentStage, 2);
		assert.ok(body.actionSummary.includes("Переход на этап 2: Рабочий этап: юстировка и закрытие промежутков"));
		assert.equal(body.progress.currentStage, 2);
	});

	it("6. Tenant isolation: other organization cannot view or modify orthodontic progress", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		// Attempt GET from other org
		const getRes = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PATIENT_ID}/progress`,
			headers: OTHER_ORG_HEADERS,
		});
		assert.equal(getRes.statusCode, 404);

		// Attempt POST from other org
		const postRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
			headers: postHeaders(OTHER_ORG_HEADERS),
			payload: {
				alignerCount: 2,
				wearDaysPerAligner: 14,
			},
		});
		assert.equal(postRes.statusCode, 404);
	});

	it("7. POST /api/orthodontics/:patientId/deduct-materials deducts materials with soft overdraft", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/deduct-materials`,
			headers: postHeaders(),
			payload: {
				action: "spring_activation",
				quantity: 2,
				notes: "Тестовое списание пружин Open-Coil",
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.action, "spring_activation");
		assert.ok(body.deduction);
		assert.equal(body.deduction.success, true);
		assert.equal(body.deduction.deductedQty, 2);
	});

	it("8. POST /api/orthodontics/:patientId/rebracket records rebracket and deducts bracket in 1 click", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/rebracket`,
			headers: postHeaders(),
			payload: {
				toothNumber: 24,
				bracketType: "Damon Q2 (паз .022)",
				note: "Отрыв брекета после жевания",
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.toothNumber, 24);
		assert.ok(body.actionSummary.includes("Повторная фиксация брекета (1 шт.) на зубе 24"));
		assert.ok(body.deduction);
		assert.equal(body.deduction.success, true);
		assert.equal(body.deduction.deductedQty, 1);
		assert.equal(body.progress.lastActionSummary, body.actionSummary);
	});

	it("9. POST /api/orthodontics/:patientId/ceph-analysis persists 16 landmarks and calculated metrics in PostgreSQL 18", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/ceph-analysis`,
			headers: postHeaders(),
			payload: {
				patientName: "Крылова Екатерина Васильевна",
				imageUrl: "/uploads/imaging/ceph-test.jpg",
				landmarks: {
					S: { x: 280, y: 190 },
					N: { x: 440, y: 155 },
					Or: { x: 415, y: 230 },
					Po: { x: 245, y: 245 },
					ANS: { x: 475, y: 310 },
					PNS: { x: 305, y: 325 },
					A: { x: 462, y: 342 },
					B: { x: 446, y: 440 },
					Pog: { x: 452, y: 490 },
					Gn: { x: 442, y: 520 },
					Me: { x: 420, y: 540 },
					Go: { x: 250, y: 435 },
					U1t: { x: 494, y: 395 },
					U1a: { x: 456, y: 325 },
					L1t: { x: 471, y: 400 },
					L1a: { x: 428, y: 495 },
				},
				scaleMmPerPixel: 0.15,
				analysis: {
					sna: 82.5,
					snb: 80.0,
					anb: 2.5,
					witsMm: -0.5,
					skeletalClass: "I",
				},
				source: "manual",
				backendUsed: "Цефалометрический модуль ТРГ",
				isCalibratedFallback: false,
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.ok(body.id);
		assert.equal(body.study.placedCount, 16);
		assert.equal(body.study.analysis.anb, 2.5);
	});

	it("10. GET /api/orthodontics/:patientId/ceph-analysis returns persisted ceph analysis from PostgreSQL 18", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const res = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PATIENT_ID}/ceph-analysis`,
			headers: ORG_HEADERS,
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.ok(body.study);
		assert.equal(body.study.placedCount, 16);
		assert.equal(body.study.landmarks.S.x, 280);
		assert.equal(body.study.analysis.sna, 82.5);
	});

	it("11. linkOrthoServiceToBillingSafely calculates exact kopecks and formats totals without float drift (Mandate 8bm)", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const VISIT_ID = fixtureUuid(NAMESPACE, 15);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "draft",
				})
				.onConflictDoNothing();
		});
		const result1 = await linkOrthoServiceToBillingSafely({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			visitId: VISIT_ID,
			serviceCode: "A16.07.048.001",
			serviceName: "Активация брекет-системы",
			priceKopecks: 250050n,
		});

		assert.equal(result1.serviceAdded, true);
		assert.equal(result1.priceRub, 2500.5);
		assert.equal(result1.priceKopecks, 250050);
		assert.equal(result1.amountKopecks, 250050);

		const result2 = await linkOrthoServiceToBillingSafely({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			visitId: VISIT_ID,
			serviceCode: "A16.07.048.002",
			serviceName: "Замена ортодонтической дуги",
			priceKopecks: 149950n,
		});

		assert.equal(result2.serviceAdded, true);
		assert.equal(result2.priceRub, 1499.5);
		assert.equal(result2.priceKopecks, 149950);
		assert.equal(result2.amountKopecks, 149950);
	});

	it("12. DEF-ORTHO-API-01: Idempotency-Key validation & replay caching on archwire-change and ligatures-activate (Mandates 8bo, 8zp)", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		// 12a. archwire-change rejects non-UUID idempotency key
		const invalidIdemRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": "not-a-valid-uuid",
			},
			payload: {
				material: "NiTi",
				section: ".014",
				arch: "upper",
			},
		});
		assert.equal(invalidIdemRes.statusCode, 400);
		const invalidBody = JSON.parse(invalidIdemRes.body);
		assert.equal(invalidBody.error, "InvalidIdempotencyKey");

		// 12b. archwire-change performs exactly-once execution and idempotent replay
		const idemKey1 = fixtureUuid(NAMESPACE, 21);
		const firstWireRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKey1,
			},
			payload: {
				material: "SS",
				section: ".018",
				arch: "upper",
				note: "Первая смена дуги",
			},
		});
		assert.equal(firstWireRes.statusCode, 200);
		const firstWireBody = JSON.parse(firstWireRes.body);
		assert.equal(firstWireBody.success, true);
		assert.equal(firstWireRes.headers["x-idempotency-key"], idemKey1);

		// Replay with identical key (must NOT return 409 self-collision!)
		const secondWireRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKey1,
			},
			payload: {
				material: "SS",
				section: ".018",
				arch: "upper",
				note: "Первая смена дуги",
			},
		});
		assert.equal(secondWireRes.statusCode, 200);
		assert.equal(secondWireRes.headers["idempotency-replayed"], "true");
		const secondWireBody = JSON.parse(secondWireRes.body);
		assert.deepEqual(secondWireBody, firstWireBody);

		// 12c. ligatures-activate performs exactly-once execution and idempotent replay
		const idemKey2 = fixtureUuid(NAMESPACE, 22);
		const firstLigRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/ligatures-activate`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKey2,
			},
			payload: {
				powerChain: true,
				powerChainSpan: "14-24",
				note: "Закрытие тремы",
			},
		});
		assert.equal(firstLigRes.statusCode, 200);
		const firstLigBody = JSON.parse(firstLigRes.body);
		assert.equal(firstLigBody.success, true);

		// Replay with identical key
		const secondLigRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/ligatures-activate`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKey2,
			},
			payload: {
				powerChain: true,
				powerChainSpan: "14-24",
				note: "Закрытие тремы",
			},
		});
		assert.equal(secondLigRes.statusCode, 200);
		assert.equal(secondLigRes.headers["idempotency-replayed"], "true");
		const secondLigBody = JSON.parse(secondLigRes.body);
		assert.deepEqual(secondLigBody, firstLigBody);

		// 12d. aligners/issue-set performs idempotent replay and prevents double billing
		const idemKeyAligners = fixtureUuid(NAMESPACE, 23);
		const firstAlignerRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKeyAligners,
			},
			payload: {
				alignerCount: 2,
				wearDaysPerAligner: 14,
				note: "Выдача кап №1-2",
			},
		});
		assert.equal(firstAlignerRes.statusCode, 200);
		const firstAlignerBody = JSON.parse(firstAlignerRes.body);
		assert.equal(firstAlignerBody.success, true);

		const secondAlignerRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKeyAligners,
			},
			payload: {
				alignerCount: 2,
				wearDaysPerAligner: 14,
				note: "Выдача кап №1-2",
			},
		});
		assert.equal(secondAlignerRes.statusCode, 200);
		assert.equal(secondAlignerRes.headers["idempotency-replayed"], "true");
		const secondAlignerBody = JSON.parse(secondAlignerRes.body);
		assert.deepEqual(secondAlignerBody, firstAlignerBody);

		// 12e. stages/advance performs idempotent replay
		const idemKeyStage = fixtureUuid(NAMESPACE, 24);
		const firstStageRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/stages/advance`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKeyStage,
			},
			payload: {
				nextStage: 4,
				stageTitle: "Активация дуг и закрытие промежутков",
			},
		});
		assert.equal(firstStageRes.statusCode, 200);
		const firstStageBody = JSON.parse(firstStageRes.body);
		assert.equal(firstStageBody.success, true);

		const secondStageRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/stages/advance`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKeyStage,
			},
			payload: {
				nextStage: 4,
				stageTitle: "Активация дуг и закрытие промежутков",
			},
		});
		assert.equal(secondStageRes.statusCode, 200);
		assert.equal(secondStageRes.headers["idempotency-replayed"], "true");
		const secondStageBody = JSON.parse(secondStageRes.body);
		assert.deepEqual(secondStageBody, firstStageBody);

		// 12f. rebracket performs idempotent replay and prevents double deduction
		const idemKeyRebracket = fixtureUuid(NAMESPACE, 25);
		const firstRebracketRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/rebracket`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKeyRebracket,
			},
			payload: {
				toothNumber: 14,
				bracketType: "Damon Clear 2",
			},
		});
		assert.equal(firstRebracketRes.statusCode, 200);
		const firstRebracketBody = JSON.parse(firstRebracketRes.body);
		assert.equal(firstRebracketBody.success, true);

		const secondRebracketRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/rebracket`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKeyRebracket,
			},
			payload: {
				toothNumber: 14,
				bracketType: "Damon Clear 2",
			},
		});
		assert.equal(secondRebracketRes.statusCode, 200);
		assert.equal(secondRebracketRes.headers["idempotency-replayed"], "true");
		const secondRebracketBody = JSON.parse(secondRebracketRes.body);
		assert.deepEqual(secondRebracketBody, firstRebracketBody);

		// 12g. deduct-materials performs idempotent replay
		const idemKeyDeduct = fixtureUuid(NAMESPACE, 26);
		const firstDeductRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/deduct-materials`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKeyDeduct,
			},
			payload: {
				action: "bonding",
				quantity: 2,
			},
		});
		assert.equal(firstDeductRes.statusCode, 200);
		const firstDeductBody = JSON.parse(firstDeductRes.body);
		assert.equal(firstDeductBody.success, true);

		const secondDeductRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/deduct-materials`,
			headers: {
				...ORG_HEADERS,
				"idempotency-key": idemKeyDeduct,
			},
			payload: {
				action: "bonding",
				quantity: 2,
			},
		});
		assert.equal(secondDeductRes.statusCode, 200);
		assert.equal(secondDeductRes.headers["idempotency-replayed"], "true");
		const secondDeductBody = JSON.parse(secondDeductRes.body);
		assert.deepEqual(secondDeductBody, firstDeductBody);
	});

	it("13. DEF-ORTHO-API-02: Sealed Zod schemas with .strict() reject extra unknown properties (Mandate 8bq)", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		// 13a. issueAlignerSetSchema .strict()
		const alignerRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
			headers: postHeaders(),
			payload: {
				alignerCount: 2,
				wearDaysPerAligner: 14,
				unknownHackerField: "malicious_payload",
			},
		});
		assert.equal(alignerRes.statusCode, 400);

		// 13b. ligatureActivateSchema .strict()
		const ligatureRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/ligatures-activate`,
			headers: postHeaders(),
			payload: {
				powerChain: true,
				rogueProperty: 123,
			},
		});
		assert.equal(ligatureRes.statusCode, 400);

		// 13c. stageAdvanceSchema .strict()
		const stageRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/stages/advance`,
			headers: postHeaders(),
			payload: {
				nextStage: 3,
				unrecognizedPayload: true,
			},
		});
		assert.equal(stageRes.statusCode, 400);

		// 13d. rebracketSchema .strict()
		const rebracketRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/rebracket`,
			headers: postHeaders(),
			payload: {
				toothNumber: 15,
				unexpectedField: "boom",
			},
		});
		assert.equal(rebracketRes.statusCode, 400);

		// 13e. deductOrthoMaterialsSchema .strict()
		const deductRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/deduct-materials`,
			headers: postHeaders(),
			payload: {
				action: "wire_change",
				quantity: 1,
				extraUnsafeParam: "denied",
			},
		});
		assert.equal(deductRes.statusCode, 400);
	});

	it("14. Clinical RBAC & UUID validation: marketer is blocked with 403 and non-UUID patientId returns 400", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const marketerGet = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PATIENT_ID}/progress`,
			headers: MARKETER_HEADERS,
		});
		assert.equal(marketerGet.statusCode, 403);
		assert.equal(JSON.parse(marketerGet.body).error, "PermissionDenied");

		const marketerPost = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
			headers: postHeaders(MARKETER_HEADERS),
			payload: { material: "NiTi", section: ".014", arch: "upper" },
		});
		assert.equal(marketerPost.statusCode, 403);

		const badUuidRes = await app.inject({
			method: "GET",
			url: "/api/orthodontics/not-a-uuid/progress",
			headers: ORG_HEADERS,
		});
		assert.equal(badUuidRes.statusCode, 400);
	});

	it("15. Spoofed x-organization-id cannot bypass 401/404 or FORCE RLS across patients, visits, and imaging_studies", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		for (const req of [
			{ method: "GET" as const, url: `/api/orthodontics/${PATIENT_ID}/progress` },
			{ method: "GET" as const, url: `/api/orthodontics/${PATIENT_ID}/ceph-analysis` },
			{
				method: "POST" as const,
				url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
				payload: { alignerCount: 2, wearDaysPerAligner: 14 },
			},
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: { ...spoofHeaders, "idempotency-key": generateUuidV7() },
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(unauth.statusCode, 401, `${req.method} ${req.url}: ${unauth.body}`);
		}

		const spoofGet = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PATIENT_ID}/progress`,
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(spoofGet.statusCode, 404, spoofGet.body);

		const spoofCeph = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PATIENT_ID}/ceph-analysis`,
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(spoofCeph.statusCode, 404, spoofCeph.body);

		const spoofPost = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
			headers: postHeaders({ ...OTHER_ORG_HEADERS, ...spoofHeaders }),
			payload: { alignerCount: 2, wearDaysPerAligner: 14 },
		});
		assert.equal(spoofPost.statusCode, 404, spoofPost.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: ["patients", "visits", "imaging_studies"],
			},
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: imagingStudies.id }).from(imagingStudies).where(eq(imagingStudies.organizationId, ORG_ID))).length,
					0,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["patients", "visits", "imaging_studies"],
			},
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.organizationId, ORG_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.organizationId, OTHER_ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: imagingStudies.id }).from(imagingStudies).where(eq(imagingStudies.organizationId, OTHER_ORG_ID))).length,
					0,
				);
			},
		);
	});
});
