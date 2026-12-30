import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
	clearInMemoryStaffTokensForTest,
	formatPatientInitials,
	formatStaffRoleLabel,
	mapUserRoleToStaffCockpitRole,
	sanitizePhoneForCall,
	sanitizeStaffPushFor323FZ,
	TelegramStaffCockpitService,
} from "../services/telegram/TelegramStaffCockpitService.js";
import { fixtureUuid } from "./support/fixtureOrganizations.js";

describe("TelegramStaffCockpitService Suite — Staff Dispatcher & Doctor Chairside Cockpit", () => {
	const testOrgId = fixtureUuid("telegramStaffCockpit", 1);
	const testClinicId = fixtureUuid("telegramStaffCockpit", 2);
	const testDoctorId = fixtureUuid("telegramStaffCockpit", 3);

	beforeEach(() => {
		clearInMemoryStaffTokensForTest();
	});

	// =========================================================================
	// 1. ШЛЮЗ АВТОРИЗАЦИИ И РОЛЕВОЙ МОДЕЛИ ПЕРСОНАЛА
	// =========================================================================
	describe("1. Staff Auth Gateway & Roles Model", () => {
		it("maps internal roles to staff cockpit roles and human-readable Russian labels", () => {
			assert.strictEqual(mapUserRoleToStaffCockpitRole("owner"), "chief_doctor");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("admin"), "chief_doctor");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("head_doctor"), "chief_doctor");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("chief_doctor"), "chief_doctor");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("doctor"), "dentist");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("assistant"), "assistant");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("senior_nurse"), "assistant");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("administrator"), "administrator");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("senior_admin"), "administrator");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("registrar"), "administrator");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("manager"), "manager");

			// Fail-closed: unknown/non-cockpit roles never fall back to "dentist"
			assert.strictEqual(mapUserRoleToStaffCockpitRole("unknown_role"), "unknown");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("superadmin"), "unknown");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("marketer"), "unknown");
			assert.strictEqual(mapUserRoleToStaffCockpitRole("dental_technician"), "unknown");
			assert.strictEqual(mapUserRoleToStaffCockpitRole(""), "unknown");
			assert.strictEqual(mapUserRoleToStaffCockpitRole(null), "unknown");
			assert.strictEqual(mapUserRoleToStaffCockpitRole(undefined), "unknown");
			assert.deepStrictEqual(
				TelegramStaffCockpitService.buildStaffRoleMenuKeyboard("unknown", "https://crm.example.test"),
				{ inline_keyboard: [] },
			);

			assert.strictEqual(formatStaffRoleLabel("chief_doctor"), "Главный врач");
			assert.strictEqual(formatStaffRoleLabel("doctor"), "Врач-стоматолог");
			assert.strictEqual(formatStaffRoleLabel("assistant"), "Ассистент");
			assert.strictEqual(formatStaffRoleLabel("administrator"), "Администратор");
			assert.strictEqual(formatStaffRoleLabel("manager"), "Управляющий");
		});

		it("generates single-use token, deep-link URL and SVG QR-code for staff connection", async () => {
			const res = await TelegramStaffCockpitService.generateStaffAuthToken({
				organizationId: testOrgId,
				clinicId: testClinicId,
				staffUserId: testDoctorId,
				role: "doctor",
				fullName: "Иванов Иван Иванович",
				botUsername: "TestClinicBot",
				ttlHours: 24,
			});

			assert.ok(res.token.startsWith("staff_auth_"));
			assert.ok(res.deepLink.includes("t.me/TestClinicBot?start=staff_auth_"));
			assert.ok(res.qrSvg, "QR SVG must be generated");
			assert.ok(res.qrSvg.includes("<svg"), "QR must be valid SVG");
			assert.strictEqual(res.role, "doctor");
			assert.strictEqual(res.staffUserId, testDoctorId);
			assert.ok(new Date(res.expiresAt).getTime() > Date.now());
		});

		it("successfully authorizes doctor via /start staff_auth_... and provides doctor menu", async () => {
			const tokenRes = await TelegramStaffCockpitService.generateStaffAuthToken({
				organizationId: testOrgId,
				clinicId: testClinicId,
				staffUserId: testDoctorId,
				role: "doctor",
				fullName: "Петрова Анна Сергеевна",
			});

			const authRes = await TelegramStaffCockpitService.handleStaffAuthStart({
				organizationId: testOrgId,
				chatId: "123456789",
				chatFingerprint: "fingerprint_doctor_1",
				startPayload: tokenRes.token,
				crmBaseUrl: "https://crm.example.test",
				allowInMemoryChatLinkFallback: true,
			});

			assert.strictEqual(authRes.success, true);
			assert.strictEqual(authRes.staffUserId, testDoctorId);
			assert.strictEqual(authRes.role, "dentist");
			assert.strictEqual(authRes.roleLabel, "Врач-стоматолог");
			assert.match(authRes.message, /Авторизация успешна/);
			assert.match(authRes.message, /Петрова Анна Сергеевна/);
			assert.match(authRes.message, /мобильный кабинет сотрудника/);
			assert.equal(/\bDENTE\b/i.test(authRes.message), false);

			// Check Doctor keyboard buttons
			const buttons = authRes.replyMarkup.inline_keyboard as Array<Array<{ text: string; url?: string }>>;
			const flatButtons = buttons.flat();
			assert.ok(flatButtons.some((b) => b.text.includes("Расписание на сегодня")));
			assert.ok(flatButtons.some((b) => b.text.includes("Утренний дайджест")));
			assert.ok(flatButtons.some((b) => b.text.includes("Открыть CRM клиники") && b.url === "https://crm.example.test"));
		});

		it("omits CRM URL button and never leaks dente.clinic when crmBaseUrl and env are unconfigured in production", async () => {
			const prevOrigin = process.env.DENTE_PUBLIC_ORIGIN;
			const prevAppOrigin = process.env.PUBLIC_APP_ORIGIN;
			const prevAppUrl = process.env.PUBLIC_APP_URL;
			const prevUrl = process.env.APP_URL;
			const prevBase = process.env.APP_BASE_URL;
			delete process.env.DENTE_PUBLIC_ORIGIN;
			delete process.env.PUBLIC_APP_ORIGIN;
			delete process.env.PUBLIC_APP_URL;
			delete process.env.APP_URL;
			delete process.env.APP_BASE_URL;
			try {
				const tokenRes = await TelegramStaffCockpitService.generateStaffAuthToken({
					organizationId: testOrgId,
					clinicId: testClinicId,
					staffUserId: testDoctorId,
					role: "doctor",
					fullName: "Петрова Анна Сергеевна",
				});
				const authRes = await withProductionEnv(() =>
					TelegramStaffCockpitService.handleStaffAuthStart({
						organizationId: testOrgId,
						chatId: "123456790",
						chatFingerprint: "fingerprint_doctor_no_origin",
						startPayload: tokenRes.token,
						allowInMemoryChatLinkFallback: true,
					}),
				);
				const flat = (authRes.replyMarkup.inline_keyboard as Array<Array<{ text: string; url?: string }>>).flat();
				assert.equal(JSON.stringify(authRes.replyMarkup).includes("dente.clinic"), false);
				assert.equal(flat.some((b) => typeof b.url === "string" && !b.url.startsWith("https://")), false);
				assert.equal(flat.some((b) => b.text.includes("Открыть CRM клиники")), false);
				assert.equal(flat.some((b) => b.text.includes("DENTE CRM")), false);

				const push = await withProductionEnv(() =>
					Promise.resolve(
						TelegramStaffCockpitService.buildDoctorEventPush({
							eventType: "appointment_cancelled",
							doctorUserId: testDoctorId,
							appointmentId: "app-no-origin",
							patientFullName: "Ковалев Дмитрий",
							time: "16:30",
						}),
					),
				);
				assert.equal(JSON.stringify(push.replyMarkup).includes("dente.clinic"), false);
				assert.equal(push.replyMarkup.inline_keyboard.flat().some((b) => b.text.includes("Медкарта в CRM")), false);
			} finally {
				if (prevOrigin !== undefined) process.env.DENTE_PUBLIC_ORIGIN = prevOrigin;
				if (prevAppOrigin !== undefined) process.env.PUBLIC_APP_ORIGIN = prevAppOrigin;
				if (prevAppUrl !== undefined) process.env.PUBLIC_APP_URL = prevAppUrl;
				if (prevUrl !== undefined) process.env.APP_URL = prevUrl;
				if (prevBase !== undefined) process.env.APP_BASE_URL = prevBase;
			}
		});

		it("authorizes Chief Doctor (owner/admin) and provides Executive Menu", async () => {
			const tokenRes = await TelegramStaffCockpitService.generateStaffAuthToken({
				organizationId: testOrgId,
				clinicId: testClinicId,
				staffUserId: "chief-doc-01",
				role: "owner",
				fullName: "Смирнов Алексей Викторович",
			});

			const authRes = await TelegramStaffCockpitService.handleStaffAuthStart({
				organizationId: testOrgId,
				chatId: "987654321",
				chatFingerprint: "fingerprint_chief_1",
				startPayload: tokenRes.token,
				allowInMemoryChatLinkFallback: true,
			});

			assert.strictEqual(authRes.success, true);
			assert.strictEqual(authRes.role, "chief_doctor");
			assert.strictEqual(authRes.roleLabel, "Главный врач");

			const buttons = (authRes.replyMarkup.inline_keyboard as Array<Array<{ text: string }>>).flat();
			assert.ok(flatButtons(buttons, "Вечерний финансовый отчет"));
			assert.ok(flatButtons(buttons, "Остатки на складе"));
			assert.ok(flatButtons(buttons, "Загрузка кресел"));
		});

		it("authorizes Administrator and provides Reception Menu", async () => {
			const tokenRes = await TelegramStaffCockpitService.generateStaffAuthToken({
				organizationId: testOrgId,
				clinicId: testClinicId,
				staffUserId: "admin-rec-01",
				role: "administrator",
				fullName: "Кузнецова Ольга",
			});

			const authRes = await TelegramStaffCockpitService.handleStaffAuthStart({
				organizationId: testOrgId,
				chatId: "555444333",
				chatFingerprint: "fingerprint_admin_1",
				startPayload: tokenRes.token,
				allowInMemoryChatLinkFallback: true,
			});

			assert.strictEqual(authRes.success, true);
			assert.strictEqual(authRes.role, "administrator");
			assert.strictEqual(authRes.roleLabel, "Администратор");

			const buttons = (authRes.replyMarkup.inline_keyboard as Array<Array<{ text: string }>>).flat();
			assert.ok(flatButtons(buttons, "Пациенты в холле"));
			assert.ok(flatButtons(buttons, "Интерком"));
		});

		it("authorizes Assistant and provides Assistant Menu", async () => {
			const tokenRes = await TelegramStaffCockpitService.generateStaffAuthToken({
				organizationId: testOrgId,
				clinicId: testClinicId,
				staffUserId: "assistant-01",
				role: "assistant",
				fullName: "Соколова Марина",
			});

			const authRes = await TelegramStaffCockpitService.handleStaffAuthStart({
				organizationId: testOrgId,
				chatId: "444333222",
				chatFingerprint: "fingerprint_assistant_1",
				startPayload: tokenRes.token,
				allowInMemoryChatLinkFallback: true,
			});

			assert.strictEqual(authRes.success, true);
			assert.strictEqual(authRes.role, "assistant");
			assert.strictEqual(authRes.roleLabel, "Ассистент");

			const buttons = (authRes.replyMarkup.inline_keyboard as Array<Array<{ text: string }>>).flat();
			assert.ok(flatButtons(buttons, "Мои приёмы"));
			assert.ok(flatButtons(buttons, "Заявка на расходники"));
		});

		it("rejects invalid, unknown, or fabricated tokens", async () => {
			const authRes = await TelegramStaffCockpitService.handleStaffAuthStart({
				organizationId: testOrgId,
				chatId: "12345",
				chatFingerprint: "fake_fingerprint",
				startPayload: "staff_auth_fabricated_token_123",
			});

			assert.strictEqual(authRes.success, false);
			assert.strictEqual(authRes.errorMessage, "invalid_staff_auth_token");
			assert.match(authRes.message, /недействительна или не найдена/);
		});

		it("prevents replay attacks: rejects already used staff token", async () => {
			const tokenRes = await TelegramStaffCockpitService.generateStaffAuthToken({
				organizationId: testOrgId,
				staffUserId: testDoctorId,
				role: "doctor",
			});

			// 1st use
			const firstUse = await TelegramStaffCockpitService.handleStaffAuthStart({
				organizationId: testOrgId,
				chatId: "111",
				chatFingerprint: "fp1",
				startPayload: tokenRes.token,
				allowInMemoryChatLinkFallback: true,
			});
			assert.strictEqual(firstUse.success, true);

			// 2nd use
			const secondUse = await TelegramStaffCockpitService.handleStaffAuthStart({
				organizationId: testOrgId,
				chatId: "222",
				chatFingerprint: "fp2",
				startPayload: tokenRes.token,
			});
			assert.strictEqual(secondUse.success, false);
			assert.strictEqual(secondUse.errorMessage, "token_already_used");
			assert.match(secondUse.message, /уже был использован/);
		});

		it("rejects expired tokens", async () => {
			const tokenRes = await TelegramStaffCockpitService.generateStaffAuthToken({
				organizationId: testOrgId,
				staffUserId: testDoctorId,
				role: "doctor",
				ttlHours: -1, // Expired 1 hour ago
			});

			const authRes = await TelegramStaffCockpitService.handleStaffAuthStart({
				organizationId: testOrgId,
				chatId: "111",
				chatFingerprint: "fp1",
				startPayload: tokenRes.token,
			});

			assert.strictEqual(authRes.success, false);
			assert.strictEqual(authRes.errorMessage, "token_expired");
			assert.match(authRes.message, /истёк/);
		});
	});

	async function withProductionEnv<T>(fn: () => Promise<T>): Promise<T> {
		const prevNodeEnv = process.env.NODE_ENV;
		const prevDemoMode = process.env.DENTE_DEMO_MODE;
		const prevShowcase = process.env.DENTE_DEMO_SHOWCASE;
		const prevAllowDemoLogin = process.env.DENTE_ALLOW_DEMO_LOGIN;
		process.env.NODE_ENV = "production";
		delete process.env.DENTE_DEMO_MODE;
		delete process.env.DENTE_DEMO_SHOWCASE;
		delete process.env.DENTE_ALLOW_DEMO_LOGIN;
		try {
			return await fn();
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevDemoMode === undefined) delete process.env.DENTE_DEMO_MODE;
			else process.env.DENTE_DEMO_MODE = prevDemoMode;
			if (prevShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE;
			else process.env.DENTE_DEMO_SHOWCASE = prevShowcase;
			if (prevAllowDemoLogin === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN;
			else process.env.DENTE_ALLOW_DEMO_LOGIN = prevAllowDemoLogin;
		}
	}

	// =========================================================================
	// 2. ФУНКЦИОНАЛ ДЛЯ ВРАЧА (УТРЕННИЙ ДАЙДЖЕСТ И РЕАЛТАЙМ-ПУШИ)
	// =========================================================================
	describe("2. Doctor Functionality: Shift Morning Digest & Realtime Pushes", () => {
		it("builds morning shift digest cleanly for empty clinic day without fabricating fake patients in production", async () => {
			const digest = await withProductionEnv(() =>
				TelegramStaffCockpitService.buildDoctorMorningDigest({
					organizationId: testOrgId,
					doctorUserId: testDoctorId,
					doctorName: "Д-р Смирнов А.В.",
					dateKey: "2026-10-05",
					crmBaseUrl: "https://crm.example.test",
				}),
			);

			assert.strictEqual(digest.patientCount, 0);
			assert.strictEqual(digest.firstAppointmentTime, null);
			assert.strictEqual(digest.complexCasesCount, 0);
			assert.ok(!digest.text.includes("Смирнова Анна Сергеевна"), "Must never fabricate fake patients in production");

			assert.match(digest.text, /Доброе утро, Д-р Смирнов А\.В\./);
			assert.match(digest.text, /Дайджест смены на 05\.10\.2026/);
			assert.match(digest.text, /На сегодня записей нет|База данных временно недоступна/);

			const flat = digest.replyMarkup.inline_keyboard.flat();
			assert.ok(flat.some((b) => b.text.includes("Расписание на сегодня")));
			assert.ok(flat.some((b) => b.text.includes("Смена принята")));
			assert.ok(flat.some((b) => b.text.includes("Открыть ЭМК в CRM")));
		});

		it("builds morning shift digest with demo appointments ONLY when demo showcase mode is explicitly active", async () => {
			const prevNodeEnv = process.env.NODE_ENV;
			const prevDemo = process.env.DENTE_DEMO_MODE;
			process.env.NODE_ENV = "development";
			process.env.DENTE_DEMO_MODE = "1";
			try {
				const digest = await TelegramStaffCockpitService.buildDoctorMorningDigest({
					organizationId: testOrgId,
					doctorUserId: testDoctorId,
					doctorName: "Д-р Смирнов А.В.",
					dateKey: "2026-10-05",
					crmBaseUrl: "https://crm.example.test",
				});

				assert.ok(digest.patientCount > 0, "Demo showcase mode should render showcase schedule");
				assert.ok(digest.firstAppointmentTime);
				assert.ok(digest.complexCasesCount > 0);
				assert.match(digest.text, /Первый приём:/);
				assert.match(digest.text, /Сложные клинические случаи/);
			} finally {
				process.env.NODE_ENV = prevNodeEnv;
				if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE;
				else process.env.DENTE_DEMO_MODE = prevDemo;
			}
		});

		it("formats realtime event push: Patient Arrived in Hall", () => {
			const push = TelegramStaffCockpitService.buildDoctorEventPush({
				eventType: "patient_arrived",
				doctorUserId: testDoctorId,
				appointmentId: "app-101",
				patientFullName: "Смирнова Анна Сергеевна",
				patientPhone: "+7 (999) 111-22-33",
				time: "14:00",
				crmBaseUrl: "https://crm.example.test",
			});

			assert.strictEqual(push.sanitization.isCompliant, true);
			assert.match(push.safeText, /🛎️ Пациент Смирнова А\.С\. подошла в холл клиники \(визит на 14:00\)/);

			const flat = push.replyMarkup.inline_keyboard.flat();
			const emkBtn = flat.find((b) => b.text.includes("Медкарта в CRM"));
			assert.ok(emkBtn?.url?.includes("/#/patient/record/app-101"));

			const callBtn = flat.find((b) => b.text.includes("Позвонить"));
			assert.strictEqual(callBtn?.url, "tel:+79991112233");

			const ackBtn = flat.find((b) => b.text.includes("Принято"));
			assert.strictEqual(ackBtn?.callback_data, "cockpit:ack:patient_arrived:app-101");
		});

		it("formats realtime event push: Appointment Cancelled by Patient", () => {
			const push = TelegramStaffCockpitService.buildDoctorEventPush({
				eventType: "appointment_cancelled",
				doctorUserId: testDoctorId,
				appointmentId: "app-102",
				patientFullName: "Ковалев Дмитрий",
				time: "16:30",
				crmBaseUrl: "https://crm.example.test",
			});

			assert.strictEqual(push.sanitization.isCompliant, true);
			assert.match(push.safeText, /⚠️ Пациент Ковалев Д\. отменил запись на 16:30 — слот освободился/);

			const flat = push.replyMarkup.inline_keyboard.flat();
			assert.ok(flat.some((b) => b.text.includes("Медкарта в CRM")));
			assert.ok(flat.some((b) => b.callback_data === "cockpit:ack:appointment_cancelled:app-102"));
		});

		it("formats realtime event push: CITO Acute Pain", () => {
			const push = TelegramStaffCockpitService.buildDoctorEventPush({
				eventType: "cito_acute_pain",
				doctorUserId: testDoctorId,
				appointmentId: "app-103",
				patientFullName: "Пациент Неотложный",
				time: "17:00",
				tooth: 46,
				note: "пульпит",
			});

			assert.match(push.safeText, /🚨 CITO: Пациент с острой болью на 17:00 \(зуб 46, пульпит\)/);
			const flat = push.replyMarkup.inline_keyboard.flat();
			assert.ok(flat.some((b) => b.callback_data === "cockpit:ack:cito_acute_pain:app-103"));
		});

		it("formats realtime event push: Lab Work Delivered", () => {
			const push = TelegramStaffCockpitService.buildDoctorEventPush({
				eventType: "lab_work_delivered",
				doctorUserId: testDoctorId,
				patientFullName: "Иванов И.И.",
				time: "12:00",
				labOrderNumber: 142,
				labItemName: "коронка",
			});

			assert.match(push.safeText, /🦷 Зуботехническая лаборатория: коронка по наряду №142 доставлена в клинику/);
			const flat = push.replyMarkup.inline_keyboard.flat();
			assert.ok(flat.some((b) => b.callback_data === "cockpit:ack:lab_work_delivered:142"));
		});
	});

	// =========================================================================
	// 3. ФУНКЦИОНАЛ ДЛЯ ГЛАВВРАЧА И УПРАВЛЯЮЩЕГО (EXECUTIVE DIGEST)
	// =========================================================================
	describe("3. Executive Digest: Evening Financial Report & Low Inventory Alert", () => {
		it("builds honest 0 ₽ executive report on empty clinic day without fabricating 284 500 ₽", async () => {
			const report = await withProductionEnv(() =>
				TelegramStaffCockpitService.buildExecutiveEveningReport({
					organizationId: testOrgId,
					dateKey: "2026-10-04",
					crmBaseUrl: "https://crm.example.test",
				}),
			);

			assert.strictEqual(report.totalRevenueRub, 0, "Empty clinic day must report honest 0 ₽ in production");
			assert.strictEqual(report.cashRevenueRub, 0);
			assert.strictEqual(report.cardRevenueRub, 0);
			assert.strictEqual(report.sbpRevenueRub, 0);
			assert.ok(!report.text.includes("284"), "Must never fabricate 284 500 ₽ in production");
			assert.ok(report.chairOccupancyPercent >= 0 && report.chairOccupancyPercent <= 100);
			assert.ok(report.confirmationRatePercent >= 0 && report.confirmationRatePercent <= 100);

			assert.match(report.text, /Итоговый вечерний отчёт клиники/);
			assert.match(report.text, /Выручка за день:/);
			assert.match(report.text, /Наличные/);
			assert.match(report.text, /Терминал/);
			assert.match(report.text, /СБП/);
			assert.match(report.text, /Загрузка кресел:/);
			assert.match(report.text, /Подтверждение визитов:/);

			const flat = report.replyMarkup.inline_keyboard.flat();
			assert.ok(flat.some((b) => b.text.includes("Полный финансовый отчет в CRM")));
			assert.ok(flat.some((b) => b.text.includes("Отчёт принят")));
		});

		it("reports honest DB unavailability without fabricating 284 500 ₽ or fake Articaine when query fails in production", async () => {
			const invalidOrgId = "not-a-valid-uuid";
			const [report, alert, digest] = await withProductionEnv(() =>
				Promise.all([
					TelegramStaffCockpitService.buildExecutiveEveningReport({
						organizationId: invalidOrgId,
						dateKey: "2026-10-04",
						crmBaseUrl: "https://crm.example.test",
					}),
					TelegramStaffCockpitService.buildLowInventoryAlert({
						organizationId: invalidOrgId,
					}),
					TelegramStaffCockpitService.buildDoctorMorningDigest({
						organizationId: invalidOrgId,
						doctorUserId: testDoctorId,
						doctorName: "Д-р Смирнов А.В.",
						dateKey: "2026-10-05",
					}),
				]),
			);

			assert.strictEqual(report.totalRevenueRub, 0);
			assert.ok(!report.text.includes("284"));
			assert.match(report.text, /База данных временно недоступна/);

			assert.strictEqual(alert.isShortage, false);
			assert.ok(!alert.text.includes("Артикаин"));
			assert.match(alert.text, /База данных временно недоступна/);

			assert.strictEqual(digest.patientCount, 0);
			assert.ok(!digest.text.includes("Смирнова Анна Сергеевна"));
			assert.match(digest.text, /База данных временно недоступна/);
		});

		it("builds demo 284 500 ₽ executive report ONLY when demo showcase mode is enabled", async () => {
			const prevNodeEnv = process.env.NODE_ENV;
			const prevDemo = process.env.DENTE_DEMO_MODE;
			process.env.NODE_ENV = "development";
			process.env.DENTE_DEMO_MODE = "1";
			try {
				const report = await TelegramStaffCockpitService.buildExecutiveEveningReport({
					organizationId: testOrgId,
					dateKey: "2026-10-04",
					crmBaseUrl: "https://crm.example.test",
				});

				assert.strictEqual(report.totalRevenueRub, 284500);
				assert.strictEqual(report.cashRevenueRub, 42000);
				assert.strictEqual(report.cardRevenueRub, 186500);
				assert.strictEqual(report.sbpRevenueRub, 56000);
			} finally {
				process.env.NODE_ENV = prevNodeEnv;
				if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE;
				else process.env.DENTE_DEMO_MODE = prevDemo;
			}
		});

		it("builds critical low inventory alert for anesthetics and consumables", async () => {
			const alert = await TelegramStaffCockpitService.buildLowInventoryAlert({
				organizationId: testOrgId,
				items: [
					{
						name: "Артикаин 1:100 000 (Септанест)",
						category: "anesthesia",
						currentQty: 4,
						minQty: 20,
						unit: "карпул",
					},
					{
						name: "Стерильные смотровые перчатки (M)",
						category: "consumable",
						currentQty: 2,
						minQty: 10,
						unit: "уп",
					},
				],
				crmBaseUrl: "https://crm.example.test",
			});

			assert.strictEqual(alert.isShortage, true);
			assert.strictEqual(alert.anestheticsCount, 1);
			assert.strictEqual(alert.consumablesCount, 1);

			assert.match(alert.text, /Критический остаток на складе/);
			assert.match(alert.text, /Анестетики:/);
			assert.match(alert.text, /Артикаин 1:100 000 \(Септанест\)/);
			assert.match(alert.text, /Расходные материалы:/);
			assert.match(alert.text, /Стерильные смотровые перчатки/);

			const flat = alert.replyMarkup.inline_keyboard.flat();
			assert.ok(flat.some((b) => b.text.includes("Сформировать заказ в CRM")));
			assert.ok(flat.some((b) => b.text.includes("Принято")));
		});

		it("returns normal state without fabricated Articaine/gloves when there is no inventory shortage in production", async () => {
			const emptyInventoryOrgId = "00000000-0000-4000-8000-000000000099";
			const alert = await withProductionEnv(() =>
				TelegramStaffCockpitService.buildLowInventoryAlert({
					organizationId: emptyInventoryOrgId,
				}),
			);

			assert.strictEqual(alert.isShortage, false);
			assert.ok(!alert.text.includes("Артикаин"), "Must never fabricate Articaine shortage in production");
			assert.ok(!alert.text.includes("Перчатки"), "Must never fabricate gloves shortage in production");
		});
	});

	// =========================================================================
	// 4. СОБЛЮДЕНИЕ 323-ФЗ И ЗАЩИТА ВРАЧЕБНОЙ ТАЙНЫ
	// =========================================================================
	describe("4. Compliance with 323-FZ and 152-FZ Medical Secrecy", () => {
		it("formats full Russian names into patient initials", () => {
			assert.strictEqual(formatPatientInitials("Смирнова Анна Сергеевна"), "Смирнова А.С.");
			assert.strictEqual(formatPatientInitials("Ковалев Дмитрий"), "Ковалев Д.");
			assert.strictEqual(formatPatientInitials("Петров"), "Петров");
			assert.strictEqual(formatPatientInitials("+7 (999) 123-45-67"), "");
			assert.strictEqual(formatPatientInitials(""), "");
		});

		it("sanitizes and formats telephone numbers for dial buttons", () => {
			assert.strictEqual(sanitizePhoneForCall("+7 (999) 123-45-67"), "+79991234567");
			assert.strictEqual(sanitizePhoneForCall("89991234567"), "+79991234567");
			assert.strictEqual(sanitizePhoneForCall(null), null);
		});

		it("strips Russian passport series and numbers from text", () => {
			const dirtyText = "Пациент Иванов И.И. паспорт 4510 123456 пришел на приём";
			const result = sanitizeStaffPushFor323FZ(dirtyText);

			assert.strictEqual(result.isCompliant, false);
			assert.ok(result.strippedItems.includes("Паспортные данные"));
			assert.ok(!result.safeText.includes("4510 123456"));
			assert.match(result.safeText, /\[ПАСПОРТ СКРЫТ 152-ФЗ\]/);
			assert.equal(result.safeText.includes("паспорт"), false);

			const colonForm = sanitizeStaffPushFor323FZ("Паспорт:4512 123456");
			assert.equal(colonForm.isCompliant, false);
			assert.equal(colonForm.safeText, "[ПАСПОРТ СКРЫТ 152-ФЗ]");

			const spacedForm = sanitizeStaffPushFor323FZ("паспорт 45 12 123456");
			assert.equal(spacedForm.isCompliant, false);
			assert.equal(spacedForm.safeText, "[ПАСПОРТ СКРЫТ 152-ФЗ]");

			const nonPassport = sanitizeStaffPushFor323FZ("Тел +7 999 123 45 67, ИНН 7707083893, дата 26.12.2026");
			assert.equal(nonPassport.isCompliant, true);
			assert.equal(nonPassport.safeText, "Тел +7 999 123 45 67, ИНН 7707083893, дата 26.12.2026");
		});

		it("strips SNILS numbers from text", () => {
			const dirtyText = "СНИЛС пациента: 123-456-789 01";
			const result = sanitizeStaffPushFor323FZ(dirtyText);

			assert.strictEqual(result.isCompliant, false);
			assert.ok(result.strippedItems.includes("СНИЛС"));
			assert.ok(!result.safeText.includes("123-456-789 01"));
			assert.match(result.safeText, /\[СНИЛС СКРЫТ 152-ФЗ\]/);
		});

		it("strips 16-digit OMS insurance policies", () => {
			const dirtyText = "Полис ОМС: 1234567890123456 вложен";
			const result = sanitizeStaffPushFor323FZ(dirtyText);

			assert.strictEqual(result.isCompliant, false);
			assert.ok(result.strippedItems.includes("Полис ОМС"));
			assert.ok(!result.safeText.includes("1234567890123456"));
			assert.match(result.safeText, /\[ПОЛИС ОМС СКРЫТ\]/);
		});

		it("strips sensitive somatic diagnoses (HIV, Hepatitis, Tuberculosis, Oncology)", () => {
			const dirtyText = "Внимание: у пациента сопутствующий гепатит C и ВИЧ";
			const result = sanitizeStaffPushFor323FZ(dirtyText);

			assert.strictEqual(result.isCompliant, false);
			assert.ok(result.strippedItems.includes("Соматический диагноз особой тайны"));
			assert.ok(!result.safeText.includes("гепатит"));
			assert.ok(!result.safeText.includes("ВИЧ"));
			assert.match(result.safeText, /\[МЕДТАЙНА 323-ФЗ: см\. в ЭМК\]/);
		});

		it("preserves safe text and returns isCompliant: true for clean pushes", () => {
			const cleanText = "🛎️ Пациент Смирнова А.С. подошла в холл клиники (визит на 14:00).";
			const result = sanitizeStaffPushFor323FZ(cleanText);

			assert.strictEqual(result.isCompliant, true);
			assert.strictEqual(result.strippedItems.length, 0);
			assert.strictEqual(result.safeText, cleanText);
		});
	});

	// =========================================================================
	// 5. ИНТЕРАКТИВНЫЕ 1-КЛИК CALLBACK-КНОПКИ
	// =========================================================================
	describe("5. Interactive 1-Click Callback Query Protocol & Strict RBAC", () => {
		const chiefId = "00000000-0000-0000-0000-000000000010";
		const adminId = "00000000-0000-0000-0000-000000000011";
		const chiefChatId = "990001";
		const doctorChatId = "990002";
		const adminChatId = "990003";

		async function linkStaff(staffUserId: string, role: string, fullName: string, chatId: string) {
			const tok = await TelegramStaffCockpitService.generateStaffAuthToken({
				organizationId: testOrgId,
				clinicId: testClinicId,
				staffUserId,
				role,
				fullName,
			});
			const auth = await TelegramStaffCockpitService.handleStaffAuthStart({
				organizationId: testOrgId,
				chatId,
				chatFingerprint: `fp_${chatId}`,
				startPayload: tok.token,
				allowInMemoryChatLinkFallback: true,
			});
			assert.strictEqual(auth.success, true);
		}

		it("handles cockpit:ack:... button press for linked staff and confirms receipt", async () => {
			await linkStaff(testDoctorId, "doctor", "Петрова Анна Сергеевна", doctorChatId);
			const res = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: doctorChatId,
				callbackData: "cockpit:ack:patient_arrived:app-101",
			});

			assert.strictEqual(res.handled, true);
			assert.strictEqual(res.ok, true);
			assert.match(res.responseText, /Подтверждено: статус обновлён в CRM клиники/);
			assert.equal(/\bDENTE\b/i.test(res.responseText), false);
		});

		it("handles cockpit:doctor_schedule, doctor_digest, tomorrow with real UUID staffUserId", async () => {
			await linkStaff(testDoctorId, "doctor", "Петрова Анна Сергеевна", doctorChatId);
			for (const cb of ["cockpit:doctor_schedule", "cockpit:doctor_digest", "cockpit:tomorrow"]) {
				const res = await TelegramStaffCockpitService.handleCockpitCallback({
					organizationId: testOrgId,
					chatId: doctorChatId,
					callbackData: cb,
				});
				assert.strictEqual(res.handled, true);
				assert.strictEqual(res.ok, true);
				assert.ok(res.responseText.includes("Петрова Анна Сергеевна"));
				assert.ok(res.replyMarkup?.inline_keyboard);
			}
		});

		it("handles cockpit:shift_ack:... callback and confirms shift start", async () => {
			await linkStaff(testDoctorId, "doctor", "Петрова Анна Сергеевна", doctorChatId);
			const res = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: doctorChatId,
				callbackData: "cockpit:shift_ack:2026-10-05",
			});

			assert.strictEqual(res.handled, true);
			assert.strictEqual(res.ok, true);
			assert.match(res.responseText, /Смена на 2026-10-05 принята/);
		});

		it("allows cockpit:executive_fin and chair_occupancy ONLY for owner/chief_doctor and blocks administrator/dentist/unlinked", async () => {
			await linkStaff(chiefId, "owner", "Смирнов Алексей Викторович", chiefChatId);
			await linkStaff(adminId, "administrator", "Регистратор Мария", adminChatId);
			await linkStaff(testDoctorId, "doctor", "Петрова Анна Сергеевна", doctorChatId);

			const ownerFin = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: chiefChatId,
				callbackData: "cockpit:executive_fin",
			});
			assert.strictEqual(ownerFin.handled, true);
			assert.strictEqual(ownerFin.ok, true);
			assert.match(ownerFin.responseText, /Итоговый вечерний отчёт клиники/);

			const ownerChairs = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: chiefChatId,
				callbackData: "cockpit:chair_occupancy",
			});
			assert.strictEqual(ownerChairs.handled, true);
			assert.strictEqual(ownerChairs.ok, true);
			assert.match(ownerChairs.responseText, /Загрузка кресел клиники/);

			const adminDenied = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: adminChatId,
				callbackData: "cockpit:executive_fin",
			});
			assert.strictEqual(adminDenied.handled, true);
			assert.strictEqual(adminDenied.ok, false);
			assert.match(adminDenied.responseText, /Доступ ограничен/);

			const doctorDenied = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: doctorChatId,
				callbackData: "cockpit:executive_fin",
			});
			assert.strictEqual(doctorDenied.handled, true);
			assert.strictEqual(doctorDenied.ok, false);

			const unlinkedDenied = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: "unlinked-chat-777",
				callbackData: "cockpit:executive_fin",
			});
			assert.strictEqual(unlinkedDenied.handled, true);
			assert.strictEqual(unlinkedDenied.ok, false);
		});

		it("handles cockpit:hall_patients and cockpit:stock_alert for linked staff", async () => {
			await linkStaff(adminId, "administrator", "Регистратор Мария", adminChatId);
			const hallRes = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: adminChatId,
				callbackData: "cockpit:hall_patients",
			});
			assert.strictEqual(hallRes.handled, true);
			assert.strictEqual(hallRes.ok, true);
			assert.match(hallRes.responseText, /Пациенты в холле и в креслах/);

			const stockRes = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: adminChatId,
				callbackData: "cockpit:stock_alert",
			});
			assert.strictEqual(stockRes.handled, true);
			assert.strictEqual(stockRes.ok, true);
			assert.match(stockRes.responseText, /склад/i);
		});

		it("builds role menu keyboards without DENTE branding or desktop emoji", () => {
			for (const role of ["chief_doctor", "dentist", "administrator", "assistant", "manager"] as const) {
				const kb = TelegramStaffCockpitService.buildStaffRoleMenuKeyboard(
					role,
					"https://crm.example.test",
					{ isSoloDoctor: role === "dentist" },
				);
				const serialized = JSON.stringify(kb);
				assert.equal(serialized.includes("DENTE"), false, `Role ${role} leaked DENTE`);
				assert.equal(serialized.includes("🖥️"), false, `Role ${role} leaked emoji`);
			}
		});

		it("ignores non-cockpit callbacks gracefully", async () => {
			const res = await TelegramStaffCockpitService.handleCockpitCallback({
				organizationId: testOrgId,
				chatId: "12345",
				callbackData: "unrelated:callback:data",
			});

			assert.strictEqual(res.handled, false);
		});
	});
});

function flatButtons(buttons: Array<{ text: string }>, search: string): boolean {
	return buttons.some((b) => b.text.toLowerCase().includes(search.toLowerCase()));
}
