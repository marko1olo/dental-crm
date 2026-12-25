/**
 * auth08wProfilePinSessionsAndLoginRecovery6G.test.tsx — Фронтенд 6Г-тесты волны 08W-A.
 *
 * Проверяет:
 * 1. `ProfilePinSection` рендерит поле подтверждения (`oldPin` и режим `currentPassword`),
 *    принимает 4–12 цифр (`maxLength={12}`, `inputMode="numeric"`), и `updateMyPinApi` шлёт реальный payload.
 * 2. `ProfileSessionsSection` и `StaffSecurityStatusAndSessions` форматируют User-Agent в человекочитаемый вид
 *    (0 сырого `Mozilla/5.0`), форматируют время строго в `clinicTimezone` (3 пояса + guard на `Invalid Date` → `"—"`),
 *    маркируют текущую сессию как «Это устройство» без кнопки «Завершить» и вызывают `revokeSingleAuthSessionApi`.
 * 3. `StaffSecurityPasswordSection`: `generateStrongTemporaryPassword` генерирует 12+ символов с разным регистром
 *    и цифрами без путаных `0/O/l/1/I`, а `StaffSecurityPinSection` рендерит кнопку «Снять блокировку PIN» и вызывает `unlockStaffPinLockoutApi`.
 * 4. `ForgotPasswordHelpPanel`, `UserLogin`, `ClinicLogin`, `StaffPinPad` и `DoctorPrivacyShield`:
 *    шаг «Забыли пароль?» и «Забыли PIN? Войти по паролю» без технического жаргона (`curl`, `ADMIN_SETUP_KEY`, `.env`, `UUID`, `API`).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { StaffProfileExtended } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClinicLogin } from "../components/auth/ClinicLogin";
import { DoctorPrivacyShield } from "../components/auth/DoctorPrivacyShield";
import { ForgotPasswordHelpPanel } from "../components/auth/ForgotPasswordHelpPanel";
import { StaffPinPad } from "../components/auth/StaffPinPad";
import { UserLogin } from "../components/auth/UserLogin";
import {
	isValidProfilePin,
	ProfilePinSection,
	sanitizeProfilePinInput,
} from "../components/settings/profile/ProfilePinSection";
import {
	formatReadableDeviceLabel,
	formatSessionLocationIp,
	formatSessionTimestampInClinicTz,
	ProfileSessionsSection,
} from "../components/settings/profile/ProfileSessionsSection";
import {
	generateStrongTemporaryPassword,
	StaffSecurityPasswordSection,
} from "../components/settings/staff/security/StaffSecurityPasswordSection";
import { StaffSecurityPinSection } from "../components/settings/staff/security/StaffSecurityPinSection";
import { StaffSecurityStatusAndSessions } from "../components/settings/staff/security/StaffSecurityStatusAndSessions";
import { ClinicBrandingProvider } from "../providers/ClinicBrandingProvider";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import {
	revokeSingleAuthSessionApi,
	unlockStaffPinLockoutApi,
	updateMyPinApi,
} from "../services/authApi";

const ORIGINAL_FETCH = globalThis.fetch;

const SAMPLE_STAFF: StaffProfileExtended = {
	id: "11111111-1111-4111-8111-111111111111",
	fullName: "Иванова Мария Сергеевна",
	role: "doctor",
	email: "ivanova@clinic.ru",
	phone: "+7 999 111-22-33",
	active: true,
};

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	resetInMemoryAuthTokens();
});

describe("08W-A Frontend 6G — ProfilePin, Sessions, StaffSecurity, Login Recovery & PIN Fallback", () => {
	it("1. ProfilePinSection renders verification input (oldPin & currentPassword), accepts 4-12 digits, and updateMyPinApi sends exact payload", async () => {
		const oldPinHtml = renderToStaticMarkup(
			React.createElement(ProfilePinSection, { defaultConfirmMethod: "old_pin" }),
		);
		assert.ok(oldPinHtml.includes('data-testid="input-profile-pin-old"'), "Must render oldPin input");
		assert.ok(oldPinHtml.includes('data-testid="input-profile-pin-new"'), "Must render newPin input");
		assert.ok(oldPinHtml.includes('maxLength="12"') || oldPinHtml.includes('maxlength="12"'), "Must allow up to 12 digits");
		assert.ok(oldPinHtml.includes('inputMode="numeric"') || oldPinHtml.includes('inputmode="numeric"'), "Must use numeric keypad");

		const passwordModeHtml = renderToStaticMarkup(
			React.createElement(ProfilePinSection, { defaultConfirmMethod: "password" }),
		);
		assert.ok(
			passwordModeHtml.includes('data-testid="input-profile-pin-current-password"'),
			"Must render currentPassword input when password confirmation mode is active",
		);

		assert.equal(sanitizeProfilePinInput("12a34-5678901234"), "123456789012");
		assert.equal(isValidProfilePin("123"), false);
		assert.equal(isValidProfilePin("1234"), true);
		assert.equal(isValidProfilePin("123456"), true);
		assert.equal(isValidProfilePin("123456789012"), true);
		assert.equal(isValidProfilePin("1234567890123"), false);

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok-08w");
		const sentBodies: Array<Record<string, unknown>> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			assert.ok(url.endsWith("/api/auth/user/update-pin"));
			const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			sentBodies.push(parsed);
			return new Response(JSON.stringify({ ok: true, message: "PIN-код установлен." }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const res1 = await updateMyPinApi({ oldPin: "1234", newPin: "556677" });
		assert.equal(res1.ok, true);
		const res2 = await updateMyPinApi({ currentPassword: "MySecretPassword1", newPin: "654321" });
		assert.equal(res2.ok, true);
		assert.deepEqual(sentBodies[0], { newPin: "556677", oldPin: "1234" });
		assert.deepEqual(sentBodies[1], { newPin: "654321", currentPassword: "MySecretPassword1" });
	});

	it("2. ProfileSessionsSection & StaffSecurityStatusAndSessions format UA/time in 3 clinic timezones + Invalid Date safe and revoke single session", async () => {
		// 2026-12-24T20:30:00.000Z -> Moscow (UTC+3): 24.12.2026 23:30; Yekaterinburg (UTC+5): 25.12.2026 01:30; Vladivostok (UTC+10): 25.12.2026 06:30
		const instant = "2026-12-24T20:30:00.000Z";
		assert.equal(formatSessionTimestampInClinicTz(instant, "Europe/Moscow"), "24.12.2026 23:30");
		assert.equal(formatSessionTimestampInClinicTz(instant, "Asia/Yekaterinburg"), "25.12.2026 01:30");
		assert.equal(formatSessionTimestampInClinicTz(instant, "Asia/Vladivostok"), "25.12.2026 06:30");
		assert.equal(formatSessionTimestampInClinicTz("not-a-valid-date", "Europe/Moscow"), "—");
		assert.equal(formatSessionTimestampInClinicTz(null, "Europe/Moscow"), "—");

		// Human-readable UA parser (0 raw Mozilla/5.0)
		assert.equal(
			formatReadableDeviceLabel(
				null,
				"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
			),
			"Chrome · Windows",
		);
		assert.equal(
			formatReadableDeviceLabel(null, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1"),
			"Safari · iPhone",
		);
		assert.equal(formatReadableDeviceLabel(null, "DenteDesktop Electron/32.0 (Windows)"), "Приложение DENTE · Windows");
		assert.equal(formatSessionLocationIp("127.0.0.1"), "Локальный вход");

		const profileSessionsHtml = renderToStaticMarkup(
			React.createElement(ProfileSessionsSection, {
				clinicTimezone: "Asia/Vladivostok",
				skipInitialFetch: true,
				initialSessions: [
					{
						id: "row-cur",
						sessionKey: "sess-current",
						deviceLabel: null,
						ipAddress: "127.0.0.1",
						userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0",
						expiresAt: "2026-12-30T00:00:00.000Z",
						revokedAt: null,
						revokedReason: null,
						lastSeenAt: instant,
						createdAt: instant,
						isCurrent: true,
					},
					{
						id: "row-other",
						sessionKey: "sess-phone",
						deviceLabel: "iPhone врача",
						ipAddress: "192.168.1.44",
						userAgent: "Mozilla/5.0 (iPhone) Safari/604.1",
						expiresAt: "2026-12-30T00:00:00.000Z",
						revokedAt: null,
						revokedReason: null,
						lastSeenAt: instant,
						createdAt: instant,
						isCurrent: false,
					},
				],
			}),
		);
		assert.ok(profileSessionsHtml.includes("Chrome · Windows"));
		assert.ok(profileSessionsHtml.includes("25.12.2026 06:30"));
		assert.ok(profileSessionsHtml.includes("Это устройство"));
		assert.equal(profileSessionsHtml.includes("Mozilla/5.0"), false);
		assert.equal(profileSessionsHtml.includes('data-testid="btn-revoke-session-sess-current"'), false);
		assert.ok(profileSessionsHtml.includes('data-testid="btn-revoke-session-sess-phone"'));

		const staffSessionsHtml = renderToStaticMarkup(
			React.createElement(StaffSecurityStatusAndSessions, {
				staffMember: SAMPLE_STAFF,
				clinicTimezone: "Asia/Yekaterinburg",
				skipInitialFetch: true,
				initialSessions: [
					{
						sessionId: "staff-sess-2",
						deviceLabel: null,
						ipAddress: "10.0.0.12",
						userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X) Firefox/130.0",
						status: "online",
						connectedAt: instant,
						lastActivityAt: instant,
						isCurrent: false,
					},
				],
			}),
		);
		assert.ok(staffSessionsHtml.includes("Firefox · Mac"));
		assert.ok(staffSessionsHtml.includes("25.12.2026 01:30"));
		assert.ok(staffSessionsHtml.includes('data-testid="btn-revoke-staff-session-staff-sess-2"'));

		// Single session DELETE API call
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok-08w");
		let capturedMethod = "";
		let capturedUrl = "";
		globalThis.fetch = async (input, init) => {
			capturedMethod = init?.method ?? "";
			capturedUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			return new Response(
				JSON.stringify({ ok: true, revokedCount: 1, wsDisconnected: 0 }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};
		const delRes = await revokeSingleAuthSessionApi("sess-phone");
		assert.equal(capturedMethod, "DELETE");
		assert.ok(capturedUrl.endsWith("/api/auth/sessions/sess-phone"));
		assert.equal(delRes.revokedCount, 1);
	});

	it("3. StaffSecurityPasswordSection generator & StaffSecurityPinSection unlock-pin button", async () => {
		const generatedSet = new Set<string>();
		for (let i = 0; i < 10; i += 1) {
			const pw = generateStrongTemporaryPassword(12);
			assert.equal(pw.length, 12);
			assert.match(pw, /[A-Z]/, "Must contain uppercase");
			assert.match(pw, /[a-z]/, "Must contain lowercase");
			assert.match(pw, /[2-9]/, "Must contain digits");
			assert.equal(/[0Ol1I]/.test(pw), false, `Confusing characters forbidden: ${pw}`);
			generatedSet.add(pw);
		}
		assert.ok(generatedSet.size >= 8, "Generator must produce varied passwords");

		const pwSectionHtml = renderToStaticMarkup(
			React.createElement(StaffSecurityPasswordSection, { staffMember: SAMPLE_STAFF }),
		);
		assert.ok(pwSectionHtml.includes('data-testid="btn-staff-security-generate-password"'));
		assert.ok(pwSectionHtml.includes("Сгенерировать пароль"));

		const pinSectionHtml = renderToStaticMarkup(
			React.createElement(StaffSecurityPinSection, { staffMember: SAMPLE_STAFF }),
		);
		assert.ok(pinSectionHtml.includes('data-testid="btn-staff-security-unlock-pin"'));
		assert.ok(pinSectionHtml.includes("Снять блокировку PIN"));

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "owner-tok");
		let unlockUrl = "";
		globalThis.fetch = async (input) => {
			unlockUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			return new Response(
				JSON.stringify({ ok: true, message: "Блокировка PIN-кода снята." }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};
		const unlockRes = await unlockStaffPinLockoutApi(SAMPLE_STAFF.id);
		assert.equal(unlockRes.ok, true);
		assert.ok(unlockUrl.endsWith(`/api/auth/staff/${SAMPLE_STAFF.id}/unlock-pin`));
	});

	it("4. Login recovery panel, ClinicLogin 8-char hint, and PIN-to-password fallback contain zero tech jargon", () => {
		const userRecoveryHtml = renderToStaticMarkup(
			React.createElement(ForgotPasswordHelpPanel, { mode: "user", onBack: () => {} }),
		);
		const clinicRecoveryHtml = renderToStaticMarkup(
			React.createElement(ForgotPasswordHelpPanel, { mode: "clinic", onBack: () => {} }),
		);
		for (const html of [userRecoveryHtml, clinicRecoveryHtml]) {
			assert.ok(html.includes("Восстановление доступа"));
			assert.ok(html.includes("Если вы сотрудник клиники"));
			assert.ok(html.includes("Если вы владелец клиники"));
			for (const forbidden of ["curl", "ADMIN_SETUP_KEY", ".env", "UUID", "API"]) {
				assert.equal(html.includes(forbidden), false, `Forbidden jargon leaked: ${forbidden}`);
			}
		}

		const userLoginHtml = renderToStaticMarkup(
			React.createElement(
				ClinicBrandingProvider,
				{ mode: "standalone", scopeToContainer: true },
				React.createElement(UserLogin, {
					onSuccess: () => {},
					onSwitchToRegister: () => {},
				}),
			),
		);
		assert.ok(userLoginHtml.includes('data-testid="user-login-forgot-password-btn"'));
		assert.ok(userLoginHtml.includes("От 8 символов"));

		const clinicLoginHtml = renderToStaticMarkup(
			React.createElement(ClinicLogin, {
				onLoginSuccess: () => {},
			}),
		);
		assert.ok(clinicLoginHtml.includes('data-testid="clinic-login-forgot-password-btn"'));
		assert.ok(clinicLoginHtml.includes("От 8 символов"));
		assert.equal(clinicLoginHtml.includes("От 6 знаков"), false);

		const pinPadHtml = renderToStaticMarkup(
			React.createElement(StaffPinPad, {
				staffMembers: [SAMPLE_STAFF],
				staffListLoading: false,
				staffListStatus: 200,
				onUnlockSuccess: () => {},
				onClinicLogout: () => {},
				onRetryStaffList: () => {},
			}),
		);
		assert.ok(pinPadHtml.includes('data-testid="staff-pinpad-forgot-pin-btn"'));
		assert.ok(pinPadHtml.includes("Забыли PIN? Войти по паролю"));

		const shieldHtml = renderToStaticMarkup(
			React.createElement(DoctorPrivacyShield, {
				isOpen: true,
				doctor: { id: SAMPLE_STAFF.id, fullName: SAMPLE_STAFF.fullName, role: "doctor" },
				onUnlock: () => {},
			}),
		);
		assert.ok(shieldHtml.includes('data-testid="privacy-shield-forgot-pin-btn"'));
		assert.ok(shieldHtml.includes("Забыли PIN? Войти по паролю"));
	});
});
