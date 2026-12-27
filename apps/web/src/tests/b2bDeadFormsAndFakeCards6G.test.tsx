import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MaxChannelPanel, resolveMaxPublicWebhookUrl } from "../features/settings-onboarding/sections/integrations/MaxChannelPanel";
import { MAX_SETTINGS_PANEL_SUBJECT } from "../hooks/useMaxSettings";
import { WhatsappAntiBanLimitsSection } from "../components/settings/whatsapp/WhatsappAntiBanLimitsSection";
import { WhatsappTemplatesSection } from "../components/settings/whatsapp/WhatsappTemplatesSection";
import { WhatsappCloudApiSection } from "../components/settings/whatsapp/WhatsappCloudApiSection";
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

			const html = renderWithQuery(React.createElement(MaxChannelPanel, { publicWebhookBaseUrl: "" }));
			assert.equal(html.includes("localhost"), false, "Must not render localhost webhook URL");
			assert.equal(html.includes("127.0.0.1"), false, "Must not render loopback webhook URL");
			assert.ok(html.includes('data-testid="max-channel-panel"'));
			assert.equal(MAX_SETTINGS_PANEL_SUBJECT.emptyHint.includes("Bot ID"), false);
			assert.equal(MAX_SETTINGS_PANEL_SUBJECT.emptyHint.includes("API Token"), false);
			assert.equal(MAX_SETTINGS_PANEL_SUBJECT.emptyHint.includes("business.max.ru"), false);
		} finally {
			if (origWindow === undefined) {
				delete (globalThis as Record<string, unknown>).window;
			} else {
				(globalThis as Record<string, unknown>).window = origWindow;
			}
		}
	});

	it("WhatsappAntiBanLimitsSection and WhatsappTemplatesSection clearly show read-only status when unwired", () => {
		const antiBanHtml = renderToStaticMarkup(React.createElement(WhatsappAntiBanLimitsSection));
		assert.ok(antiBanHtml.includes('data-testid="whatsapp-antiban-readonly-notice"'));
		assert.equal(antiBanHtml.includes("Защита активна"), false);
		assert.equal(antiBanHtml.includes("Anti-Ban Engine"), false);
		assert.ok(antiBanHtml.includes("Только просмотр"));

		const tplHtml = renderToStaticMarkup(React.createElement(WhatsappTemplatesSection));
		assert.ok(tplHtml.includes('data-testid="whatsapp-templates-readonly-notice"'));
		assert.ok(tplHtml.includes('readonly=""') || tplHtml.includes("readOnly"));
		assert.ok(tplHtml.includes("Интеграции → Шаблоны"));
		assert.equal(tplHtml.includes("СОП памятка"), false);

		const wiredAntiBan = renderToStaticMarkup(
			React.createElement(WhatsappAntiBanLimitsSection, { onUpdateLimits: () => {} }),
		);
		assert.equal(wiredAntiBan.includes('data-testid="whatsapp-antiban-readonly-notice"'), false);
		assert.ok(wiredAntiBan.includes("Лимит: 15–40 сек"));
	});

	it("WhatsappCloudApiSection removes || GREEN fallback and English Meta jargon", () => {
		const html = renderToStaticMarkup(
			React.createElement(WhatsappCloudApiSection, {
				phoneNumberIdDraft: "",
				onPhoneNumberIdChange: () => {},
				accessTokenDraft: "",
				onAccessTokenChange: () => {},
				wabaAccountIdDraft: "",
				onWabaAccountIdChange: () => {},
				webhookVerifyTokenDraft: "",
				onWebhookVerifyTokenChange: () => {},
				webhookUrl: "https://my-clinic.ru/api/whatsapp/webhook",
				onCopyWebhook: () => {},
				isTestingWaba: false,
				wabaTestResult: { ok: true, verifiedName: "Клиника Тест", qualityRating: null },
				onTestWaba: () => {},
			}),
		);
		assert.equal(html.includes("(GREEN)"), false);
		assert.ok(html.includes("рейтинг: не указан"));
		assert.equal(html.includes("Meta Business Console"), false);
		assert.equal(html.includes("System User Token"), false);
		assert.equal(html.includes("Phone Number ID"), false);
		assert.equal(html.includes("!h-auto"), false);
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
		assert.equal(/data-variant="primary"/.test(html), false);
	});

	it("DicomHotFolderPanel and HardwareDeviceEditor avoid fake defaults and double Primary CTA", () => {
		const hfHtml = renderToStaticMarkup(React.createElement(DicomHotFolderPanel));
		assert.equal(hfHtml.includes("Hot Folder"), false);
		assert.equal(/data-variant="primary"/.test(hfHtml), false);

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
