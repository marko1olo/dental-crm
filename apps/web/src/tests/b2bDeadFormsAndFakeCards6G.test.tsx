import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	computeMaxSettingsDirty,
	isMaxSettingsSaveDisabled,
	MAX_CHANNEL_FEATURE_LABELS,
	MaxChannelPanel,
	resolveMaxPublicWebhookUrl,
} from "../features/settings-onboarding/sections/integrations/MaxChannelPanel";
import {
	MAX_SETTINGS_PANEL_SUBJECT,
	type MaxConnectionStatus,
	type MaxSettings,
	type MaxSettingsLoadState,
	type MaxStaffRouting,
	type useMaxSettings,
} from "../hooks/useMaxSettings";
import {
	findButtonTags,
	hasDisabledAttrOnTag,
	hasDisabledButtonAttr,
} from "./helpers/htmlButtonAssertions.js";
import { BackupScheduleConfig } from "../components/settings/backupVaultModules/BackupScheduleConfig";
import { DicomHotFolderPanel } from "../components/settings/sources/dicomCapability/DicomHotFolderPanel";
import { HardwareDeviceEditor } from "../components/settings/hardware/HardwareDeviceEditor";
import { ClinicLaunchStep1Profile } from "../features/settings-onboarding/onboarding/ClinicLaunchStep1Profile";
import { generateBotSourceEntries } from "../features/settings-onboarding/sections/integrations/botZipGenerator";
import { TelegramChannelPanel } from "../features/settings-onboarding/sections/integrations/TelegramChannelPanel";
import { DoctorPayrollTabPanel } from "../components/payroll/DoctorPayrollTabPanel";

function renderWithQuery(node: React.ReactElement): string {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return renderToStaticMarkup(React.createElement(QueryClientProvider, { client }, node));
}

describe("B2B DeadForms & Day-1 Honesty Regression (6G)", () => {
	it("MaxChannelPanel never exposes localhost as a public webhook URL and renders save action", () => {
		const origWindow = (globalThis as Record<string, unknown>).window;
		try {
			(globalThis as Record<string, unknown>).window = {
				location: { origin: "http://localhost:5173" },
			};
			assert.equal(resolveMaxPublicWebhookUrl(""), "");
			assert.equal(resolveMaxPublicWebhookUrl("http://127.0.0.1:4100"), "");
			assert.equal(
				resolveMaxPublicWebhookUrl("https://clinic.example.ru/"),
				"https://clinic.example.ru/api/max/webhook",
			);

			const baseSettings: MaxSettings = {
				id: "max-cfg-1",
				organizationId: "org-1",
				botId: "clinic_max_bot",
				hasToken: true,
				webhookUrl: "https://clinic.example.ru/api/max/webhook",
				enabledFeatures: ["chat", "notifications"],
				staffRouting: {
					defaultUserId: "staff-1",
					rules: [{ intent: "appointment_booking", assignToUserId: "staff-1" }],
				},
				isActive: true,
				updatedAt: "2026-12-27T10:00:00.000Z",
			};
			const readyStatus: MaxConnectionStatus = {
				channel: "max",
				connected: true,
				detail: "Бот активен и принимает сообщения",
			};
			const readyLoad: MaxSettingsLoadState = { phase: "ready", configured: true };
			const createHook = (overrides?: Partial<ReturnType<typeof useMaxSettings>>) => {
				return function useMockMax(): ReturnType<typeof useMaxSettings> {
					return {
						settings: baseSettings,
						status: readyStatus,
						statusUnknown: false,
						loading: false,
						loadState: readyLoad,
						loadFailureStatus: null,
						canSave: true,
						saveState: "idle",
						saveError: null,
						botIdDraft: "clinic_max_bot",
						setBotIdDraft: () => {},
						apiTokenDraft: "",
						setApiTokenDraft: () => {},
						webhookUrlDraft: "https://clinic.example.ru/api/max/webhook",
						setWebhookUrlDraft: () => {},
						isActiveDraft: true,
						setIsActiveDraft: () => {},
						enabledFeaturesDraft: ["chat", "notifications"],
						setEnabledFeaturesDraft: () => {},
						toggleFeature: () => {},
						staffRoutingDraft: {
							defaultUserId: "staff-1",
							rules: [{ intent: "appointment_booking", assignToUserId: "staff-1" }],
						},
						setStaffRoutingDraft: () => {},
						save: async () => {},
						reload: async () => {},
						...overrides,
					};
				};
			};

			const html = renderWithQuery(
				React.createElement(MaxChannelPanel, { publicWebhookBaseUrl: "" }),
			);
			assert.equal(html.includes("localhost"), false, "Must not render localhost webhook URL");
			assert.equal(html.includes("127.0.0.1"), false, "Must not render loopback webhook URL");
			assert.ok(html.includes('data-testid="max-channel-panel"'));
			assert.equal(MAX_SETTINGS_PANEL_SUBJECT.emptyHint.includes("Bot ID"), false);
			assert.equal(MAX_SETTINGS_PANEL_SUBJECT.emptyHint.includes("API Token"), false);
			assert.equal(MAX_SETTINGS_PANEL_SUBJECT.emptyHint.includes("business.max.ru"), false);

			// All 3 ported features: staffRouting, notifications flag, dirty indicator + Mandate 8e single Primary CTA
			const staffOptions = [
				{ id: "staff-1", fullName: "Администратор Тест", role: "admin" },
				{ id: "staff-2", fullName: "Куратор Тест", role: "curator" },
			];
			const cleanHtml = renderWithQuery(
				React.createElement(MaxChannelPanel, {
					publicWebhookBaseUrl: "https://clinic.example.ru",
					staffOptions,
					useSettingsHook: createHook(),
				}),
			);
			assert.ok(cleanHtml.includes('data-testid="max-channel-routing-section"'));
			assert.ok(cleanHtml.includes("Кому направлять входящие обращения"));
			assert.ok(cleanHtml.includes("Администратор Тест"));
			assert.ok(cleanHtml.includes('data-testid="max-feature-notifications-checkbox"'));
			assert.ok(cleanHtml.includes(MAX_CHANNEL_FEATURE_LABELS.notifications ?? "Сервисные уведомления клиники"));
			assert.ok(cleanHtml.includes('data-testid="max-clean-badge"'));
			assert.ok(cleanHtml.includes("Настройки актуальны"));
			assert.equal(cleanHtml.includes('data-testid="max-dirty-badge"'), false);
			const cleanPrimaryBtns = findButtonTags(cleanHtml).filter((tag) =>
				tag.includes("bg-[var(--primary)]"),
			);
			assert.equal(cleanPrimaryBtns.length, 1, "Must render strictly 1 Primary CTA");
			assert.equal(hasDisabledAttrOnTag(cleanPrimaryBtns[0] ?? ""), false, "Clean state must NOT disable Primary CTA (8e)");

			const dirtyRouting: MaxStaffRouting = {
				defaultUserId: "staff-2",
				rules: [{ intent: "payment_question", assignToUserId: "staff-2" }],
			};
			const dirtyHtml = renderWithQuery(
				React.createElement(MaxChannelPanel, {
					publicWebhookBaseUrl: "https://clinic.example.ru",
					staffOptions,
					useSettingsHook: createHook({ staffRoutingDraft: dirtyRouting }),
				}),
			);
			assert.ok(dirtyHtml.includes('data-testid="max-dirty-badge"'));
			assert.ok(dirtyHtml.includes("Есть несохранённые изменения"));
			const dirtyPrimaryBtns = findButtonTags(dirtyHtml).filter((tag) =>
				tag.includes("bg-[var(--primary)]"),
			);
			assert.equal(dirtyPrimaryBtns.length, 1, "Dirty state must keep strictly 1 Primary CTA");
			assert.equal(hasDisabledAttrOnTag(dirtyPrimaryBtns[0] ?? ""), false);

			const savingHtml = renderWithQuery(
				React.createElement(MaxChannelPanel, {
					publicWebhookBaseUrl: "https://clinic.example.ru",
					staffOptions,
					useSettingsHook: createHook({ saveState: "saving" }),
				}),
			);
			const savingMatch = savingHtml.match(
				/<button\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?Сохраняем[\s\S]*?<\/button>/i,
			);
			assert.ok(savingMatch, "Must render saving button");
			assert.equal(hasDisabledButtonAttr(savingMatch[0]), true, "Must disable save while in-flight");

			const failedLoadHtml = renderWithQuery(
				React.createElement(MaxChannelPanel, {
					publicWebhookBaseUrl: "https://clinic.example.ru",
					staffOptions,
					useSettingsHook: createHook({
						settings: null,
						canSave: false,
						loadState: { phase: "failed", status: 500 },
						loadFailureStatus: 500,
					}),
				}),
			);
			assert.ok(failedLoadHtml.includes("Настройки MAX не загружены"));

			assert.equal(isMaxSettingsSaveDisabled(true, "idle"), false);
			assert.equal(isMaxSettingsSaveDisabled(true, "saved"), false);
			assert.equal(isMaxSettingsSaveDisabled(true, "error"), false);
			assert.equal(isMaxSettingsSaveDisabled(true, "saving"), true);
			assert.equal(isMaxSettingsSaveDisabled(false, "idle"), true);
			assert.equal(
				computeMaxSettingsDirty({
					botIdDraft: "clinic_max_bot",
					settingsBotId: "clinic_max_bot",
					isActiveDraft: true,
					settingsIsActive: true,
					enabledFeaturesDraft: ["chat", "notifications"],
					settingsEnabledFeatures: ["chat", "notifications"],
					staffRoutingDraft: baseSettings.staffRouting,
					settingsStaffRouting: baseSettings.staffRouting,
					apiTokenDraft: "   ",
				}),
				false,
			);
			assert.equal(
				computeMaxSettingsDirty({
					botIdDraft: "clinic_max_bot",
					settingsBotId: "clinic_max_bot",
					isActiveDraft: true,
					settingsIsActive: true,
					enabledFeaturesDraft: ["chat", "notifications"],
					settingsEnabledFeatures: ["chat", "notifications"],
					staffRoutingDraft: dirtyRouting,
					settingsStaffRouting: baseSettings.staffRouting,
					apiTokenDraft: "",
				}),
				true,
			);
			assert.equal(
				computeMaxSettingsDirty({
					botIdDraft: "clinic_max_bot",
					settingsBotId: "clinic_max_bot",
					isActiveDraft: true,
					settingsIsActive: true,
					enabledFeaturesDraft: ["chat", "notifications", "reminders"],
					settingsEnabledFeatures: ["chat", "notifications"],
					staffRoutingDraft: baseSettings.staffRouting,
					settingsStaffRouting: baseSettings.staffRouting,
					apiTokenDraft: "",
				}),
				true,
			);
		} finally {
			if (origWindow === undefined) {
				delete (globalThis as Record<string, unknown>).window;
			} else {
				(globalThis as Record<string, unknown>).window = origWindow;
			}
		}
	});

	it("BackupScheduleConfig honestly describes in-browser timer without fake nightly/zstd/30-day claims", () => {
		const html = renderToStaticMarkup(
			React.createElement(BackupScheduleConfig, {
				schedulerStatus: {
					isRunning: false,
					intervalMinutes: 60,
					lastBackupAt: null,
					lastBackupStatus: null,
					lastBackupFilename: null,
					totalSnapshotsInVault: 0,
					nextScheduledRunAt: null,
				},
				schedulerIntervalMin: 60,
				setSchedulerIntervalMin: () => {},
				handleToggleScheduler: () => {},
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(html.includes("Локальное расписание копий в браузере"));
		assert.equal(html.includes("ZSTD"), false);
		assert.equal(html.includes("Ночной (03:00)"), false);
		assert.equal(html.includes("30 дней (стандарт клиники РФ)"), false);
		assert.equal(findButtonTags(html).some((tag) => tag.includes("bg-[var(--primary)]")), false);
	});

	it("DicomHotFolderPanel and HardwareDeviceEditor avoid fake defaults and double Primary CTA", () => {
		const hfHtml = renderToStaticMarkup(React.createElement(DicomHotFolderPanel));
		assert.equal(hfHtml.includes("Hot Folder"), false);
		assert.equal(findButtonTags(hfHtml).some((tag) => tag.includes("bg-[var(--primary)]")), false);

		const hwHtml = renderToStaticMarkup(
			React.createElement(HardwareDeviceEditor, {
				dev: {
					id: "hw-test",
					presetId: "vatech_ezdent",
					name: "Тестовый КТ",
					vendor: "Vatech",
					category: "cbct",
					protocol: "hot_folder",
					executablePath: "",
					hotFolderPath: "",
					protocolTemplate: "",
					supportedExtensions: [".dcm"],
					autoAttachToVisit: true,
					isActive: true,
					status: "untested",
					statusMessage: "Ожидает проверки",
					latencyMs: null,
					lastCheckedAt: null,
				},
				clinicTimezone: "Europe/Samara",
				onUpdate: () => {},
				onProbeTcpDevice: async () => ({ ok: true, message: "ok" }),
				onResetDefaults: () => {},
				onRemove: () => {},
			}),
		);
		assert.equal(hwHtml.includes('value="127.0.0.1"'), false, "TCP probe must not prefill 127.0.0.1");
		assert.equal(hwHtml.includes('value="104"'), false, "TCP probe must not prefill port 104");
	});

	it("ClinicLaunchStep1Profile drops Смирновой and uses locale sample phone; botZipGenerator drops clinic.example.com", () => {
		const step1Html = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep1Profile, {
				scaleMode: "solo_doctor",
				onChangeScaleMode: () => {},
				profile: {
					name: "",
					legalName: "",
					inn: "",
					kpp: "",
					ogrn: "",
					phone: "",
					address: "",
					timezone: "Europe/Moscow",
				},
				onChangeProfile: () => {},
				selectedSpecialties: ["therapy"],
				onToggleSpecialty: () => {},
				onLookupByInn: () => {},
				isLookupLoading: false,
				lookupError: null,
				lookupResponse: null,
				onApplyLookupSuggestion: () => {},
			}),
		);
		assert.equal(step1Html.includes("Смирновой"), false);
		assert.equal(step1Html.includes("+7 (___) ___-__-__"), false);

		const zipEntries = generateBotSourceEntries({
			channel: "telegram",
			clinicName: "Клиника",
			botToken: "",
			welcomeText: "Привет",
			enabledPlugins: {
				onlineBooking: true,
				reminders: true,
				reviews: false,
				priceFaq: true,
				adminEscalation: true,
			},
		});
		const envContent = String(zipEntries.find((e) => e.name === ".env.example")?.content ?? "");
		assert.equal(envContent.includes("clinic.example.com"), false);
		assert.ok(envContent.includes("https://<домен-вашей-клиники>/api/webhooks/bot"));
	});

	it("TelegramChannelPanel drops default clinic name and collapses manual webhook token entry", () => {
		const tgHtml = renderWithQuery(
			React.createElement(TelegramChannelPanel, {
				publicWebhookBaseUrl: "https://my-clinic.ru",
			}),
		);
		assert.equal(tgHtml.includes("Клиника DENTE"), false);
		assert.equal(tgHtml.includes("clinic.example.ru"), false);
		assert.ok(tgHtml.includes("Привязать адрес новым ключом вручную"));
		assert.ok(tgHtml.includes("повторно вводить ключ не нужно"));
	});

	it("DoctorPayrollTabPanel doctor selector chips use secondary variant instead of duplicate primary CTA", () => {
		const html = renderToStaticMarkup(
			React.createElement(DoctorPayrollTabPanel, {
				doctor: {
					id: "doc-1",
					name: "Врач А",
					initials: "ВА",
					specialty: "Терапевт",
					payoutModel: "percent",
					defaultCommissionPct: 30,
					defaultShiftRateKop: 0,
					minGuaranteeKop: 0,
					deductLabBeforePercent: true,
					deductMaterialsBeforePercent: true,
				},
				doctors: [
					{
						id: "doc-1",
						name: "Врач А",
						initials: "ВА",
						specialty: "Терапевт",
						payoutModel: "percent",
						defaultCommissionPct: 30,
						defaultShiftRateKop: 0,
						minGuaranteeKop: 0,
						deductLabBeforePercent: true,
						deductMaterialsBeforePercent: true,
					},
					{
						id: "doc-2",
						name: "Врач Б",
						initials: "ВБ",
						specialty: "Ортопед",
						payoutModel: "percent",
						defaultCommissionPct: 30,
						defaultShiftRateKop: 0,
						minGuaranteeKop: 0,
						deductLabBeforePercent: true,
						deductMaterialsBeforePercent: true,
					},
				],
				onSelectDoctor: () => {},
				effectiveOrders: [],
				periodDates: { startIso: "2026-12-01", endIso: "2026-12-31", labelRu: "Декабрь 2026" },
				clinicName: "Клиника Тест",
				isRkoPaid: false,
				isDemo: false,
				rub: (k) => `${Math.round(k / 100)} ₽`,
				allDoctorsSummaries: [],
			}),
		);
		assert.ok(html.includes('aria-pressed="true"'));
		assert.equal(html.includes("bg-[var(--primary)] text-white"), false, "Doctor selector must not emit a Primary CTA button");
	});
});
