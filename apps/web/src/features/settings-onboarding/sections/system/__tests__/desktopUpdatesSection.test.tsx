import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopNativeApi, DesktopUpdateInfo, DesktopUpdatePrefs } from "../../../../../native/desktop/types";
import {
	checkDesktopUpdates,
	getDesktopUpdatePrefs,
	setDesktopInstallOnQuit,
	setDesktopSkipVersion,
} from "../../../../../native/desktop/updatesBridge";
import {
	DesktopResilienceSection,
	resolveDesktopUpdateCapabilities,
	resolveDesktopUpdateStatusView,
} from "../DesktopResilienceSection";

const BANNED_UI_TERMS = [
	"IPC",
	"prefs",
	"auto-updater",
	"UUID",
	"API",
	"JSON",
	"WebGL",
	"SwiftShader",
	"RDP",
	"Outbox",
	"1 клик",
	"успешно",
];

function makeBaseDesktopApi(overrides: Partial<DesktopNativeApi> = {}): DesktopNativeApi {
	return {
		isDesktop: true,
		platform: "win32",
		version: "2.4.0",
		listSerialPorts: async () => [],
		listTwainDevices: async () => [],
		acquireTwainImage: async () => ({ success: false }),
		printFiscalReceiptTcp: async () => ({ success: false }),
		watchLocalDicomFolder: async () => ({ success: false }),
		unwatchLocalDicomFolder: async () => ({ success: false }),
		...overrides,
	};
}

function stripTags(html: string): string {
	return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

describe("Batch28: Desktop updates bridge & DesktopResilienceSection UI", () => {
	it("updatesBridge round-trips prefs/check, rejects malformed payloads, and propagates errors without silent catch", async () => {
		// Browser / partial bridge returns null for prefs read, throws for mutations
		assert.equal(await getDesktopUpdatePrefs(null), null);
		assert.equal(await getDesktopUpdatePrefs(makeBaseDesktopApi()), null);
		await assert.rejects(() => setDesktopInstallOnQuit(true, makeBaseDesktopApi()), /приложении для ПК/);
		await assert.rejects(() => setDesktopSkipVersion(null, makeBaseDesktopApi()), /приложении для ПК/);

		// Valid round-trip
		let state: DesktopUpdatePrefs = { skipVersion: "2.5.0", installOnQuit: false };
		const fullApi = makeBaseDesktopApi({
			getUpdatePrefs: async () => ({ ...state }),
			setInstallOnQuit: async (enabled) => {
				state = { ...state, installOnQuit: enabled };
				return { ...state };
			},
			setSkipVersion: async (version) => {
				state = { ...state, skipVersion: version };
				return { ...state };
			},
			checkForUpdates: async () => ({
				updateAvailable: false,
				currentVersion: "2.4.0",
				latestVersion: "2.5.0",
				skippedVersion: state.skipVersion ?? undefined,
				installOnQuit: state.installOnQuit,
			}),
		});

		assert.deepEqual(await getDesktopUpdatePrefs(fullApi), { skipVersion: "2.5.0", installOnQuit: false });
		assert.deepEqual(await setDesktopInstallOnQuit(true, fullApi), { skipVersion: "2.5.0", installOnQuit: true });
		assert.deepEqual(await setDesktopSkipVersion(null, fullApi), { skipVersion: null, installOnQuit: true });
		const checkOk = await checkDesktopUpdates(fullApi);
		assert.equal(checkOk.updateAvailable, false);
		assert.equal(checkOk.installOnQuit, true);

		// Malformed payloads fail explicitly instead of silently coercing
		const malformedApi = makeBaseDesktopApi({
			getUpdatePrefs: async () =>
				JSON.parse('{"skipVersion":123,"installOnQuit":"true"}') as DesktopUpdatePrefs,
			setInstallOnQuit: async () =>
				JSON.parse('{"skipVersion":null,"installOnQuit":"false"}') as DesktopUpdatePrefs,
			setSkipVersion: async () =>
				JSON.parse('null') as DesktopUpdatePrefs,
		});
		await assert.rejects(() => getDesktopUpdatePrefs(malformedApi), /Не удалось прочитать настройки/);
		await assert.rejects(() => setDesktopInstallOnQuit(true, malformedApi), /Не удалось прочитать настройки/);
		await assert.rejects(() => setDesktopSkipVersion("2.5.0", malformedApi), /Не удалось прочитать настройки/);

		// Rejected IPC errors propagate cleanly (no silent catch)
		const failingApi = makeBaseDesktopApi({
			getUpdatePrefs: async () => {
				throw new Error("Канал настроек временно недоступен");
			},
			setInstallOnQuit: async () => {
				throw new Error("Диск недоступен для записи");
			},
			setSkipVersion: async () => {
				throw new Error("Не удалось обновить файл настроек");
			},
			checkForUpdates: async () => {
				throw new Error("Нет связи с сервером обновлений");
			},
		});
		await assert.rejects(() => getDesktopUpdatePrefs(failingApi), /Канал настроек/);
		await assert.rejects(() => setDesktopInstallOnQuit(true, failingApi), /Диск недоступен/);
		await assert.rejects(() => setDesktopSkipVersion(null, failingApi), /файл настроек/);
		const checkErr = await checkDesktopUpdates(failingApi);
		assert.equal(checkErr.updateAvailable, false);
		assert.equal(checkErr.error, "Нет связи с сервером обновлений");
	});

	it("resolveDesktopUpdateCapabilities and resolveDesktopUpdateStatusView handle partial mocks and edge cases", () => {
		assert.deepEqual(resolveDesktopUpdateCapabilities(null), {
			canToggleInstallOnQuit: false,
			canResetSkipVersion: false,
			canCheckUpdates: false,
			hasUpdatesSection: false,
		});
		assert.deepEqual(
			resolveDesktopUpdateCapabilities(makeBaseDesktopApi({ getUpdatePrefs: async () => ({ skipVersion: null, installOnQuit: false }) })),
			{
				canToggleInstallOnQuit: false,
				canResetSkipVersion: false,
				canCheckUpdates: false,
				hasUpdatesSection: false,
			},
		);
		assert.deepEqual(
			resolveDesktopUpdateCapabilities(makeBaseDesktopApi({ checkForUpdates: async () => ({ updateAvailable: false, currentVersion: "2.4.0" }) })),
			{
				canToggleInstallOnQuit: false,
				canResetSkipVersion: false,
				canCheckUpdates: true,
				hasUpdatesSection: true,
			},
		);

		assert.equal(resolveDesktopUpdateStatusView(null), null);
		assert.equal(
			resolveDesktopUpdateStatusView({ updateAvailable: false, currentVersion: "2.4.0", error: "fail" }),
			null,
		);
		assert.deepEqual(
			resolveDesktopUpdateStatusView({ updateAvailable: true, currentVersion: "2.4.0", latestVersion: "2.7.0" }),
			{ tone: "info", label: "Доступна версия 2.7.0" },
		);
		assert.deepEqual(
			resolveDesktopUpdateStatusView({ updateAvailable: true, currentVersion: "2.4.0", latestVersion: "   " }),
			{ tone: "info", label: "Доступна версия 2.4.0" },
		);
		assert.deepEqual(
			resolveDesktopUpdateStatusView({ updateAvailable: false, currentVersion: "2.4.0", latestVersion: "2.4.0" }),
			{ tone: "neutral", label: "У вас актуальная версия" },
		);
		assert.deepEqual(
			resolveDesktopUpdateStatusView({ updateAvailable: false, currentVersion: "2.4.0", skippedVersion: "2.5.0" }),
			{ tone: "neutral", label: "Версия 2.5.0 пропущена" },
		);
		// Suppresses redundant status line when skipped-version row already shows the same version
		assert.equal(
			resolveDesktopUpdateStatusView(
				{ updateAvailable: false, currentVersion: "2.4.0", skippedVersion: "2.5.0" },
				"2.5.0",
			),
			null,
		);
	});

	it("renders 0px in browser, hides unsupported controls on partial mocks, and renders calm accessible updates card", () => {
		// 1. Browser mode -> 0px
		assert.equal(
			renderToStaticMarkup(React.createElement(DesktopResilienceSection, { desktopApiOverride: null })),
			"",
		);

		// 2. Partial mock without update methods -> no updates card
		const journalOnlyApi = makeBaseDesktopApi({
			getDiagnosticJournal: async () => ({
				ok: true,
				fileName: "journal-last.jsonl",
				entryCount: 0,
				entries: [],
				jsonlText: "",
			}),
		});
		const journalOnlyHtml = renderToStaticMarkup(
			React.createElement(DesktopResilienceSection, { desktopApiOverride: journalOnlyApi }),
		);
		assert.equal(journalOnlyHtml.includes('data-testid="desktop-journal-export-card"'), true);
		assert.equal(journalOnlyHtml.includes('data-testid="desktop-updates-card"'), false);

		// 3. Partial mock with only checkForUpdates -> button shown, switch hidden
		const checkOnlyApi = makeBaseDesktopApi({
			checkForUpdates: async () => ({ updateAvailable: false, currentVersion: "2.4.0" }),
		});
		const checkOnlyHtml = renderToStaticMarkup(
			React.createElement(DesktopResilienceSection, { desktopApiOverride: checkOnlyApi }),
		);
		assert.equal(checkOnlyHtml.includes('data-testid="desktop-updates-card"'), true);
		assert.equal(checkOnlyHtml.includes('data-testid="btn-desktop-check-updates"'), true);
		assert.equal(checkOnlyHtml.includes('data-testid="switch-desktop-install-on-quit"'), false);

		// 4. Partial mock with prefs toggle but no setSkipVersion -> text shown, no dead reset button
		const noResetApi = makeBaseDesktopApi({
			getUpdatePrefs: async () => ({ skipVersion: "2.5.0", installOnQuit: true }),
			setInstallOnQuit: async (enabled) => ({ skipVersion: "2.5.0", installOnQuit: enabled }),
		});
		const noResetHtml = renderToStaticMarkup(
			React.createElement(DesktopResilienceSection, {
				desktopApiOverride: noResetApi,
				initialUpdatePrefs: { skipVersion: "2.5.0", installOnQuit: true },
			}),
		);
		assert.equal(noResetHtml.includes('data-testid="switch-desktop-install-on-quit"'), true);
		assert.equal(noResetHtml.includes('aria-checked="true"'), true);
		assert.equal(noResetHtml.includes('data-testid="desktop-skipped-version-row"'), true);
		assert.equal(noResetHtml.includes('data-testid="btn-desktop-reset-skip-version"'), false);
		assert.equal(noResetHtml.includes('data-testid="btn-desktop-check-updates"'), false);

		// 5. Full mock with skipped version, available update, and clean copy/button hierarchy
		const fullApi = makeBaseDesktopApi({
			getUpdatePrefs: async () => ({ skipVersion: "2.5.0", installOnQuit: true }),
			setInstallOnQuit: async (enabled) => ({ skipVersion: "2.5.0", installOnQuit: enabled }),
			setSkipVersion: async (version) => ({ skipVersion: version, installOnQuit: true }),
			checkForUpdates: async () => ({ updateAvailable: true, currentVersion: "2.4.0", latestVersion: "2.6.0" }),
		});
		const availableInfo: DesktopUpdateInfo = {
			updateAvailable: true,
			currentVersion: "2.4.0",
			latestVersion: "2.6.0",
		};
		const fullHtml = renderToStaticMarkup(
			React.createElement(DesktopResilienceSection, {
				desktopApiOverride: fullApi,
				initialUpdatePrefs: { skipVersion: "2.5.0", installOnQuit: true },
				initialUpdateCheckInfo: availableInfo,
			}),
		);
		assert.ok(fullHtml.includes("Обновления программы"));
		assert.ok(fullHtml.includes("Устанавливать обновления при закрытии программы"));
		assert.ok(fullHtml.includes("Пропущена версия"));
		assert.ok(fullHtml.includes("2.5.0"));
		assert.ok(fullHtml.includes("Сбросить пропуск"));
		assert.ok(fullHtml.includes("Проверить обновления"));
		assert.ok(fullHtml.includes("Доступна версия 2.6.0"));
		assert.ok(fullHtml.includes("max-md:min-h-[44px]"));
		assert.equal(fullHtml.match(/<button[^>]*bg-\[var\(--primary\)\]/g)?.length ?? 0, 0);
		assert.equal(fullHtml.includes("bg-white"), false);

		const visible = stripTags(fullHtml).toLowerCase();
		for (const term of BANNED_UI_TERMS) {
			assert.equal(visible.includes(term.toLowerCase()), false, `leaked banned term: ${term}`);
		}

		// 6. Error state surfaces warning banner with Retry action
		const errHtml = renderToStaticMarkup(
			React.createElement(DesktopResilienceSection, {
				desktopApiOverride: fullApi,
				initialUpdatePrefs: { skipVersion: null, installOnQuit: false },
				initialUpdateCheckInfo: {
					updateAvailable: false,
					currentVersion: "2.4.0",
					error: "Нет связи с сервером обновлений. Проверьте интернет и повторите попытку позже.",
				},
			}),
		);
		assert.ok(errHtml.includes("Нет связи с сервером обновлений"));
		assert.ok(errHtml.includes("Повторить"));
		assert.equal(errHtml.includes('data-testid="desktop-skipped-version-row"'), false);
		assert.equal(errHtml.includes('data-testid="desktop-update-status-line"'), false);
	});
});
