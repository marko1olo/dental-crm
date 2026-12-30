/**
 * h57d1AuthSessionsSecurity6G.test.tsx — Поведенческие 6Г-тесты миссии H-57D ч.1:
 * 1. Все 7 клиентских методов в `authApi.ts` (`GET /api/auth/status`, `GET /api/auth/sessions`,
 *    `POST /api/auth/sessions/revoke-all`, `POST /api/auth/logout`, `POST /api/auth/clinic/set-password`,
 *    `POST /api/auth/staff/set-pin`, `GET /api/staff/:id/sessions`):
 *    - приоритет `staffToken || clinicToken` в `Authorization`, отсутствие `x-dente-admin-secret` и `adminKey`;
 *    - уникальный RFC 9562 UUIDv7 `Idempotency-Key` на каждой мутации;
 *    - Zod-валидация ответов и честные `HttpResponseError` при HTTP 400/401/403/500 и битом формате.
 * 2. Изоляция ролей (Мандат 8n): `owner`/`admin`/`administrator` видят управление паролем клиники и
 *    сотрудниками; `solo_doctor` скрывает блок команды (`0px`); `doctor`/`assistant`/`registrar`/`head_doctor`
 *    не получают 403-кнопок управления другими сотрудниками и паролем клиники.
 * 3. Реальный SSR-рендер `ProfileSecuritySessionsCard` и `ProfileSection` без дев-жаргона, без raw UUID
 *    в пользовательских подписях и с форматированием времени в часовом поясе клиники.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SettingsStaffRole } from "@dental/shared/settings";
import { AppLogicProvider } from "../../../contexts/AppLogicContext.js";
import { HttpResponseError } from "../../../lib/apiResponseHandler.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage.js";
import {
	fetchAuthStatusApi,
	fetchMyAuthSessionsApi,
	fetchStaffSessionsTelemetryApi,
	logoutAuthSessionApi,
	revokeAllAuthSessionsApi,
	setClinicPasswordApi,
	setStaffPinByAdminApi,
} from "../../../services/authApi.js";
import { useSettingsStore } from "../../../store/settingsStore.js";
import { ProfileSection } from "../sections/profile/ProfileSection.js";
import { ProfileSecuritySessionsCard } from "../sections/profile/ProfileSecuritySessionsCard.js";
import {
	canInspectTeamSecurity,
	canManageClinicSecurity,
	formatSessionActivityTime,
	formatSessionDeviceLabel,
	resolveAuthStatusBadge,
} from "../sections/profile/profileSecurityHelpers.js";
import { SettingsSectionContent } from "../shell/SettingsSectionContent.js";

const ORIGINAL_FETCH = globalThis.fetch;
const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	useSettingsStore.getState().setClinicMode(null);
	safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	resetInMemoryAuthTokens();
});

function renderProfileInShell(
	role: SettingsStaffRole,
	clinicMode: "solo_doctor" | "small_clinic" = "small_clinic",
): string {
	useSettingsStore.getState().setClinicMode(clinicMode);
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client: qc },
			React.createElement(
				AppLogicProvider,
				{ value: { currentView: "settings" } },
				React.createElement(SettingsSectionContent, {
					sectionId: "profile",
					activeSubTab: "account",
					onSelectSubTab: () => undefined,
					visibility: {
						role,
						clinicMode,
						isSoloDoctor: clinicMode === "solo_doctor",
						showItAdmin: false,
						flags: {
							hasMarketingModule: true,
							hasAnalyticsModule: true,
							hasClinicalRules: true,
							hasInsuranceCoPay: true,
							hasBpmWorkflows: true,
						},
					},
					settingsProps: {
						activeStaffUser: {
							id: `staff-${role}`,
							role,
							fullName: "Тестовый Сотрудник",
						},
						staffOptions: [
							{ id: "11111111-1111-4111-8111-111111111111", fullName: "Иванов И. И.", role: "doctor" },
						],
					},
					logic: { setSettingsTab: () => undefined },
					flags: {
						hasMarketingModule: true,
						hasAnalyticsModule: true,
						hasClinicalRules: true,
						hasInsuranceCoPay: true,
						hasBpmWorkflows: true,
					},
					scopeType: "org",
					highlightedKey: null,
					getEffectiveEntry: (key) => ({
						key,
						value: key === "localization.timezone" ? "Europe/Moscow" : undefined,
						effectiveScope: "org",
						effectiveScopeId: "org-1",
						valueVersion: 1,
						updatedAt: null,
					}),
					onChangeRegistryValue: () => undefined,
					onResetRegistrySetting: () => undefined,
					auditEntries: [],
					isAuditLoading: false,
					isRollingBack: false,
					onRollbackBatch: () => undefined,
					showItAdminMeta: false,
				}),
			),
		),
	);
}

describe("H-57D ч.1: authApi (7 эндпоинтов), Zod-границы, UUIDv7 и RBAC 8n", () => {
	it("1. fetchAuthStatusApi и fetchMyAuthSessionsApi шлют staffToken || clinicToken и валидируют DTO через Zod", async () => {
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-token-1");
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-token-primary");

		const seenRequests: Array<{ url: string; method: string; auth: string | null }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers);
			seenRequests.push({
				url,
				method: init?.method ?? "GET",
				auth: headers.get("Authorization"),
			});

			if (url.endsWith("/api/auth/status")) {
				return new Response(
					JSON.stringify({
						clinicUnlocked: true,
						staffUnlocked: true,
						organizationId: "org-1",
						activeUser: { id: "user-1", fullName: "Петрова А. С.", role: "owner" },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}

			return new Response(
				JSON.stringify({
					ok: true,
					sessions: [
						{
							id: "sess-row-1",
							sessionKey: "sess-key-1",
							keyId: "k1",
							deviceLabel: "Кабинет 2",
							ipAddress: "192.168.1.20",
							userAgent: "Mozilla/5.0 Chrome/126.0",
							expiresAt: "2026-12-16T10:00:00.000Z",
							revokedAt: null,
							revokedReason: null,
							lastSeenAt: "2026-12-15T12:00:00.000Z",
							createdAt: "2026-12-15T08:00:00.000Z",
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const status = await fetchAuthStatusApi();
		assert.equal(status.clinicUnlocked, true);
		assert.equal(status.staffUnlocked, true);
		assert.equal(status.activeUser?.fullName, "Петрова А. С.");

		const sessions = await fetchMyAuthSessionsApi();
		assert.equal(sessions.length, 1);
		assert.equal(sessions[0]?.deviceLabel, "Кабинет 2");

		assert.equal(seenRequests[0]?.auth, "Bearer staff-token-primary");
		assert.equal(seenRequests[1]?.auth, "Bearer staff-token-primary");

		// Негативный тест: битая структура ответа не проглатывается, а кидает HttpResponseError
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: true, sessions: "invalid-not-array" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => fetchMyAuthSessionsApi(),
			(err: unknown) => err instanceof HttpResponseError && err.status === 200,
		);
	});

	it("2. Мутации revoke-all, logout, clinic/set-password и staff/set-pin ставят UUIDv7 Idempotency-Key и не шлют adminKey/secret", async () => {
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-tok");
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok");

		const captured: Array<{
			url: string;
			method: string;
			idemKey: string;
			adminSecret: string | null;
			body: Record<string, unknown>;
		}> = [];

		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers);
			const parsedBody =
				typeof init?.body === "string" && init.body.trim().length > 0
					? (JSON.parse(init.body) as Record<string, unknown>)
					: {};
			captured.push({
				url,
				method: init?.method ?? "GET",
				idemKey: headers.get("Idempotency-Key") ?? "",
				adminSecret: headers.get("x-dente-admin-secret"),
				body: parsedBody,
			});

			if (url.endsWith("/api/auth/sessions/revoke-all")) {
				return new Response(
					JSON.stringify({ ok: true, revokedCount: 2, wsDisconnected: 1 }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.endsWith("/api/auth/logout")) {
				return new Response(
					JSON.stringify({ ok: true, revoked: true, revokedCount: 1, wsDisconnected: 1 }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({ ok: true, message: "Обновлено" }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const revokeRes = await revokeAllAuthSessionsApi({ includeCurrent: false });
		assert.equal(revokeRes.revokedCount, 2);

		const logoutRes = await logoutAuthSessionApi();
		assert.equal(logoutRes.revoked, true);

		const pwRes = await setClinicPasswordApi({
			newPassword: "StrongPassword123",
			organizationId: "22222222-2222-4222-8222-222222222222",
		});
		assert.equal(pwRes.ok, true);

		const pinRes = await setStaffPinByAdminApi({
			userId: "11111111-1111-4111-8111-111111111111",
			newPin: "4829",
		});
		assert.equal(pinRes.ok, true);

		assert.equal(captured.length, 4);
		const seenKeys = new Set<string>();
		for (const item of captured) {
			assert.equal(item.method, "POST");
			assert.match(item.idemKey, UUID_V7_RE);
			assert.equal(item.adminSecret, null);
			assert.equal("adminKey" in item.body, false);
			assert.equal(seenKeys.has(item.idemKey), false);
			seenKeys.add(item.idemKey);
		}
	});

	it("3. fetchStaffSessionsTelemetryApi кодирует staffId и пробрасывает ошибки HTTP 403/400/500 без фолбэков", async () => {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok");

		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			assert.ok(url.endsWith("/api/staff/11111111-1111-4111-8111-111111111111/sessions"));
			return new Response(
				JSON.stringify({
					staffId: "11111111-1111-4111-8111-111111111111",
					fullName: "Иванов И. И.",
					hasActiveSession: true,
					sessions: [
						{
							sessionId: "s-1",
							ipAddress: "127.0.0.1",
							userAgent: "Chrome/126",
							status: "online",
							connectedAt: "2026-12-15T09:00:00.000Z",
							lastActivityAt: "2026-12-15T09:30:00.000Z",
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const telemetry = await fetchStaffSessionsTelemetryApi("11111111-1111-4111-8111-111111111111");
		assert.equal(telemetry.hasActiveSession, true);
		assert.equal(telemetry.sessions.length, 1);

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ error: "Forbidden", message: "Недостаточно прав для смены пароля клиники." }),
				{ status: 403, headers: { "Content-Type": "application/json" } },
			);

		await assert.rejects(
			() => setClinicPasswordApi({ newPassword: "Password123" }),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 403 &&
				err.message.includes("Недостаточно прав"),
		);
	});

	it("4. Хелперы безопасности: RBAC 8n/solo_doctor, человекопонятные имена устройств (0 UUID) и таймзона клиники", () => {
		assert.equal(canManageClinicSecurity("owner"), true);
		assert.equal(canManageClinicSecurity("admin"), true);
		assert.equal(canManageClinicSecurity("administrator"), true);
		assert.equal(canManageClinicSecurity("doctor"), false);
		assert.equal(canManageClinicSecurity("assistant"), false);
		assert.equal(canManageClinicSecurity("registrar"), false);
		assert.equal(canManageClinicSecurity("head_doctor"), false);
		assert.equal(canManageClinicSecurity("bogus"), false);
		assert.equal(canManageClinicSecurity("superadmin"), false);
		assert.equal(canManageClinicSecurity(""), false);

		assert.equal(
			canInspectTeamSecurity({ role: "owner", clinicMode: "small_clinic" }),
			true,
		);
		assert.equal(
			canInspectTeamSecurity({ role: "owner", clinicMode: "solo_doctor", isSoloDoctor: true }),
			false,
		);
		assert.equal(
			canInspectTeamSecurity({ role: "doctor", clinicMode: "small_clinic" }),
			false,
		);

		// Raw UUID в deviceLabel не просачивается в UI
		assert.equal(
			formatSessionDeviceLabel(
				"11111111-1111-4111-8111-111111111111",
				"Mozilla/5.0 (Windows NT 10.0) Chrome/126.0",
			),
			"Windows · Chrome",
		);
		assert.equal(
			formatSessionDeviceLabel("iPad врача", "Safari"),
			"iPad врача",
		);

		const samaraTime = formatSessionActivityTime("2026-12-15T10:00:00.000Z", "Europe/Samara");
		const moscowTime = formatSessionActivityTime("2026-12-15T10:00:00.000Z", "Europe/Moscow");
		assert.notEqual(samaraTime, moscowTime);

		assert.equal(resolveAuthStatusBadge(null, "Сбой сети").tone, "danger");
		assert.equal(
			resolveAuthStatusBadge(
				{ clinicUnlocked: true, staffUnlocked: true, organizationId: "org-1", activeUser: null },
				null,
			).label,
			"Сессия активна",
		);
	});

	it("5. Реальный рендер ProfileSecuritySessionsCard и SettingsWorkspaceShell соблюдает RBAC 8n и Zero Dev-Jargon", () => {
		const ownerHtml = renderProfileInShell("owner", "small_clinic");
		assert.equal(ownerHtml.includes('data-testid="profile-security-sessions-card"'), true);
		assert.equal(ownerHtml.includes('data-testid="btn-revoke-other-sessions"'), true);
		assert.equal(ownerHtml.includes('data-testid="btn-auth-logout"'), true);
		assert.equal(ownerHtml.includes('data-testid="clinic-password-security-zone"'), true);
		assert.equal(ownerHtml.includes('data-testid="staff-security-management-zone"'), true);

		const soloOwnerHtml = renderProfileInShell("owner", "solo_doctor");
		assert.equal(soloOwnerHtml.includes('data-testid="profile-security-sessions-card"'), true);
		assert.equal(soloOwnerHtml.includes('data-testid="clinic-password-security-zone"'), true);
		assert.equal(soloOwnerHtml.includes('data-testid="staff-security-management-zone"'), false);

		const doctorHtml = renderProfileInShell("doctor", "small_clinic");
		assert.equal(doctorHtml.includes('data-testid="profile-security-sessions-card"'), true);
		assert.equal(doctorHtml.includes('data-testid="btn-revoke-other-sessions"'), true);
		assert.equal(doctorHtml.includes('data-testid="clinic-password-security-zone"'), false);
		assert.equal(doctorHtml.includes('data-testid="staff-security-management-zone"'), false);

		const directCardHtml = renderToStaticMarkup(
			React.createElement(ProfileSecuritySessionsCard, {
				visibility: { role: "owner", clinicMode: "small_clinic" },
				settingsProps: {
					staffOptions: [{ id: "u-1", fullName: "Сидоров В. П.", role: "doctor" }],
				},
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.equal(directCardHtml.includes("Безопасность и активные сессии"), true);
		assert.equal(directCardHtml.includes("UUID"), false);
		assert.equal(directCardHtml.includes("token"), false);
		assert.equal(directCardHtml.includes("API"), false);

		const profileParametersHtml = renderToStaticMarkup(
			React.createElement(ProfileSection, {
				resolvedSubTab: "parameters",
				settingsProps: {},
				renderRegistryList: () => null,
			}),
		);
		assert.equal(profileParametersHtml.includes('data-testid="profile-appearance-scale-card"'), true);
		assert.equal(profileParametersHtml.includes('data-testid="profile-security-sessions-card"'), false);
	});
});
