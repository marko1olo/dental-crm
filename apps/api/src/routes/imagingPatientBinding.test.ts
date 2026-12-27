import assert from "node:assert";
import type { TestContext } from "node:test";
import { test } from "node:test";
import Fastify from "fastify";
import {
	cleanDicomName,
	compareFioTokens,
	evaluateBirthDateScore,
	levenshteinDistance,
	matchPatientForDicom,
	matchSingleWord,
	normalizeBirthDate,
	stringSimilarity,
	tokenizeName,
	transliterateEnToRu,
	transliterateRuToEn,
	calculateMatchScore,
} from "./imaging/patientFioBindingEngine.js";
import { evaluatePatientMatchCandidates } from "./imaging/fioBinding/bindingOrchestrator.js";
import { registerStudiesRoutes } from "./imaging/studiesRoutes.js";
import { requireDicomWebSettingsAccess } from "./imaging/imagingHelpers.js";
import { signToken } from "../utils/cryptoHelper.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { invalidateRoleMatrixCache } from "../security/permissionsModules/permissionGuards.js";
import { db, dbRaw } from "../db/client.js";
import * as schema from "../db/schema.js";

process.env.NODE_ENV = "test";
process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
delete process.env.DENTE_CLINICAL_ADMIN_SECRET;

const ORG_ID = "4a3420d1-6ffb-4459-bd8f-7f7087f5e191";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const PATIENT_ID = "55555555-5555-5555-5555-555555555555";
const STUDY_ID = "99999999-9999-9999-9999-999999999999";

function createAuthHeader(role = "doctor", sessionId = SESSION_ID): Record<string, string> {
	const token = signToken(
		{
			userId: USER_ID,
			organizationId: ORG_ID,
			role,
			sessionId,
		},
		authTokenSecret(),
	);
	return {
		[STAFF_TOKEN_HEADER]: token,
		authorization: `Bearer ${token}`,
	};
}

interface MockSelectChain {
	from: (src: unknown) => MockSelectChain;
	leftJoin: () => MockSelectChain;
	innerJoin: () => MockSelectChain;
	where: () => MockSelectChain;
	orderBy: () => MockSelectChain;
	limit: () => MockSelectChain;
	offset: () => MockSelectChain;
	then: <TResult1 = unknown[], TResult2 = never>(
		onfulfilled?: ((value: unknown[]) => TResult1 | PromiseLike<TResult1>) | null,
		onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
	) => Promise<TResult1 | TResult2>;
}

interface MockWriteChain {
	set: () => MockWriteChain;
	values: () => MockWriteChain;
	where: () => MockWriteChain;
	returning: () => MockWriteChain;
	onConflictDoNothing: () => MockWriteChain;
	then: <TResult1 = unknown[], TResult2 = never>(
		onfulfilled?: ((value: unknown[]) => TResult1 | PromiseLike<TResult1>) | null,
		onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
	) => Promise<TResult1 | TResult2>;
}

function createTableAwareSelect(
	resolveRows: (table: unknown) => unknown[],
	options?: {
		sessionId?: string | null;
		revokedAt?: Date | null;
		expiresAt?: Date;
		isActive?: boolean;
	},
): () => MockSelectChain {
	return () => {
		let currentTable: unknown = null;
		const chain: MockSelectChain = {
			from: (src: unknown) => {
				currentTable = src;
				return chain;
			},
			leftJoin: () => chain,
			innerJoin: () => chain,
			where: () => chain,
			orderBy: () => chain,
			limit: () => chain,
			offset: () => chain,
			then: (onfulfilled, onrejected) => {
				let rows: unknown[];
				if (currentTable === schema.users) {
					rows = [
						{
							currentSessionId: options?.sessionId === undefined ? SESSION_ID : options.sessionId,
							isActive: options?.isActive ?? true,
						},
					];
				} else if (currentTable === schema.staffSessions) {
					rows = [
						{
							revokedAt: options?.revokedAt ?? null,
							expiresAt: options?.expiresAt ?? new Date(Date.now() + 60_000),
						},
					];
				} else if (currentTable === schema.organizations) {
					rows = [
						{
							id: ORG_ID,
							name: "Тестовая клиника",
							workspaceFeatureFlags: {},
						},
					];
				} else {
					rows = resolveRows(currentTable);
				}
				return Promise.resolve(rows).then(onfulfilled, onrejected);
			},
		};
		return chain;
	};
}

function createWriteChain(resolveRows: () => unknown[]): () => MockWriteChain {
	return () => {
		const chain: MockWriteChain = {
			set: () => chain,
			values: () => chain,
			where: () => chain,
			returning: () => chain,
			onConflictDoNothing: () => chain,
			then: (onfulfilled, onrejected) =>
				Promise.resolve(resolveRows()).then(onfulfilled, onrejected),
		};
		return chain;
	};
}

function resetAuthCachesForTest(): void {
	invalidateStaffSessionCache();
	invalidateRoleMatrixCache(ORG_ID);
}

// ─── 1. ТЕСТЫ НОРМАЛИЗАЦИИ И ТРАНСЛИТЕРАЦИИ ФИО ────────────────────────────────

test("cleanDicomName: корректно очищает спецсимволы DICOM, префиксы и суффиксы", () => {
	assert.strictEqual(
		cleanDicomName("Zakharov^Ivan^Petrovich"),
		"Zakharov Ivan Petrovich",
	);
	assert.strictEqual(
		cleanDicomName("Dr. Amirova E.A. (CT)"),
		"Amirova E A",
	);
	assert.strictEqual(
		cleanDicomName("MR. Ivanov^Ivan"),
		"Ivanov Ivan",
	);
	assert.strictEqual(cleanDicomName(null), "");
	assert.strictEqual(cleanDicomName(""), "");
});

test("transliterateRuToEn & transliterateEnToRu: ГОСТ 7.79 / ICAO транслит", () => {
	const ru = "Захаров Иван";
	const en = transliterateRuToEn(ru);
	assert.strictEqual(en, "zakharov ivan");

	const enBack = transliterateEnToRu("Zakharov");
	assert.ok(enBack.includes("захаров"));

	assert.strictEqual(transliterateRuToEn("Амирова"), "amirova");
	assert.strictEqual(transliterateRuToEn("Щербаков"), "shcherbakov");
});

test("levenshteinDistance & stringSimilarity: метрика расстояния", () => {
	assert.strictEqual(levenshteinDistance("test", "test"), 0);
	assert.strictEqual(levenshteinDistance("test", "tent"), 1);
	assert.strictEqual(stringSimilarity("test", "test"), 1.0);
	assert.ok(stringSimilarity("zakharov", "zaharov") >= 0.85);
});

test("matchSingleWord: перекрестное сопоставление слов с транслитом", () => {
	// Точное совпадение с транслитом
	assert.ok(matchSingleWord("zakharov", "захаров") >= 0.95);
	assert.ok(matchSingleWord("amirova", "амирова") >= 0.95);
	assert.ok(matchSingleWord("ivan", "иван") >= 0.95);

	// Несовпадающие слова
	assert.ok(matchSingleWord("ivan", "петр") < 0.5);
});

test("compareFioTokens: независимость от порядка слов и учет инициалов", () => {
	// Порядок: Фамилия Имя vs Имя Фамилия
	const scoreReverse = compareFioTokens("Zakharov^Ivan", "Иван Захаров");
	assert.ok(scoreReverse >= 90, `Ожидался скор >= 90, получено: ${scoreReverse}`);

	// Совпадение с отчеством
	const scoreFull = compareFioTokens(
		"Zakharov^Ivan^Petrovich",
		"Захаров Иван Петрович",
	);
	assert.ok(scoreFull >= 95, `Ожидался скор >= 95, получено: ${scoreFull}`);

	// Фамилия и инициал
	const scoreInitials = compareFioTokens("Zakharov I.", "Захаров Иван");
	assert.ok(scoreInitials >= 85, `Ожидался скор >= 85, получено: ${scoreInitials}`);

	// Одиночная фамилия
	const scoreSurnameOnly = compareFioTokens("Amirova", "Амирова Елена Дмитриевна");
	assert.ok(
		scoreSurnameOnly >= 60 && scoreSurnameOnly <= 80,
		`Ожидался скор 60..80, получено: ${scoreSurnameOnly}`,
	);

	// Совершенно чужие люди
	const scoreDiff = compareFioTokens("Sidorov", "Захаров Иван");
	assert.ok(scoreDiff < 50, `Ожидался скор < 50, получено: ${scoreDiff}`);
});

// ─── 2. ТЕСТЫ ДАТЫ РОЖДЕНИЯ ────────────────────────────────────────────────────

test("normalizeBirthDate: распознает форматы YYYYMMDD, YYYY-MM-DD и DD.MM.YYYY", () => {
	const d1 = normalizeBirthDate("19850412");
	assert.strictEqual(d1.fullIso, "1985-04-12");
	assert.strictEqual(d1.year, 1985);

	const d2 = normalizeBirthDate("12.04.1985");
	assert.strictEqual(d2.fullIso, "1985-04-12");
	assert.strictEqual(d2.year, 1985);

	const d3 = normalizeBirthDate("1985-04-12");
	assert.strictEqual(d3.year, 1985);

	const dNull = normalizeBirthDate(null);
	assert.strictEqual(dNull.year, null);
});

test("evaluateBirthDateScore: начисляет бонус при совпадении и штрафует при конфликте", () => {
	// Точное совпадение
	const exact = evaluateBirthDateScore("19850412", "1985-04-12");
	assert.strictEqual(exact.bonus, 30);
	assert.strictEqual(exact.conflict, false);

	// Совпадение года
	const yearOnly = evaluateBirthDateScore("19850101", "1985-12-31");
	assert.strictEqual(yearOnly.bonus, 15);
	assert.strictEqual(yearOnly.conflict, false);

	// Конфликт (разные годы)
	const conflict = evaluateBirthDateScore("19850412", "1960-05-15");
	assert.strictEqual(conflict.bonus, -45);
	assert.strictEqual(conflict.conflict, true);
});

// ─── 3. ИТОГОВЫЙ СКОРИНГ ПРИВЯЗКИ ──────────────────────────────────────────────

test("calculateMatchScore: скоринг и статусы (auto_bound, pending_review, unassigned)", () => {
	// 1. auto_bound: точное имя + совпадение даты рождения
	const matchAuto = calculateMatchScore(
		{
			dicomPatientName: "Zakharov^Ivan",
			dicomBirthDate: "19850412",
		},
		{
			id: PATIENT_ID,
			fullName: "Захаров Иван",
			birthDate: "1985-04-12",
		},
	);
	assert.strictEqual(matchAuto.status, "auto_bound");
	assert.ok(matchAuto.confidence >= 92);

	// 2. pending_review: частичное совпадение (только фамилия Amirova)
	const matchReview = calculateMatchScore(
		{
			dicomPatientName: "Amirova",
		},
		{
			id: PATIENT_ID,
			fullName: "Амирова Елена Дмитриевна",
			birthDate: "1990-01-01",
		},
	);
	assert.strictEqual(matchReview.status, "pending_review");
	assert.ok(matchReview.confidence >= 60 && matchReview.confidence < 92);

	// 3. unassigned: конфликт года рождения блокирует автопривязку (-45 и cap <= 50)
	const matchConflict = calculateMatchScore(
		{
			dicomPatientName: "Zakharov^Ivan",
			dicomBirthDate: "19850412",
		},
		{
			id: PATIENT_ID,
			fullName: "Захаров Иван",
			birthDate: "1950-01-01", // Дедушка с тем же именем
		},
	);
	assert.strictEqual(matchConflict.status, "unassigned");
	assert.strictEqual(matchConflict.rawScore, 55);
	assert.ok(matchConflict.confidence <= 50);

	// 4. auto_bound: совпадение по UUID PatientID
	const matchPid = calculateMatchScore(
		{
			dicomPatientId: PATIENT_ID,
			dicomPatientName: "Random Name",
		},
		{
			id: PATIENT_ID,
			fullName: "Иванов Иван",
		},
	);
	assert.strictEqual(matchPid.status, "auto_bound");
	assert.strictEqual(matchPid.confidence, 100);
});

// ─── 4. РОУТ ТЕСТЫ FASTIFY ──────────────────────────────────────────────────────

const mockStudyDbRow = {
	id: STUDY_ID,
	organizationId: ORG_ID,
	patientId: PATIENT_ID,
	visitId: null,
	doctorId: null,
	kind: "cbct" as const,
	title: "Исследование КЛКТ",
	toothCode: null,
	region: null,
	capturedAt: new Date("2026-03-01T10:00:00.000Z"),
	sourceKind: "dicomweb" as const,
	sourceName: "STOW-RS",
	status: "available" as const,
	storagePath: "/data/imaging/test.dcm",
	fileSizeBytes: 102400,
	modality: "CT",
	seriesDescription: "Jaw 3D",
	studyDate: "2026-03-01",
	sliceCount: 200,
	dimensions: "512x512x200",
	voxelSpacing: "0.2x0.2x0.2",
	studyInstanceUid: "1.2.840.113619.2.55.1",
	seriesInstanceUid: "1.2.840.113619.2.55.1.1",
	bindingStatus: "auto_bound" as const,
	bindingConfidence: 95,
	dicomPatientName: "Zakharov Ivan",
	dicomPatientId: PATIENT_ID,
	dicomBirthDate: "1985-04-12",
	aiSummary: "Автопривязано к пациенту: Захаров Иван",
	createdAt: new Date("2026-03-01T10:00:00.000Z"),
	updatedAt: new Date("2026-03-01T10:00:00.000Z"),
};

test("GET /api/imaging/studies: фильтрация по modality, bindingStatus и поиск", async (t: TestContext) => {
	resetAuthCachesForTest();
	const app = Fastify();
	await registerStudiesRoutes(app);

	const selectFn = createTableAwareSelect(() => [
		{
			study: mockStudyDbRow,
			patientFullName: "Захаров Иван",
		},
	]);

	t.mock.method(db, "select", selectFn);
	t.mock.method(dbRaw, "transaction", async (cb: (tx: unknown) => unknown) =>
		cb({ select: selectFn, execute: () => Promise.resolve([]) }),
	);

	const res = await app.inject({
		method: "GET",
		url: "/api/imaging/studies?modality=CT&bindingStatus=auto_bound&search=Захаров",
		headers: createAuthHeader(),
	});

	assert.strictEqual(res.statusCode, 200);
	const data = res.json();
	assert.ok(Array.isArray(data));
	assert.strictEqual(data.length, 1);
	assert.strictEqual(data[0].id, STUDY_ID);
	assert.strictEqual(data[0].bindingStatus, "auto_bound");
	assert.strictEqual(data[0].modality, "CT");
	assert.strictEqual(data[0].patientFullName, "Захаров Иван");
});

test("GET /api/imaging/studies: отказ 401 для отозванной сессии и 403 для неклинической роли", async (t: TestContext) => {
	resetAuthCachesForTest();
	const app = Fastify();
	await registerStudiesRoutes(app);

	const revokedSelect = createTableAwareSelect(() => [], {
		revokedAt: new Date(Date.now() - 1_000),
	});
	t.mock.method(db, "select", revokedSelect);
	t.mock.method(dbRaw, "transaction", async (cb: (tx: unknown) => unknown) =>
		cb({ select: revokedSelect, execute: () => Promise.resolve([]) }),
	);

	const revokedRes = await app.inject({
		method: "GET",
		url: "/api/imaging/studies",
		headers: createAuthHeader(),
	});
	assert.strictEqual(revokedRes.statusCode, 401);
	assert.strictEqual(revokedRes.json().error, "invalid_session");

	resetAuthCachesForTest();
	const activeSelect = createTableAwareSelect(() => []);
	t.mock.method(db, "select", activeSelect);
	t.mock.method(dbRaw, "transaction", async (cb: (tx: unknown) => unknown) =>
		cb({ select: activeSelect, execute: () => Promise.resolve([]) }),
	);

	const forbiddenRes = await app.inject({
		method: "GET",
		url: "/api/imaging/studies",
		headers: createAuthHeader("marketer"),
	});
	assert.strictEqual(forbiddenRes.statusCode, 403);
	assert.strictEqual(forbiddenRes.json().error, "PermissionDenied");
});

test("POST /api/imaging/studies/:id/bind-patient: ручная привязка врачом", async (t: TestContext) => {
	resetAuthCachesForTest();
	const app = Fastify();
	await registerStudiesRoutes(app);

	const selectFn = createTableAwareSelect((src) => {
		if (src === schema.generatedDocuments) return [];
		if (src === schema.xrayScans) return [];
		return [
			{
				id: PATIENT_ID,
				fullName: "Захаров Иван",
			},
		];
	});

	const updateFn = createWriteChain(() => [
		{
			...mockStudyDbRow,
			patientId: PATIENT_ID,
			bindingStatus: "manual_bound",
			bindingConfidence: 100,
			aiSummary: "Вручную привязано врачом к пациенту: Захаров Иван",
		},
	]);

	const insertFn = createWriteChain(() => [{ id: STUDY_ID }]);

	t.mock.method(db, "select", selectFn);
	t.mock.method(db, "update", updateFn);
	const txMock = {
		select: selectFn,
		update: updateFn,
		insert: insertFn,
		execute: () => Promise.resolve([]),
	};
	t.mock.method(db, "transaction", async (cb: (tx: unknown) => unknown) => cb(txMock));
	t.mock.method(dbRaw, "transaction", async (cb: (tx: unknown) => unknown) => cb(txMock));

	const res = await app.inject({
		method: "POST",
		url: `/api/imaging/studies/${STUDY_ID}/bind-patient`,
		headers: createAuthHeader(),
		payload: {
			patientId: PATIENT_ID,
		},
	});

	assert.strictEqual(res.statusCode, 200);
	const data = res.json();
	assert.strictEqual(data.bindingStatus, "manual_bound");
	assert.strictEqual(data.bindingConfidence, 100);
	assert.strictEqual(data.patientId, PATIENT_ID);
	assert.strictEqual(data.patientFullName, "Захаров Иван");
});

test("POST /api/imaging/studies/:id/unbind-patient: отвязка исследования", async (t: TestContext) => {
	resetAuthCachesForTest();
	const app = Fastify();
	await registerStudiesRoutes(app);

	const selectFn = createTableAwareSelect(() => []);
	const unbindFn = createWriteChain(() => [
		{
			...mockStudyDbRow,
			patientId: null,
			bindingStatus: "unassigned",
			bindingConfidence: 0,
			aiSummary: "Исследование отвязано от пациента врачом",
		},
	]);

	t.mock.method(db, "select", selectFn);
	t.mock.method(db, "update", unbindFn);
	const unbindTxMock = {
		select: selectFn,
		update: unbindFn,
		delete: unbindFn,
		execute: () => Promise.resolve([]),
	};
	t.mock.method(db, "transaction", async (cb: (tx: unknown) => unknown) => cb(unbindTxMock));
	t.mock.method(dbRaw, "transaction", async (cb: (tx: unknown) => unknown) => cb(unbindTxMock));

	const res = await app.inject({
		method: "POST",
		url: `/api/imaging/studies/${STUDY_ID}/unbind-patient`,
		headers: createAuthHeader(),
	});

	assert.strictEqual(res.statusCode, 200);
	const data = res.json();
	assert.strictEqual(data.bindingStatus, "unassigned");
	assert.strictEqual(data.bindingConfidence, 0);
	assert.strictEqual(data.patientId, null);
	assert.strictEqual(data.patientFullName, null);
});

test("POST /api/imaging/studies/auto-bind-scan: пакетный запуск автопривязки", async (t: TestContext) => {
	resetAuthCachesForTest();
	const app = Fastify();
	await registerStudiesRoutes(app);

	const autoSelect = createTableAwareSelect((currentTable) => {
		if (currentTable === schema.imagingStudies) {
			return [
				{
					id: STUDY_ID,
					patientId: null,
					dicomPatientName: "Zakharov^Ivan",
					dicomPatientId: null,
					dicomBirthDate: "19850412",
					bindingStatus: "unassigned",
				},
			];
		}
		if (currentTable === schema.patients) {
			return [
				{
					id: PATIENT_ID,
					fullName: "Захаров Иван",
					birthDate: "1985-04-12",
					mergedIntoPatientId: null,
				},
			];
		}
		return [];
	});

	const autoUpdate = createWriteChain(() => []);
	const autoInsert = createWriteChain(() => [{ id: STUDY_ID }]);

	t.mock.method(db, "select", autoSelect);
	t.mock.method(db, "update", autoUpdate);
	t.mock.method(dbRaw, "transaction", async (cb: (tx: unknown) => unknown) =>
		cb({
			select: autoSelect,
			update: autoUpdate,
			insert: autoInsert,
			execute: () => Promise.resolve([]),
		}),
	);

	const res = await app.inject({
		method: "POST",
		url: "/api/imaging/studies/auto-bind-scan",
		headers: createAuthHeader(),
	});

	assert.strictEqual(res.statusCode, 200);
	const data = res.json();
	assert.strictEqual(data.scanned, 1);
	assert.strictEqual(data.autoBound, 1);
	assert.strictEqual(data.pendingReview, 0);
	assert.strictEqual(data.unassigned, 0);
	assert.strictEqual(data.results.length, 1);
	assert.strictEqual(data.results[0].studyId, STUDY_ID);
	assert.strictEqual(data.results[0].patientId, PATIENT_ID);
	assert.strictEqual(data.results[0].patientFullName, "Захаров Иван");
	assert.strictEqual(data.results[0].status, "auto_bound");
	assert.ok(data.results[0].confidence >= 92);
});

test("calculateMatchScore: жёсткая граница MANDATE §4 — 91% (pending_review) vs 92% (auto_bound) и cap 85% для неполного ФИО без ДР", () => {
	// 2 токена без ДР: фамилия 100% + имя 9/11 -> 91% (pending_review, fio_incomplete_without_dob)
	const score91 = calculateMatchScore(
		{ dicomPatientName: "Petrov^Konstantinq" },
		{ id: PATIENT_ID, fullName: "Petrov Konstantixw", birthDate: null },
	);
	// 2 токена без ДР при точном/высоком совпадении (H200): намеренно ограничено 85% (pending_review)
	const scoreIncompleteCap = calculateMatchScore(
		{ dicomPatientName: "Petrov^Viktor" },
		{ id: PATIENT_ID, fullName: "Petrov Viktar", birthDate: null },
	);
	// 3 токена без ДР: (1 + 1 + 10/13)/3 * 100 = 92.3 -> 92% (auto_bound)
	const score92 = calculateMatchScore(
		{ dicomPatientName: "Petrov^Ivan^Aleksandrovit" },
		{ id: PATIENT_ID, fullName: "Petrov Ivan Aleksanmrobip", birthDate: null },
	);
	assert.strictEqual(score91.confidence, 91, `Expected 91%, got ${score91.confidence}`);
	assert.strictEqual(score91.status, "pending_review");
	assert.strictEqual(score91.matchMethod, "fio_incomplete_without_dob");
	assert.strictEqual(
		scoreIncompleteCap.confidence,
		85,
		`Expected incomplete 2-token FIO without DOB capped at 85%, got ${scoreIncompleteCap.confidence}`,
	);
	assert.strictEqual(scoreIncompleteCap.status, "pending_review");
	assert.strictEqual(scoreIncompleteCap.matchMethod, "fio_incomplete_without_dob");
	assert.strictEqual(score92.confidence, 92, `Expected 92%, got ${score92.confidence}`);
	assert.strictEqual(score92.status, "auto_bound");
});

test("evaluatePatientMatchCandidates: коллизия и разруливание гомонимов при пороге >= 92%", () => {
	// 1. Два полных тёзки (2 токена без ДР, capped 85%) -> homonym_collision_pending_review
	const collision = evaluatePatientMatchCandidates(
		{ dicomPatientName: "Ivanov^Ivan", dicomBirthDate: null },
		[
			{ id: "11111111-1111-4111-8111-111111111111", fullName: "Иванов Иван", birthDate: null, mergedIntoPatientId: null },
			{ id: "22222222-2222-4222-8222-222222222222", fullName: "Иванов Иван", birthDate: null, mergedIntoPatientId: null },
		],
		"Ivanov Ivan",
	);
	assert.strictEqual(collision.status, "pending_review");
	assert.strictEqual(collision.confidence, 85);
	assert.strictEqual(collision.matchMethod, "homonym_collision_pending_review");

	// 2. Разруливание тёзок по точной дате рождения -> auto_bound
	const disambiguated = evaluatePatientMatchCandidates(
		{ dicomPatientName: "Ivanov^Ivan", dicomBirthDate: "19850412" },
		[
			{ id: "11111111-1111-4111-8111-111111111111", fullName: "Иванов Иван", birthDate: null, mergedIntoPatientId: null },
			{ id: "22222222-2222-4222-8222-222222222222", fullName: "Иванов Иван", birthDate: "1985-04-12", mergedIntoPatientId: null },
		],
		"Ivanov Ivan",
	);
	assert.strictEqual(disambiguated.status, "auto_bound");
	assert.strictEqual(disambiguated.patientId, "22222222-2222-4222-8222-222222222222");

	// 3. Полное 3-токенное ФИО с 91% не проходит порог автопривязки >= 92%
	const belowThreshold = evaluatePatientMatchCandidates(
		{ dicomPatientName: "Petrov^Ivan^Konstantino", dicomBirthDate: null },
		[
			{ id: "33333333-3333-4333-8333-333333333333", fullName: "Petrov Ivan Konmtanpimo", birthDate: null, mergedIntoPatientId: null },
		],
		"Petrov Ivan Konstantino",
	);
	assert.strictEqual(belowThreshold.confidence, 91);
	assert.strictEqual(belowThreshold.status, "pending_review");
	assert.strictEqual(belowThreshold.matchMethod, "fio_partial_match");
});

test("POST /api/imaging/studies/auto-bind-scan: не записывает patientId при коллизии тёзок и синхронизирует xray_scans при auto_bound", async (t: TestContext) => {
	resetAuthCachesForTest();
	const app = Fastify();
	await registerStudiesRoutes(app);

	const OTHER_PATIENT_ID = "66666666-6666-4666-8666-666666666666";
	const HOMONYM_STUDY_ID = "77777777-7777-4777-8777-777777777777";
	const XRAY_STUDY_ID = "88888888-8888-4888-8888-888888888888";

	const updatedStudySets: Array<Record<string, unknown>> = [];
	const insertedXraySets: Array<Record<string, unknown>> = [];

	const autoSelect = createTableAwareSelect((currentTable) => {
		if (currentTable === schema.imagingStudies) {
			return [
				{
					id: HOMONYM_STUDY_ID,
					kind: "cbct",
					title: "КТ тёзка",
					patientId: null,
					storagePath: null,
					toothCode: null,
					capturedAt: new Date("2026-03-01T10:00:00.000Z"),
					dicomPatientName: "Ivanov^Ivan",
					dicomPatientId: null,
					dicomBirthDate: null,
					bindingStatus: "unassigned",
				},
				{
					id: XRAY_STUDY_ID,
					kind: "periapical",
					title: "РВГ 16",
					patientId: null,
					storagePath: "uploads/pacs/test.dcm",
					toothCode: "16",
					capturedAt: new Date("2026-03-01T10:00:00.000Z"),
					dicomPatientName: "Zakharov^Ivan",
					dicomPatientId: null,
					dicomBirthDate: "19850412",
					bindingStatus: "unassigned",
				},
			];
		}
		if (currentTable === schema.patients) {
			return [
				{ id: PATIENT_ID, fullName: "Иванов Иван", birthDate: null, mergedIntoPatientId: null },
				{ id: OTHER_PATIENT_ID, fullName: "Иванов Иван", birthDate: null, mergedIntoPatientId: null },
				{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", fullName: "Захаров Иван", birthDate: "1985-04-12", mergedIntoPatientId: null },
			];
		}
		return [];
	});

	const autoUpdate = () => {
		const chain: MockWriteChain = {
			set: (vals?: Record<string, unknown>) => {
				if (vals) updatedStudySets.push(vals);
				return chain;
			},
			values: () => chain,
			where: () => chain,
			returning: () => chain,
			onConflictDoNothing: () => chain,
			then: (onfulfilled, onrejected) => Promise.resolve([]).then(onfulfilled, onrejected),
		};
		return chain;
	};

	const autoInsert = () => {
		const chain: MockWriteChain = {
			set: () => chain,
			values: (vals?: Record<string, unknown>) => {
				if (vals) insertedXraySets.push(vals);
				return chain;
			},
			where: () => chain,
			returning: () => chain,
			onConflictDoNothing: () => chain,
			then: (onfulfilled, onrejected) => Promise.resolve([]).then(onfulfilled, onrejected),
		};
		return chain;
	};

	t.mock.method(db, "select", autoSelect);
	t.mock.method(db, "update", autoUpdate);
	t.mock.method(dbRaw, "transaction", async (cb: (tx: unknown) => unknown) =>
		cb({
			select: autoSelect,
			update: autoUpdate,
			insert: autoInsert,
			execute: () => Promise.resolve([]),
		}),
	);

	const res = await app.inject({
		method: "POST",
		url: "/api/imaging/studies/auto-bind-scan",
		headers: createAuthHeader(),
	});

	assert.strictEqual(res.statusCode, 200);
	const data = res.json();
	assert.strictEqual(data.autoBound, 1);
	assert.strictEqual(data.pendingReview, 1);

	const homonymRes = data.results.find((r: { studyId: string }) => r.studyId === HOMONYM_STUDY_ID);
	assert.strictEqual(homonymRes.status, "pending_review");
	assert.strictEqual(homonymRes.matchMethod, "homonym_collision_pending_review");
	assert.strictEqual(homonymRes.patientId, null);

	const homonymUpdate = updatedStudySets.find((u) => u.bindingStatus === "pending_review");
	assert.ok(homonymUpdate);
	assert.strictEqual(homonymUpdate.patientId, null);

	const xrayInsert = insertedXraySets.find((v) => v.id === XRAY_STUDY_ID);
	assert.ok(xrayInsert, "auto_bound periapical study must sync to xray_scans");
	assert.strictEqual(xrayInsert.patientId, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
});

test("requireDicomWebSettingsAccess: отклоняет x-dente-admin-secret без staffToken в production и пропускает активный staffToken с RBAC", async (t: TestContext) => {
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;
	const prevEncryptionKey = process.env.CLINIC_ENCRYPTION_KEY;
	const adminSecret = "synthetic-dicomweb-settings-secret-0123456789";

	process.env.NODE_ENV = "production";
	process.env.AUTH_TOKEN_SECRET = "synthetic-auth-token-secret-for-imaging-helpers-0123456789";
	process.env.DENTE_SETTINGS_ADMIN_SECRET = adminSecret;
	process.env.CLINIC_ENCRYPTION_KEY = "synthetic-dicomweb-clinic-encryption-key-0123456789";
	resetAuthSecretCacheForTests();
	resetAuthCachesForTest();

	const activeSelect = createTableAwareSelect(() => []);
	t.mock.method(db, "select", activeSelect);
	t.mock.method(dbRaw, "transaction", async (cb: (tx: unknown) => unknown) =>
		cb({ select: activeSelect, execute: () => Promise.resolve([]) }),
	);

	const app = Fastify();
	app.post("/test-dicomweb-guard", async (request, reply) => {
		const ok = await requireDicomWebSettingsAccess(request, reply);
		if (!ok) return reply;
		return reply.code(200).send({ ok: true });
	});

	try {
		const secretOnlyRes = await app.inject({
			method: "POST",
			url: "/test-dicomweb-guard",
			headers: { "x-dente-admin-secret": adminSecret },
		});
		assert.strictEqual(secretOnlyRes.statusCode, 401);

		const clinicOnlyToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		const clinicOnlyRes = await app.inject({
			method: "POST",
			url: "/test-dicomweb-guard",
			headers: {
				"x-dente-clinic-token": clinicOnlyToken,
				"x-dente-admin-secret": adminSecret,
			},
		});
		assert.strictEqual(clinicOnlyRes.statusCode, 401);

		const doctorRes = await app.inject({
			method: "POST",
			url: "/test-dicomweb-guard",
			headers: createAuthHeader("doctor"),
		});
		assert.strictEqual(doctorRes.statusCode, 200);
		assert.deepStrictEqual(doctorRes.json(), { ok: true });

		resetAuthCachesForTest();
		const marketerRes = await app.inject({
			method: "POST",
			url: "/test-dicomweb-guard",
			headers: createAuthHeader("marketer"),
		});
		assert.strictEqual(marketerRes.statusCode, 403);
		assert.strictEqual(marketerRes.json().error, "PermissionDenied");
	} finally {
		await app.close();
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		if (prevEncryptionKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncryptionKey;
		resetAuthSecretCacheForTests();
		resetAuthCachesForTest();
	}
});
