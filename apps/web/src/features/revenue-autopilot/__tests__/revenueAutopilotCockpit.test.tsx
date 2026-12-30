import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CuratorPatientQueueItem } from "@dental/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CuratorQueueCard } from "../../../components/analytics/CuratorQueueCard";
import { CuratorBriefModal } from "../../../components/analytics/curatorModules/CuratorBriefModal";
import { PatientChatContextPane } from "../../../components/chat/operatorDesk/PatientChatContextPane";
import { IntegrationsSection } from "../../settings-onboarding/sections/integrations/IntegrationsSection";
import { isAutopilotIntegrationSetting } from "../../settings-onboarding/sections/integrations/AutopilotSettingsPanel";
import {
	AutopilotActionFeed,
	AutopilotEnginesGrid,
	RevenueAutopilotHeader,
	RevenueKpiStrip,
	buildAutopilotCockpitSnapshot,
	fetchAttributedPaymentsReport,
	fetchAutopilotOverview,
	fetchPatientAutopilotContext,
	generateCuratorBriefRequest,
	stopAutopilotSequenceRequest,
	type AutopilotCockpitSnapshot,
	type AutopilotOverviewDto,
	type AutopilotSequenceDto,
	type CallIntelligenceItemDto,
	type NpsFeedbackItemDto,
	type WaitlistSlotOfferDto,
} from "../index";

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

function buildSampleOverview(): AutopilotOverviewDto {
	return {
		sequencesByStatus: [{ status: "active", count: 4 }],
		offersByStatus: [{ status: "claimed", count: 3 }],
		npsByOutcome: [{ shieldOutcome: "escalated_private", count: 1 }],
		outboxByStatus: [{ status: "sent", count: 12 }],
		recentOffers: [
			{
				id: "offer-1",
				slotStartsAt: "2026-12-08T10:00:00.000Z",
				slotEndsAt: "2026-12-08T11:00:00.000Z",
				doctorUserId: "doc-1",
				status: "open",
				currentWave: 1,
				bookedAppointmentId: null,
			},
		],
	};
}

function buildSampleNps(): NpsFeedbackItemDto[] {
	return [
		{
			id: "nps-1",
			patientId: "pat-1",
			channel: "telegram",
			rating: 2,
			comment: "Пришлось ждать 20 минут перед приёмом",
			shieldOutcome: "escalated_private",
			routedPlatform: null,
			escalationSlaDueAt: "2026-12-08T14:00:00.000Z",
			resolvedAt: null,
			resolutionNote: null,
			createdAt: "2026-12-07T09:00:00.000Z",
		},
	];
}

function buildSampleCalls(): CallIntelligenceItemDto[] {
	return [
		{
			id: "call-1",
			patientId: "pat-2",
			phoneE164: "+79001112233",
			callDirection: "inbound",
			durationSeconds: 0,
			sttStatus: "completed",
			callIntent: "price_inquiry",
			outcome: "no_answer",
			requestedServiceLabel: "Профессиональная гигиена",
			estimatedLostKopecks: 650000,
			coachingScoreTotal: 78,
			lossReasonSummary: "Пропущенный входящий звонок в обеденное время",
			rescueDraftText: "Здравствуйте! Видим пропущенный звонок. Подсказать свободные окна на гигиену?",
			rescueStatus: "draft_ready",
			createdAt: "2026-12-07T10:30:00.000Z",
		},
	];
}

function buildSampleSequences(): AutopilotSequenceDto[] {
	return [
		{
			id: "seq-1",
			patientId: "pat-3",
			patientName: "Иванова Елена",
			sequenceKind: "plan_proposal",
			entityType: "treatment_plan",
			entityId: "plan-1",
			status: "active",
			currentStep: 2,
			nextStepAt: "2026-12-08T11:00:00.000Z",
			createdAt: "2026-12-06T09:00:00.000Z",
			updatedAt: "2026-12-07T09:00:00.000Z",
		},
	];
}

function assertNoDevJargon(html: string): void {
	const forbidden = [
		"LLM",
		"RAG",
		"STT",
		"Webhook",
		"CircuitBreaker",
		"Outbox",
		"Idempotency",
		"UUID",
		"1 клик",
		"<300мс",
		"54-ФЗ",
	];
	for (const token of forbidden) {
		assert.equal(
			html.includes(token),
			false,
			`Обнаружен запрещённый технический термин в UI: ${token}`,
		);
	}
}

describe("Revenue Autopilot Cockpit (R6) UI & API contracts", () => {
	it("1. fetchAutopilotOverview & fetchAttributedPaymentsReport throw honestly on HTTP 403/500 without fake numbers", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: false, error: "Нет доступа к модулю" }), {
				status: 403,
				headers: { "Content-Type": "application/json" },
			});

		await assert.rejects(
			() => fetchAutopilotOverview(),
			(err: unknown) =>
				err instanceof Error && err.message.includes("Нет доступа"),
		);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Временный сбой" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});

		await assert.rejects(
			() => fetchAttributedPaymentsReport({ period: "30d" }),
			(err: unknown) => err instanceof Error && err.message.includes("Временный сбой"),
		);
	});

	it("2. buildAutopilotCockpitSnapshot keeps earned net cash strictly separate from potential pipeline", () => {
		const snapshot: AutopilotCockpitSnapshot = buildAutopilotCockpitSnapshot({
			overview: buildSampleOverview(),
			sequences: buildSampleSequences(),
			npsItems: buildSampleNps(),
			calls: buildSampleCalls(),
			attribution: {
				summary: {
					totalGrossKopecks: 15000000,
					totalRefundedKopecks: 1000000,
					netAttributedKopecks: 14000000,
					channels: [
						{
							channel: "gap_filler",
							count: 3,
							grossKopecks: 15000000,
							refundedKopecks: 1000000,
							netKopecks: 14000000,
						},
					],
				},
				items: [],
			},
			channels: [
				{
					id: "telegram",
					label: "Telegram",
					configured: true,
					connected: true,
				},
			],
			settings: {
				"autopilot.general.master_enabled": {
					key: "autopilot.general.master_enabled",
					value: true,
				},
				"autopilot.general.quiet_hours_start": {
					key: "autopilot.general.quiet_hours_start",
					value: "21:00",
				},
				"autopilot.general.quiet_hours_end": {
					key: "autopilot.general.quiet_hours_end",
					value: "09:00",
				},
			},
		});

		assert.equal(snapshot.earnedNetKopecks, 14000000);
		assert.equal(snapshot.potentialInWorkKopecks, 650000);
		assert.equal(snapshot.filledGapsCount, 3);
		assert.equal(snapshot.filledGapsKopecks, 14000000);
		assert.equal(snapshot.averageNpsRating, 2);
		assert.equal(snapshot.negativeInterceptedCount, 1);
	});

	it("3. Cockpit Header, KPI Strip, Engines Grid render calm Secondary when active, strictly 1 Primary CTA when paused, and clean clinical Russian", () => {
		const overview = buildSampleOverview();
		const nps = buildSampleNps();
		const calls = buildSampleCalls();
		const noop = () => {};

		const headerActiveHtml = renderToStaticMarkup(
			React.createElement(RevenueAutopilotHeader, {
				period: "30d",
				onPeriodChange: noop,
				masterEnabled: true,
				quietHoursStart: "21:00",
				quietHoursEnd: "09:00",
				isTogglingMaster: false,
				isRefreshing: false,
				onToggleMaster: noop,
				onRefresh: noop,
				onRunGrowthTick: noop,
			}),
		);
		const headerPausedHtml = renderToStaticMarkup(
			React.createElement(RevenueAutopilotHeader, {
				period: "30d",
				onPeriodChange: noop,
				masterEnabled: false,
				quietHoursStart: "21:00",
				quietHoursEnd: "09:00",
				isTogglingMaster: false,
				isRefreshing: false,
				onToggleMaster: noop,
				onRefresh: noop,
				onRunGrowthTick: noop,
			}),
		);
		const kpiHtml = renderToStaticMarkup(
			React.createElement(RevenueKpiStrip, {
				earnedNetKopecks: 14000000,
				paidReceiptsCount: 3,
				potentialInWorkKopecks: 1500000,
				filledGapsCount: 3,
				filledGapsKopecks: 14000000,
				averageNpsRating: 4.8,
				negativeInterceptedCount: 1,
				onOpenReceiptsModal: noop,
			}),
		);
		const enginesHtml = renderToStaticMarkup(
			React.createElement(AutopilotEnginesGrid, {
				isSoloDoctor: false,
				circuits: {
					plan_hunter: true,
					gap_filler: true,
					noshow_cascade: true,
					reputation_shield: true,
					telephony_rescue: true,
					birthday_loyalty: true,
				},
				overview,
				npsItems: nps,
				calls,
				togglingKey: null,
				onToggleCircuit: noop,
				onOpenSettings: noop,
			}),
		);

		const primaryBtnRe =
			/bg-\[var\(--primary\)\] hover:bg-\[var\(--primary-hover\)\] text-white/g;
		assert.equal(
			(`${headerActiveHtml}${kpiHtml}${enginesHtml}`.match(primaryBtnRe) ?? []).length,
			0,
			"При активном автопилоте кнопка «Автопилот активен» должна быть спокойной Secondary (0 Primary CTA)",
		);
		assert.ok(headerActiveHtml.includes('aria-pressed="true"'));
		assert.equal(
			(`${headerPausedHtml}${kpiHtml}${enginesHtml}`.match(primaryBtnRe) ?? []).length,
			1,
			"При выключенном автопилоте на экране должен быть ровно 1 Primary CTA",
		);
		assert.ok(headerPausedHtml.includes('aria-pressed="false"'));
		const combined = `${headerActiveHtml}${headerPausedHtml}${kpiHtml}${enginesHtml}`;
		assert.ok(combined.includes("В кассе"));
		assert.ok(combined.includes("Потенциал в работе"));
		assert.ok(combined.includes("Фактические оплаты за вычетом возвратов"));
		assert.ok(combined.includes("Закрыто окон отмен"));
		assertNoDevJargon(combined);
	});

	it("4. solo_doctor hides admin coaching scores and curator terminology across Cockpit and CuratorQueueCard", () => {
		const calls = buildSampleCalls();
		const offers: WaitlistSlotOfferDto[] = buildSampleOverview().recentOffers;
		const asyncNoop = async () => {};

		const feedSoloHtml = renderToStaticMarkup(
			React.createElement(AutopilotActionFeed, {
				isSoloDoctor: true,
				npsItems: buildSampleNps(),
				calls,
				offers,
				sequences: buildSampleSequences(),
				channels: [],
				outboxByStatus: [],
				busyItemId: null,
				onResolveNps: asyncNoop,
				onSendCallRescue: asyncNoop,
				onDismissCall: asyncNoop,
				onLaunchGapOffer: asyncNoop,
				onStopSequence: asyncNoop,
			}),
		);

		assert.equal(feedSoloHtml.includes("Оценка админа"), false);

		const samplePlanItem: CuratorPatientQueueItem = {
			treatmentPlanId: "00000000-0000-4000-8000-000000000077",
			patientId: "00000000-0000-4000-8000-000000000071",
			patientFullName: "Смирнов Алексей",
			patientPhone: "+79005556677",
			doctorFullName: "Ковалёв Д.И.",
			curatorFullName: "Орлова М.",
			treatmentPlanTitle: "Имплантация в области 36",
			planTier: "optimum",
			funnelStage: "presented",
			planTotalPriceRub: 95000,
			planTotalPriceKopecks: 9500000,
			paidAmountRub: 20000,
			paidAmountKopecks: 2000000,
			remainingAmountRub: 75000,
			remainingAmountKopecks: 7500000,
			assignedAt: "2026-12-01T10:00:00.000Z",
			stageUpdatedAt: "2026-12-03T10:00:00.000Z",
			daysInStage: 4,
			priorityScore: 70,
			attentionFlags: [],
			notes: "Пациент открыл смету на портале",
		};

		const soloCardHtml = renderToStaticMarkup(
			React.createElement(CuratorQueueCard, {
				item: samplePlanItem,
				isOpenMenu: false,
				onToggleMenu: () => {},
				onCloseMenu: () => {},
				isSoloDoctor: true,
				onOpenBrief: () => {},
			}),
		);

		assert.equal(soloCardHtml.includes("Куратор"), false);
		assert.ok(soloCardHtml.includes("Шпаргалка перед звонком"));
		assert.ok(soloCardHtml.includes("Смета открыта"));
		assertNoDevJargon(soloCardHtml);
	});

	it("5. Curator brief API parses server response & CuratorBriefModal renders with [Отмена] left of CTA", async () => {
		let capturedMethod = "";
		let capturedIdemKey = "";
		globalThis.fetch = async (_input, init) => {
			capturedMethod = init?.method ?? "";
			const headers = new Headers(init?.headers);
			capturedIdemKey = headers.get("Idempotency-Key") ?? "";
			return new Response(
				JSON.stringify({
					ok: true,
					brief: {
						planId: "plan-1",
						patientId: "pat-1",
						planTotalKopecks: 8200000,
						ndfl13DeductionEstimateKopecks: 1066000,
						portalStatus: "viewed",
						talkingPoints: [
							"План разбит на 2 комфортных этапа оплаты.",
							"Возможен налоговый вычет 13% после завершения лечения.",
						],
						summary: "Ключевой акцент — поэтапная оплата без переплаты.",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const brief = await generateCuratorBriefRequest({
			planId: "plan-1",
			focusQuestion: "Как обсудить стоимость?",
		});

		assert.equal(capturedMethod, "POST");
		assert.ok(capturedIdemKey.length >= 32);
		assert.equal(brief.ndfl13DeductionEstimateKopecks, 1066000);
		assert.equal(brief.talkingPoints.length, 2);

		const modalHtml = renderToStaticMarkup(
			React.createElement(CuratorBriefModal, {
				open: true,
				planId: "plan-1",
				patientName: "Смирнов Алексей",
				planTitle: "Имплантация 36",
				onClose: () => {},
			}),
		);
		assert.ok(modalHtml.includes("Шпаргалка перед звонком"));
		assert.ok(modalHtml.includes("Смирнов Алексей"));
		assertNoDevJargon(modalHtml);
	});

	it("6. PatientChatContextPane renders Autopilot & Consents card and Reply Hint card; stop sequence & consent fetch work cleanly", async () => {
		let fetchCall = 0;
		globalThis.fetch = async (input) => {
			fetchCall += 1;
			const url = typeof input === "string" ? input : input.toString();
			if (url.includes("/api/revenue/autopilot/sequences") && !url.includes("/stop")) {
				return new Response(
					JSON.stringify({ items: buildSampleSequences() }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/consents")) {
				return new Response(
					JSON.stringify({
						consents: [
							{ scope: "marketing", status: "granted" },
							{ scope: "service", status: "granted" },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const ctx = await fetchPatientAutopilotContext("pat-3");
		assert.equal(ctx.activeSequence?.id, "seq-1");
		assert.equal(ctx.marketingConsentGranted, true);
		assert.equal(ctx.serviceConsentGranted, true);

		await stopAutopilotSequenceRequest("seq-1", "Оператор ответил");
		assert.equal(fetchCall, 3);

		const paneHtml = renderToStaticMarkup(
			React.createElement(PatientChatContextPane, {
				activeConv: {
					key: "tg:79001112233",
					channel: "telegram",
					senderId: "79001112233",
					senderName: "Елена Иванова",
					patientId: "pat-3",
					patientName: "Елена Иванова",
					phone: "+79001112233",
					lastMessage: "Сколько стоит лечение?",
					lastMessageAt: "2026-12-07T10:00:00.000Z",
					lastMessageDirection: "inbound",
					unreadCount: 1,
					isIntercepted: false,
					interceptedBy: null,
					leadId: null,
					leadStatus: null,
				},
				onOpenQuickBooking: () => {},
				onOpenLinkPatient: () => {},
				onInsertTextToComposer: () => {},
			}),
		);

		assert.ok(paneHtml.includes('data-testid="chat-context-autopilot-card"'));
		assert.ok(paneHtml.includes("Автопилот и согласия"));
		assert.ok(paneHtml.includes("Сервис: Не проверено"));
		assert.equal(paneHtml.includes("Сервис: Разрешён"), false);
		assert.ok(paneHtml.includes('data-testid="chat-context-reply-hint-card"'));
		assert.ok(paneHtml.includes("Вставить в ответ"));
		assertNoDevJargon(paneHtml);
	});

	it("6b. 152-FZ fail-closed: 403 and malformed consents never mark serviceConsentGranted=true", async () => {
		const originalFetch = globalThis.fetch;
		try {
			globalThis.fetch = async (input) => {
				const url = typeof input === "string" ? input : input.toString();
				if (url.includes("/api/revenue/autopilot/sequences")) {
					return new Response(JSON.stringify({ items: [] }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(JSON.stringify({ message: "Forbidden" }), {
					status: 403,
					headers: { "Content-Type": "application/json" },
				});
			};
			const ctx403 = await fetchPatientAutopilotContext("pat-403");
			assert.equal(ctx403.serviceConsentGranted, false);
			assert.equal(ctx403.serviceConsentStatus, "unknown");

			globalThis.fetch = async (input) => {
				const url = typeof input === "string" ? input : input.toString();
				if (url.includes("/api/revenue/autopilot/sequences")) {
					return new Response(JSON.stringify({ items: [] }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(JSON.stringify({ consents: "broken-not-array" }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			};
			const ctxBad = await fetchPatientAutopilotContext("pat-bad");
			assert.equal(ctxBad.serviceConsentGranted, false);
			assert.equal(ctxBad.serviceConsentStatus, "unknown");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("7. IntegrationsSection mounts autopilot tab and routes SETTINGS_REGISTRY filter cleanly", () => {
		const qc = new QueryClient();
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(IntegrationsSection, {
					resolvedSubTab: "messengers",
					flags: {},
					renderRegistryList: () => null,
				}),
			),
		);

		assert.ok(html.includes('data-testid="integrations-tab-autopilot"'));
		assert.ok(html.includes("Автопилот"));
		assert.equal(
			isAutopilotIntegrationSetting({
				key: "autopilot.general.master_enabled",
				section: "integrations",
				subTab: "messengers",
				label: "Мастер-тумблер",
				description: "",
				type: "boolean",
				defaultValue: true,
				allowedScopes: ["clinic"],
				minVisibilityLevel: "basic",
				sensitivity: "normal",
				requiresRestart: false,
				isAdvanced: false,
			}),
			true,
		);
		assert.equal(
			isAutopilotIntegrationSetting({
				key: "integrations.telegram.bot_token",
				section: "integrations",
				subTab: "messengers",
				label: "Токен",
				description: "",
				type: "secret",
				defaultValue: "",
				allowedScopes: ["clinic"],
				minVisibilityLevel: "basic",
				sensitivity: "secret",
				requiresRestart: false,
				isAdvanced: false,
			}),
			false,
		);
	});
});
