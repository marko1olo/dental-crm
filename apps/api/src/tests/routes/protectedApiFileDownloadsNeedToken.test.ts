import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	attachments,
	organizations,
	patients,
	users,
	visits,
} from "../../db/schema.js";
import { registerFilesRoutes } from "../../routes/files.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * СЕРВЕРНАЯ ПОЛОВИНА ДОКАЗАТЕЛЬСТВА ДОСТИЖИМОСТИ ФАЙЛОВ ВЛОЖЕНИЙ.
 *
 * Запуск: из apps/api
 *   node --import tsx --test src/tests/routes/protectedApiFileDownloadsNeedToken.test.ts
 *
 * ЧТО БЫЛО ПЛОХО ДЛЯ КЛИНИКИ. Список вложений приёма
 * (GET /api/files/visits/:visitId/attachments) отдаёт клиенту адрес каждого файла
 * в поле `url` — `/api/attachments/<id>/download` (routes/files.ts:137,185).
 * Дневник приёма подставлял этот адрес прямо в `<img src>` и в ссылку
 * «увеличить». Запрос по такому адресу отправляет БРАУЗЕР, а не fetch, и никаких
 * заголовков в нём нет: подмена window.fetch на клиенте
 * (apps/web/src/lib/apiAuthFetch.ts) действует только на fetch. Обработчик
 * скачивания закрыт requireResolvedOrganizationId, то есть отвечал
 * 401 AuthRequired. Врач прикреплял фотографии лечения, видел подтверждение
 * «Фото сжато в WebP и загружено» — и вместо снимков навсегда получал значки
 * битых картинок, при том что маршрут скачивания дописан до конца: отбор по
 * организации, Content-Disposition с именем файла, поток с диска.
 *
 * ЗАЧЕМ ЭТОТ ТЕСТ, ЕСЛИ ЕСТЬ ТЕСТ НА КЛИЕНТЕ. Клиентская половина
 * (apps/web/src/tests/protectedApiFilesReachTheBrowser.test.ts) запрещает
 * подставлять такой адрес в разметку. Здесь доказывается ПРИЧИНА этого запрета:
 * тот же адрес без токена не обслуживается, а с токеном доходит до обработчика.
 * Порознь любая из двух половин выглядит придиркой к стилю; вместе они и есть
 * цепочка достижимости.
 *
 * ПОЧЕМУ БЕЗ ЗАПИСИ В БАЗУ. База разработки одна на всех агентов, и заводить в
 * ней вложение ради теста значит менять общее состояние. Разница между «запрос не
 * пропущен охраной» (401) и «запрос дошёл до обработчика» (404 по несуществующему
 * вложению) доказывает связь полностью: 404 приходит из тела обработчика после
 * успешного отбора по организации.
 */

const FIXTURE = "protectedApiFileDownloadsNeedToken";
const ORG = fixtureUuid(FIXTURE, 1);
const DOCTOR_ID = fixtureUuid(FIXTURE, 2);
const PATIENT_ID = fixtureUuid(FIXTURE, 3);
const ATTACHMENT = fixtureUuid(FIXTURE, 4);
const VISIT = fixtureUuid(FIXTURE, 5);
const MISSING_ATTACHMENT = fixtureUuid(FIXTURE, 6);
const MISSING_VISIT = fixtureUuid(FIXTURE, 7);

const OTHER_ORG = fixtureUuid(FIXTURE, 101);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE, 102);
const OTHER_PATIENT_ID = fixtureUuid(FIXTURE, 103);
const OTHER_ATTACHMENT = fixtureUuid(FIXTURE, 104);
const OTHER_VISIT = fixtureUuid(FIXTURE, 105);

const TEST_SECRET = "protected-file-download-token-proof".padEnd(48, "z");

/** Заголовки, которые браузер шлёт за картинкой из <img src>. Токена среди них нет. */
const IMG_TAG_HEADERS = {
	accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
	referer: "http://127.0.0.1:5173/",
} as const;

describe("файл вложения не отдаётся запросу без токена кабинета", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let otherClinicToken = "";
	let otherStaffToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await registerFilesRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG, OTHER_ORG]);

		await withFixtureTenant(ORG, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG,
					name: "Клиника проверки скачивания вложений",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG,
					fullName: "Врач проверки вложений",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG,
				fullName: "Пациент проверки вложений",
				status: "active",
			});
			await tx.insert(visits).values({
				id: VISIT,
				organizationId: ORG,
				patientId: PATIENT_ID,
				status: "signed",
			});
			await tx.insert(attachments).values({
				id: ATTACHMENT,
				organizationId: ORG,
				patientId: PATIENT_ID,
				visitId: VISIT,
				fileName: "xray_own.png",
				mimeType: "image/png",
				storagePath: "nonexistent/xray_own.png",
				sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
			});
		});

		await withFixtureTenant(OTHER_ORG, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: OTHER_ORG,
					name: "Чужая клиника проверки вложений",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG,
					fullName: "Чужой врач проверки вложений",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				});
			await tx.insert(patients).values({
				id: OTHER_PATIENT_ID,
				organizationId: OTHER_ORG,
				fullName: "Чужой пациент проверки вложений",
				status: "active",
			});
			await tx.insert(visits).values({
				id: OTHER_VISIT,
				organizationId: OTHER_ORG,
				patientId: OTHER_PATIENT_ID,
				status: "signed",
			});
			await tx.insert(attachments).values({
				id: OTHER_ATTACHMENT,
				organizationId: OTHER_ORG,
				patientId: OTHER_PATIENT_ID,
				visitId: OTHER_VISIT,
				fileName: "xray_other.png",
				mimeType: "image/png",
				storagePath: "nonexistent/xray_other.png",
				sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
			});
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG, type: "clinic" }, secret, 3600);
		otherClinicToken = signToken({ organizationId: OTHER_ORG, type: "clinic" }, secret, 3600);
		staffToken = (
			await issueStaffSession({
				organizationId: ORG,
				user: {
					id: DOCTOR_ID,
					fullName: "Врач проверки вложений",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		otherStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Чужой врач проверки вложений",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG);
		try {
			await purgeFixtureOrganizations([ORG, OTHER_ORG]);
		} finally {
			await app?.close();
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			resetAuthSecretCacheForTests();
		}
	});

	test("запрос ровно как из <img src> получает 401 — картинка была бы битой", async () => {
		const response = await app.inject({
			method: "GET",
			url: `/api/attachments/${ATTACHMENT}/download`,
			headers: IMG_TAG_HEADERS,
		});

		assert.equal(response.statusCode, 401, response.body);
		assert.equal(response.json().error, "AuthRequired");
	});

	test("тот же адрес с токеном кабинета доходит до обработчика", async () => {
		// 404 по несуществующему вложению — это ответ ТЕЛА обработчика, то есть
		// охрана пройдена и отбор по организации выполнен. Именно так ходит fetch
		// после подстановки токена, и именно этот путь теперь использует дневник.
		const response = await app.inject({
			method: "GET",
			url: `/api/attachments/${MISSING_ATTACHMENT}/download`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});

		assert.equal(response.statusCode, 404, response.body);
		assert.equal(response.json().error, "AttachmentNotFound");
	});

	test("вне режима разработки заголовок организации токен не заменяет", async () => {
		/*
		 * НАМЕРЕННЫЙ НЕГАТИВНЫЙ ТЕСТ САМОГО ФЛАГА DENTE_DEV_ALLOW_HEADER_ORG:
		 * проверяем, что даже при явно включённом DENTE_DEV_ALLOW_HEADER_ORG="1"
		 * маршрут скачивания отвергает неавторизованный x-organization-id кодом
		 * 401 UnverifiedOrganizationCannotMutate, а при "0" (прод-значение) — 401 AuthRequired.
		 */
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		try {
			const withDevHeaderOrg = await app.inject({
				method: "GET",
				url: `/api/attachments/${ATTACHMENT}/download`,
				headers: { ...IMG_TAG_HEADERS, [ORGANIZATION_HEADER]: ORG },
			});
			assert.equal(withDevHeaderOrg.statusCode, 401, withDevHeaderOrg.body);
			assert.equal(withDevHeaderOrg.json().error, "UnverifiedOrganizationCannotMutate");
		} finally {
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		}

		const production = await app.inject({
			method: "GET",
			url: `/api/attachments/${ATTACHMENT}/download`,
			headers: { ...IMG_TAG_HEADERS, [ORGANIZATION_HEADER]: ORG },
		});
		assert.equal(production.statusCode, 401, production.body);
		assert.equal(production.json().error, "AuthRequired");
	});

	test("список вложений приёма закрыт той же охраной", async () => {
		const anonymous = await app.inject({
			method: "GET",
			url: `/api/files/visits/${VISIT}/attachments`,
			headers: {
				[ORGANIZATION_HEADER]: ORG,
				organizationid: ORG,
			},
		});

		assert.equal(anonymous.statusCode, 401, anonymous.body);
		assert.equal(anonymous.json().error, "AuthRequired");
	});

	test("список вложений приёма с токеном кабинета доходит до обработчика и не течёт путями диска", async () => {
		const response = await app.inject({
			method: "GET",
			url: `/api/files/visits/${MISSING_VISIT}/attachments`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		// 404 VisitNotFound приходит из тела обработчика уже ПОСЛЕ requireResolvedOrganizationId и отбора по клинике.
		assert.equal(response.statusCode, 404, response.body);
		const body = response.json() as { error?: string; message?: string };
		assert.equal(body.error, "VisitNotFound");
		assert.equal(typeof body.message, "string");
		assert.equal(JSON.stringify(body).includes("C:\\"), false, "Must never expose host filesystem paths");
	});

	test("FORCE RLS и изоляция вложений: чужой токен со spoofed x-organization-id получает 404 и 0 строк", async () => {
		const ownList = await app.inject({
			method: "GET",
			url: `/api/files/visits/${VISIT}/attachments`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(ownList.statusCode, 200, ownList.body);
		const ownBody = ownList.json<{ files: Array<{ id: string }> }>();
		assert.equal(ownBody.files.length, 1);
		assert.equal(ownBody.files[0]?.id, ATTACHMENT);

		const foreignDownload = await app.inject({
			method: "GET",
			url: `/api/attachments/${ATTACHMENT}/download`,
			headers: {
				[CLINIC_TOKEN_HEADER]: otherClinicToken,
				[STAFF_TOKEN_HEADER]: otherStaffToken,
				[ORGANIZATION_HEADER]: ORG,
				organizationid: ORG,
			},
		});
		assert.equal(foreignDownload.statusCode, 404, foreignDownload.body);
		assert.equal(foreignDownload.json().error, "AttachmentNotFound");

		const foreignList = await app.inject({
			method: "GET",
			url: `/api/files/visits/${VISIT}/attachments`,
			headers: {
				[CLINIC_TOKEN_HEADER]: otherClinicToken,
				[STAFF_TOKEN_HEADER]: otherStaffToken,
				[ORGANIZATION_HEADER]: ORG,
				organizationid: ORG,
			},
		});
		assert.equal(foreignList.statusCode, 404, foreignList.body);
		assert.equal(foreignList.json().error, "VisitNotFound");

		const tables = ["attachments", "visits", "patients"];
		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG, selectTables: tables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.organizationId, ORG))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.organizationId, ORG))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.id, OTHER_ATTACHMENT))).length,
					1,
				);
			},
		);
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG, selectTables: tables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.id, OTHER_ATTACHMENT))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.id, ATTACHMENT))).length,
					1,
				);
			},
		);
	});
});
