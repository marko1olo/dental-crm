import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	useTelegramBotSettings,
	useTelegramBroadcastCampaigns,
	useTelegramPatientNotifications,
	type UseTelegramModuleOptions,
	type UseTelegramModuleResult,
} from "../index";
import { useTelegramModule } from "../../useTelegramModule";
import { useTelegramSettings } from "../../../useTelegramSettings";

function createOptions(): UseTelegramModuleOptions {
	return {
		settingsAdminSecretSession: null,
		loadDashboard: async () => {},
		setError: () => {},
		dashboard: null,
		currentView: "settings",
		settingsTab: "telegram",
		onboardingDismissed: true,
		onboardingStep: "done",
		activePatient: null,
		activeDoctor: null,
		activeAppointment: null,
		uiPreferencesHydrated: true,
		setCurrentView: () => {},
		setSelectedDocumentKind: () => {},
	};
}

test("telegramModule facade renders inside React and returns all 11 operational handlers", () => {
	let captured: UseTelegramModuleResult | null = null;
	const Harness: React.FC = () => {
		captured = useTelegramModule(createOptions());
		return React.createElement("div", { "data-ready": String(Boolean(captured)) });
	};

	const html = renderToStaticMarkup(React.createElement(Harness));
	assert.ok(html.includes('data-ready="true"'));
	assert.ok(captured !== null, "useTelegramModule must return a result object on initial render");

	const result: UseTelegramModuleResult = captured;
	assert.equal(typeof result.telegramSettingsModule, "object");
	assert.equal(typeof result.loadMoreTelegramOutbox, "function");
	assert.equal(typeof result.loadMoreTelegramLinkCodes, "function");
	assert.equal(typeof result.loadMoreTelegramChatLinks, "function");
	assert.equal(typeof result.createTelegramLinkCode, "function");
	assert.equal(typeof result.copyTelegramTextToClipboard, "function");
	assert.equal(typeof result.downloadTelegramQrSvg, "function");
	assert.equal(typeof result.revokeTelegramChatLink, "function");
	assert.equal(typeof result.previewTelegramTemplate, "function");
	assert.equal(typeof result.sendTelegramOutboxItem, "function");
	assert.equal(typeof result.sendDueTelegramOutbox, "function");
});

test("telegramModule subhooks compose deterministically with explicit options in React runtime", () => {
	const options = createOptions();
	let botQuery = "";
	let linkHookReady = false;
	let broadcastHookReady = false;

	const SubhookHarness: React.FC = () => {
		const telegramSettingsModule = useTelegramSettings({
			apiFetch: async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
			setError: options.setError,
			loadDashboard: options.loadDashboard,
		});
		const bot = useTelegramBotSettings({ ...options, telegramSettingsModule });
		botQuery = bot.telegramOutboxActionQueryString();

		const notifications = useTelegramPatientNotifications({
			dashboard: options.dashboard,
			activePatient: options.activePatient,
			activeDoctor: options.activeDoctor,
			activeAppointment: options.activeAppointment,
			setError: options.setError,
			telegramControlPlaneHeaders: telegramSettingsModule.telegramControlPlaneHeaders,
			loadTelegramControlPlane: telegramSettingsModule.loadTelegramControlPlane,
			parseTelegramLinkTtlMinutes: telegramSettingsModule.parseTelegramLinkTtlMinutes,
			telegramLinkCodeLedgerRequestParams: telegramSettingsModule.telegramLinkCodeLedgerRequestParams,
			telegramChatLinkLedgerRequestParams: telegramSettingsModule.telegramChatLinkLedgerRequestParams,
			telegramOutboxActionQueryString: bot.telegramOutboxActionQueryString,
		});
		linkHookReady = typeof notifications.createTelegramLinkCode === "function";

		const broadcasts = useTelegramBroadcastCampaigns({
			loadDashboard: options.loadDashboard,
			setError: options.setError,
			telegramControlPlaneHeaders: telegramSettingsModule.telegramControlPlaneHeaders,
			loadTelegramControlPlane: telegramSettingsModule.loadTelegramControlPlane,
			telegramOutboxRequestParams: telegramSettingsModule.telegramOutboxRequestParams,
			telegramOutboxActionQueryString: bot.telegramOutboxActionQueryString,
		});
		broadcastHookReady = typeof broadcasts.sendDueTelegramOutbox === "function";

		return React.createElement("span", null, botQuery);
	};

	const html = renderToStaticMarkup(React.createElement(SubhookHarness));
	assert.ok(html.startsWith("<span>"));
	assert.equal(typeof botQuery, "string");
	assert.equal(linkHookReady, true);
	assert.equal(broadcastHookReady, true);
});
