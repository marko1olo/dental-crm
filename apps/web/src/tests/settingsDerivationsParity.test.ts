import "../../testCssStub.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
	useSettingsDerivations,
	deriveScheduleSettings,
	deriveStaffSettings,
	deriveBillingSettings,
	deriveHardwareSettings,
	deriveTelegramSettings,
	deriveMigrationSettings,
} from "../useSettingsDerivations";

test("deriveHardwareSettings and deriveMigrationSettings execute real derivation projections", () => {
	const hw = deriveHardwareSettings({
		dicomWebEndpointUrl: "https://pacs.clinic.local/dicom-web",
		mprAxisDeg: 15,
		mprSlabMm: 5,
		mprSliceIndex: 0,
	});
	assert.equal(hw.dicomArchiveAddressReady, true);
	assert.equal(typeof hw.mprAxisDirectionLabel, "string");
	assert.equal(hw.mprSlabBadge.length > 0, true);

	const mig = deriveMigrationSettings({
		smartImportText: "Иванов Иван +79001234567",
		updateClinicProfileDraft: () => {},
		setSmartImportMode: () => {},
		runMigrationAutopilot: () => {},
		discoverMigrationSources: () => {},
		pickBrowserMigrationSource: () => {},
		planMigrationDiscoveryCandidate: () => {},
		probeMigrationDiscoveryCandidate: () => {},
		addMigrationDiscoveryCandidateToSmartImport: () => {},
		lookupClinicPublicProfile: () => {},
		previewMigrationAutopilotSources: () => {},
	});
	assert.equal(mig.smartImportInputReady, true);
	assert.equal(mig.migrationHandoffReportReady, true);
	assert.equal(typeof useSettingsDerivations, "function");
});

test("deriveScheduleSettings calculates status and options", () => {
	const res = deriveScheduleSettings({
		clinicProfileSaveState: "saved",
		clinicModeLabels: { solo_practice: "Индивидуальный приём" },
		dashboard: null,
		weekdayOptions: [{ value: 0, label: "Вс" }],
		uiLanguageOptions: [{ value: "ru", label: "Русский", detail: "Основной" }],
	});

	assert.equal(res.clinicProfileSaveButtonText, "Профиль сохранен");
	assert.deepEqual(res._typedClinicModes, ["solo_practice"]);
	assert.equal(res._typedWeekdayOptions.length, 1);
	assert.equal(res._typedUiLanguageOptions.length, 1);
});

test("deriveStaffSettings handles role queues and admin secrets", () => {
	const res = deriveStaffSettings({
		newStaffName: "Д-р Иванов",
		newChairName: "Кабинет 1",
		telegramAdminSecretDraft: "supersecret",
		settingsTab: "telegram",
		dashboard: null,
		telegramLinkStaffOptions: [],
		activeWorkspaceProfile: null,
	});

	assert.equal(res._newStaffReadyToCreate, true);
	assert.equal(res._newChairReadyToCreate, true);
	assert.equal(res._adminSecretReady, true);
	assert.match(res._adminSecretScopeWarning, /Telegram/);
});

test("deriveBillingSettings returns 8 clinical and service catalog projections", () => {
	const res = deriveBillingSettings({
		dashboard: null,
		clinicalRuleActionLabels: { alert_doctor: "Оповестить врача" },
		clinicalRuleSeverityLabels: { high: "Высокая" },
		serviceCategoryLabels: { therapy: "Терапия" },
	});

	assert.deepEqual(res.typedClinicalRuleActions, ["alert_doctor"]);
	assert.deepEqual(res.typedClinicalRuleSeverities, ["high"]);
	assert.deepEqual(res.typedServiceCategories, ["therapy"]);
	assert.deepEqual(res.typedClinicalRules, []);
	assert.deepEqual(res.typedServiceCatalog, []);
});

test("deriveTelegramSettings produces outbox and bot projections", () => {
	const res = deriveTelegramSettings({
		hiddenTelegramOutboxItemCount: 3,
		telegramInlineButtonRowsFromReplyMarkup: () => [],
		isTelegramLoading: true,
	});

	assert.equal(res.telegramOutboxBulkSendGuidance, "Дождитесь загрузки очереди Telegram.");
	assert.equal(res._telegramOutboxRemainingCount, 3);
});

test("settingsDerivations reject malformed unknown payloads without casting", () => {
	const tg = deriveTelegramSettings({
		hiddenTelegramOutboxItemCount: 4,
		telegramInlineButtonRowsFromReplyMarkup: () => [],
		telegramOutbox: [],
		telegramChatLinks: ["corrupt-link", { id: 123 }],
		telegramStatus: { broken: true },
	});
	assert.equal(tg.typedTelegramOutbox, null);
	assert.deepEqual(tg._typedTelegramChatLinks, []);
	assert.equal(tg._typedTelegramStatus, null);
	assert.equal(tg._telegramOutboxRemainingCount, 4);

	const hw = deriveHardwareSettings({
		cbctWorkbenchSeries: { invalid: true },
		dicomFirstFramePreview: "not-an-object",
		imagingViewerActiveTool: "non_existent_tool",
		mprProjection: "invalid_plane",
	});
	assert.equal(hw.typedCbctWorkbenchSeries, null);
	assert.equal(hw.typedDicomFirstFramePreview, null);
	assert.equal(hw._typedImagingViewerActiveTool, "window_level");
	assert.equal(hw.typedMprProjection, "axial");
	assert.equal(hw.mprControlsReady, false);

	const mig = deriveMigrationSettings({
		migrationAutopilot: { broken: 1 },
		clinicPublicLookup: "bad",
		updateClinicProfileDraft: () => {},
		setSmartImportMode: () => {},
		runMigrationAutopilot: () => {},
		discoverMigrationSources: () => {},
		pickBrowserMigrationSource: () => {},
		planMigrationDiscoveryCandidate: () => {},
		probeMigrationDiscoveryCandidate: () => {},
		addMigrationDiscoveryCandidateToSmartImport: () => {},
		lookupClinicPublicProfile: () => {},
		previewMigrationAutopilotSources: () => {},
	});
	assert.equal(mig.typedMigrationAutopilot, null);
	assert.equal(mig.typedClinicPublicLookup, null);
});
