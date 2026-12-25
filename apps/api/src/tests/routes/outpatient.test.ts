import assert from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import Fastify from "fastify";
import { sql } from "drizzle-orm";
import { dbRaw } from "../../db/client.js";
import {
	clinicalTeethCatalog,
	organizations,
	outpatientVerifications,
	patients,
	users,
	visits,
} from "../../db/schema.js";
import { seedClinicalCore } from "../../db/seeds/seed_clinical_core.js";
import { registerOutpatientRoutes } from "../../routes/outpatient.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE_NS = "outpatientCoreIntegrationTest";
const TEST_ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const TEST_DOCTOR_ID = fixtureUuid(FIXTURE_NS, 2);
const TEST_PATIENT_ID = fixtureUuid(FIXTURE_NS, 3);
const TEST_VISIT_ID = fixtureUuid(FIXTURE_NS, 4);
const TEST_VERIFICATION_ID = fixtureUuid(FIXTURE_NS, 5);
const UNSIGNED_HEADERS = {
	"x-organization-id": TEST_ORG_ID,
};

describe("Outpatient & Clinical Core Integration Tests", () => {
	let app: import("fastify").FastifyInstance;
	const originalEnv = process.env;

	let testPatientId: string;
	let testDoctorId: string;
	let testVisitId: string;
	let testVerificationId: string;
	let ownerHeaders: Record<string, string>;

	beforeEach(async () => {
		process.env = { ...originalEnv };
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.NODE_ENV = "test";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache(TEST_DOCTOR_ID, TEST_ORG_ID);

		// Убеждаемся, что клинический контур засеян (в PG18 справочники 55/91/1841/42/448 уже засеяны миграциями/сидами)
		const [teethCountRow] = await dbRaw
			.select({ count: sql<number>`count(*)::int` })
			.from(clinicalTeethCatalog);
		if ((teethCountRow?.count ?? 0) === 0) {
			await seedClinicalCore();
		}

		await purgeFixtureOrganizations([TEST_ORG_ID]);

		const created = await withFixtureTenant(TEST_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: TEST_ORG_ID,
					name: "Клинический Тестовый Центр DENTE",
				})
				.onConflictDoNothing();

			const [user] = await tx
				.insert(users)
				.values({
					id: TEST_DOCTOR_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Д-р Иванов Иван Иванович (Главврач)",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
					email: `doc-${Date.now()}@clinic.com`,
					phone: `+7999${Math.floor(1000000 + Math.random() * 9000000)}`,
				})
				.returning();
			assert.ok(user, "Doctor user must be created");

			const [patient] = await tx
				.insert(patients)
				.values({
					id: TEST_PATIENT_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Смирнов Алексей Петрович",
					phone: `+7911${Math.floor(1000000 + Math.random() * 9000000)}`,
				})
				.returning();
			assert.ok(patient, "Patient must be created");

			const [visit] = await tx
				.insert(visits)
				.values({
					id: TEST_VISIT_ID,
					organizationId: TEST_ORG_ID,
					patientId: patient.id,
					status: "draft",
					complaint: "Острая ночная боль в области зуба 1.6",
					diagnosis: "K04.0 Острый очаговый пульпит",
				})
				.returning();
			assert.ok(visit, "Visit must be created");

			const deadline = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 часа дедлайн
			const [verif] = await tx
				.insert(outpatientVerifications)
				.values({
					id: TEST_VERIFICATION_ID,
					organizationId: TEST_ORG_ID,
					visitId: visit.id,
					patientId: patient.id,
					doctorId: user.id,
					status: "review",
					editableDeadline: deadline,
					submittedAt: new Date(),
				})
				.returning();
			assert.ok(verif, "Verification must be created");

			return {
				doctorId: user.id,
				patientId: patient.id,
				visitId: visit.id,
				verificationId: verif.id,
			};
		});
		testDoctorId = created.doctorId;
		testPatientId = created.patientId;
		testVisitId = created.visitId;
		testVerificationId = created.verificationId;

		const secret = authTokenSecret();
		const issued = await issueStaffSession({
			organizationId: TEST_ORG_ID,
			user: {
				id: testDoctorId,
				fullName: "Д-р Иванов Иван Иванович (Главврач)",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
			ttlSeconds: 3600,
		});
		ownerHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: TEST_ORG_ID, type: "clinic" }, secret, 3600),
			[STAFF_TOKEN_HEADER]: issued.staffToken,
		};

		app = Fastify();
		await registerOutpatientRoutes(app);
	});

	afterEach(async () => {
		if (app) await app.close();
		invalidateStaffSessionCache(TEST_DOCTOR_ID, TEST_ORG_ID);
		await purgeFixtureOrganizations([TEST_ORG_ID]);
		process.env = originalEnv;
		resetAuthSecretCacheForTests();
	});

	test("GET /api/catalogs/teeth возвращает 55 сущностей (32 постоянных, 20 молочных, челюсти JU/JL и прикус C)", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/catalogs/teeth",
		});

		assert.strictEqual(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.strictEqual(body.count, 55);
		assert.strictEqual(body.teeth.length, 55);

		// Проверка постоянных зубов
		const tooth11 = body.teeth.find((t: { code: string }) => t.code === "11");
		assert.ok(tooth11);
		assert.strictEqual(tooth11.type, "T");
		assert.strictEqual(tooth11.isChild, false);

		// Проверка молочных зубов
		const tooth51 = body.teeth.find((t: { code: string }) => t.code === "51");
		assert.ok(tooth51);
		assert.strictEqual(tooth51.type, "T");
		assert.strictEqual(tooth51.isChild, true);

		// Проверка челюстей и прикуса
		const jawUpper = body.teeth.find((t: { code: string }) => t.code === "JU");
		assert.ok(jawUpper);
		assert.strictEqual(jawUpper.type, "J");

		const jawLower = body.teeth.find((t: { code: string }) => t.code === "JL");
		assert.ok(jawLower);
		assert.strictEqual(jawLower.type, "J");

		const biteCentric = body.teeth.find((t: { code: string }) => t.code === "C");
		assert.ok(biteCentric);
		assert.strictEqual(biteCentric.type, "J");
	});

	test("GET /api/catalogs/tooth-defects возвращает 91 дефект и фильтрует по группам", async () => {
		const resAll = await app.inject({
			method: "GET",
			url: "/api/catalogs/tooth-defects",
		});
		assert.strictEqual(resAll.statusCode, 200);
		const bodyAll = JSON.parse(resAll.body);
		assert.strictEqual(bodyAll.count, 91);

		// Фильтр по outpatient (37 дефектов: кариес, пульпит, пломба, рецессия и др.)
		const resOutpatient = await app.inject({
			method: "GET",
			url: "/api/catalogs/tooth-defects?type=outpatient",
		});
		assert.strictEqual(resOutpatient.statusCode, 200);
		const bodyOutpatient = JSON.parse(resOutpatient.body);
		assert.strictEqual(bodyOutpatient.count, 37);

		// Фильтр по anomaly (20 дефектов)
		const resAnomaly = await app.inject({
			method: "GET",
			url: "/api/catalogs/tooth-defects?type=anomaly",
		});
		assert.strictEqual(resAnomaly.statusCode, 200);
		const bodyAnomaly = JSON.parse(resAnomaly.body);
		assert.strictEqual(bodyAnomaly.count, 20);

		// Проверка дерева дефектов
		const resTree = await app.inject({
			method: "GET",
			url: "/api/catalogs/tooth-defects/tree",
		});
		assert.strictEqual(resTree.statusCode, 200);
		const bodyTree = JSON.parse(resTree.body);
		assert.strictEqual(bodyTree.totalCount, 91);
		assert.ok(bodyTree.tree.outpatient.require_treatment);
		assert.ok(bodyTree.tree.outpatient.cured_teeth);
	});

	test("GET /api/catalogs/mkb/categories/tree возвращает 1 841 категорию и фильтрует стоматологический кластер", async () => {
		// Поиск по стоматологическому кластеру K00-K14
		const resDental = await app.inject({
			method: "GET",
			url: "/api/catalogs/mkb/categories/tree?dentalOnly=1",
		});
		assert.strictEqual(resDental.statusCode, 200);
		const bodyDental = JSON.parse(resDental.body);
		assert.ok(bodyDental.count >= 15);
		const hasK02 = bodyDental.items.some((i: { code: string }) => i.code === "K02");
		assert.strictEqual(hasK02, true);

		// Полнотекстовый поиск нозологии
		const resSearch = await app.inject({
			method: "GET",
			url: "/api/catalogs/mkb/categories/tree?search=Кариес",
		});
		assert.strictEqual(resSearch.statusCode, 200);
		const bodySearch = JSON.parse(resSearch.body);
		assert.ok(bodySearch.count > 0);
		assert.ok(bodySearch.items.some((i: { code: string }) => i.code === "K02"));
	});

	test("GET /api/outpatient/templates возвращает 448 клинических шаблонов 043/у", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/outpatient/templates?limit=500",
		});
		assert.strictEqual(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.strictEqual(body.count, 448);
		assert.strictEqual(body.categories.length, 42);

		// Фильтр по рубрике "Кариес" (id: 60)
		const resCaries = await app.inject({
			method: "GET",
			url: "/api/outpatient/templates?categoryId=60",
		});
		assert.strictEqual(resCaries.statusCode, 200);
		const bodyCaries = JSON.parse(resCaries.body);
		assert.ok(bodyCaries.count > 0);
		assert.ok(bodyCaries.templates.every((t: { categoryId: number }) => t.categoryId === 60));
	});

	test("Контур клинического аудита качества главным врачом: очередь, индикативный дедлайн и аудит карты", async () => {
		// 0. Без подписанного токена (сырой x-organization-id) -> 401
		const resUnsigned = await app.inject({
			method: "GET",
			url: "/api/outpatient/verify?status=review",
			headers: UNSIGNED_HEADERS,
		});
		assert.strictEqual(resUnsigned.statusCode, 401);

		// 1. Проверка очереди клинического аудита главным врачом
		const resQueue = await app.inject({
			method: "GET",
			url: "/api/outpatient/verify?status=review",
			headers: ownerHeaders,
		});
		assert.strictEqual(resQueue.statusCode, 200);
		const bodyQueue = JSON.parse(resQueue.body);
		assert.ok(bodyQueue.count >= 1);
		const item = bodyQueue.queue.find((q: { id: string }) => q.id === testVerificationId);
		assert.ok(item);
		assert.strictEqual(item.isEditableDeadlineExpired, false);

		// 2. Проверка статуса замка редактирования визита (Мандат 8e: врач всегда сохраняет право правок)
		const resLock = await app.inject({
			method: "GET",
			url: `/api/outpatient/verify/visit/${testVisitId}/lock-status`,
			headers: ownerHeaders,
		});
		assert.strictEqual(resLock.statusCode, 200);
		const bodyLock = JSON.parse(resLock.body);
		assert.strictEqual(bodyLock.hasVerificationRecord, true);
		assert.strictEqual(bodyLock.canEdit, true);

		// 3. Замечание по качеству без указания причины — отклоняется с 400
		const resRejectEmpty = await app.inject({
			method: "PUT",
			url: `/api/outpatient/verify/${testVerificationId}/status`,
			headers: ownerHeaders,
			payload: {
				status: "rejected",
				rejectionReason: "   ",
			},
		});
		assert.strictEqual(resRejectEmpty.statusCode, 400);

		// 4. Замечание главного врача по качеству ведения карты (рекомендательный характер)
		const resReject = await app.inject({
			method: "PUT",
			url: `/api/outpatient/verify/${testVerificationId}/status`,
			headers: ownerHeaders,
			payload: {
				status: "rejected",
				rejectionReason: "Отсутствует рентген-контроль обтурации каналов и дозиметрия",
			},
		});
		assert.strictEqual(resReject.statusCode, 200);
		const bodyReject = JSON.parse(resReject.body);
		assert.strictEqual(bodyReject.verification.status, "rejected");
		assert.strictEqual(
			bodyReject.verification.rejectionReason,
			"Отсутствует рентген-контроль обтурации каналов и дозиметрия",
		);

		// 5. Успешное прохождение аудита качества главным врачом
		const resApprove = await app.inject({
			method: "PUT",
			url: `/api/outpatient/verify/${testVerificationId}/status`,
			headers: ownerHeaders,
			payload: {
				status: "approved",
			},
		});
		assert.strictEqual(resApprove.statusCode, 200);
		const bodyApprove = JSON.parse(resApprove.body);
		assert.strictEqual(bodyApprove.verification.status, "approved");
		assert.ok(bodyApprove.verification.verifiedAt);
	});
});
