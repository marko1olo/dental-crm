import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketingCampaignAnalytics } from "../components/marketing/MarketingCampaignAnalytics";
import { MarketingRetentionRadarCard } from "../components/marketing/MarketingRetentionRadarCard";
import { MarketingViewHeader } from "../components/marketing/MarketingViewHeader";
import { DeliveryEnqueueRecipientBar } from "../components/communications/deliveryConsole/DeliveryEnqueueRecipientBar";
import { CampaignEditor } from "../components/communications/campaignPanel/CampaignEditor";
import { MissedCallsQuickPanel } from "../components/communications/MissedCallsQuickPanel";
import { ClinicalTasksDesktopTableRow } from "../components/tasks/table/ClinicalTasksDesktopTableRow";
import { ClinicalTasksMobileCardItem } from "../components/tasks/cards/ClinicalTasksMobileCardItem";
import { ClinicalTasksPresetsBar } from "../components/tasks/panelModules/ClinicalTasksPresetsBar";
import { LeadsKanbanHeaderToolbar } from "../components/leads/kanbanView/LeadsKanbanHeaderToolbar";
import { TelegramChannelPanel } from "../features/settings-onboarding/sections/integrations/TelegramChannelPanel";
import { TelegramStudioModal } from "../features/settings-onboarding/sections/integrations/TelegramStudioModal";
import { useLeadsStore, type Lead } from "../store/leadsStore";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
	useLeadsStore.setState({
		leads: [],
		isLoading: false,
		error: null,
		pipelineMetrics: null,
		stageHistoryByLeadId: {},
	});
});

function makeJsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("ROT-034 Wave 3A — Real UI Wiring & Leads Store Behavior", () => {
	it("transitions lead stage via PATCH /api/leads/:id/stage and rolls back on 500 error", async () => {
		const seedLead: Lead = {
			id: "11111111-1111-4111-8111-111111111111",
			name: "Смирнов Алексей",
			phone: "+79001234567",
			status: "new",
		};
		useLeadsStore.setState({ leads: [seedLead] });

		const calledUrls: string[] = [];
		const calledMethods: string[] = [];
		globalThis.fetch = async (input, init) => {
			calledUrls.push(String(input));
			calledMethods.push(init?.method ?? "GET");
			return makeJsonResponse({ ok: true, status: "contacted" }, 200);
		};

		await useLeadsStore
			.getState()
			.transitionLeadStage(seedLead.id, "contacted", { reason: "Созвонились" });

		assert.equal(calledMethods[0], "PATCH");
		assert.ok(
			calledUrls[0]?.includes(`/api/leads/${seedLead.id}/stage`),
			`Expected PATCH /api/leads/:id/stage, got ${calledUrls[0]}`,
		);
		assert.equal(useLeadsStore.getState().leads[0]?.status, "contacted");

		// Negative path: 500 error rolls back optimistic status change
		globalThis.fetch = async () =>
			makeJsonResponse({ error: "ServerError", message: "Сбой базы данных" }, 500);

		await assert.rejects(
			() => useLeadsStore.getState().transitionLeadStage(seedLead.id, "trash"),
			/Сбой базы данных/,
		);
		assert.equal(
			useLeadsStore.getState().leads[0]?.status,
			"contacted",
			"Failed stage transition must roll back optimistic state",
		);
	});

	it("loads pipeline metrics and lead stage history into leadsStore and propagates HTTP 403", async () => {
		const leadId = "22222222-2222-4222-8222-222222222222";
		globalThis.fetch = async (input) => {
			const url = String(input);
			if (url.includes("/api/leads/pipeline-metrics")) {
				return makeJsonResponse({ totalLeads: 18, conversionRatePercent: 42 }, 200);
			}
			if (url.includes(`/api/leads/${leadId}/stage-history`)) {
				return makeJsonResponse(
					[{ fromStage: "new", toStage: "contacted", createdAt: "2026-12-24T10:00:00Z" }],
					200,
				);
			}
			return makeJsonResponse({ error: "NotFound" }, 404);
		};

		const metrics = await useLeadsStore.getState().fetchPipelineMetrics();
		assert.equal(metrics?.totalLeads, 18);
		assert.equal(useLeadsStore.getState().pipelineMetrics?.conversionRatePercent, 42);

		const history = await useLeadsStore.getState().fetchLeadStageHistory(leadId);
		assert.equal(history.length, 1);
		assert.equal(useLeadsStore.getState().stageHistoryByLeadId[leadId]?.length, 1);

		globalThis.fetch = async () =>
			makeJsonResponse({ error: "Forbidden", message: "Нет прав доступа" }, 403);
		await assert.rejects(
			() => useLeadsStore.getState().fetchPipelineMetrics(),
			/Нет прав доступа/,
		);
	});

	it("renders TelegramChannelPanel with plans/installment section and TelegramStudioModal with preset apply controls", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const panelHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(TelegramChannelPanel, {
					clinicName: "Клиника Улыбка",
					publicWebhookBaseUrl: "https://clinic.example.ru",
				}),
			),
		);
		assert.ok(panelHtml.includes('data-testid="telegram-setup-webhook-btn"'));
		assert.ok(panelHtml.includes('data-testid="telegram-plans-installment-section"'));
		assert.ok(panelHtml.includes("Напоминания о планах лечения и рассрочке в боте"));

		const modalHtml = renderToStaticMarkup(
			React.createElement(TelegramStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialChannel: "telegram",
				defaultClinicName: "Клиника Улыбка",
			}),
		);
		assert.ok(modalHtml.includes('data-testid="bot-studio-apply-preset-btn"'));
		assert.ok(modalHtml.includes("Пошаговая инструкция подключения"));
	});

	it("renders Communications patient search, campaign preview/consents, and missed calls quiet state", () => {
		const recipientHtml = renderToStaticMarkup(
			React.createElement(DeliveryEnqueueRecipientBar, {
				enqueueChannel: "whatsapp",
				enqueueRecipient: "",
				setEnqueueRecipient: () => {},
				enqueueSubject: "",
				setEnqueueSubject: () => {},
				enqueueTemplateId: "",
				setEnqueueTemplateId: () => {},
				setEnqueueBody: () => {},
				enqueueTemplates: [],
			}),
		);
		assert.ok(recipientHtml.includes('data-testid="outbox-patient-search-btn"'));
		assert.ok(recipientHtml.includes("Найти пациента"));

		const campaignHtml = renderToStaticMarkup(
			React.createElement(CampaignEditor, {
				templates: [{ id: "tpl-1", title: "Напоминание", channel: "telegram", intent: "recall" }],
				title: "Весенний осмотр",
				setTitle: () => {},
				templateId: "tpl-1",
				setTemplateId: () => {},
				scope: "service",
				setScope: () => {},
				monthsSinceVisit: "6",
				setMonthsSinceVisit: () => {},
				excludeBooked: true,
				setExcludeBooked: () => {},
				busy: false,
				createCampaign: async () => {},
				variables: [],
			}),
		);
		assert.ok(campaignHtml.includes('data-testid="campaign-render-preview-btn"'));
		assert.ok(campaignHtml.includes('data-testid="campaign-check-consents-btn"'));

		// Quiet empty state: 0px visual noise when no missed calls are present
		const missedHtml = renderToStaticMarkup(React.createElement(MissedCallsQuickPanel));
		assert.equal(missedHtml, "");
	});

	it("renders Marketing retention radar, CSV export, server funnel summary, and ClinicalTasks status/delete controls", () => {
		const radarHtml = renderToStaticMarkup(React.createElement(MarketingRetentionRadarCard));
		assert.ok(radarHtml.includes('data-testid="marketing-retention-radar-card"'));
		assert.ok(radarHtml.includes("Пациенты без визита 6+ мес."));

		const analyticsHeaderHtml = renderToStaticMarkup(
			React.createElement(MarketingViewHeader, {
				activeTab: "analytics",
				onSelectTab: () => {},
				onOpenNewPromoModal: () => {},
			}),
		);
		assert.ok(analyticsHeaderHtml.includes("Воронка лидов"));

		const leadsToolbarHtml = renderToStaticMarkup(
			React.createElement(LeadsKanbanHeaderToolbar, {
				searchQuery: "",
				setSearchQuery: () => {},
				sourceFilter: "",
				setSourceFilter: () => {},
				uniqueSources: [],
				viewMode: "kanban",
				setViewMode: () => {},
				totalLeadsCount: 3,
				onNewLead: () => {},
				onOpenAnalytics: () => {},
				onOpenLeakDetector: () => {},
			}),
		);
		assert.ok(leadsToolbarHtml.includes('data-testid="btn-leads-export-csv"'));

		const campaignAnalyticsHtml = renderToStaticMarkup(
			React.createElement(MarketingCampaignAnalytics, {
				stats: {
					reach: 100,
					delivered: 95,
					deliveredPercent: 95,
					visits: 12,
					conversionPercent: 12,
					revenueRub: 120000,
					budgetSpentRub: 20000,
					romiPercent: 500,
				},
			}),
		);
		assert.ok(campaignAnalyticsHtml.includes('data-testid="marketing-server-funnel-summary"'));

		const task = {
			id: "task-1",
			organizationId: "org-1",
			patientId: "pat-1",
			treatmentPlanId: null,
			assignedDoctorId: null,
			taskType: "implant_check",
			status: "pending" as const,
			title: "Контроль после имплантации",
			description: null,
			dueAt: null,
			createdAt: "2026-12-24T09:00:00Z",
		};
		const desktopRowHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksDesktopTableRow, {
				task,
				completingTaskId: null,
				onCompleteTask: () => {},
				onUpdateTaskStatus: () => {},
				onDeleteTask: () => {},
			}),
		);
		assert.ok(desktopRowHtml.includes('data-testid="btn-start-task-task-1"'));
		assert.ok(desktopRowHtml.includes('data-testid="btn-delete-task-task-1"'));

		const mobileCardHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksMobileCardItem, {
				task,
				completingTaskId: null,
				onCompleteTask: () => {},
				onUpdateTaskStatus: () => {},
				onDeleteTask: () => {},
			}),
		);
		assert.ok(mobileCardHtml.includes('data-testid="mobile-btn-start-task-1"'));
		assert.ok(mobileCardHtml.includes('data-testid="mobile-btn-delete-task-1"'));

		const presetsHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksPresetsBar, {
				onCreatePresetTask: () => {},
			}),
		);
		assert.ok(presetsHtml.includes("Быстрые клинические пресеты"));
	});
});
