/**
 * auth08wBReauthOverlayAndSecurityPolicy6G.test.tsx — Фронтенд 6Г-тесты волны 08W-B.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { StaffProfileExtended } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ForgotPasswordHelpPanel } from "../components/auth/ForgotPasswordHelpPanel";
import { MustChangePasswordModal } from "../components/auth/MustChangePasswordModal";
import { ReauthOverlayDialog } from "../components/auth/ReauthOverlay";
import {
	buildOwnerRecoverySheetPrintHtml,
	ClinicSecurityPolicyCard,
} from "../components/settings/access/ClinicSecurityPolicyCard";
import {
	buildEmptyOffboardingSummary,
	buildOffboardingTailRows,
	buildOffboardingToastMessage,
	buildReassignOutcomeMessage,
	extractOffboardingSummary,
	hasOffboardingTails,
	hasReassignableClinicalItems,
} from "../components/settings/staff/security/staffOffboardingHelpers";
import { StaffOffboardingSummaryBanner } from "../components/settings/staff/security/StaffOffboardingSummaryBanner";
import { StaffSecurityPasswordSection } from "../components/settings/staff/security/StaffSecurityPasswordSection";
import { StaffSecurityStatusAndSessions } from "../components/settings/staff/security/StaffSecurityStatusAndSessions";
import {
	fetchStaffOffboardingSummaryApi,
	reassignStaffResponsibilitiesApi,
	type StaffOffboardingSummaryDto,
} from "../services/settingsApi";
import {
	apiAuthFetch,
	isBackgroundPollRequest,
	registerReauthOverlayHandler,
	setCachedAuthTokens,
	unregisterReauthOverlayHandler,
} from "../lib/apiAuthFetch";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
} from "../lib/safeLocalStorage";

const ORIGINAL_FETCH = globalThis.fetch;

const SAMPLE_STAFF: StaffProfileExtended = {
	id: "11111111-1111-4111-8111-111111111111",
	fullName: "Иванова Мария Сергеевна",
	role: "doctor",
	email: "ivanova@clinic.ru",
	phone: "+7 999 111-22-33",
	active: true,
};

const SAMPLE_WORDS = [
	"alpha",
	"bravo",
	"charlie",
	"delta",
	"echo",
	"foxtrot",
	"golf",
	"hotel",
	"india",
	"juliet",
	"kilo",
	"lima",
];

afterEach(() => {
	unregisterReauthOverlayHandler();
	globalThis.fetch = ORIGINAL_FETCH;
	safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	resetInMemoryAuthTokens();
});

describe("08W-B Frontend 6G — ReauthOverlay, MustChangePassword, SecurityPolicy, BIP-39 & Offboarding", () => {
	it("1. apiAuthFetch skips background polls, coalesces concurrent 401s, retries once on same user, and never retries on switched user", async () => {
		assert.equal(isBackgroundPollRequest("/api/notifications/unread"), true);
		assert.equal(isBackgroundPollRequest("/api/heartbeat"), true);
		assert.equal(isBackgroundPollRequest("/api/auth/status"), true);
		assert.equal(
			isBackgroundPollRequest(
				"/api/custom/poll",
				new Headers({ "x-dente-background-poll": "1" }),
			),
			true,
		);
		assert.equal(isBackgroundPollRequest("/api/patients/123/visits"), false);

		// Coalescing + same-user retry
		setCachedAuthTokens({ clinicToken: "clinic-tok", staffToken: "expired-staff-tok" });
		let handlerCalls = 0;
		let fetchCalls = 0;
		const seenTokens: Array<string | null> = [];
		const seenIdemKeys: Array<string | null> = [];

		registerReauthOverlayHandler(async () => {
			handlerCalls += 1;
			await new Promise((r) => setTimeout(r, 15));
			return { outcome: "reauthed_same_user", staffToken: "fresh-staff-tok" };
		});

		globalThis.fetch = async (_input, init) => {
			fetchCalls += 1;
			const headers = new Headers(init?.headers);
			const auth = headers.get("authorization");
			seenTokens.push(auth);
			seenIdemKeys.push(headers.get("idempotency-key"));
			if (auth === "Bearer expired-staff-tok") {
				return new Response(JSON.stringify({ error: "invalid_session" }), { status: 401 });
			}
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		};

		const [res1, res2] = await Promise.all([
			apiAuthFetch("/api/visits/1", { method: "POST", body: "{}" }),
			apiAuthFetch("/api/visits/2", { method: "POST", body: "{}" }),
		]);
		assert.equal(res1.status, 200);
		assert.equal(res2.status, 200);
		assert.equal(handlerCalls, 1, "Concurrent 401s must coalesce onto ONE ReauthOverlay");
		assert.equal(fetchCalls, 4, "Each failed request retries exactly once");
		assert.equal(seenIdemKeys[0], seenIdemKeys[2], "Idempotency-Key must be preserved on retry");

		// Switched user must NOT retry old mutation with new user token
		unregisterReauthOverlayHandler();
		setCachedAuthTokens({ clinicToken: "clinic-tok", staffToken: "old-user-tok" });
		let switchedFetchCalls = 0;
		registerReauthOverlayHandler(async () => ({ outcome: "switched_user" }));
		globalThis.fetch = async () => {
			switchedFetchCalls += 1;
			return new Response("{}", { status: 401 });
		};
		const switchedRes = await apiAuthFetch("/api/visits/3", { method: "POST", body: "{}" });
		assert.equal(switchedRes.status, 401);
		assert.equal(switchedFetchCalls, 1, "Switched user must NEVER replay old user's mutation");

		// Cancelled clears credentials once
		unregisterReauthOverlayHandler();
		setCachedAuthTokens({ clinicToken: "clinic-tok", staffToken: "cancel-tok" });
		registerReauthOverlayHandler(async () => ({ outcome: "cancelled" }));
		const cancelledRes = await apiAuthFetch("/api/visits/4", { method: "GET" });
		assert.equal(cancelledRes.status, 401);
		assert.equal(safeLocalStorageGetItem(DENTE_STAFF_TOKEN_KEY), null);
	});

	it("2. ReauthOverlayDialog & MustChangePasswordModal render clean clinical UI (z-scale, 0 dev jargon, 0 ellipsis)", () => {
		const reauthHtml = renderToStaticMarkup(
			React.createElement(ReauthOverlayDialog, {
				isOpen: true,
				activeUser: { id: SAMPLE_STAFF.id, fullName: SAMPLE_STAFF.fullName, role: "doctor" },
				method: "pin",
				onMethodChange: () => {},
				pinCode: "",
				onPinCodeChange: () => {},
				email: SAMPLE_STAFF.email ?? "",
				onEmailChange: () => {},
				password: "",
				onPasswordChange: () => {},
				showPassword: false,
				onToggleShowPassword: () => {},
				loading: false,
				error: null,
				onSubmit: () => {},
				onCancel: () => {},
			}),
		);
		assert.ok(reauthHtml.includes("Сессия истекла"));
		assert.ok(reauthHtml.includes("Черновик сохранён на экране"));
		assert.ok(reauthHtml.includes('role="dialog"'));
		assert.ok(reauthHtml.includes('aria-modal="true"'));
		assert.equal(reauthHtml.includes("z-[10000]"), false);
		assert.equal(reauthHtml.includes("..."), false);

		const mustChangeHtml = renderToStaticMarkup(
			React.createElement(MustChangePasswordModal, {
				isOpen: true,
				userFullName: SAMPLE_STAFF.fullName,
				onCompleted: () => {},
			}),
		);
		assert.ok(mustChangeHtml.includes("Задайте свой личный пароль"));
		assert.ok(mustChangeHtml.includes("Сохранить пароль"));
		assert.equal(mustChangeHtml.includes("UUID"), false);
		assert.equal(mustChangeHtml.includes("..."), false);
	});

	it("3. ClinicSecurityPolicyCard & BIP-39 A4 print HTML (escapeHtml, break-inside: avoid, NO uppercase CSS)", () => {
		const cardHtml = renderToStaticMarkup(
			React.createElement(ClinicSecurityPolicyCard, {
				clinicTimezone: "Europe/Moscow",
				skipInitialFetch: true,
				initialSnapshot: {
					ok: true,
					policy: { autoLockMinutes: 0, sessionTtlHours: 168, maxConcurrentDevices: 5 },
					clinicMode: "solo_doctor",
					hasOwnerRecoveryKey: true,
					ownerRecoveryKeyGeneratedAt: "2026-12-25T10:00:00.000Z",
					isOwner: true,
				},
				initialGeneratedSheet: {
					ok: true,
					words: SAMPLE_WORDS,
					mnemonic: SAMPLE_WORDS.join(" "),
					generatedAt: "2026-12-25T10:00:00.000Z",
					clinicName: "Клиника <script>alert(1)</script>",
				},
			}),
		);
		assert.ok(cardHtml.includes("Безопасность входов и устройств"));
		assert.ok(cardHtml.includes("Автоблокировка экрана"));
		assert.ok(cardHtml.includes("Время до повторного входа"));
		assert.equal(cardHtml.includes("Срок жизни входа"), false);
		assert.ok(cardHtml.includes("Одновременно устройств"));
		assert.ok(cardHtml.includes("Я сохранил(а) лист в надёжном месте"));
		assert.ok(cardHtml.includes("Выйти на остальных устройствах"));
		assert.ok(cardHtml.includes("кассовые смены не закроются"));
		assert.ok(cardHtml.includes("Завершить сеансы"));
		assert.equal(cardHtml.includes("Закроет смены"), false);
		assert.equal(cardHtml.includes("Завершить все входы"), false);
		assert.ok(cardHtml.includes("При превышении лимита самый старый вход завершится сам"));
		assert.equal(cardHtml.includes("<script>alert(1)</script>"), false);

		const printHtml = buildOwnerRecoverySheetPrintHtml(
			{
				ok: true,
				words: SAMPLE_WORDS,
				mnemonic: SAMPLE_WORDS.join(" "),
				generatedAt: "2026-12-25T10:00:00.000Z",
				clinicName: "Клиника <script>xss</script>",
			},
			"Europe/Moscow",
		);
		assert.ok(printHtml.includes("&lt;script&gt;xss&lt;/script&gt;"));
		assert.equal(printHtml.includes("<script>xss</script>"), false);
		assert.ok(printHtml.includes("break-inside: avoid"));
		assert.equal(/text-transform\s*:\s*uppercase/i.test(printHtml), false);
	});

	it("4. ForgotPasswordHelpPanel, StaffSecurityPasswordSection (0 бит!) & Offboarding banner", async () => {
		const recoveryHtml = renderToStaticMarkup(
			React.createElement(ForgotPasswordHelpPanel, {
				mode: "user",
				initialTab: "owner_bip39",
				onBack: () => {},
			}),
		);
		assert.ok(recoveryHtml.includes("12 слов"));
		assert.ok(recoveryHtml.includes("По коду"));
		assert.ok(recoveryHtml.includes("Запрос"));
		for (const forbidden of ["curl", "ADMIN_SETUP_KEY", ".env", "UUID", "API"]) {
			assert.equal(recoveryHtml.includes(forbidden), false, `Forbidden jargon leaked: ${forbidden}`);
		}

		const pwHtml = renderToStaticMarkup(
			React.createElement(StaffSecurityPasswordSection, {
				staffMember: SAMPLE_STAFF,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.ok(pwHtml.includes("Ссылка для входа на 15 мин"));
		assert.equal(/\d+\s*бит/.test(pwHtml), false, "Technical bit entropy metric must be removed (08W-A P2)");

		const sampleSummary: StaffOffboardingSummaryDto = {
			futureAppointmentsCount: 4,
			futureDoctorAppointmentsCount: 3,
			futureAssistantAppointmentsCount: 1,
			activeTreatmentPlansCount: 2,
			activeInstallmentContractsCount: 1,
			activeInstallmentRemainingKopecks: "7500000",
			activeOrthoCoursesCount: 0,
			orthoUnearnedAdvanceKopecks: "0",
			openLabOrdersCount: 1,
			openLabOrdersCostKopecks: "1250000",
			unpaidPayrollStatementsCount: 0,
			unpaidPayrollPayoutKopecks: "0",
			payrollDebtCarryOverKopecks: "0",
			pendingPayrollClawbacksCount: 0,
			pendingPayrollClawbacksKopecks: "0",
			telegramUnlinkedCount: 1,
			sessionsRevokedCount: 2,
		};
		assert.equal(
			extractOffboardingSummary(JSON.stringify({ futureAppointmentsCount: 3 }))
				?.futureAppointmentsCount,
			3,
		);
		const parsedWrapped = extractOffboardingSummary(
			JSON.stringify({ data: { offboardingSummary: sampleSummary } }),
		);
		assert.deepEqual(parsedWrapped, sampleSummary);
		assert.equal(extractOffboardingSummary("{bad-json"), null);

		// 0px шума для нулей: строки с 0 скрыты
		const tailKeys = buildOffboardingTailRows(sampleSummary).map((row) => row.key);
		assert.deepEqual(tailKeys, ["appointments", "plans", "installments", "labOrders"]);
		assert.equal(hasOffboardingTails(buildEmptyOffboardingSummary(0)), false);
		assert.equal(hasReassignableClinicalItems(buildEmptyOffboardingSummary(0)), false);

		// Тосты без ИИ-слопа "успешно"
		const deactivateToast = buildOffboardingToastMessage(sampleSummary, SAMPLE_STAFF.fullName);
		assert.equal(deactivateToast.tone, "warning");
		assert.equal(deactivateToast.message.includes("успешно"), false);
		assert.ok(deactivateToast.message.includes("завершено сессий: 2") || deactivateToast.message.includes("Завершено сессий: 2"));
		assert.ok(deactivateToast.message.includes("отвязано чатов Telegram: 1"));

		const reassignToast = buildReassignOutcomeMessage({
			ok: true,
			targetDoctorId: "22222222-2222-4222-8222-222222222222",
			targetDoctorName: "Петров Алексей",
			reassignedAppointmentsCount: 2,
			conflictingAppointmentsCount: 1,
			conflictingAppointmentIds: ["33333333-3333-4333-8333-333333333333"],
			reassignedTreatmentPlansCount: 1,
			reassignedOrthoCoursesCount: 0,
			reassignedLabOrdersCount: 1,
			offboardingSummary: sampleSummary,
		});
		assert.equal(reassignToast.tone, "warning");
		assert.equal(reassignToast.message.includes("успешно"), false);
		assert.ok(reassignToast.message.includes("пересечений по времени"));

		// Боевой монтаж с кандидатами-врачами
		const peerDoctor: StaffProfileExtended = {
			...SAMPLE_STAFF,
			id: "22222222-2222-4222-8222-222222222222",
			fullName: "Петров Алексей Игоревич",
			role: "doctor",
			active: true,
		};
		const inactiveAdmin: StaffProfileExtended = {
			...SAMPLE_STAFF,
			id: "44444444-4444-4444-8444-444444444444",
			fullName: "Сидорова Анна",
			role: "administrator",
			active: false,
		};
		const offboardHtml = renderToStaticMarkup(
			React.createElement(StaffSecurityStatusAndSessions, {
				staffMember: { ...SAMPLE_STAFF, active: false },
				staffList: [{ ...SAMPLE_STAFF, active: false }, peerDoctor, inactiveAdmin],
				initialOffboardingSummary: sampleSummary,
				skipInitialFetch: true,
			}),
		);
		assert.ok(offboardHtml.includes('data-testid="staff-offboarding-future-appointments-banner"'));
		assert.ok(offboardHtml.includes("Открыть расписание"));
		assert.ok(offboardHtml.includes("Передать дела"));
		assert.ok(offboardHtml.includes("Доступ отключён"));
		assert.ok(offboardHtml.replace(/\u00a0/g, " ").includes("· остаток 75 000 ₽"));
		assert.equal(offboardHtml.includes("(остаток"), false);
		assert.ok(offboardHtml.includes("whitespace-nowrap"));
		assert.ok(offboardHtml.includes("Передать записи и планы врачу"));
		assert.equal(offboardHtml.includes("ортодонтических"), false, "Zero-count rows must stay hidden");
		assert.equal(offboardHtml.includes("Удержаний по возвратам"), false, "Zero-count rows must stay hidden");
		assert.equal(offboardHtml.includes("успешно"), false);

		// solo_doctor edge-case: нет других врачей -> нет битого select, есть подсказка
		const soloHtml = renderToStaticMarkup(
			React.createElement(StaffSecurityStatusAndSessions, {
				staffMember: { ...SAMPLE_STAFF, active: false },
				staffList: [{ ...SAMPLE_STAFF, active: false }],
				initialOffboardingSummary: sampleSummary,
				skipInitialFetch: true,
			}),
		);
		assert.ok(soloHtml.includes('data-testid="staff-offboarding-no-candidates-hint"'));
		assert.ok(soloHtml.includes("Добавьте врача в разделе «Сотрудники»"));
		assert.equal(soloHtml.includes('data-testid="select-offboarding-target-doctor"'), false);
		assert.equal(soloHtml.includes('data-testid="btn-offboarding-reassign"'), false);

		// Ошибка + Повторить
		const errorHtml = renderToStaticMarkup(
			React.createElement(StaffOffboardingSummaryBanner, {
				summary: null,
				loading: false,
				error: "Нет связи с сервером. Статус сотрудника не изменился — попробуйте повторить.",
				onRetry: () => {},
				reassignCandidates: [],
				isReassigning: false,
				conflictingAppointmentsCount: 0,
				onReassign: () => {},
			}),
		);
		assert.ok(errorHtml.includes('data-testid="staff-offboarding-summary-error"'));
		assert.ok(errorHtml.includes('data-testid="btn-offboarding-retry"'));
		assert.ok(errorHtml.includes("Повторить"));

		// API-клиенты: заголовки, UUIDv7 Idempotency-Key, envelope unwrap, негативы
		setCachedAuthTokens({ clinicToken: "clinic-tok", staffToken: "owner-staff-tok" });
		const capturedRequests: Array<{ url: string; method: string; auth: string | null; idempotencyKey: string | null; body: string }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers);
			capturedRequests.push({
				url,
				method: init?.method ?? "GET",
				auth: headers.get("authorization"),
				idempotencyKey: headers.get("idempotency-key"),
				body: typeof init?.body === "string" ? init.body : "",
			});
			if (url.includes("/offboarding-summary")) {
				return new Response(JSON.stringify({ data: sampleSummary }), { status: 200 });
			}
			return new Response(
				JSON.stringify({
					ok: true,
					targetDoctorId: peerDoctor.id,
					targetDoctorName: peerDoctor.fullName,
					reassignedAppointmentsCount: 3,
					conflictingAppointmentsCount: 0,
					conflictingAppointmentIds: [],
					reassignedTreatmentPlansCount: 2,
					reassignedOrthoCoursesCount: 0,
					reassignedLabOrdersCount: 1,
					offboardingSummary: { ...sampleSummary, futureDoctorAppointmentsCount: 0, activeTreatmentPlansCount: 0, openLabOrdersCount: 0 },
				}),
				{ status: 200 },
			);
		};
		const loadedSummary = await fetchStaffOffboardingSummaryApi(SAMPLE_STAFF.id);
		assert.deepEqual(loadedSummary, sampleSummary);
		const reassigned = await reassignStaffResponsibilitiesApi(SAMPLE_STAFF.id, {
			targetDoctorId: peerDoctor.id,
		});
		assert.equal(reassigned.reassignedAppointmentsCount, 3);
		assert.equal(capturedRequests[0]?.auth, "Bearer owner-staff-tok");
		assert.equal(capturedRequests[1]?.method, "POST");
		assert.equal(capturedRequests[1]?.auth, "Bearer owner-staff-tok");
		assert.match(capturedRequests[1]?.idempotencyKey ?? "", /^[0-9a-f-]{36}$/i);

		// Негативные кейсы: 500 + битый JSON + пустой targetDoctorId
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Сервер временно недоступен" }), { status: 500 });
		await assert.rejects(() => fetchStaffOffboardingSummaryApi(SAMPLE_STAFF.id), /Сервер временно недоступен/);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ futureAppointmentsCount: "invalid" }), { status: 200 });
		await assert.rejects(() => fetchStaffOffboardingSummaryApi(SAMPLE_STAFF.id), /контракту данных/);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Нельзя передать дела самому себе." }), { status: 400 });
		await assert.rejects(
			() => reassignStaffResponsibilitiesApi(SAMPLE_STAFF.id, { targetDoctorId: SAMPLE_STAFF.id }),
			/самому себе/,
		);
		await assert.rejects(
			() => reassignStaffResponsibilitiesApi(SAMPLE_STAFF.id, { targetDoctorId: "" }),
			/Выберите врача-преемника/,
		);
	});
});
