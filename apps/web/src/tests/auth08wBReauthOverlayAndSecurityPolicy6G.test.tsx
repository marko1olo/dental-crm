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
import { StaffSecurityPasswordSection } from "../components/settings/staff/security/StaffSecurityPasswordSection";
import {
	extractFutureAppointmentsCount,
	StaffSecurityStatusAndSessions,
} from "../components/settings/staff/security/StaffSecurityStatusAndSessions";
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
		assert.ok(cardHtml.includes("Срок жизни входа"));
		assert.ok(cardHtml.includes("Одновременно устройств"));
		assert.ok(cardHtml.includes("Я сохранил(а) лист в надёжном месте"));
		assert.ok(cardHtml.includes("Завершить все входы"));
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

	it("4. ForgotPasswordHelpPanel, StaffSecurityPasswordSection (0 бит!) & Offboarding banner", () => {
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
		assert.ok(pwHtml.includes("Ссылка на 15 мин"));
		assert.equal(/\d+\s*бит/.test(pwHtml), false, "Technical bit entropy metric must be removed (08W-A P2)");

		assert.equal(extractFutureAppointmentsCount(JSON.stringify({ futureAppointmentsCount: 3 })), 3);
		assert.equal(
			extractFutureAppointmentsCount(
				JSON.stringify({ data: { offboardingSummary: { futureAppointmentsCount: 7 } } }),
			),
			7,
		);

		const offboardHtml = renderToStaticMarkup(
			React.createElement(StaffSecurityStatusAndSessions, {
				staffMember: { ...SAMPLE_STAFF, active: false },
				initialFutureAppointmentsCount: 4,
				skipInitialFetch: true,
			}),
		);
		assert.ok(offboardHtml.includes('data-testid="staff-offboarding-future-appointments-banner"'));
		assert.ok(offboardHtml.includes("Открыть расписание"));
		assert.ok(offboardHtml.includes("4"));
	});
});
