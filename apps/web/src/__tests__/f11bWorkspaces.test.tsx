import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClinicalImageViewer } from "../components/imaging/ClinicalImageViewer";
import { Imaging2dViewerSection } from "../components/imaging/Imaging2dViewerSection";
import { RvgSensorVectorVisualizer } from "../components/imaging/viewport/RvgSensorVectorVisualizer";
import { OmnichannelOperatorDeskView } from "../components/chat/operatorDesk/OmnichannelOperatorDeskView";
import { PatientChatContextPane } from "../components/chat/operatorDesk/PatientChatContextPane";
import { QuickClinicalInsertBar } from "../components/chat/operatorDesk/QuickClinicalInsertBar";
import type { UseOmnichannelOperatorDeskReturn } from "../components/chat/operatorDesk/useOmnichannelOperatorDesk";
import { TopAmbientCallCapsule } from "../components/telephony/headerCapsule/TopAmbientCallCapsule";
import { DenteKanbanBoard } from "../components/ui/DenteKanbanBoard";
import { LeadKanbanColumnHeader } from "../components/leads/kanbanView/LeadKanbanColumnHeader";
import { ColumnFocusMetricsCluster } from "../components/leads/columnFocusModal/ColumnFocusMetricsCluster";
import { FunnelFinancialKpiCards } from "../components/leads/leadsFunnelAnalyticsModules/FunnelFinancialKpiCards";
import { COLUMNS } from "../components/leads/leadsKanbanConstants";
import { PipelineBoard } from "../pages/coordinator/pipeline/PipelineBoard";
import { resolvePipelineCardNetKopecks, type PipelineCard, type PipelineResponse } from "../pages/coordinator/pipeline/types";
import {
	computeBulkAdjustedClientKopecks,
} from "../components/catalog/pricelist/BulkPriceAdjusterSheet";
import { PricelistStudioModal } from "../components/catalog/PricelistStudioModal";
import { PricesFilterToolbar } from "../components/settings/pricesTab/PricesFilterToolbar";
import { defaultImagingViewerState } from "../constants/imagingConstants";

describe("F11-B Workspace Upgrade (Darkroom, 3-Col Chat, Unified Kanban, Bulk Pricelist)", () => {
	it("1. Radiology Darkroom uses permanent #090d0c canvas and 1x1 | 2x1 | 2x2 switcher without dev-jargon", () => {
		const viewerHtml = renderToStaticMarkup(
			<ClinicalImageViewer
				imageUrl="data:image/png;base64,iVBORw0KGgo="
				isRulerActive={true}
				pixelSpacingMm={0.04}
				isCalibrated={true}
				studyTitle="Прицельный 36"
				toothCode="36"
			/>,
		);
		assert.ok(viewerHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(viewerHtml.includes("#090d0c"));
		assert.ok(!viewerHtml.includes("background-color:var(--paper)"));
		assert.ok(!viewerHtml.includes("DICOM:"));

		const rvgHtml = renderToStaticMarkup(
			<RvgSensorVectorVisualizer
				study={{ id: "st-1", patientId: "p-1", kind: "periapical", title: "RVG 36", toothCode: "36", source: "rvg", createdAt: "2026-12-01" }}
				hasFile={false}
			/>,
		);
		assert.ok(rvgHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(rvgHtml.includes("#090d0c"));

		const sectionHtml = renderToStaticMarkup(
			<Imaging2dViewerSection
				selectedImagingStudy={{ id: "st-1", patientId: "p-1", kind: "periapical", title: "RVG 36", toothCode: "36", source: "rvg", createdAt: "2026-12-01" }}
				localImageIds={[]}
				setLocalImageIds={() => {}}
				imagingViewerState={defaultImagingViewerState}
				setImagingViewerState={() => {}}
				defaultImagingViewerState={defaultImagingViewerState}
				computedViewerImageStyle={{}}
				effectivePreviewUrl="data:image/png;base64,iVBORw0KGgo="
				isPreviewLoading={false}
				previewLoadError={false}
				selectedStudyHasFile={true}
				imagingKindLabels={{ periapical: "Прицельный" }}
				isDicomwebLoading={false}
				dicomwebLoadProgress={null}
				onOpenCbctStudio={() => {}}
				onLoadFromDicomweb={() => {}}
				enhancementOn={false}
				setEnhancementOn={() => {}}
				isRulerActive={false}
				setIsRulerActive={() => {}}
				currentPixelSpacingMm={0.04}
				rulerMeasurements={[]}
				setRulerMeasurements={() => {}}
				isPanActive={false}
				setIsPanActive={() => {}}
				pickBrowserImagingFiles={() => {}}
				isAnalyzingAI={false}
				onAnalyzeAI={() => {}}
				selectedStudySummary={null}
				pendingAiProposal={null}
				setPendingAiProposal={() => {}}
			/>,
		);
		assert.ok(sectionHtml.includes("1×1"));
		assert.ok(sectionHtml.includes("2×1 Сравнить"));
		assert.ok(sectionHtml.includes("2×2"));
	});

	it("2. Omnichannel 3-column chat renders context pane & quick insert bar without md:h-[780px] or raw IDs", () => {
		const mockDesk: UseOmnichannelOperatorDeskReturn = {
			conversations: [],
			filteredConversations: [],
			selectedKey: "tg:79990001122",
			isLoadingList: false,
			channelFilter: "all",
			statusFilter: "all",
			searchQuery: "",
			isMobileThreadOpen: true,
			activeConv: {
				key: "tg:79990001122",
				channel: "telegram",
				senderId: "tg-raw-998877",
				senderName: "Мария Соколова",
				patientId: null,
				patientName: "Мария Соколова",
				phone: "+79990001122",
				lastMessage: "Есть ли окно на завтра?",
				lastMessageAt: "2026-12-03T10:00:00Z",
				lastMessageDirection: "inbound",
				unreadCount: 1,
				isIntercepted: false,
				interceptedBy: null,
				leadId: null,
				leadStatus: null,
			},
			messages: [],
			isLoadingMessages: false,
			inputText: "",
			isSending: false,
			operatorName: "Администратор",
			messagesEndRef: { current: null },
			isQuickBookingOpen: false,
			bookingDate: "2026-12-04",
			bookingTime: "11:00",
			bookingReason: "Осмотр",
			bookingDoctorId: "",
			bookingSendConfirmation: true,
			isBookingSubmitting: false,
			doctorsList: [],
			isLinkPatientModalOpen: false,
			newPatientFullName: "",
			newPatientPhone: "",
			isLinkingSubmitting: false,
			setSelectedKey: () => {},
			setIsMobileThreadOpen: () => {},
			fetchConversations: async () => {},
			setChannelFilter: () => {},
			setStatusFilter: () => {},
			setSearchQuery: () => {},
			handleOpenQuickBooking: () => {},
			handleOpenLinkPatient: () => {},
			handleTakeover: async () => {},
			handleRelease: async () => {},
			handleSendMessage: async () => {},
			setInputText: () => {},
			setOperatorName: () => {},
			setIsQuickBookingOpen: () => {},
			setBookingDate: () => {},
			setBookingTime: () => {},
			setBookingReason: () => {},
			setBookingDoctorId: () => {},
			setBookingSendConfirmation: () => {},
			handleQuickBookingSubmit: async () => {},
			setIsLinkPatientModalOpen: () => {},
			setNewPatientFullName: () => {},
			setNewPatientPhone: () => {},
			handleLinkPatientSubmit: async () => {},
		};

		const chatHtml = renderToStaticMarkup(<OmnichannelOperatorDeskView desk={mockDesk} />);
		assert.ok(chatHtml.includes('data-testid="omnichannel-operator-desk"'));
		assert.ok(!chatHtml.includes("md:h-[780px]"));
		assert.ok(chatHtml.includes('data-testid="patient-chat-context-pane"'));
		assert.ok(chatHtml.includes('data-testid="quick-clinical-insert-bar"'));
		assert.ok(!chatHtml.includes("tg-raw-998877"));

		const insertHtml = renderToStaticMarkup(
			<QuickClinicalInsertBar patientId={null} patientName="Мария" onInsertText={() => {}} />,
		);
		assert.ok(insertHtml.includes("Свободные окна"));
		assert.ok(insertHtml.includes("Смета в 3 вариантах"));
		assert.ok(insertHtml.includes("Оплата по СБП"));
		assert.ok(insertHtml.includes("Адрес"));

		const ctxHtml = renderToStaticMarkup(
			<PatientChatContextPane
				activeConv={mockDesk.activeConv ?? null}
				onOpenQuickBooking={() => {}}
				onOpenLinkPatient={() => {}}
				onInsertTextToComposer={() => {}}
			/>,
		);
		assert.ok(ctxHtml.includes("Диалог не привязан"));
	});

	it("3. TopAmbientCallCapsule keeps 44px height for reception and stays sterile for doctor / visit view", () => {
		const activeCall = {
			callId: "call-f11b",
			direction: "inbound" as const,
			phone: "+79001112233",
			patientName: "Петрова Анна",
			status: "ringing" as const,
			callStartedAt: Date.now() - 5000,
		};

		const receptionHtml = renderToStaticMarkup(
			<TopAmbientCallCapsule
				selectedWorkspaceRole="reception"
				currentView="communications"
				activeCallOverride={activeCall}
			/>,
		);
		assert.ok(receptionHtml.includes('data-testid="top-ambient-call-capsule"'));
		assert.ok(receptionHtml.includes("h-11") && receptionHtml.includes("min-h-[44px]"));
		assert.ok(receptionHtml.includes("Петрова Анна"));

		const doctorHtml = renderToStaticMarkup(
			<TopAmbientCallCapsule
				selectedWorkspaceRole="doctor"
				currentView="schedule"
				activeCallOverride={activeCall}
			/>,
		);
		assert.equal(doctorHtml, "");

		const visitHtml = renderToStaticMarkup(
			<TopAmbientCallCapsule
				selectedWorkspaceRole="reception"
				currentView="visit"
				activeCallOverride={activeCall}
			/>,
		);
		assert.equal(visitHtml, "");
	});

	it("4. Unified DenteKanbanBoard & Lead headers remove DollarSign, colored bricks, SLA pulse and use kopecks", () => {
		const firstCol = COLUMNS[0];
		assert.ok(firstCol);
		const headerHtml = renderToStaticMarkup(
			<LeadKanbanColumnHeader
				column={firstCol}
				count={3}
				revenueKopecks={450000}
				breachedCount={1}
				onExpandColumn={() => {}}
			/>,
		);
		assert.ok(!headerHtml.includes("lucide-dollar-sign"));
		assert.ok(!headerHtml.includes("leads-kanban-column-icon"));
		assert.ok(!headerHtml.includes("lead-sla-breached-pulse"));
		assert.ok(headerHtml.includes("4") && headerHtml.includes("500") && headerHtml.includes("₽"));

		const metricsHtml = renderToStaticMarkup(
			<ColumnFocusMetricsCluster
				metrics={{ totalCount: 2, totalRevenue: 12000, avgWaitMinutes: 5, breachedCount: 1 }}
			/>,
		);
		assert.ok(!metricsHtml.includes("lucide-dollar-sign"));
		assert.ok(!metricsHtml.includes("lead-sla-breached-pulse"));

		const kpiHtml = renderToStaticMarkup(
			<FunnelFinancialKpiCards
				summary={{
					totalRevenueRub: 150000,
					avgBillRub: 15000,
					cacRub: 2000,
					cplRub: 500,
					cpsRub: 1000,
					romiPercent: 250,
					ltvToCacRatio: 4,
				}}
			/>,
		);
		assert.ok(!kpiHtml.includes("lucide-dollar-sign"));

		const card: PipelineCard = {
			id: "plan-1",
			name: "Имплантация 36",
			title: "Имплантация 36",
			status: "Draft",
			stage: "requires_budget",
			patientId: "pat-1",
			patientName: "Иванов Сергей",
			patientPhone: "+79002223344",
			doctorId: "doc-1",
			doctorName: "Д-р Смирнов",
			totalPriceRub: 500,
			discountRub: 0,
			netTotalRub: 500,
			netTotalKopecks: 7500000,
			itemsCount: 3,
			createdAt: "2026-12-01T10:00:00Z",
			updatedAt: "2026-12-01T10:00:00Z",
			lastActivityAt: "2026-12-01T10:00:00Z",
			daysSinceLastActivity: 1,
			hasFutureAppointment: false,
		};
		assert.equal(resolvePipelineCardNetKopecks(card), 7500000);

		const pipelineData: PipelineResponse = {
			pipeline: {
				requires_budget: [card],
				awaiting_decision: [],
				no_appointment: [],
				in_progress_abandoned: [],
				completed: [],
			},
			summary: {
				counts: {
					requires_budget: 1,
					awaiting_decision: 0,
					no_appointment: 0,
					in_progress_abandoned: 0,
					completed: 0,
					total: 1,
				},
				totalsRub: {
					requires_budget: 75000,
					awaiting_decision: 0,
					no_appointment: 0,
					in_progress_abandoned: 0,
					completed: 0,
					total: 75000,
				},
			},
		};
		const boardHtml = renderToStaticMarkup(
			<PipelineBoard
				data={pipelineData}
				selectedStage="all"
				onSelectStage={() => {}}
				viewMode="kanban"
				activeMobileStage="requires_budget"
				copiedToken={null}
				isGeneratingLink={null}
				onCopyOrGenerateLink={() => {}}
			/>,
		);
		assert.ok(boardHtml.includes('data-testid="pipeline-kanban-board"'));
		assert.ok(boardHtml.includes("75") && boardHtml.includes("000"));

		const genericKanban = renderToStaticMarkup(
			<DenteKanbanBoard
				columns={[{ id: "s1", title: "Новый", accentColor: "#0d9488" }]}
				itemsByStage={{ s1: [{ id: "i1", label: "Тест" }] }}
				getItemId={(i) => i.id}
				renderCard={(i) => <div>{i.label}</div>}
			/>,
		);
		assert.ok(genericKanban.includes('data-kanban-stage="s1"'));
	});

	it("5. BulkPriceAdjuster math matches backend kopecks precision and toolbar exposes bulk adjust", () => {
		assert.equal(computeBulkAdjustedClientKopecks(252000, 10, 0, "round_50"), 275000);
		assert.equal(computeBulkAdjustedClientKopecks(356000, 5, 0, "round_100"), 370000);
		assert.equal(computeBulkAdjustedClientKopecks(10000, -90, -500, "none"), 0);

		const toolbarHtml = renderToStaticMarkup(
			<PricesFilterToolbar
				selectedCategoryFilter="all"
				onSelectCategoryFilter={() => {}}
				searchQuery=""
				onSearchChange={() => {}}
				isSeedingBaseline={false}
				onExportCsv={() => {}}
				isNativeScannerDropzoneOpen={false}
				onToggleNativeScannerDropzone={() => {}}
				onOpenServicePricelistModal={() => {}}
				onOpenBulkAdjust={() => {}}
				selectedCount={2}
				onOpenNewServiceModal={() => {}}
			/>,
		);
		assert.ok(toolbarHtml.includes('data-testid="btn-bulk-price-adjust"'));
		assert.ok(toolbarHtml.includes("Индексация (2)"));

		const studioHtml = renderToStaticMarkup(
			<PricelistStudioModal
				isOpen={true}
				onClose={() => {}}
				initialItems={[
					{
						id: "srv-1",
						code: "A16.07.002",
						title: "Пломба композитная",
						category: "therapy",
						priceKopecks: 450000,
						costKopecks: 50000,
						durationMin: 45,
						isActive: true,
					},
				]}
			/>,
		);
		assert.ok(studioHtml.includes('data-testid="studio-bulk-adjust-btn"'));
		assert.ok(studioHtml.includes("Пломба композитная"));
	});
});
