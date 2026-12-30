/**
 * apps/web/src/tests/flashVisualR4ChartsTriggersRecalls6G.test.tsx
 *
 * 6Г Mutation-Hardened Behavioral Tests for Flash R4 (f90b2f3f — 6 Zones):
 * 1. API↔UI DTO contract for GET /api/messengers/overview -> AutopilotActionFeed + integrationsApi (all 7 channels)
 * 2. Dark Mode >= 4.5:1 contrast tokens (--primary-text) across #recalls + Blast-Radius (#marketing, #shift, #analytics)
 * 3. #communications pCTA === 1 (DeliveryEnqueueForm primary, DeliveryTemplatesSection & CampaignEditor secondary) + doctor text sanitizer
 * 4. Deep-link #settings?subTab=integrations & #settings?subTab=templates (PC + 390x844 mobile + deferred hydration resync)
 * 5. Polish: MarketingRomiTableFooter, MarketingRomiStatusBadge/RemoveButton, MobileShiftQueueSection, ExecutiveFinancialSummary mobile grid, MessageTemplatesPanel chips
 * 6. Clean default templates & catalogs (0 Air-Flow / Osstem / Уважаемый(ая) / С уважением, Команда / зубного налета / Д-р)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	DEFAULT_MESSAGE_TEMPLATES,
	type AdvertisingChannelMetric,
	type MarketingRomiSummary,
} from "@dental/shared";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import {
	AutopilotActionFeed,
	formatDateTimeRu,
	formatTimeSlotRangeRu,
	isWithinQuietHours,
	messengerOverviewChannelSchema,
	normalizeMessengerOverviewChannel,
	type MessengerOverviewChannelDto,
} from "../features/revenue-autopilot/index";
import { mapMessengersOverviewEntries } from "../features/settings-onboarding/sections/integrations/integrationsApi";
import {
	cleanTemplateTextAroundChips,
	resolveTemplateChipMarginClasses,
	tokenizeTemplatePlaceholders,
} from "../features/settings-onboarding/sections/integrations/MessageTemplatesPanel";
import {
	SettingsWorkspaceShell,
	shouldResyncSettingsDeepLinkAfterHydration,
} from "../features/settings-onboarding/shell/SettingsWorkspaceShell";
import {
	hasExplicitSettingsTargetInHash,
	resolveSettingsRouteFromHash,
	settingsTabFromHash,
} from "../utils/routeUtils";
import { DeliveryEnqueueForm } from "../components/communications/deliveryConsole/DeliveryEnqueueForm";
import { DeliveryTemplatesSection } from "../components/communications/deliveryConsole/DeliveryTemplatesSection";
import { CampaignEditor } from "../components/communications/campaignPanel/CampaignEditor";
import { sanitizeCommunicationDisplayText } from "../components/communications/communicationsTextSanitizer";
import { RecallPatientRowCardActions } from "../components/recalls/RecallPatientRowCardActions";
import { PatientRecallsKanbanCard } from "../components/recalls/PatientRecallsKanbanCard";
import { PatientRecallsTaskCallCard } from "../components/recalls/PatientRecallsTaskCallCard";
import { DEMO_SHOWCASE_CANDIDATES, RECALL_CYCLE_CATALOG } from "../components/recalls/recallsCatalogData";
import { MarketingRomiTableFooter } from "../components/marketing/MarketingRomiTableFooter";
import {
	MarketingRomiRemoveButton,
	MarketingRomiStatusBadge,
	isMarketingChannelWithoutBudget,
} from "../components/marketing/MarketingRomiTableRow";
import { MarketingCampaignLaunchSection } from "../components/marketing/MarketingCampaignLaunchSection";
import { MobileShiftQueueSection } from "../components/shift/mobileCockpit/MobileShiftQueueSection";
import { ExecutiveFinancialSummary } from "../components/analytics/ExecutiveFinancialSummary";
import { generatePatientRecallWhatsAppMessage } from "../components/analytics/analyticsCatalogData";
import { classifyChurnRisk, generatePersonalizedOffer } from "../components/analytics/analyticsWidgetModules/churnRiskAndOfferEngine";
import { getWhatsappTemplateText } from "../components/patients/whatsapp/whatsappTemplates";
import {
	findButtonTags,
	getTagClassAttr,
	isPrimaryButtonClass,
} from "./helpers/htmlButtonAssertions";

const SERVER_SEVEN_CHANNELS_PAYLOAD: readonly Record<string, unknown>[] = [
	{
		id: "tg_bot",
		channel: "telegram",
		type: "bot",
		title: "Telegram-бот",
		shortBadge: "TG Бот",
		status: "connected",
		statusColor: "green",
		statusText: "Подключён (@DenteClinicBot)",
		details: "Бот клиники · @DenteClinicBot",
		configTab: "telegram",
	},
	{
		id: "tg_account",
		channel: "telegram",
		type: "account",
		title: "Telegram-аккаунт",
		shortBadge: "TG Номер",
		status: "unconfigured",
		statusColor: "gray",
		statusText: "Не настроен",
		details: "Личный номер регистратуры",
		configTab: "telegram",
	},
	{
		id: "vk_group",
		channel: "vk",
		type: "bot",
		title: "ВКонтакте (сообщество)",
		shortBadge: "VK Группа",
		status: "pending_qr",
		statusColor: "amber",
		statusText: "Ожидает подтверждения",
		details: "Сообщения сообщества и Callback API",
		configTab: "vk",
	},
	{
		id: "vk_account",
		channel: "vk",
		type: "account",
		title: "ВКонтакте (личный)",
		shortBadge: "VK Личный",
		status: "unconfigured",
		statusColor: "gray",
		statusText: "Не настроен",
		details: "Личная страница администратора",
		configTab: "vk",
	},
	{
		id: "wa_phone",
		channel: "whatsapp",
		type: "account",
		title: "WhatsApp (телефон)",
		shortBadge: "WA QR",
		status: "error",
		statusColor: "red",
		statusText: "Требуется повторная привязка",
		details: "Сессия телефона отключена",
		configTab: "whatsapp",
	},
	{
		id: "wa_waba",
		channel: "whatsapp",
		type: "bot",
		title: "WhatsApp Business",
		shortBadge: "WA Бизнес",
		status: "connected",
		statusColor: "green",
		statusText: "Подключён",
		details: "Официальный Meta Business API",
		configTab: "whatsapp",
	},
	{
		id: "max_bot",
		channel: "max",
		type: "bot",
		title: "MAX-бот",
		shortBadge: "MAX Бот",
		status: "unconfigured",
		statusColor: "gray",
		statusText: "Не настроен",
		details: "Официальный канал MAX",
		configTab: "max",
	},
];

function withMockBrowserLocation<T>(
	params: { readonly hash: string; readonly search?: string; readonly isMobile?: boolean },
	fn: () => T,
): T {
	const hadWindow = "window" in globalThis;
	const originalWindow = globalThis.window;
	const mockWin = {
		location: {
			protocol: "http:",
			hostname: "127.0.0.1",
			origin: "http://127.0.0.1:5173",
			pathname: "/",
			search: params.search ?? "",
			hash: params.hash,
			href: `http://127.0.0.1:5173/${params.search ?? ""}${params.hash}`,
		},
		innerWidth: params.isMobile ? 390 : 1440,
		matchMedia: (query: string) => ({
			matches: Boolean(params.isMobile && query.includes("max-width")),
			media: query,
			onchange: null,
			addEventListener: () => {},
			removeEventListener: () => {},
			addListener: () => {},
			removeListener: () => {},
			dispatchEvent: () => false,
		}),
		addEventListener: () => {},
		removeEventListener: () => {},
		scrollTo: () => {},
		history: {
			replaceState: () => {},
			pushState: () => {},
		},
	};
	Object.defineProperty(globalThis, "window", {
		value: mockWin,
		configurable: true,
		writable: true,
	});
	try {
		return fn();
	} finally {
		if (hadWindow) {
			Object.defineProperty(globalThis, "window", {
				value: originalWindow,
				configurable: true,
				writable: true,
			});
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	}
}

describe("Flash R4 (f90b2f3f) — 6 Zones Regression & Mutation Contracts (6Г)", () => {
	it("1. GET /api/messengers/overview 7-channel DTO renders honest Russian titles/statuses in AutopilotActionFeed and integrationsApi (0 'Мессенджер' clones)", () => {
		const parsedChannels: MessengerOverviewChannelDto[] = SERVER_SEVEN_CHANNELS_PAYLOAD.map((item) =>
			messengerOverviewChannelSchema.parse(item),
		);
		assert.equal(parsedChannels.length, 7);

		const normalized = parsedChannels.map(normalizeMessengerOverviewChannel);
		const titles = normalized.map((c) => c.title);
		assert.deepEqual(titles, [
			"Telegram-бот",
			"Telegram-аккаунт",
			"ВКонтакте (сообщество)",
			"ВКонтакте (личный)",
			"WhatsApp (телефон)",
			"WhatsApp Business",
			"MAX-бот",
		]);
		assert.equal(
			normalized.some((c) => c.title === "Мессенджер"),
			false,
			"Ни один из 7 каналов не имеет права деградировать в 'Мессенджер'",
		);

		const byId = new Map(normalized.map((c) => [c.id, c]));
		assert.equal(byId.get("tg_bot")?.state, "connected");
		assert.equal(byId.get("tg_bot")?.badgeLabel, "Подключён");
		assert.equal(byId.get("vk_group")?.state, "configured");
		assert.equal(byId.get("vk_group")?.badgeLabel, "Ожидает");
		assert.equal(byId.get("vk_group")?.subtitle.includes("Callback API"), false);
		assert.equal(byId.get("wa_phone")?.state, "error");
		assert.equal(byId.get("wa_phone")?.badgeLabel, "Ошибка");
		assert.equal(byId.get("wa_waba")?.state, "connected");
		assert.equal(byId.get("wa_waba")?.subtitle.includes("Meta Business API"), false);
		assert.equal(byId.get("max_bot")?.state, "disabled");
		assert.equal(byId.get("max_bot")?.badgeLabel, "Не настроен");

		const waClean = normalizeMessengerOverviewChannel({
			id: "wa_phone",
			status: "configured",
			details: "Green-API Cloud API Webhook BotFather Token",
		});
		for (const banned of ["Green-API", "Cloud API", "Webhook", "BotFather", "Token", "API"]) {
			assert.equal(waClean.subtitle.includes(banned), false, `Subtitle leaked banned dev term: ${banned}`);
		}

		// Timezone-aware formatting & quiet hours (ROT-058: clinicTimezone SSOT)
		const utcIso = "2026-12-26T17:30:00.000Z";
		assert.equal(formatDateTimeRu(utcIso, "Europe/Moscow").includes("20:30"), true);
		assert.equal(formatDateTimeRu(utcIso, "Asia/Vladivostok").includes("03:30"), true);
		assert.equal(
			formatTimeSlotRangeRu("2026-12-26T07:00:00.000Z", "2026-12-26T08:00:00.000Z", "Europe/Moscow").includes("10:00–11:00"),
			true,
		);
		assert.equal(isWithinQuietHours("21:00", "09:00", new Date(utcIso), "Europe/Moscow"), false);
		assert.equal(isWithinQuietHours("21:00", "09:00", new Date(utcIso), "Asia/Vladivostok"), true);
		const asyncNoop = async () => {};
		const feedHtml = renderToStaticMarkup(
			React.createElement(AutopilotActionFeed, {
				isSoloDoctor: false,
				initialTab: "channels",
				npsItems: [],
				calls: [],
				offers: [],
				sequences: [],
				channels: parsedChannels,
				outboxByStatus: [{ status: "sent", count: 5 }],
				busyItemId: null,
				onResolveNps: asyncNoop,
				onSendCallRescue: asyncNoop,
				onDismissCall: asyncNoop,
				onLaunchGapOffer: asyncNoop,
				onStopSequence: asyncNoop,
			}),
		);
		assert.ok(feedHtml.includes("Каналы и очередь"), "Вкладка должна называться 'Каналы и очередь'");
		assert.equal(feedHtml.includes("Здоровье каналов"), false, "Старое название 'Здоровье каналов' должно быть удалено");
		assert.equal(feedHtml.includes(">Мессенджер<"), false);
		for (const id of ["tg_bot", "tg_account", "vk_group", "vk_account", "wa_phone", "wa_waba", "max_bot"]) {
			assert.ok(feedHtml.includes(`data-testid="autopilot-channel-card-${id}"`), `Отсутствует карточка канала ${id}`);
		}
		assert.ok(feedHtml.includes('data-testid="autopilot-channel-card-tg_bot" data-channel-status="connected"'));
		assert.ok(feedHtml.includes('data-testid="autopilot-channel-card-wa_phone" data-channel-status="error"'));
		assert.ok(feedHtml.includes("Telegram-бот"));
		assert.ok(feedHtml.includes("WhatsApp Business"));
		assert.ok(feedHtml.includes("MAX-бот"));

		// Second consumer: integrationsApi.mapMessengersOverviewEntries must map all 4 grouped channels cleanly
		const overviewEntries = mapMessengersOverviewEntries(parsedChannels);
		assert.deepEqual(
			overviewEntries.map((e) => e.id),
			["telegram", "whatsapp", "vk", "max"],
		);
		const tgEntry = overviewEntries.find((e) => e.id === "telegram");
		const vkEntry = overviewEntries.find((e) => e.id === "vk");
		const maxEntry = overviewEntries.find((e) => e.id === "max");
		assert.equal(tgEntry?.connected, true);
		assert.equal(vkEntry?.configured, true);
		assert.equal(vkEntry?.connected, false);
		assert.equal(maxEntry?.configured, false);
	});

	it("2. Deep-links #settings?subTab=integrations and #settings?subTab=templates resolve to Integrations/Templates on PC, mobile 390x844, and after deferred hydration", () => {
		const resIntegrations = resolveSettingsRouteFromHash("#settings?subTab=integrations");
		assert.equal(resIntegrations.section, "integrations");
		assert.equal(resIntegrations.subTab, "messengers");
		assert.equal(resIntegrations.channelTab, null);
		assert.equal(hasExplicitSettingsTargetInHash("#settings?subTab=integrations"), true);
		assert.equal(settingsTabFromHash("#settings?subTab=integrations"), "telegram");

		const resTemplates = resolveSettingsRouteFromHash("#settings?subTab=templates");
		assert.equal(resTemplates.section, "integrations");
		assert.equal(resTemplates.subTab, "messengers");
		assert.equal(resTemplates.channelTab, "templates");
		assert.equal(hasExplicitSettingsTargetInHash("#settings?subTab=templates"), true);
		assert.equal(settingsTabFromHash("#settings?subTab=templates"), "telegram");

		// Case-insensitive query & ampersand/search compatibility
		assert.equal(resolveSettingsRouteFromHash("#settings?subtab=TEMPLATES").channelTab, "templates");
		assert.equal(resolveSettingsRouteFromHash("#settings&subTab=integrations").section, "integrations");
		assert.equal(resolveSettingsRouteFromHash("#settings", "?subTab=templates").channelTab, "templates");

		// Deferred role hydration guard: before role loads -> doctor fallback; once owner arrives -> MUST resync
		assert.equal(
			shouldResyncSettingsDeepLinkAfterHydration({
				currentLocationKey: "#settings?subTab=integrations",
				lastSyncedLocationKey: "#settings?subTab=integrations",
				activeSection: "profile",
				hash: "#settings?subTab=integrations",
				search: "",
				visibility: { role: "owner", clinicMode: "small_clinic" },
			}),
			true,
			"После гидратации роли owner должен сработать resync в раздел integrations",
		);
		// Negative: if already on integrations with same hash, must NOT loop
		assert.equal(
			shouldResyncSettingsDeepLinkAfterHydration({
				currentLocationKey: "#settings?subTab=integrations",
				lastSyncedLocationKey: "#settings?subTab=integrations",
				activeSection: "integrations",
				hash: "#settings?subTab=integrations",
				search: "",
				visibility: { role: "owner", clinicMode: "small_clinic" },
			}),
			false,
		);
		// Deferred hydration resync when section matched ("integrations") but subTab/channelTab ("templates") was reset
		assert.equal(
			shouldResyncSettingsDeepLinkAfterHydration({
				currentLocationKey: "#settings?subTab=templates",
				lastSyncedLocationKey: "#settings?subTab=templates",
				activeSection: "integrations",
				activeSubTab: "parameters",
				requestedChannelTab: undefined,
				pendingHydrationSync: true,
				hash: "#settings?subTab=templates",
				search: "",
				visibility: { role: "owner", clinicMode: "small_clinic" },
			}),
			true,
			"При pendingHydrationSync должен ресинкаться и subTab/channelTab, а не только section",
		);
		// Negative: if user manually clicked another subTab after hydration (pendingHydrationSync=false), must NOT snap back
		assert.equal(
			shouldResyncSettingsDeepLinkAfterHydration({
				currentLocationKey: "#settings?subTab=templates",
				lastSyncedLocationKey: "#settings?subTab=templates",
				activeSection: "integrations",
				activeSubTab: "marketing",
				requestedChannelTab: "templates",
				pendingHydrationSync: false,
				hash: "#settings?subTab=templates",
				search: "",
				visibility: { role: "owner", clinicMode: "small_clinic" },
			}),
			false,
		);
		// Negative: plain #settings without explicit target must NOT hijack section
		assert.equal(
			shouldResyncSettingsDeepLinkAfterHydration({
				currentLocationKey: "#settings",
				lastSyncedLocationKey: "#settings",
				activeSection: "profile",
				hash: "#settings",
				search: "",
				visibility: { role: "owner", clinicMode: "small_clinic" },
			}),
			false,
		);

		const renderShellAt = (hash: string, isMobile: boolean) =>
			withMockBrowserLocation({ hash, isMobile }, () => {
				const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
				return renderToStaticMarkup(
					React.createElement(
						QueryClientProvider,
						{ client: qc },
						React.createElement(
							AppLogicProvider,
							{ value: {} as Parameters<typeof AppLogicProvider>[0]["value"] },
							React.createElement(SettingsWorkspaceShell, {
								activeStaffUser: { id: "u-owner", role: "owner", fullName: "Владелец" },
								settingsProps: {},
								logic: { setSettingsTab: () => {} },
								flags: {
									hasMarketingModule: true,
									hasAnalyticsModule: true,
									hasClinicalRules: true,
									hasInsuranceCoPay: true,
								},
								organizationId: "11111111-1111-7111-8111-111111111111",
							}),
						),
					),
				);
			});

		// PC: #settings?subTab=integrations opens Каналы связи (NOT Клиника)
		const pcIntegrationsHtml = renderShellAt("#settings?subTab=integrations", false);
		assert.ok(pcIntegrationsHtml.includes('data-testid="settings-section-integrations"'));
		assert.ok(pcIntegrationsHtml.includes('data-testid="settings-domain-integrations"'));
		assert.equal(pcIntegrationsHtml.includes('data-testid="settings-section-clinic"'), false);

		// PC: #settings?subTab=templates opens MessageTemplatesPanel directly
		const pcTemplatesHtml = renderShellAt("#settings?subTab=templates", false);
		assert.ok(pcTemplatesHtml.includes('data-testid="settings-section-integrations"'));
		assert.ok(pcTemplatesHtml.includes('data-testid="message-templates-panel"'));
		assert.equal(pcTemplatesHtml.includes('data-testid="settings-section-clinic"'), false);

		// Mobile 390x844: #settings?subTab=templates opens mobile detail view directly on Каналы связи -> Шаблоны
		const mobTemplatesHtml = renderShellAt("#settings?subTab=templates", true);
		assert.ok(mobTemplatesHtml.includes('data-settings-mobile-detail="true"'));
		assert.ok(mobTemplatesHtml.includes("Каналы связи"));
		assert.ok(mobTemplatesHtml.includes('data-testid="message-templates-panel"'));
		assert.equal(mobTemplatesHtml.includes('data-testid="mobile-settings-grouped-list"'), false);
	});

	it("3. #communications has strictly 1 Primary CTA (pCTA === 1) and sanitizes 'Д-ра Морозовой Е. И.'", () => {
		const asyncNoop = async () => {};
		const noop = () => {};
		const enqueueHtml = renderToStaticMarkup(
			React.createElement(DeliveryEnqueueForm, {
				enqueueChannel: "telegram",
				setEnqueueChannel: noop,
				enqueueIntent: "appointment_reminder_24h",
				setEnqueueIntent: noop,
				enqueueScope: "service",
				setEnqueueScope: noop,
				enqueueRecipient: "@patient",
				setEnqueueRecipient: noop,
				enqueueSubject: "",
				setEnqueueSubject: noop,
				enqueueTemplateId: "",
				setEnqueueTemplateId: noop,
				enqueueBody: "Напоминаем о приёме",
				setEnqueueBody: noop,
				enqueueBusy: false,
				enqueueMessage: asyncNoop,
				enqueueTemplates: [],
				uisQuota: null,
			}),
		);
		const templatesHtml = renderToStaticMarkup(
			React.createElement(DeliveryTemplatesSection, {
				templates: [],
				draftTitle: "Напоминание",
				setDraftTitle: noop,
				draftChannel: "telegram",
				setDraftChannel: noop,
				draftIntent: "appointment_reminder_24h",
				setDraftIntent: noop,
				draftBody: "Текст",
				setDraftBody: noop,
				editingId: null,
				setEditingId: noop,
				preview: null,
				previewError: null,
				variableCatalog: [],
				busy: false,
				saveTemplate: asyncNoop,
				resetDraft: noop,
				insertTemplateVariable: noop,
			}),
		);
		const campaignHtml = renderToStaticMarkup(
			React.createElement(CampaignEditor, {
				templates: [{ id: "tpl-1", title: "Осмотр", channel: "telegram", intent: "retention_recall_6m" }],
				title: "Весенний осмотр",
				setTitle: noop,
				templateId: "tpl-1",
				setTemplateId: noop,
				scope: "service",
				setScope: noop,
				monthsSinceVisit: "6",
				setMonthsSinceVisit: noop,
				excludeBooked: true,
				setExcludeBooked: noop,
				busy: false,
				createCampaign: asyncNoop,
				variables: [],
			}),
		);

		const findPrimaryButtons = (html: string): string[] =>
			findButtonTags(html).filter((tag) => isPrimaryButtonClass(getTagClassAttr(tag)));
		const enqueuePrimaryButtons = findPrimaryButtons(enqueueHtml);
		assert.equal(enqueuePrimaryButtons.length, 1, "DeliveryEnqueueForm должен содержать ровно 1 Primary CTA");
		assert.ok(
			enqueuePrimaryButtons[0]?.includes('data-testid="outbox-enqueue-submit"'),
			"Единственный Primary CTA в DeliveryEnqueueForm должен быть outbox-enqueue-submit",
		);
		assert.equal(findPrimaryButtons(templatesHtml).length, 0, "DeliveryTemplatesSection не должен дублировать Primary CTA");
		assert.equal(findPrimaryButtons(campaignHtml).length, 0, "CampaignEditor не должен дублировать Primary CTA");
		assert.equal(
			findPrimaryButtons(`${enqueueHtml}${templatesHtml}${campaignHtml}`).length,
			1,
			"На экране #communications суммарно должен гореть ровно 1 Primary CTA",
		);

		assert.equal(
			sanitizeCommunicationDisplayText("Напомнить о выдаче элайнеров у ортодонта Д-ра Морозовой Е. И."),
			"Напомнить о выдаче элайнеров у ортодонта Морозовой Е. И.",
		);
		assert.equal(
			sanitizeCommunicationDisplayText("Д-ра Морозовой Е. И."),
			"Врач Морозовой Е. И.",
		);
		assert.equal(
			sanitizeCommunicationDisplayText("Эндодонтия зуба 36 (Д-р Соколов А. В.)"),
			"Эндодонтия зуба 36 (Врач Соколов А. В.)",
		);
		assert.equal(
			sanitizeCommunicationDisplayText("Напоминание к ортодонту Д-ру Морозовой Е. И."),
			"Напоминание к ортодонту Морозовой Е. И.",
		);
	});

	it("4. Dark Mode contrast tokens use --primary-text (never low-contrast bg-[var(--primary-soft)] text-[var(--primary)]) in #recalls & #marketing", () => {
		const sampleCandidate = DEMO_SHOWCASE_CANDIDATES[0];
		assert.ok(sampleCandidate, "DEMO_SHOWCASE_CANDIDATES должен содержать тестового кандидата");
		const noop = () => {};

		const rowActionsHtml = renderToStaticMarkup(
			React.createElement(RecallPatientRowCardActions, {
				candidate: sampleCandidate,
				isScriptActive: true,
				onBook: noop,
				onToggleScript: noop,
				onWhatsApp: noop,
				onTelegram: noop,
				onCopySms: noop,
				onInviteCheckup: noop,
				onStatusUpdate: noop,
			}),
		);
		assert.ok(rowActionsHtml.includes("text-[var(--primary-text)]"));
		assert.equal(rowActionsHtml.includes("bg-[var(--primary-soft)] text-[var(--primary)]"), false);

		const kanbanHtml = renderToStaticMarkup(
			React.createElement(PatientRecallsKanbanCard, {
				candidate: sampleCandidate,
				isMenuOpen: false,
				onToggleMenu: noop,
				onBook: noop,
				onWhatsApp: noop,
				onCopySms: noop,
				onStatusUpdate: noop,
			}),
		);
		assert.ok(kanbanHtml.includes("text-[var(--primary-text)]"));
		assert.equal(kanbanHtml.includes("bg-[var(--primary-soft)] text-[var(--primary)]"), false);

		const taskCardHtml = renderToStaticMarkup(
			React.createElement(PatientRecallsTaskCallCard, {
				candidate: sampleCandidate,
				taskType: "hygiene_recall",
				isScriptActive: true,
				onToggleScript: noop,
				onWhatsApp: noop,
				onTelegram: noop,
				onBook: noop,
				onStatusUpdate: noop,
			}),
		);
		assert.ok(taskCardHtml.includes("text-[var(--primary-text)]"));
		assert.equal(taskCardHtml.includes("bg-[var(--primary-soft)] text-[var(--primary)]"), false);

		const launchHtml = renderToStaticMarkup(
			React.createElement(MarketingCampaignLaunchSection, {
				segments: [{ id: "all", label: "Все пациенты", description: "Активная база", count: 42 }],
				selectedSegmentId: "all",
				onSelectSegment: noop,
				consentOnly: true,
				onChangeConsentOnly: noop,
				estimatedCostRub: "210 ₽",
				activeSegment: { id: "all", label: "Все пациенты", description: "Активная база", count: 42 },
				channelRateRub: 5,
				isSending: false,
				testSent: false,
				onSendTest: noop,
				onLaunch: noop,
			}),
		);
		assert.ok(launchHtml.includes("!text-[var(--primary-text)]"));
		assert.equal(launchHtml.includes("!text-[var(--primary)]"), false);
	});

	it("5. #marketing, #shift, #analytics 390x844 mobile KPI grid, and MessageTemplatesPanel chip spacing match spec", () => {
		const summary: MarketingRomiSummary = {
			totalSpentKopecks: 15000000,
			totalLeadsCount: 80,
			totalPrimaryPatientsCount: 36,
			totalRepeatVisitsCount: 22,
			totalRevenueKopecks: 54000000,
			overallAverageCheckKopecks: 1500000,
			overallCacKopecks: 416667,
			overallLtvKopecks: 2200000,
			overallRomiPercent: 260,
			overallRomiFormatted: "+260%",
			overallShowUpRatePercent: 45,
			overallRepeatRatePercent: 61,
		};
		const footerHtml = renderToStaticMarkup(React.createElement(MarketingRomiTableFooter, { summary }));
		assert.ok(footerHtml.includes("Средний чек:"));
		assert.ok(footerHtml.includes("Повторные:"));
		assert.equal(footerHtml.includes("Ср. чек:"), false);
		assert.equal(footerHtml.includes("Повт.:"), false);

		const noBudgetMetric: AdvertisingChannelMetric = {
			id: "word_of_mouth",
			code: "word_of_mouth",
			nameRu: "Сарафанное радио",
			category: "referral",
			spentKopecks: 0,
			leadsCount: 0,
			primaryPatientsCount: 0,
			repeatVisitsCount: 0,
			revenueKopecks: 0,
			showUpRatePercent: 0,
			repeatRatePercent: 0,
			averageCheckKopecks: 0,
			cacKopecks: 0,
			ltvKopecks: 0,
			romiPercent: null,
			romiFormatted: "—",
			romiStatus: "break_even",
		};
		const paidMetric: AdvertisingChannelMetric = {
			...noBudgetMetric,
			id: "yandex",
			nameRu: "Яндекс Директ",
			spentKopecks: 5000000,
			revenueKopecks: 15000000,
			romiPercent: 200,
			romiFormatted: "+200%",
			romiStatus: "profitable",
		};
		assert.equal(isMarketingChannelWithoutBudget(noBudgetMetric), true);
		assert.equal(isMarketingChannelWithoutBudget(paidMetric), false);

		const badgeNoBudgetHtml = renderToStaticMarkup(
			React.createElement(MarketingRomiStatusBadge, { metric: noBudgetMetric }),
		);
		assert.ok(badgeNoBudgetHtml.includes("Без бюджета"));
		const badgePaidHtml = renderToStaticMarkup(
			React.createElement(MarketingRomiStatusBadge, { metric: paidMetric }),
		);
		assert.ok(badgePaidHtml.includes("+200%"));

		const removeBtnHtml = renderToStaticMarkup(
			React.createElement(MarketingRomiRemoveButton, { metric: noBudgetMetric, onRemoveChannel: () => {} }),
		);
		assert.equal(removeBtnHtml.includes("sm:!h-7"), false);
		assert.equal(removeBtnHtml.includes("sm:!w-7"), false);

		const shiftHtml = renderToStaticMarkup(
			React.createElement(MobileShiftQueueSection, {
				totalAppointmentsCount: 1,
				completedCount: 0,
				inChairCount: 1,
				activePatientFilter: "all",
				setActivePatientFilter: () => {},
				filteredAppointments: [
					{
						id: "apt-1",
						patientId: "pat-1",
						patientName: "Смирнова Анна",
						timeStart: "10:00",
						serviceTitle: "Профгигиена",
						priceRub: 4500,
						statusKey: "in_chair",
						statusLabel: "В кресле",
					},
				],
			}),
		);
		assert.ok(shiftHtml.includes("Медкарта"));
		assert.equal(shiftHtml.includes(">ЭМК<"), false);

		const execHtml = withMockBrowserLocation({ hash: "#analytics/reports", isMobile: true }, () =>
			renderToStaticMarkup(
				React.createElement(ExecutiveFinancialSummary, {
					period: "month",
					hidePeriodSelector: true,
					workspaceRole: "owner",
					isSoloDoctor: false,
				}),
			),
		);
		assert.ok(execHtml.includes('data-testid="executive-financial-kpi-grid"'));
		assert.ok(execHtml.includes("grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-4"));
		assert.ok(execHtml.includes("max-sm:!p-2.5"));
		assert.ok(execHtml.includes("col-span-2 sm:col-span-1"));

		// MessageTemplatesPanel: zero spaces inside guillemets & parens around placeholder chips
		const rawTemplate = "Ждём вас в клинике « {clinic_name} » ( {clinic_address} ).";
		const tokens = tokenizeTemplatePlaceholders(rawTemplate);
		const renderedJoined = tokens
			.map((tok, idx, arr) => {
				const prev = idx > 0 ? arr[idx - 1] : undefined;
				const next = idx + 1 < arr.length ? arr[idx + 1] : undefined;
				if (tok.kind === "chip") {
					const m = resolveTemplateChipMarginClasses(prev, next);
					return `[${tok.value}${m ? `:${m}` : ""}]`;
				}
				return cleanTemplateTextAroundChips(tok.value, prev?.kind === "chip", next?.kind === "chip");
			})
			.join("");
		assert.equal(renderedJoined, "Ждём вас в клинике «[Клиника]» ([Адрес клиники]).");
	});

	it("6. Default templates, recalls catalog, and churn offers contain 0 banned brands or chancery", () => {
		const bannedPatterns: readonly RegExp[] = [
			/Air-?Flow/i,
			/Osstem/i,
			/Уважаемый\(ая\)/i,
			/С уважением,\s*\n?\s*Команда/i,
			/команда клиники/i,
			/Вы успешно записаны/i,
			/зубного налета/i,
			/Д-р[ау]?\s/u,
		];

		const samples: string[] = [
			...DEFAULT_MESSAGE_TEMPLATES.map((t) => `${t.title}\n${t.templateText}`),
			getWhatsappTemplateText("hygiene", { nameHint: "Елена", clinicName: "ДЕНТЕ" }),
			...Object.values(RECALL_CYCLE_CATALOG)
				.filter((item): item is NonNullable<typeof item> => Boolean(item))
				.map((c) => `${c.title}\n${c.description}\n${c.defaultScript}`),
			...DEMO_SHOWCASE_CANDIDATES.map((c) => `${c.patientName} ${c.doctorName} ${c.lastProcedureTitle}`),
			generatePatientRecallWhatsAppMessage("Елена", "Орлова А. В.", "ДЕНТЕ", 6),
			classifyChurnRisk(190, "sanitation").recommendedService,
			classifyChurnRisk(190, "implantation").recommendedService,
			generatePersonalizedOffer({
				patientName: "Смирнов Алексей",
				clinicName: "ДЕНТЕ",
				daysSinceLastVisit: 200,
				category: "sanitation",
				doctorName: "Орлов А. В.",
			}).messageText,
		];

		assert.ok(samples.length >= 20, "Должно проверяться не менее 20 реальных шаблонов и каталогов");
		for (const sample of samples) {
			for (const rx of bannedPatterns) {
				assert.equal(
					rx.test(sample),
					false,
					`Найдена запрещённая фраза ${rx.source} в тексте: ${sample.slice(0, 140)}`,
				);
			}
		}
	});
});
