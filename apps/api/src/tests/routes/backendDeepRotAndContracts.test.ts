import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { inspect } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	db,
	dbRaw,
	runWithStrictUnscopedDbTrap,
	UnscopedTenantDbAccessError,
} from "../../db/client.js";
import {
	onTenantTxCommit,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	idempotencyKeys,
	organizations,
	patientInvoices,
	patients,
	users,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerAppointmentsRoutes } from "../../routes/appointments/index.js";
import { registerInvoiceRoutes } from "../../routes/invoiceRoutes/index.js";
import { registerPatientCrudRoutes } from "../../routes/patients/crudRoutes.js";
import { formatDateIsoInTimeZone } from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

interface InquisitorDiagnosisMeta {
	readonly step: string;
	readonly contract: string;
	readonly risk: string;
	readonly fix: string;
	readonly location: string;
}

function formatDiagnosis(
	meta: InquisitorDiagnosisMeta,
	factDescription: string,
): string {
	return [
		`\n================================================================`,
		`[ШАГ]: ${meta.step}`,
		`[КОНТРАКТ]: ${meta.contract}`,
		`[РИСК ДЛЯ КЛИНИКИ]: ${meta.risk}`,
		`[ФАКТ]: ${factDescription}`,
		`[КАК ЧИНИТЬ]: ${meta.fix} (${meta.location})`,
		`================================================================`,
	].join("\n");
}

function assertInquisitorEqual<T>(
	actual: T,
	expected: T,
	meta: InquisitorDiagnosisMeta,
): void {
	assert.equal(
		actual,
		expected,
		formatDiagnosis(
			meta,
			`получено ${inspect(actual)}, ожидалось ${inspect(expected)}`,
		),
	);
}

function assertInquisitorCondition(
	condition: boolean,
	meta: InquisitorDiagnosisMeta,
	factDescription: string,
): asserts condition {
	assert.ok(condition, formatDiagnosis(meta, factDescription));
}

function readJsonRecord(raw: unknown): Record<string, unknown> {
	if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(raw)) {
			out[k] = v;
		}
		return out;
	}
	return {};
}

const NAMESPACE = "backendDeepRotAndContracts";
const ORG_A = fixtureUuid(NAMESPACE, 1);
const ORG_B = fixtureUuid(NAMESPACE, 2);
const CLINIC_A = fixtureUuid(NAMESPACE, 11);
const CLINIC_B = fixtureUuid(NAMESPACE, 12);
const CHAIR_A = fixtureUuid(NAMESPACE, 21);
const CHAIR_B = fixtureUuid(NAMESPACE, 22);
const DOCTOR_A = fixtureUuid(NAMESPACE, 31);
const DOCTOR_B = fixtureUuid(NAMESPACE, 32);
const PATIENT_A1 = fixtureUuid(NAMESPACE, 41);
const PATIENT_A2 = fixtureUuid(NAMESPACE, 42);
const PATIENT_B1 = fixtureUuid(NAMESPACE, 43);
const ROLLBACK_PATIENT_ID = fixtureUuid(NAMESPACE, 44);
const APPT_VLAD_NIGHT_DEC01 = fixtureUuid(NAMESPACE, 51);
const APPT_VLAD_MIDNIGHT_DEC02 = fixtureUuid(NAMESPACE, 52);
const NON_EXISTENT_UUID = fixtureUuid(NAMESPACE, 999);

const SESSION_A = randomUUID();
const SESSION_B = randomUUID();
const TEST_SECRET = "deep-rot-contracts-pg18-inquisitor-secret-".padEnd(52, "z");

const strictProbeBodySchema = z
	.object({
		fullName: z.string().trim().min(1).max(120),
		priceKopecks: z.number().int().nonnegative(),
	})
	.strict();

describe(
	"Backend Deep Rot & Contracts Inquisition (Live PG18 + Fastify HTTP, Zero Mocks)",
	{ concurrency: 1 },
	() => {
		const originalEnv = { ...process.env };
		let app: FastifyInstance;
		let clinicTokenA = "";
		let doctorTokenA = "";
		let clinicTokenB = "";
		let doctorTokenB = "";

		let shouldSimulateTxCrash = false;
		let postCommitHookExecutionCount = 0;
		let needsRlsRoleSwitch = false;

		before(async () => {
			process.env.NODE_ENV = "test";
			process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
			process.env.DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS = "0";
			process.env.DENTE_CLINICAL_ADMIN_SECRET = "deep-rot-clinical-admin-secret";
			delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
			resetAuthSecretCacheForTests();
			clearInMemoryIdempotencyCache();

			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_A,
						name: "Клиника Альфа-Дент (Владивосток)",
						clinicMode: "small_clinic",
					})
					.onConflictDoNothing();
				await tx
					.insert(clinics)
					.values({
						id: CLINIC_A,
						organizationId: ORG_A,
						name: "Филиал Владивосток Центр",
						timezone: "Asia/Vladivostok",
					})
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Д-р Альфа Терапевт",
						role: "doctor",
						passwordHash: "synthetic-hash-a",
						currentSessionId: SESSION_A,
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(chairs)
					.values({
						id: CHAIR_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						name: "Кресло А1",
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values([
						{
							id: PATIENT_A1,
							organizationId: ORG_A,
							fullName: "Пациент Альфа Первый",
							phone: "+79991110001",
						},
						{
							id: PATIENT_A2,
							organizationId: ORG_A,
							fullName: "Пациент Альфа Второй",
							phone: "+79991110002",
						},
					])
					.onConflictDoNothing();
				await tx
					.insert(appointments)
					.values([
						{
							id: APPT_VLAD_NIGHT_DEC01,
							organizationId: ORG_A,
							patientId: PATIENT_A1,
							doctorUserId: DOCTOR_A,
							chairId: CHAIR_A,
							status: "planned",
							// 2026-12-01 23:30 Asia/Vladivostok (+10) == 2026-12-01T13:30:00Z
							startsAt: new Date("2026-12-01T13:30:00.000Z"),
							endsAt: new Date("2026-12-01T14:00:00.000Z"),
							reason: "Ночной приём Владивосток 01.12",
						},
						{
							id: APPT_VLAD_MIDNIGHT_DEC02,
							organizationId: ORG_A,
							patientId: PATIENT_A2,
							doctorUserId: DOCTOR_A,
							chairId: CHAIR_A,
							status: "planned",
							// 2026-12-02 00:30 Asia/Vladivostok (+10) == 2026-12-01T14:30:00Z (ещё 01.12 по UTC!)
							startsAt: new Date("2026-12-01T14:30:00.000Z"),
							endsAt: new Date("2026-12-01T15:00:00.000Z"),
							reason: "Полуночный приём Владивосток 02.12",
						},
					])
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_B,
						name: "Клиника Бета-Дент (Москва)",
						clinicMode: "small_clinic",
					})
					.onConflictDoNothing();
				await tx
					.insert(clinics)
					.values({
						id: CLINIC_B,
						organizationId: ORG_B,
						name: "Филиал Бета Москва",
						timezone: "Europe/Moscow",
					})
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: DOCTOR_B,
						organizationId: ORG_B,
						fullName: "Д-р Бета Хирург",
						role: "doctor",
						passwordHash: "synthetic-hash-b",
						currentSessionId: SESSION_B,
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(chairs)
					.values({
						id: CHAIR_B,
						organizationId: ORG_B,
						clinicId: CLINIC_B,
						name: "Кресло Б1",
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_B1,
						organizationId: ORG_B,
						fullName: "Секретный Пациент Бета",
						phone: "+79992220001",
						notes: "Секретные ПДн клиники Бета",
					})
					.onConflictDoNothing();
			});

			clinicTokenA = signToken({ organizationId: ORG_A }, TEST_SECRET);
			doctorTokenA = signToken(
				{
					organizationId: ORG_A,
					userId: DOCTOR_A,
					role: "doctor",
					sessionId: SESSION_A,
				},
				TEST_SECRET,
			);
			clinicTokenB = signToken({ organizationId: ORG_B }, TEST_SECRET);
			doctorTokenB = signToken(
				{
					organizationId: ORG_B,
					userId: DOCTOR_B,
					role: "doctor",
					sessionId: SESSION_B,
				},
				TEST_SECRET,
			);

			app = await createIdempotentTenantTestApp();
			registerPatientCrudRoutes(app);
			await registerInvoiceRoutes(app);
			await registerAppointmentsRoutes(app);

			// Живой маршрут через каноническую фабрику defineTenantMutation для проверки
			// единой транзакции идемпотентности (acquireIdempotencyLockInTx -> execute -> finalizeIdempotencyInTx)
			// и отмены onTenantTxCommit при ROLLBACK.
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/test-deep-rot/idempotent-tx-probe",
				permission: "clinical.write",
				bodySchema: strictProbeBodySchema,
				handler: async ({ tx, organizationId, body }) => {
					await tx.insert(patients).values({
						id: ROLLBACK_PATIENT_ID,
						organizationId,
						fullName: body.fullName,
						phone: "+79993334455",
					});

					onTenantTxCommit(() => {
						postCommitHookExecutionCount += 1;
					});

					if (shouldSimulateTxCrash) {
						throw new Error("SIMULATED_MID_TX_CRASH");
					}

					return {
						ok: true,
						patientId: ROLLBACK_PATIENT_ID,
						priceKopecks: BigInt(body.priceKopecks),
					};
				},
			});

			// Живой маршрут через defineTenantQuery для проверки сериализации BigInt *Kopecks в JSON
			defineTenantQuery(app, {
				method: "GET",
				path: "/api/test-deep-rot/bigint-kopecks",
				permission: "clinical.read",
				handler: async ({ organizationId }) => {
					const bigAmount = BigInt("125000050"); // 1 250 000.50 ₽ (125 000 050 копеек)
					return {
						ok: true,
						organizationId,
						totalAmountKopecks: bigAmount,
					};
				},
			});

			await app.ready();
		});

		after(async () => {
			clearInMemoryIdempotencyCache();
			await app?.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
			process.env = originalEnv;
			resetAuthSecretCacheForTests();
		});

		test("1. FORCE RLS + Strict DB Trap + BOLA + Header-Spoofing: тотальный отказ чтения и мутации чужой клиники", async () => {
			// Шаг 1А: прямой запрос через Proxy `db` под `runWithStrictUnscopedDbTrap` обязан бросать UnscopedTenantDbAccessError
			let caughtTrapError: unknown = null;
			try {
				await runWithStrictUnscopedDbTrap(async () => {
					return db.select({ id: patients.id }).from(patients).limit(1);
				});
			} catch (err: unknown) {
				caughtTrapError = err;
			}
			assertInquisitorCondition(
				caughtTrapError instanceof UnscopedTenantDbAccessError,
				{
					step: "1А. Вызов db.select() вне withTenantReadCtx под runWithStrictUnscopedDbTrap",
					contract: "Proxy `db` обязан немедленно выбрасывать UnscopedTenantDbAccessError (UNSCOPED_TENANT_DB_ACCESS)",
					risk: "Без fail-fast ловушки любой пропущенный контекст под FORCE RLS молча возвращает `[]` вместо падения — врач видит пустую картотеку при живых пациентах.",
					fix: "Восстановите проверку `strictUnscopedDbTrapStorage` в `handleUnscopedDbAccess` и оберните вызов в `withTenantReadCtx` / `withTenantWriteCtx`.",
					location: "apps/api/src/db/client.ts:189-231",
				},
				`ожидался UnscopedTenantDbAccessError, получено: ${inspect(caughtTrapError)}`,
			);

			// Positive control: ORG_B sees PATIENT_B1 under tx-local FORCE RLS role
			const ownPatientRows = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_B, selectTables: ["patients"] },
				async (tx) => {
					const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
						sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
					);
					assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
					return tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_B1));
				},
			);
			assertInquisitorEqual(ownPatientRows.length, 1, {
				step: "1Б0. Контрольная выборка PATIENT_B1 из своей Клиники Б под tx-local NOSUPERUSER NOBYPASSRLS ролью",
				contract: "Политика FORCE RLS должна отдавать собственные записи арендатора",
				risk: "Если выборка пуста, негативные проверки ниже превратятся в тавтологию.",
				fix: "Проверьте фикстуру PATIENT_B1 и SET LOCAL app.current_tenant.",
				location: "apps/api/src/tests/routes/backendDeepRotAndContracts.test.ts",
			});

			// Шаг 1Б: прямой запрос к PG18 под tx-local NOSUPERUSER NOBYPASSRLS ролью
			// БЕЗ `app.current_tenant`: политика FORCE RLS обязана вернуть 0 строк
			const rawRowsWithoutTenant = await withTxLocalRlsTesterRole(
				{ tenantId: "", selectTables: ["patients"] },
				async (tx) => tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_B1)),
			);
			assertInquisitorEqual(rawRowsWithoutTenant.length, 0, {
				step: "1Б. Прямой SELECT в PG18 (под ролью NOSUPERUSER NOBYPASSRLS) без SET LOCAL app.current_tenant",
				contract: "Политика FORCE ROW LEVEL SECURITY в PG18 обязана возвращать 0 строк без активного тенант-контекста",
				risk: "Утечка персональных и медицинских данных (152-ФЗ) при любом обращении к БД вне транзакционного контекста.",
				fix: "Проверьте включение ENABLE / FORCE ROW LEVEL SECURITY и fail-closed политики на таблице `patients` в PG18.",
				location: "apps/api/src/db/rls.ts:30-38",
			});

			// Шаг 1В: запрос внутри tx-local ORG_A под NOSUPERUSER NOBYPASSRLS по UUID чужого пациента PATIENT_B1 обязан вернуть []
			const crossTenantReadRows = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_A, selectTables: ["patients"] },
				async (tx) => tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_B1)),
			);
			assertInquisitorEqual(crossTenantReadRows.length, 0, {
				step: "1В. Чтение PATIENT_B1 из Клиники Б внутри withTenantReadCtx(ORG_A) под FORCE RLS",
				contract: "Изоляция арендатора на уровне ядра БД должна скрывать все записи чужого organization_id",
				risk: "Межклиническая утечка диагнозов и телефонов пациентов между клиниками SaaS/LAN.",
				fix: "Проверьте `set_config('app.current_tenant', organizationId, true)` в `withTenantReadCtx` и RLS политику `patients`.",
				location: "apps/api/src/db/rls.ts:346-363",
			});

			// Шаг 1Г: попытка UPDATE чужого пациента PATIENT_B1 из контекста ORG_A под NOSUPERUSER NOBYPASSRLS обязана вернуть 0 строк
			const crossTenantUpdatedRows = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_A, selectTables: ["patients"], updateTables: ["patients"] },
				async (tx) =>
					tx
						.update(patients)
						.set({ fullName: "ПЕРЕЗАПИСАНО ЧУЖОЙ КЛИНИКОЙ" })
						.where(eq(patients.id, PATIENT_B1))
						.returning({ id: patients.id }),
			);
			assertInquisitorEqual(crossTenantUpdatedRows.length, 0, {
				step: "1Г. Попытка UPDATE PATIENT_B1 внутри withTenantWriteCtx(ORG_A)",
				contract: "WITH CHECK / USING политики RLS обязаны заблокировать изменение чужих строк",
				risk: "Порча или подмена медицинской карты пациента чужой клиники.",
				fix: "Добавьте `eq(patients.organizationId, orgId)` и проверьте RLS политику UPDATE на `patients`.",
				location: "apps/api/src/db/rls.ts:400-417",
			});

			// Шаг 1Д: HTTP BOLA + Header-Spoofing: токен ORG_A + заголовок `x-organization-id: ORG_B`
			const spoofedGetPatient = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_B1}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					[ORGANIZATION_HEADER]: ORG_B,
				},
			});
			assertInquisitorEqual(spoofedGetPatient.statusCode, 404, {
				step: "1Д. HTTP GET /api/patients/:PATIENT_B1 с токеном ORG_A и поддельным заголовком x-organization-id=ORG_B",
				contract: "Роут обязан брать organizationId строго из подписанного токена ORG_A, игнорировать спуфинг заголовка x-organization-id и отвечать 404 PatientNotFound",
				risk: "Критическая BOLA-уязвимость: злоумышленник подсовывает UUID чужой клиники в HTTP-заголовок и скачивает всю картотеку чужой стоматологии.",
				fix: "Удалите чтение сырого `x-organization-id` и используйте только подписанный `principal.organizationId`.",
				location: "apps/api/src/routes/patients/crudRoutes.ts:168-190",
			});

			// Шаг 1Е: HTTP анонимный запрос только с заголовком `x-organization-id: ORG_B` без токена обязан получить 401
			const bareHeaderOnly = await app.inject({
				method: "GET",
				url: "/api/patients",
				headers: {
					[ORGANIZATION_HEADER]: ORG_B,
				},
			});
			assertInquisitorEqual(bareHeaderOnly.statusCode, 401, {
				step: "1Е. HTTP GET /api/patients только с сырым заголовком x-organization-id=ORG_B без токенов",
				contract: "Анонимный запрос с подставленным заголовком x-organization-id обязан жёстко отклоняться кодом 401",
				risk: "Открытый дамп базы пациентов без авторизации при включении или баге заголовочного фолбэка.",
				fix: "Отключите `allowUnverifiedHeaderRead` / чтение неподписанного `x-organization-id` в `requireClinicOrganizationId` и `identity.ts`.",
				location: "apps/api/src/routes/patients/helpers.ts:requireClinicOrganizationId",
			});

			// Шаг 1Ж: HTTP попытка выставить счёт (POST /api/invoices) на чужого PATIENT_B1 с токенами ORG_A + спуф-заголовком ORG_B
			const crossTenantInvoice = await app.inject({
				method: "POST",
				url: "/api/invoices",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					[ORGANIZATION_HEADER]: ORG_B,
					"idempotency-key": randomUUID(),
				},
				payload: {
					patientId: PATIENT_B1,
					items: [{ title: "Чужая услуга", priceKopecks: 500000, quantity: 1 }],
				},
			});
			assertInquisitorEqual(crossTenantInvoice.statusCode, 404, {
				step: "1Ж. HTTP POST /api/invoices на чужого пациента PATIENT_B1 от имени ORG_A с x-organization-id=ORG_B",
				contract: "Биллинг обязан отклонять создание счёта для пациента другой организации (404 PatientNotFound) без мутации БД",
				risk: "Привязка счёта/оплаты и фискального чека к пациенту другой клиники, утечка ФИО и срыв налоговой отчётности.",
				fix: "Проверяйте `patients.organizationId = orgId` внутри `withTenantWriteCtx` в `handleCreateInvoice`.",
				location: "apps/api/src/routes/invoiceRoutes/handlers/createInvoiceHandler.ts:163-176",
			});

			// Шаг 1З: контрольная проверка в PG18 под ORG_B, что PATIENT_B1 остался полностью нетронутым
			const intactBeta = await withTenantReadCtx(ORG_B, (tx) =>
				tx
					.select({ fullName: patients.fullName })
					.from(patients)
					.where(eq(patients.id, PATIENT_B1)),
			);
			assertInquisitorEqual(intactBeta[0]?.fullName, "Секретный Пациент Бета", {
				step: "1З. Контрольный срез PATIENT_B1 в PG18 после всех BOLA-атак",
				contract: "Ни одна cross-tenant атака не должна изменить имя или данные пациента Клиники Б",
				risk: "Скрытая мутация данных чужого арендатора несмотря на отказ HTTP-ответа.",
				fix: "Убедитесь, что `withTenantWriteCtx` и SQL `WHERE organization_id = ...` изолируют каждую мутацию.",
				location: "apps/api/src/routes/patients/crudRoutes.ts:381-510",
			});
		});

		test("2. Атомарность TX + Idempotency-Key Rollback: откат сбоя чистит idempotency_keys, не пускает onTenantTxCommit и разрешает повтор", async () => {
			const sharedIdemKey = randomUUID();
			const stableBody = {
				fullName: "Откатный Пациент Идемпотентности",
				priceKopecks: 250000,
			};

			// Шаг 2А: имитируем сбой ПОСЛЕ вставки пациента и регистрации onTenantTxCommit, но ДО COMMIT
			shouldSimulateTxCrash = true;
			postCommitHookExecutionCount = 0;

			const failedRes = await app.inject({
				method: "POST",
				url: "/api/test-deep-rot/idempotent-tx-probe",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": sharedIdemKey,
				},
				payload: stableBody,
			});

			assertInquisitorEqual(failedRes.statusCode, 500, {
				step: "2А. Первый вызов POST /api/test-deep-rot/idempotent-tx-probe с симуляцией сбоя внутри TX",
				contract: "При необработанном исключении внутри executeIdempotentMutationTx HTTP-запрос обязан завершиться ошибкой 500, а не ложным 200 OK",
				risk: "Если поймать ошибку снаружи TX и вернуть 200 OK, врач поверит, что запись сохранена, тогда как PG18 выполнил ROLLBACK.",
				fix: "Не перехватывайте провалы транзакции с возвратом 200 OK; используйте `withSavepoint` только для опциональных шагов внутри TX.",
				location: "apps/api/src/security/unifiedAuthPerimeter.ts:586-592",
			});

			// Шаг 2Б: проверяем, что post-commit хук onTenantTxCommit НЕ сработал при откате
			assertInquisitorEqual(postCommitHookExecutionCount, 0, {
				step: "2Б. Проверка счётчика onTenantTxCommit сразу после ROLLBACK транзакции",
				contract: "Зарегистрированный внутри TX колбэк `onTenantTxCommit` НЕ имеет права выполняться, если транзакция откатилась",
				risk: "Если WS-уведомление/SMS/ККТ-чек улетит до COMMIT, пациенты и касса получат призрачное событие при пустой БД.",
				fix: "Храните пост-коммит хуки в `postCommitStorage` и вызывайте `flushPostCommitHooks` строго ПОСЛЕ завершения `dbRaw.transaction()`.",
				location: "apps/api/src/db/rls.ts:399-419",
			});

			// Шаг 2В: проверяем в живой PG18, что ни строка в patients, ни строка в idempotency_keys НЕ залипли после ROLLBACK
			const [patientsAfterRollback, idemRowsAfterRollback] = await withTenantReadCtx(
				ORG_A,
				async (tx) => {
					const pRows = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, ORG_A),
								eq(patients.id, ROLLBACK_PATIENT_ID),
							),
						);
					const iRows = await tx
						.select({
							id: idempotencyKeys.id,
							status: idempotencyKeys.status,
						})
						.from(idempotencyKeys)
						.where(
							and(
								eq(idempotencyKeys.clinicId, ORG_A),
								eq(idempotencyKeys.key, sharedIdemKey),
							),
						);
					return [pRows, iRows] as const;
				},
			);

			assertInquisitorEqual(patientsAfterRollback.length, 0, {
				step: "2В-1. Проверка таблицы `patients` в PG18 после сбоя внутри TX",
				contract: "Откат единой транзакции обязан полностью удалить промежуточные бизнес-вставки",
				risk: "Частичная запись (сиротский счёт без оплаты или приём без слота) разрушает целостность БД клиники.",
				fix: "Передавайте один и тот же `tx` во все SQL-запросы внутри `executeIdempotentMutationTx`.",
				location: "apps/api/src/security/unifiedAuthPerimeter.ts:520-592",
			});

			assertInquisitorEqual(idemRowsAfterRollback.length, 0, {
				step: "2В-2. Проверка таблицы `idempotency_keys` в PG18 после сбоя внутри TX",
				contract: "В single-TX архитектуре `acquireIdempotencyLockInTx` выполняется в той же TX, что и бизнес-логика, поэтому при ROLLBACK запись в `idempotency_keys` откатывается и НЕ залипает в `in_flight`",
				risk: "Залипшая строка `in_flight` блокирует повторную попытку врача на 60 секунд (`409 Conflict`), а через 60 секунд перезахватывается с риском double-spend!",
				fix: "Выполняйте `acquireIdempotencyLockInTx` и `finalizeIdempotencyInTx` строго на том же `tx` внутри `withTenantWriteCtx`.",
				location: "apps/api/src/plugins/idempotencyModules/idempotencyStorageEngine.ts:146-270",
			});

			// Шаг 2Г: повтор того же самого запроса с ТЕМ ЖЕ `Idempotency-Key` и ТЕМ ЖЕ payload после восстановления сбоя обязан пройти с 200 OK
			shouldSimulateTxCrash = false;
			const retrySuccessRes = await app.inject({
				method: "POST",
				url: "/api/test-deep-rot/idempotent-tx-probe",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": sharedIdemKey,
				},
				payload: stableBody,
			});

			assertInquisitorEqual(retrySuccessRes.statusCode, 200, {
				step: "2Г. Повторный запрос с ТЕМ ЖЕ Idempotency-Key и payload после устранения сбоя",
				contract: "Повтор после откаченного сбоя обязан успешно выполниться с кодом 200 (а не падать в 409 InFlight от залипшего замка)",
				risk: "Невозможность повторно провести платёж или сохранить протокол после кратковременного обрыва сети/БД.",
				fix: "Очищайте in-memory кэш в `catch` (`deleteInMemoryIdempotencyRecord`) и держите lock в одной PG TX.",
				location: "apps/api/src/security/unifiedAuthPerimeter.ts:586-592",
			});

			assertInquisitorEqual(postCommitHookExecutionCount, 1, {
				step: "2Д. Проверка выполнения onTenantTxCommit строго 1 раз после успешного COMMIT",
				contract: "После успешного коммита пост-коммит хук обязан выполниться ровно 1 раз",
				risk: "Потеря realtime-обновления экрана расписания/кассы или дублирование уведомлений.",
				fix: "Проверьте `flushPostCommitHooks(postCommitHooks)` в `withTenantWriteCtx`.",
				location: "apps/api/src/db/rls.ts:410-419",
			});

			// Шаг 2Е: 3-й запрос с тем же ключом и тем же payload обязан отдать сохранённый replay БЕЗ повторного выполнения обработчика и БЕЗ повторного вызова onTenantTxCommit
			const replayRes = await app.inject({
				method: "POST",
				url: "/api/test-deep-rot/idempotent-tx-probe",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": sharedIdemKey,
				},
				payload: stableBody,
			});
			assertInquisitorEqual(replayRes.statusCode, 200, {
				step: "2Е. Идемпотентный повтор (3-й запрос с тем же Idempotency-Key)",
				contract: "Завершённый ключ обязан отдавать сохранённый 200-ответ из кэша/PG18 без повторной вставки и без ошибки дубля ПК",
				risk: "Двойное списание денег или дубликат пациента при двойном клике/нестабильном Wi-Fi в клинике.",
				fix: "Проверьте `finalizeIdempotencyInTx` (status='completed') и `handleCachedRecord`/`sendReplay`.",
				location: "apps/api/src/security/unifiedAuthPerimeter.ts:600-626",
			});
			assertInquisitorEqual(postCommitHookExecutionCount, 1, {
				step: "2Ж. Неизменность счётчика onTenantTxCommit при идемпотентном replay",
				contract: "При replay обработчик мутации и `onTenantTxCommit` НЕ должны запускаться повторно",
				risk: "Повторная отправка SMS/чеков ККТ при сетевом ретрае клиента.",
				fix: "Возвращайте replay до вызова `execute(tx)` в `acquireIdempotencyLockInTx` / кэше.",
				location: "apps/api/src/security/unifiedAuthPerimeter.ts:476-488,522-537",
			});

			// Шаг 2З: конфликт того же `Idempotency-Key` с ДРУГИМ payload обязан бить 409/422, а не молча отдавать старый ответ
			const collisionRes = await app.inject({
				method: "POST",
				url: "/api/test-deep-rot/idempotent-tx-probe",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": sharedIdemKey,
				},
				payload: {
					fullName: "Другой Пациент На Тот Же Ключ",
					priceKopecks: 999999,
				},
			});
			assertInquisitorCondition(
				collisionRes.statusCode === 409 || collisionRes.statusCode === 422,
				{
					step: "2З. Повтор Idempotency-Key с изменённым телом запроса (payload collision)",
					contract: "Повторное использование Idempotency-Key с другим payload обязано отклоняться 409/422, а не подменять результат",
					risk: "Потеря нового платежа/документа из-за случайного переиспользования старого ключа на клиенте.",
					fix: "Сравнивайте `computePayloadHash` в `acquireIdempotencyLockInTx` и `handleCachedRecord`.",
					location: "apps/api/src/plugins/idempotencyModules/idempotencyStorageEngine.ts:198-200",
				},
				`ожидался 409/422, получено status=${collisionRes.statusCode}`,
			);
		});

		test("3. Запечатанные .strict() контракты & *Kopecks защита: отбой инъекционных полей и float-копеек с проверкой 0 мутаций в БД", async () => {
			const countInvoicesAndPatients = async () =>
				withTenantReadCtx(ORG_A, async (tx) => {
					const invRows = await tx
						.select({ id: patientInvoices.id })
						.from(patientInvoices)
						.where(eq(patientInvoices.organizationId, ORG_A));
					const patRows = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(eq(patients.organizationId, ORG_A));
					return { invoices: invRows.length, patients: patRows.length };
				});

			const baselineCounts = await countInvoicesAndPatients();

			// Шаг 3А: Инъекция лишних полей `organizationId` и `isAdmin` в POST /api/patients
			const patientInjectedRes = await app.inject({
				method: "POST",
				url: "/api/patients",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": randomUUID(),
				},
				payload: {
					fullName: "Инъекционный Пациент",
					phone: "+79994445566",
					organizationId: ORG_B,
					isAdmin: true,
				},
			});
			assertInquisitorEqual(patientInjectedRes.statusCode, 400, {
				step: "3А. POST /api/patients с лишними инъекционными полями { organizationId, isAdmin }",
				contract: "createPatientSchema (.strict()) обязана жёстко отклонять неизвестные поля статусом 400",
				risk: "Тихое отбрасывание неизвестных полей скрывает рассинхрон фронта/бэка и открывает вектор массового присвоения (mass assignment).",
				fix: "Добавьте `.strict()` на `createPatientSchema` и все схемы тела мутаций.",
				location: "packages/shared/src/patients/patientSchemas.ts:309-326",
			});

			// Шаг 3Б: Инъекция лишних полей в POST /api/invoices
			const invoiceInjectedRes = await app.inject({
				method: "POST",
				url: "/api/invoices",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": randomUUID(),
				},
				payload: {
					patientId: PATIENT_A1,
					organizationId: ORG_B,
					isAdmin: true,
					items: [{ title: "Пломба", priceKopecks: 150000, quantity: 1 }],
				},
			});
			assertInquisitorEqual(invoiceInjectedRes.statusCode, 400, {
				step: "3Б. POST /api/invoices с лишними полями { organizationId, isAdmin }",
				contract: "createInvoiceSchema (.strict()) обязана возвращать 400 ValidationError",
				risk: "Принятие лишних полей в биллинге может перезаписать владельца счёта или статус оплаты.",
				fix: "Опечатайте `createInvoiceSchema` и вложенную `createInvoiceItemSchema` модификатором `.strict()`.",
				location: "apps/api/src/routes/invoiceRoutes/types.ts:113-144",
			});

			// Шаг 3В: Передача дробных float-копеек `priceKopecks: 12.34` в POST /api/invoices
			const floatKopecksInvoiceRes = await app.inject({
				method: "POST",
				url: "/api/invoices",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": randomUUID(),
				},
				payload: {
					patientId: PATIENT_A1,
					items: [{ title: "Осмотр", priceKopecks: 12.34, quantity: 1 }],
				},
			});
			assertInquisitorEqual(floatKopecksInvoiceRes.statusCode, 400, {
				step: "3В. POST /api/invoices с дробными копейками priceKopecks: 12.34 (float вместо int)",
				contract: "Контракт `*Kopecks` обязан требовать `z.number().int().nonnegative()` и отвергать дробные копейки с кодом 400",
				risk: "Попадание float в копейки ломает BIGINT колонки PG18 (`22P02 invalid input syntax for type bigint`) и расчёт чеков 54-ФЗ.",
				fix: "Используйте `z.number().int().nonnegative()` для всех `*Kopecks` полей в Zod-схемах.",
				location: "apps/api/src/routes/invoiceRoutes/types.ts:122,136",
			});

			// Шаг 3Г: Проверка defineTenantMutation `.strict()` + float `priceKopecks: 99.5`
			const floatProbeRes = await app.inject({
				method: "POST",
				url: "/api/test-deep-rot/idempotent-tx-probe",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": randomUUID(),
				},
				payload: {
					fullName: "Дробный Пациент",
					priceKopecks: 99.5,
				},
			});
			assertInquisitorEqual(floatProbeRes.statusCode, 400, {
				step: "3Г. defineTenantMutation POST с дробным priceKopecks: 99.5",
				contract: "Фабрика defineTenantMutation обязана валидировать bodySchema до открытия транзакции PG и отклонять float с 400",
				risk: "Открытие лишней write-транзакции PG18 на HDD на невалидном запросе и запись битых сумм.",
				fix: "Передавайте `.strict()` `bodySchema` с `.int()` прямо в `defineTenantMutation`.",
				location: "apps/api/src/core/routeFactories.ts:409-416",
			});

			// Шаг 3Д: Подтверждение в PG18, что ни одного счёта или пациента не было создано ни по одному из 4 битых запросов
			const afterCounts = await countInvoicesAndPatients();
			assertInquisitorEqual(afterCounts.invoices, baselineCounts.invoices, {
				step: "3Д-1. Проверка отсутствия мутаций в `patient_invoices` после 4 отбитых 400-запросов",
				contract: "Проваленная Zod-валидация обязана оставлять таблицу счетов полностью нетронутой",
				risk: "Частичная запись счёта до проверки входной схемы.",
				fix: "Выполняйте `safeParse` строго ДО открытия `withTenantWriteCtx`.",
				location: "apps/api/src/routes/invoiceRoutes/handlers/createInvoiceHandler.ts:51-62",
			});
			assertInquisitorEqual(afterCounts.patients, baselineCounts.patients, {
				step: "3Д-2. Проверка отсутствия мутаций в `patients` после 4 отбитых 400-запросов",
				contract: "Проваленная Zod-валидация обязана оставлять таблицу пациентов полностью нетронутой",
				risk: "Создание фантомных карт пациентов из битых запросов.",
				fix: "Выполняйте `parsePatientPayload` строго ДО открытия `withTenantWriteCtx`.",
				location: "apps/api/src/routes/patients/crudRoutes.ts:288-294",
			});
		});

		test("4. Анти-.limit(1) автоподбор + BigInt JSON сериализация + clinicTimezone (Asia/Vladivostok +10) полночь", async () => {
			// Шаг 4А: Запрет тихого `.limit(1)` при запросе несуществующего UUID пациента при наличии PATIENT_A1 и PATIENT_A2 в клинике
			const missingPatientRes = await app.inject({
				method: "GET",
				url: `/api/patients/${NON_EXISTENT_UUID}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
				},
			});
			assertInquisitorEqual(missingPatientRes.statusCode, 404, {
				step: "4А. GET /api/patients/:NON_EXISTENT_UUID при наличии живых пациентов в ORG_A",
				contract: "При несуществующем ID роут обязан вернуть 404 PatientNotFound, а не подменять ответ первым пациентом через .limit(1)",
				risk: "Врач открывает карту отсутствующего пациента и по ошибке видит/лечит чужую карту первого пациента клиники.",
				fix: "Ищите строго по `eq(patients.id, patientId)` без фолбэков `.limit(1)`.",
				location: "apps/api/src/routes/patients/crudRoutes.ts:185-190",
			});

			// Шаг 4Б: Запрос расписания по несуществующему `patientId` обязан вернуть пустой массив `[]`, а не все записи клиники
			const missingApptPatientRes = await app.inject({
				method: "GET",
				url: `/api/appointments?patientId=${NON_EXISTENT_UUID}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
				},
			});
			assertInquisitorEqual(missingApptPatientRes.statusCode, 200, {
				step: "4Б-1. GET /api/appointments?patientId=:NON_EXISTENT_UUID",
				contract: "Фильтр по несуществующему пациенту обязан возвращать 200 OK с пустым списком",
				risk: "Падение расписания в 500 или утечка всех приёмов клиники.",
				fix: "Применяйте условие `eq(appointments.patientId, patientId)` в `handleGetAppointments`.",
				location: "apps/api/src/routes/appointments/appointmentsQueryRoutes.ts:100-108",
			});
			const apptListJson = readJsonRecord(missingApptPatientRes.json());
			const returnedAppts = Array.isArray(apptListJson.appointments)
				? apptListJson.appointments
				: [];
			assertInquisitorEqual(returnedAppts.length, 0, {
				step: "4Б-2. Проверка длины массива `appointments` для несуществующего patientId",
				contract: "Массив записей для несуществующего patientId обязан быть строго пуст (`[]`)",
				risk: "Показ чужих записей расписания при отвалившемся фильтре или автоподборе `.limit(1)`.",
				fix: "Уберите любые `.limit(1)` фолбэки и проверяйте `and(...conditions)`.",
				location: "apps/api/src/routes/appointments/appointmentsQueryRoutes.ts:181-183",
			});

			// Шаг 4В: Проверка сериализации `BigInt` `*Kopecks` через реальный Fastify `inject`
			const bigIntRes = await app.inject({
				method: "GET",
				url: "/api/test-deep-rot/bigint-kopecks",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
				},
			});
			assertInquisitorEqual(bigIntRes.statusCode, 200, {
				step: "4В-1. GET /api/test-deep-rot/bigint-kopecks возвращает native BigInt(125000050)",
				contract: "Fastify + db/client.ts обязаны корректно сериализовать BigInt в JSON без `TypeError: Do not know how to serialize a BigInt`",
				risk: "Падение финансовых и зарплатных эндпоинтов в 500 при чтении BIGINT колонок PG18 (`mode: 'bigint'`).",
				fix: "Обеспечьте сериализацию BigInt (или используйте `mode: 'number'` / явное приведение до `reply.send()`).",
				location: "apps/api/src/db/client.ts:28-32",
			});
			const bigIntJson = readJsonRecord(bigIntRes.json());
			assertInquisitorEqual(bigIntJson.totalAmountKopecks, 125000050, {
				step: "4В-2. Проверка точного значения `totalAmountKopecks` после JSON.parse",
				contract: "Сумма в копейках 125_000_050 (1 250 000.50 ₽) обязана передаться без округления и потери копеек",
				risk: "Потеря копеек или деление / 100 в биллинге клиники.",
				fix: "Передавайте целочисленные `*Kopecks` без ручного float-преобразования.",
				location: "apps/api/src/db/client.ts:28-32",
			});

			// Шаг 4Г: Проверка `clinicTimezone = "Asia/Vladivostok"` (+10) на полуночной границе 01.12 / 02.12 через реальный GET /api/appointments?date=...
			// Напоминаем:
			//   APPT_VLAD_NIGHT_DEC01    = 2026-12-01T13:30:00Z = 2026-12-01 23:30 +10 (01 декабря!)
			//   APPT_VLAD_MIDNIGHT_DEC02 = 2026-12-01T14:30:00Z = 2026-12-02 00:30 +10 (02 декабря, хотя в UTC ещё 01 декабря!)
			const dec02Res = await app.inject({
				method: "GET",
				url: "/api/appointments?date=2026-12-02",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
				},
			});
			assertInquisitorEqual(dec02Res.statusCode, 200, {
				step: "4Г-1. HTTP GET /api/appointments?date=2026-12-02 для клиники в Asia/Vladivostok (+10)",
				contract: "Роут расписания обязан резолвить границы суток строго в `clinics.timezone` из PG18",
				risk: "Срыв расписания региональных клиник РФ (+04..+12): приём в 00:30..09:59 местного времени исчезает из дня по UTC.",
				fix: "Используйте `clinicTimeZone(orgId, tx)` и `resolveScheduleDateBounds(cleanDate, clinicZone)`.",
				location: "apps/api/src/routes/appointments/appointmentsQueryRoutes.ts:131-137",
			});

			const dec02Body = readJsonRecord(dec02Res.json());
			const dec02Items = Array.isArray(dec02Body.appointments)
				? dec02Body.appointments
				: [];
			const dec02Ids = dec02Items.map((item) => readJsonRecord(item).id);

			assertInquisitorCondition(
				dec02Ids.includes(APPT_VLAD_MIDNIGHT_DEC02),
				{
					step: "4Г-2. Наличие приёма `2026-12-01T14:30:00Z` (00:30 +10) в выборке за 2026-12-02",
					contract: "Приём 00:30 по Владивостоку обязан попадать в дату `2026-12-02`, несмотря на то что в UTC это ещё `2026-12-01`",
					risk: "Потеря утренних и полуночных записей клиники в Сибири и на Дальнем Востоке из-за UTC-сдвига.",
					fix: "Не используйте `toISOString().slice(0, 10)` или UTC-границы; считайте `dayStart`/`dayEnd` через `instantOfLocalTime('Asia/Vladivostok', ...)`.",
					location: "apps/api/src/routes/appointments/appointmentsQueryRoutes.ts:23-55",
				},
				`приём 00:30 +10 (${APPT_VLAD_MIDNIGHT_DEC02}) отсутствует в ответе за 2026-12-02. Найдено: ${inspect(dec02Ids)}`,
			);

			assertInquisitorCondition(
				!dec02Ids.includes(APPT_VLAD_NIGHT_DEC01),
				{
					step: "4Г-3. Исключение приёма `2026-12-01T13:30:00Z` (23:30 +10) из выборки за 2026-12-02",
					contract: "Приём 23:30 01.12 по Владивостоку НЕ должен утекать в 02.12",
					risk: "Перехлёст расписания смежных дней и неверный подсчёт выручки смены.",
					fix: "Проверьте верхнюю и нижнюю границы `dayStart`/`dayEnd` в `resolveScheduleDateBounds`.",
					location: "apps/api/src/routes/appointments/appointmentsQueryRoutes.ts:34-48",
				},
				`вчерашний приём 23:30 +10 (${APPT_VLAD_NIGHT_DEC01}) ошибочно попал в 2026-12-02!`,
			);

			const dec01Res = await app.inject({
				method: "GET",
				url: "/api/appointments?date=2026-12-01",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
				},
			});
			assertInquisitorEqual(dec01Res.statusCode, 200, {
				step: "4Г-4. HTTP GET /api/appointments?date=2026-12-01 для Asia/Vladivostok (+10)",
				contract: "Выборка за 2026-12-01 обязана вернуть только приём 23:30 +10",
				risk: "Дублирование приёма в двух соседних днях или потеря приёма.",
				fix: "Проверьте `resolveScheduleDateBounds`.",
				location: "apps/api/src/routes/appointments/appointmentsQueryRoutes.ts:131-137",
			});
			const dec01Body = readJsonRecord(dec01Res.json());
			const dec01Ids = (
				Array.isArray(dec01Body.appointments) ? dec01Body.appointments : []
			).map((item) => readJsonRecord(item).id);
			assertInquisitorCondition(
				dec01Ids.includes(APPT_VLAD_NIGHT_DEC01) &&
					!dec01Ids.includes(APPT_VLAD_MIDNIGHT_DEC02),
				{
					step: "4Г-5. Проверка точного состава выборки за 2026-12-01 (23:30 включён, 00:30 исключён)",
					contract: "Полуночная граница 00:00 по `Asia/Vladivostok` делит сутки без смещения",
					risk: "Приём на границе суток попадает не в ту кассовую смену / не в тот лист врача.",
					fix: "Проверьте `formatDateIsoInTimeZone` и `resolveScheduleDateBounds`.",
					location: "apps/api/src/routes/payrollModules/payrollTypesAndQueries.ts:513-519",
				},
				`ожидалось [${APPT_VLAD_NIGHT_DEC01}] без ${APPT_VLAD_MIDNIGHT_DEC02}, получено ${inspect(dec01Ids)}`,
			);

			const vladDayKey = formatDateIsoInTimeZone(
				new Date("2026-12-01T14:30:00.000Z"),
				"Asia/Vladivostok",
			);
			assertInquisitorEqual(vladDayKey, "2026-12-02", {
				step: "4Г-6. Прямая проверка formatDateIsoInTimeZone(2026-12-01T14:30:00Z, 'Asia/Vladivostok')",
				contract: "Ключ даты в часовом поясе Владивостока (+10) обязан быть '2026-12-02', а не UTC '2026-12-01'",
				risk: "Неверная дата на Z-отчётах, в дневниках приёма и ведомостях ЗП.",
				fix: "Замените `.toISOString().slice(0, 10)` на `formatDateIsoInTimeZone(date, clinicTimeZone)`.",
				location: "apps/api/src/routes/payrollModules/payrollTypesAndQueries.ts:513-519",
			});

			// Шаг 4Д: Кросс-проверка Клиники Б (Europe/Moscow +03) — убедиться, что клиника Б не видит записи Владивостока
			const clinicBRes = await app.inject({
				method: "GET",
				url: "/api/appointments?date=2026-12-02",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenB,
					[STAFF_TOKEN_HEADER]: doctorTokenB,
				},
			});
			assertInquisitorEqual(clinicBRes.statusCode, 200, {
				step: "4Д-1. GET /api/appointments?date=2026-12-02 от имени Клиники Б",
				contract: "Запрос Клиники Б должен отрабатывать 200 OK с пустым расписанием",
				risk: "Ошибка изоляции в расписании.",
				fix: "Проверьте `requireScheduleReadContext`.",
				location: "apps/api/src/routes/appointments/appointmentsQueryRoutes.ts:83-86",
			});
			const clinicBBody = readJsonRecord(clinicBRes.json());
			const clinicBItems = Array.isArray(clinicBBody.appointments)
				? clinicBBody.appointments
				: [];
			assertInquisitorEqual(clinicBItems.length, 0, {
				step: "4Д-2. Клиника Б не видит ни одной записи Клиники А",
				contract: "Мультитенантное расписание изолировано по `organizationId` и `FORCE RLS`",
				risk: "Утечка расписания врачей и ФИО пациентов одной клиники в другую.",
				fix: "Проверьте фильтр `eq(appointments.organizationId, orgId)` и RLS политику `appointments`.",
				location: "apps/api/src/routes/appointments/appointmentsQueryRoutes.ts:90,181",
			});
		});
	},
);
