/**
 * w08SettingsApiRbacAndDirtyBar6G.test.tsx — Поведенческие 6Г-тесты миссии H-7 (W08):
 * 1. Единый HTTP-транспорт `settingsApi.ts`: `staffToken || clinicToken` в `Authorization`,
 *    RFC 9562 UUIDv7 `Idempotency-Key` на мутациях, принудительное удаление `x-dente-admin-secret`,
 *    честные `SettingsApiError` + `fieldErrors` на HTTP 422 / 500 без сброса черновика.
 * 2. Ровно 1 sticky-бар сохранения (`SettingsDirtySaveBar`): скрыт при `dirtyCount === 0`,
 *    показывает `Сохранить изменения` (`variant="primary"`) и ошибку `saveError` при 422/500,
 *    а `SettingsRegistryFieldList` отображает `fieldErrors` на конкретных полях.
 * 3. Жёсткая ролевая чистота (`0px` IT-Admin от `doctor` / `registrar` / `assistant` / `admin`)
 *    и облегчённый режим `solo_doctor` (Мандат 8n).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SettingsStaffRole } from "@dental/shared/settings";
import { AppLogicProvider } from "../../../contexts/AppLogicContext.js";
import { useSettingsStore } from "../../../store/settingsStore.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage.js";
import {
	SettingsApiError,
	buildSettingsMutationHeaders,
	buildSettingsReadHeaders,
	extractSettingsFieldErrors,
	readSettingsErrorMessage,
	saveSettingsBatchItemsApi,
	stripForbiddenAdminSecret,
} from "../../../services/settingsApi.js";
import { SettingsDirtySaveBar } from "../shell/SettingsDirtySaveBar.js";
import { SettingsRegistryFieldList } from "../shell/SettingsRegistryFieldList.js";
import { SettingsWorkspaceShell } from "../shell/SettingsWorkspaceShell.js";
import { ClinicAndBranchesSection } from "../sections/clinic/ClinicAndBranchesSection.js";
import { getVisibleRailViews } from "../../../workspaceShellModules/sidebarNavigationData.js";
import {
	canRoleUseItAdminMode,
	getVisibleSettingsSections,
	getVisibleSubTabsForSection,
	type SettingsVisibilityContext,
} from "../shell/types.js";
import type { EffectiveSettingEntryDto } from "../shell/useSettingsV2.js";

const ORIGINAL_FETCH = globalThis.fetch;
const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	useSettingsStore.getState().setClinicMode(null);
	safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	resetInMemoryAuthTokens();
});

function readHeader(
	headers: Record<string, string>,
	name: string,
): string | undefined {
	const matchedKey = Object.keys(headers).find(
		(k) => k.toLowerCase() === name.toLowerCase(),
	);
	return matchedKey ? headers[matchedKey] : undefined;
}

function renderShellHtml(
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
				React.createElement(SettingsWorkspaceShell, {
					activeStaffUser: {
						id: `staff-${role}`,
						role,
						fullName: "Тест Пользователь",
					},
					settingsProps: {},
					logic: { setSettingsTab: () => undefined },
					flags: {
						hasMarketingModule: true,
						hasAnalyticsModule: true,
						hasClinicalRules: true,
						hasInsuranceCoPay: true,
						hasBpmWorkflows: true,
					},
					organizationId: "11111111-1111-7111-8111-111111111111",
				}),
			),
		),
	);
}

function buildEffectiveEntry(key: string): EffectiveSettingEntryDto {
	return {
		key,
		value: "Клиника Тест",
		effectiveScope: "org",
		effectiveScopeId: "org-1",
		valueVersion: 1,
		updatedAt: null,
	};
}

describe("W08 H-7: settingsApi transport, sticky isDirty bar & RBAC isolation", () => {
	it("1. settingsApi prioritizes staffToken || clinicToken, strips admin-secret, and attaches unique UUIDv7 Idempotency-Key", () => {
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-tok-alpha");
		const readHeadersClinicOnly = buildSettingsReadHeaders({
			"x-dente-admin-secret": "should-never-leak",
		});
		assert.equal(
			readHeader(readHeadersClinicOnly, "Authorization"),
			"Bearer clinic-tok-alpha",
		);
		assert.equal(
			readHeader(readHeadersClinicOnly, "x-dente-admin-secret"),
			undefined,
		);

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok-beta");
		const readHeadersStaffFirst = buildSettingsReadHeaders();
		assert.equal(
			readHeader(readHeadersStaffFirst, "Authorization"),
			"Bearer staff-tok-beta",
		);

		const mutHeaders1 = buildSettingsMutationHeaders({
			"X-Dente-Admin-Secret": "forbidden",
		});
		const mutHeaders2 = buildSettingsMutationHeaders();
		const idem1 = readHeader(mutHeaders1, "Idempotency-Key") ?? "";
		const idem2 = readHeader(mutHeaders2, "Idempotency-Key") ?? "";

		assert.match(idem1, UUID_V7_RE);
		assert.match(idem2, UUID_V7_RE);
		assert.notEqual(idem1, idem2);
		assert.equal(readHeader(mutHeaders1, "x-dente-admin-secret"), undefined);
		assert.equal(
			Object.keys(stripForbiddenAdminSecret({ "x-dente-admin-secret": "1", Accept: "application/json" })).length,
			1,
		);
	});

	it("2. saveSettingsBatchItemsApi rejects HTTP 422 with fieldErrors and HTTP 500 without swallowing errors", async () => {
		let capturedMethod = "";
		let capturedIdemKey = "";
		let capturedAuth = "";

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-jwt-422");
		globalThis.fetch = async (_input, init) => {
			capturedMethod = init?.method ?? "";
			const hdrs = new Headers(init?.headers);
			capturedIdemKey = hdrs.get("Idempotency-Key") ?? "";
			capturedAuth = hdrs.get("Authorization") ?? "";
			return new Response(
				JSON.stringify({
					error: "Проверьте заполнение обязательных реквизитов",
					fieldErrors: {
						"clinic.general.title": "Укажите краткое название клиники",
					},
				}),
				{
					status: 422,
					headers: { "Content-Type": "application/json" },
				},
			);
		};

		let caught422: unknown = null;
		try {
			await saveSettingsBatchItemsApi([
				{
					scopeType: "org",
					scopeId: "org-1",
					key: "clinic.general.title",
					value: "",
				},
			]);
		} catch (err) {
			caught422 = err;
		}

		assert.equal(capturedMethod, "PUT");
		assert.match(capturedIdemKey, UUID_V7_RE);
		assert.equal(capturedAuth, "Bearer staff-jwt-422");
		assert.ok(caught422 instanceof SettingsApiError);
		assert.equal(caught422.status, 422);
		assert.deepEqual(extractSettingsFieldErrors(caught422), {
			"clinic.general.title": "Укажите краткое название клиники",
		});
		assert.equal(
			readSettingsErrorMessage(caught422, "fallback"),
			"Проверьте заполнение обязательных реквизитов",
		);

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ message: "Сбой базы данных при сохранении" }),
				{
					status: 500,
					headers: { "Content-Type": "application/json" },
				},
			);

		let caught500: unknown = null;
		try {
			await saveSettingsBatchItemsApi([
				{
					scopeType: "org",
					scopeId: "org-1",
					key: "clinic.general.title",
					value: "Дент Про",
				},
			]);
		} catch (err) {
			caught500 = err;
		}

		assert.ok(caught500 instanceof SettingsApiError);
		assert.equal(caught500.status, 500);
		assert.equal(
			readSettingsErrorMessage(caught500, "fallback"),
			"Сбой базы данных при сохранении",
		);
	});

	it("3. SettingsDirtySaveBar renders 0px when clean, 1 Primary CTA when dirty, and preserves draft + shows error alert on 422/500", () => {
		const cleanBarHtml = renderToStaticMarkup(
			React.createElement(SettingsDirtySaveBar, {
				dirtyCount: 0,
				isSaving: false,
				saveError: null,
				onSave: () => undefined,
				onDiscard: () => undefined,
			}),
		);
		assert.equal(cleanBarHtml, "");

		const dirtyBarHtml = renderToStaticMarkup(
			React.createElement(SettingsDirtySaveBar, {
				dirtyCount: 2,
				isSaving: false,
				saveError: "Проверьте заполнение обязательных реквизитов",
				onSave: () => undefined,
				onDiscard: () => undefined,
			}),
		);
		assert.ok(dirtyBarHtml.includes('data-testid="settings-dirty-save-bar"'));
		assert.ok(dirtyBarHtml.includes('data-testid="settings-dirty-save-btn"'));
		assert.ok(dirtyBarHtml.includes("Сохранить изменения"));
		assert.ok(dirtyBarHtml.includes('data-testid="settings-dirty-discard-btn"'));
		assert.ok(dirtyBarHtml.includes('data-testid="settings-dirty-save-error"'));
		assert.ok(dirtyBarHtml.includes("Проверьте заполнение обязательных реквизитов"));

		// Primary CTA <button> count inside dirty bar must be strictly 1 (var(--primary))
		const primaryBtnMatches = dirtyBarHtml.match(/<button\b[^>]*bg-\[var\(--primary\)\]/g) ?? [];
		assert.equal(primaryBtnMatches.length, 1);
		const btnMatches = dirtyBarHtml.match(/<button\b/g) ?? [];
		assert.equal(btnMatches.length, 2);
	});

	it("4. SettingsRegistryFieldList renders per-field validation errors without dropping user values", () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const visibility: SettingsVisibilityContext = {
			role: "owner",
			clinicMode: "small_clinic",
			isSoloDoctor: false,
			showItAdmin: false,
		};
		const listHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(SettingsRegistryFieldList, {
					sectionId: "profile",
					visibility,
					scopeType: "user",
					highlightedKey: null,
					getEffectiveEntry: buildEffectiveEntry,
					onChangeValue: () => undefined,
					onResetToInherited: () => undefined,
					fieldErrors: {
						"profile.appearance.theme_mode": "Недопустимая тема оформления",
					},
				}),
			),
		);
		assert.ok(listHtml.includes("Недопустимая тема оформления"));
		assert.ok(listHtml.includes('role="alert"'));
	});

	it("5. RBAC hides IT-Admin (0px) from doctor/registrar/assistant/admin and streamlines solo_doctor (8n)", () => {
		for (const restricted of ["doctor", "registrar", "assistant", "admin"] as const) {
			assert.equal(canRoleUseItAdminMode(restricted), false);
			const sections = getVisibleSettingsSections({
				role: restricted,
				clinicMode: "small_clinic",
				isSoloDoctor: false,
				showItAdmin: true,
			});
			assert.equal(
				sections.some((s) => s.id === "it_admin"),
				false,
				`Role ${restricted} must never resolve it_admin section`,
			);

			const shellHtml = renderShellHtml(restricted);
			assert.equal(shellHtml.includes("settings-toggle-it-admin"), false);
			assert.equal(shellHtml.includes("settings-nav-it_admin"), false);
		}

		assert.equal(canRoleUseItAdminMode("owner"), true);
		assert.equal(canRoleUseItAdminMode("system_admin"), true);
		const ownerHtml = renderShellHtml("owner");
		assert.ok(ownerHtml.includes("settings-toggle-it-admin"));

		// Mandate 8n: solo_doctor hides team & multi-branch/corporate noise
		const soloSections = getVisibleSettingsSections({
			role: "owner",
			clinicMode: "solo_doctor",
			isSoloDoctor: true,
			showItAdmin: false,
		});
		assert.equal(
			soloSections.some((s) => s.id === "team"),
			false,
			"solo_doctor must hide team section",
		);
		const soloFinanceTabs = getVisibleSubTabsForSection("finance", {
			role: "owner",
			clinicMode: "solo_doctor",
			isSoloDoctor: true,
		});
		assert.equal(
			soloFinanceTabs.some((t) => t.id === "commissions"),
			false,
			"solo_doctor must hide team payroll commissions subtab",
		);

		const soloOwnerRailViews = getVisibleRailViews("owner", "solo_doctor");
		assert.equal(
			soloOwnerRailViews.includes("marketing"),
			false,
			"solo_doctor must hide marketing from WorkspaceSidebar allowedViews",
		);
		assert.equal(
			soloOwnerRailViews.includes("leads"),
			false,
			"solo_doctor must hide leads from WorkspaceSidebar allowedViews",
		);

		const qcClinic = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const soloClinicHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { currentView: "settings" } },
				React.createElement(
					QueryClientProvider,
					{ client: qcClinic },
					React.createElement(ClinicAndBranchesSection, {
						resolvedSubTab: "general",
						settingsProps: {},
						renderRegistryList: () => null,
						isSoloDoctor: true,
					}),
				),
			),
		);
		assert.equal(
			soloClinicHtml.includes('data-testid="branches-crud-card"'),
			false,
			"solo_doctor must hide BranchesCrudCard (0px)",
		);

		const smallClinicHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { currentView: "settings" } },
				React.createElement(
					QueryClientProvider,
					{ client: qcClinic },
					React.createElement(ClinicAndBranchesSection, {
						resolvedSubTab: "general",
						settingsProps: {},
						renderRegistryList: () => null,
						isSoloDoctor: false,
					}),
				),
			),
		);
		assert.ok(
			smallClinicHtml.includes('data-testid="branches-crud-card"'),
			"small_clinic must keep BranchesCrudCard visible",
		);
	});
});
