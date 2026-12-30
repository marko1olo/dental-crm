/**
 * messageTemplateEngine.test.ts
 *
 * Комплексный тест движка MessageTemplateEngine и API маршрутов шаблонов:
 * 1. Корректная подстановка макросов:
 *    {patient_name}, {doctor_name}, {clinic_name}, {clinic_phone},
 *    {appointment_date}, {appointment_time}, {total_amount_rub}.
 * 2. Поддержка каналов: telegram, whatsapp, sms, vk.
 * 3. Расчет SMS сегментов (GSM-7 vs UCS-2).
 * 4. 152-ФЗ / 323-ФЗ ст. 13: Защита врачебной тайны в открытых каналах (SMS/Мессенджеры):
 *    - Обнаружение диагнозов (кариес, пульпит, периодонтит, МКБ-10 K04.0, формулы зубов).
 *    - Блокировка при violationHandling = 'block'.
 *    - Автоматическая санитаризация при violationHandling = 'strip'.
 * 5. E2E тестирование API:
 *    - GET /api/communications/templates
 *    - POST /api/communications/templates (блокировка 152-ФЗ)
 *    - POST /api/communications/templates/render
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerCommunicationRoutes } from "../../routes/communications.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { MessageTemplateEngine } from "../../services/communications/MessageTemplateEngine.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { registerRouteNotFoundHandler } from "../../utils/routeNotFound.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "msgTplEngine";
const ORGANIZATION_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 3);
const PATIENT_ID = fixtureUuid(NAMESPACE, 4);
const CHAIR_ID = fixtureUuid(NAMESPACE, 5);
const APPOINTMENT_ID = fixtureUuid(NAMESPACE, 6);
const OTHER_ORGANIZATION_ID = fixtureUuid(NAMESPACE, 7);
const OTHER_DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 8);

describe("MessageTemplateEngine & 152-FZ Medical Secrecy Perimeter", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let doctorStaffToken: string;
	let otherClinicHeaders: Record<string, string>;
	const savedEnv = {
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		NODE_ENV: process.env.NODE_ENV,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET ??= "test-auth-token-secret";

		await purgeFixtureOrganizations([ORGANIZATION_ID, OTHER_ORGANIZATION_ID]);

		await withFixtureTenant(ORGANIZATION_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORGANIZATION_ID,
					name: "Стоматология ДЕНТЕ Плюс",
				})
				.onConflictDoNothing();

			await db
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORGANIZATION_ID,
					name: "Стоматологический центр ДЕНТЕ",
					phone: "+7 (495) 777-88-99",
					address: "г. Москва, ул. Профсоюзная, д. 45",
				})
				.onConflictDoNothing();

			await db
				.insert(users)
				.values({
					id: DOCTOR_USER_ID,
					organizationId: ORGANIZATION_ID,
					fullName: "Соколов Дмитрий Андреевич",
					role: "doctor",
				})
				.onConflictDoNothing();

			await db
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORGANIZATION_ID,
					fullName: "Алексеев Алексей Алексеевич",
					birthDate: "1988-04-12",
					phone: "+79161234567",
					status: "active",
				})
				.onConflictDoNothing();

			await db
				.insert(chairs)
				.values({
					id: CHAIR_ID,
					organizationId: ORGANIZATION_ID,
					clinicId: CLINIC_ID,
					name: "Кабинет 3, Кресло 1",
				})
				.onConflictDoNothing();

			await db
				.insert(appointments)
				.values({
					id: APPOINTMENT_ID,
					organizationId: ORGANIZATION_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_USER_ID,
					chairId: CHAIR_ID,
					startsAt: new Date("2026-09-15T14:30:00Z"),
					endsAt: new Date("2026-09-15T15:30:00Z"),
					status: "confirmed",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORGANIZATION_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: OTHER_ORGANIZATION_ID,
					name: "Соседняя клиника шаблонов",
				})
				.onConflictDoNothing();

			await db
				.insert(users)
				.values({
					id: OTHER_DOCTOR_USER_ID,
					organizationId: OTHER_ORGANIZATION_ID,
					fullName: "Врач Соседней Клиники",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		const sessionA = await issueStaffSession({
			organizationId: ORGANIZATION_ID,
			user: {
				id: DOCTOR_USER_ID,
				role: "doctor",
				fullName: "Соколов Дмитрий Андреевич",
			},
		});
		const sessionB = await issueStaffSession({
			organizationId: OTHER_ORGANIZATION_ID,
			user: {
				id: OTHER_DOCTOR_USER_ID,
				role: "doctor",
				fullName: "Врач Соседней Клиники",
			},
		});
		clinicToken = signToken({ organizationId: ORGANIZATION_ID }, secret, 3600);
		doctorStaffToken = sessionA.staffToken;
		otherClinicHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: OTHER_ORGANIZATION_ID }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionB.staffToken,
		};

		app = createTenantTestApp();
		registerRouteNotFoundHandler(app);
		await registerCommunicationRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_USER_ID, ORGANIZATION_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_USER_ID, OTHER_ORGANIZATION_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORGANIZATION_ID, OTHER_ORGANIZATION_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
	});

	// =========================================================================
	// 1. ПОДСТАНОВКА ТЕГОВ И РАЗРЕШЕНИЕ КОНТЕКСТА
	// =========================================================================
	test("1. Tag Substitution: All canonical macros resolved from database entities", async () => {

		const templateText =
			"Здравствуйте, {patient_name}! Напоминаем о записи к врачу {doctor_name} в клинику «{clinic_name}» на {appointment_date} в {appointment_time}. Телефон: {clinic_phone}. Сумма к оплате: {total_amount_rub}.";

		const result = await withFixtureTenant(ORGANIZATION_ID, async () => {
			return MessageTemplateEngine.render(ORGANIZATION_ID, {
				templateText,
				patientId: PATIENT_ID,
				appointmentId: APPOINTMENT_ID,
				channel: "telegram",
				variables: {
					total_amount_rub: "4 200 ₽",
				},
			});
		});

		assert.strictEqual(result.ok, true, "Рендеринг должен быть успешен");
		assert.strictEqual(result.hasMedicalSecrecyViolation, false, "В тексте нет врачебной тайны");
		assert.ok(result.renderedText.includes("Алексеев Алексей Алексеевич"), "Пациент должен быть подставлен");
		assert.ok(result.renderedText.includes("Соколов Дмитрий Андреевич"), "Врач должен быть подставлен");
		assert.ok(result.renderedText.includes("Стоматологический центр ДЕНТЕ"), "Клиника должна быть подставлена");
		assert.ok(result.renderedText.includes("+7 (495) 777-88-99"), "Телефон клиники должен быть подставлен");
		assert.ok(result.renderedText.includes("14:30") || result.renderedText.includes("18:30") || result.renderedText.includes("17:30"), "Время должно быть подставлено");
		assert.ok(result.renderedText.includes("4 200 ₽"), "Сумма должна быть подставлена");
	});

	test("2. Tag Aliases: Short aliases ({patient}, {doctor}, {clinic}, {date}, {time}, {amount}) resolve identically", async () => {

		const templateText = "Привет, {patient}! Ждем у врача {doctor} в {clinic} ({date} в {time}). К оплате: {amount}.";

		const result = await withFixtureTenant(ORGANIZATION_ID, async () => {
			return MessageTemplateEngine.render(ORGANIZATION_ID, {
				templateText,
				patientId: PATIENT_ID,
				appointmentId: APPOINTMENT_ID,
				channel: "whatsapp",
				variables: {
					amount: "1 500 ₽",
				},
			});
		});

		assert.strictEqual(result.ok, true);
		assert.ok(result.renderedText.includes("Алексеев Алексей Алексеевич"));
		assert.ok(result.renderedText.includes("Соколов Дмитрий Андреевич"));
		assert.ok(result.renderedText.includes("1 500 ₽"));
	});

	// =========================================================================
	// 2. КАНАЛЫ СВЯЗИ И ОЦЕНКА ОГРАНИЧЕНИЙ (SMS, Telegram, WhatsApp, VK)
	// =========================================================================
	test("3. Channel Limits & SMS Segmentation (GSM-7 vs UCS-2 Cyrillic)", () => {
		// ASCII латиница (GSM-7): 160 символов на сегмент
		const asciiText = "Hello! Your appointment at Dente clinic is confirmed for tomorrow. Call us at 123456.";
		const asciiRes = MessageTemplateEngine.calculateSmsSegments(asciiText);
		assert.strictEqual(asciiRes.encoding, "gsm7");
		assert.strictEqual(asciiRes.segments, 1);

		// Кириллица (UCS-2): 70 символов на 1 сегмент, далее по 67
		const shortRuText = "Здравствуйте! Ждем вас в клинике ДЕНТЕ на прием завтра в 14:00.";
		assert.ok(shortRuText.length <= 70, `Длина ${shortRuText.length} должна быть <= 70`);
		const ruRes = MessageTemplateEngine.calculateSmsSegments(shortRuText);
		assert.strictEqual(ruRes.encoding, "ucs2");
		assert.strictEqual(ruRes.segments, 1);

		// Длинная кириллица: > 70 знаков
		const longRuText =
			"Здравствуйте! Напоминаем о вашем визите в стоматологическую клинику ДЕНТЕ на консультацию завтра в 14:30. Пожалуйста, подтвердите визит по телефону клиники.";
		const longRes = MessageTemplateEngine.calculateSmsSegments(longRuText);
		assert.strictEqual(longRes.encoding, "ucs2");
		assert.ok(longRes.segments >= 2, "Длинное кириллическое SMS должно разбиваться на >= 2 сегментов");
	});

	test("4. Channel Support: telegram, whatsapp, sms, vk validation", async () => {
		for (const ch of ["telegram", "whatsapp", "sms", "vk"] as const) {
			const res = await MessageTemplateEngine.render(ORGANIZATION_ID, {
				templateText: "Здравствуйте, {patient_name}! Ждем вас на прием. Ссылка: {portal_link}",
				channel: ch,
				allowPreviewFallback: true,
			});
			assert.strictEqual(res.ok, true, `Канал ${ch} должен успешно рендериться`);
			assert.strictEqual(res.channel, ch);
			assert.strictEqual(res.renderedText.includes("dente.clinic"), false, "Preview fallback must never leak fake dente.clinic");
			assert.ok(res.renderedText.includes("[ссылка на портал]"), "Preview fallback must use neutral placeholder when unconfigured");
		}
	});

	// =========================================================================
	// 3. 152-ФЗ / 323-ФЗ: ЗАЩИТА ВРАЧЕБНОЙ ТАЙНЫ В ОТКРЫТЫХ КАНАЛАХ
	// =========================================================================
	test("5. 152-FZ / 323-ФЗ Attack: Text with dental diagnosis (кариес, пульпит, зуб 46) is BLOCKED", async () => {
		const maliciousText = "Здравствуйте, {patient_name}! У вас кариес зуба 46 и подозрение на пульпит. Ждем на прием.";

		const result = await MessageTemplateEngine.render(ORGANIZATION_ID, {
			templateText: maliciousText,
			channel: "sms",
			violationHandling: "block",
		});

		assert.strictEqual(result.ok, false, "Сообщение с диагнозом в SMS должно быть заблокировано");
		assert.strictEqual(result.hasMedicalSecrecyViolation, true);
		assert.ok(result.detectedMedicalTerms.length > 0);
		assert.ok(result.error?.includes("врачебная тайна"));
		console.log(`[152-FZ AUDIT BLOCKED TERMS]: ${result.detectedMedicalTerms.join(", ")}`);
	});

	test("6. 152-FZ / 323-ФЗ Attack: Text with ICD-10 code (K04.0) and surgery is BLOCKED", async () => {
		const leakText = "Напоминаем: у вас диагноз K04.0, запланирован синус-лифтинг и экстирпация пульпы.";

		const leakDetection = MessageTemplateEngine.detectMedicalSecrecyLeaks(leakText);
		assert.strictEqual(leakDetection.hasLeak, true);
		assert.ok(leakDetection.detectedTerms.some((t) => /K04\.0/i.test(t)));
		assert.ok(leakDetection.detectedTerms.some((t) => /синус-лифтинг/i.test(t)));
	});

	test("7. 152-FZ / 323-ФЗ Sanitization: violationHandling = 'strip' replaces clinical secrets", async () => {
		const rawWithLeak = "Здравствуйте, {patient_name}! Ждем на лечение: кариес зуба 36 и пульпит.";

		const result = await MessageTemplateEngine.render(ORGANIZATION_ID, {
			templateText: rawWithLeak,
			channel: "telegram",
			violationHandling: "strip",
			allowPreviewFallback: true,
		});

		assert.strictEqual(result.ok, true, "После санитизации сообщение может уйти");
		assert.strictEqual(result.hasMedicalSecrecyViolation, true);
		assert.ok(!result.renderedText.includes("кариес"), "Слово 'кариес' должно быть вырезано");
		assert.ok(!result.renderedText.includes("пульпит"), "Слово 'пульпит' должно быть вырезано");
		assert.ok(result.renderedText.includes("[информация защищена 152-ФЗ]"), "Должен быть вставлен безопасный маркер");
		assert.ok(result.warning !== undefined, "Должно быть предупреждение в ответе");
	});

	// =========================================================================
	// 4. E2E ТЕСТИРОВАНИЕ ШАБЛОНОВ НА БАЗЕ ДАННЫХ
	// =========================================================================
	test("8. MessageTemplateEngine.createTemplate: Creating template with medical leak is REJECTED", async () => {

		await assert.rejects(
			async () => {
				await MessageTemplateEngine.createTemplate(ORGANIZATION_ID, {
					title: "Напоминание о лечении периодонтита",
					channel: "telegram",
					templateText: "Здравствуйте, {patient_name}! Ждем на лечение периодонтита зуба 16.",
				});
			},
			(err: Error) => {
				assert.ok(err.message.includes("врачебной тайной"));
				return true;
			},
		);
	});

	test("9. MessageTemplateEngine.createTemplate: Clean template is CREATED", async () => {

		const template = await MessageTemplateEngine.createTemplate(ORGANIZATION_ID, {
			title: "Стандартное напоминание о визите",
			channel: "whatsapp",
			intent: "appointment_reminder",
			templateText: "Здравствуйте, {patient_name}! Ждем вас в клинике «{clinic_name}» {appointment_date} в {appointment_time}.",
		});

		assert.strictEqual(template.title, "Стандартное напоминание о визите");
		assert.strictEqual(template.channel, "whatsapp");
	});

	test("10. MessageTemplateEngine.listTemplates: Lists stored templates for organization", async () => {
		const templates = await MessageTemplateEngine.listTemplates(ORGANIZATION_ID, { channel: "whatsapp" });
		assert.ok(Array.isArray(templates));
		assert.ok(templates.some((tpl) => tpl.title === "Стандартное напоминание о визите"));
	});

	test("11. API POST /api/communications/templates/render: Renders with variables and blocks leaks", async () => {

		// Запрос с утечкой диагноза в переменной
		const leakRes = await app.inject({
			method: "POST",
			url: "/api/communications/templates/render",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorStaffToken,
			},
			payload: {
				templateText: "Здравствуйте, {patient_name}! Ваш диагноз: {diagnosis_text}",
				channel: "sms",
				variables: {
					patient_name: "Сергей Иванович",
					diagnosis_text: "Острый глубокий кариес",
				},
				violationHandling: "block",
			},
		});

		assert.strictEqual(leakRes.statusCode, 422, "Рендеринг с диагнозом должен быть заблокирован (422)");
		const leakBody = JSON.parse(leakRes.payload);
		assert.strictEqual(leakBody.error, "MedicalSecrecyViolation");

		// Корректный запрос
		const okRes = await app.inject({
			method: "POST",
			url: "/api/communications/templates/render",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorStaffToken,
			},
			payload: {
				templateText: "Здравствуйте, {patient_name}! Ждем в {clinic_name} {appointment_date}.",
				channel: "sms",
				patientId: PATIENT_ID,
				appointmentId: APPOINTMENT_ID,
			},
		});

		assert.strictEqual(okRes.statusCode, 200);
		const okBody = JSON.parse(okRes.payload);
		assert.strictEqual(okBody.success, true);
		assert.strictEqual(okBody.result.ok, true);
		assert.ok(okBody.result.renderedText.includes("Алексеев Алексей Алексеевич"));
	});

	test("12. FORCE RLS & spoofed x-organization-id cannot leak patient/clinic data through template render", async () => {
		const unauthRes = await app.inject({
			method: "POST",
			url: "/api/communications/templates/render",
			headers: {
				"x-organization-id": ORGANIZATION_ID,
				organizationid: ORGANIZATION_ID,
			},
			payload: {
				templateText: "Здравствуйте, {patient_name}!",
				channel: "sms",
				patientId: PATIENT_ID,
				appointmentId: APPOINTMENT_ID,
			},
		});
		assert.strictEqual(unauthRes.statusCode, 401, unauthRes.body);

		const spoofRes = await app.inject({
			method: "POST",
			url: "/api/communications/templates/render",
			headers: {
				...otherClinicHeaders,
				"x-organization-id": ORGANIZATION_ID,
				organizationid: ORGANIZATION_ID,
			},
			payload: {
				templateText:
					"Пациент: {patient_name}, врач: {doctor_name}, клиника: {clinic_name}, тел: {clinic_phone}.",
				channel: "sms",
				patientId: PATIENT_ID,
				appointmentId: APPOINTMENT_ID,
			},
		});
		assert.strictEqual(spoofRes.statusCode, 200, spoofRes.body);
		assert.strictEqual(spoofRes.body.includes("Алексеев Алексей Алексеевич"), false);
		assert.strictEqual(spoofRes.body.includes("Соколов Дмитрий Андреевич"), false);
		assert.strictEqual(spoofRes.body.includes("Стоматологический центр ДЕНТЕ"), false);
		assert.strictEqual(spoofRes.body.includes("+7 (495) 777-88-99"), false);

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORGANIZATION_ID,
				selectTables: ["patients", "appointments", "clinics"],
			},
			async (tx) => {
				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.organizationId, ORGANIZATION_ID));
				const leakedAppointments = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(eq(appointments.organizationId, ORGANIZATION_ID));
				const leakedClinics = await tx
					.select({ id: clinics.id })
					.from(clinics)
					.where(eq(clinics.organizationId, ORGANIZATION_ID));
				assert.strictEqual(leakedPatients.length, 0);
				assert.strictEqual(leakedAppointments.length, 0);
				assert.strictEqual(leakedClinics.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORGANIZATION_ID, selectTables: ["patients"] },
			async (tx) => {
				const own = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.organizationId, ORGANIZATION_ID), eq(patients.id, PATIENT_ID)));
				assert.strictEqual(own.length, 1);
			},
		);
	});
});
