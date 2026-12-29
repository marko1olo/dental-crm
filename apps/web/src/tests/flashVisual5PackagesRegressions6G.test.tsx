/**
 * flashVisual5PackagesRegressions6G.test.tsx
 *
 * 6G Negative, Boundary & Mutation Regression Suite for the 5 Flash-Visual Packages:
 * 1) Copilot (`DentaAssistantDrawer`, `CopilotStudioHeaderAndTabs`, `CopilotContextTelemetryBar`, `CopilotStudioActionsTab`)
 * 2) Settings / AI / Voice / IT-Admin (`ItAdminSecretsTab`, `ItAdminConsoleSection`, `ItAdminMcpAndSkillsTab`,
 *    `ItAdminMcpInspectorAndTasks`, `SettingsWorkspaceShell`, `DoctorVoiceStyleCard`, `ClinicSecretVaultInput`)
 * 3) Dental Lab ZTL (`LabOrdersTable`, `LabOrderCardDetails`, `DentalLabStageTrackingTimeline`, `TimelineHeader`,
 *    `MobileLabOrderCard`, `MobileLabOrderStatusSheet`, `LabPartnersAndTokensPanel`, `labDateUtils`, `labDueBadges`)
 * 4) CBCT Darkroom UI (`CbctMprImplantStudioModal`, `CbctHeaderPatientInfo`, `CbctMprGridMobileNav`, `CbctVolume3DViewport`)
 * 5) Prescriptions (`PrescriptionStudioModal`, `PrescriptionFooterActions`, `PrescriptionMkbSelector`)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CopilotStudioActionsTab } from "../components/copilot/CopilotStudioActionsTab.js";
import { CopilotStudioHeaderAndTabs } from "../components/copilot/studio/CopilotStudioHeaderAndTabs.js";
import { CopilotContextTelemetryBar } from "../components/copilot/telemetry/CopilotContextTelemetryBar.js";
import { DentaAssistantDrawer } from "../components/copilot/DentaAssistantDrawer.js";

import { ItAdminConsoleSection } from "../features/settings-onboarding/sections/it-admin/ItAdminConsoleSection.js";
import { ItAdminMcpAndSkillsTab } from "../features/settings-onboarding/sections/it-admin/ItAdminMcpAndSkillsTab.js";
import {
	ItAdminSkillsAndHooksView,
	ItAdminTasksAndUsageView,
	formatScheduleHumanLabel,
	resolveSchedulePreset,
} from "../features/settings-onboarding/sections/it-admin/ItAdminMcpInspectorAndTasks.js";
import { ItAdminSecretsTab } from "../features/settings-onboarding/sections/it-admin/ItAdminSecretsTab.js";
import { DoctorVoiceStyleCard } from "../features/settings-onboarding/sections/ai/DoctorVoiceStyleCard.js";
import {
	ClinicSecretVaultInput,
	isSafeNewSecretValue,
} from "../features/settings-onboarding/shared/ClinicSecretVaultInput.js";

import {
	isLabOrderCompletedOrReadyStatus,
	isLabOrderOverdueByClinicDate,
} from "../components/lab/orderEngine/labDateUtils.js";
import { getLabDueStatus, renderLabDueBadge } from "../components/lab/ordersView/labDueBadges.js";
import { formatMobileDeadlineAndTimer } from "../components/lab/mobile/mobileLabTimelineHelpers.js";
import { DentalLabStageTrackingTimeline } from "../components/lab/DentalLabStageTrackingTimeline.js";
import { CANONICAL_5_CLINICAL_LAB_STATUSES } from "../components/lab/clinicalStages/canonical5Stages.js";
import { MobileLabOrderCard } from "../components/lab/mobile/MobileLabOrderCard.js";
import { MobileLabOrderStatusSheet } from "../components/lab/mobile/MobileLabOrderStatusSheet.js";
import { LabPartnersAndTokensPanel } from "../components/lab/LabPartnersAndTokensPanel.js";
import { formatLabMaterial } from "../components/lab/definitions/dentalLabOrderHelpers.js";
import type { DentalLabOrderData } from "../components/lab/labMath.js";

import { CbctMprImplantStudioModal } from "../components/radiology/CbctMprImplantStudioModal.js";
import {
	CbctHeaderPatientInfo,
	formatCompactCbctPatientName,
} from "../components/radiology/mpr/header/CbctHeaderPatientInfo.js";
import { CbctMprGridMobileNav } from "../components/radiology/mpr/viewportsGrid/CbctMprGridMobileNav.js";
import { CbctVolume3DViewport } from "../components/radiology/mpr/CbctVolume3DViewport.js";

import { PrescriptionModal } from "../components/prescriptions/PrescriptionModal.js";
import { PrescriptionFooterActions } from "../components/prescriptions/PrescriptionFooterActions.js";

const NOOP = () => undefined;

function createQc(): QueryClient {
	return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe("Package 1: Copilot Drawer & ActionsTab visual/copy regressions (6G)", () => {
	it("1.1 CopilotStudioActionsTab renames 'Логи и диффы' to 'Журнал и изменения' and strips internal prompt slang", () => {
		const html = renderToStaticMarkup(
			React.createElement(CopilotStudioActionsTab, {
				activeTooth: 36,
				patientId: "pat-kuznetsov",
				runtimeMode: "web_browser",
				toolExecutionLogs: [],
				activeDiff: null,
				setActiveDiff: NOOP,
				applyActiveDiff: NOOP,
				rejectActiveDiff: NOOP,
				executeApiTool: async () => undefined,
			}),
		);

		assert.ok(html.includes("Журнал и изменения"));
		assert.equal(html.includes("Логи и диффы"), false);
		assert.equal(html.includes("Клинические инструменты прямого исполнения без блокировок врача"), false);
		assert.equal(html.includes("без обязательных начмедов"), false);
		assert.ok(html.includes("Готовые действия для текущего приёма"));
		assert.ok(html.includes("Запись на следующий этап терапии через 7 дней"));
	});

	it("1.2 CopilotStudioHeaderAndTabs renders 2-row mobile context strip with patient/tooth subtitle and 44px compact icon", () => {
		const html = renderToStaticMarkup(
			React.createElement(CopilotStudioHeaderAndTabs, {
				ctxSnapshot: {
					patientId: "pat-1",
					patientName: "Кузнецов Михаил Викторович",
					activeVisitId: null,
					activeTooth: 36,
					activeDoctor: "Д-р Морозова Е. И.",
					activeView: "odontogram",
					activeViewLabel: "Одонтограмма",
					allergies: undefined,
					somaticHistory: undefined,
					clinicalContextNote: undefined,
				},
				activeTab: "dialog",
				setActiveTab: NOOP,
				messageCount: 6,
				onCompactContext: NOOP,
				onOpenHistory: NOOP,
				onOpenSettings: NOOP,
				onCollapseToHud: NOOP,
				onClose: NOOP,
			}),
		);

		assert.ok(html.includes('data-testid="copilot-mobile-context-strip"'));
		assert.ok(html.includes('data-testid="copilot-mobile-patient-context"'));
		assert.ok(html.includes("Кузнецов М. В. · Зуб 36"));
		assert.ok(html.includes('data-testid="copilot-mobile-compact-context-btn"'));
		assert.ok(html.includes("min-h-[44px]"));

		// Desktop compact bar keeps single-line flex-nowrap with short patient name
		const barHtml = renderToStaticMarkup(
			React.createElement(CopilotContextTelemetryBar, {
				patientName: "Кузнецов Михаил Викторович",
				patientId: "pat-1",
				activeTooth: 36,
				activeDoctor: "Д-р Морозова Е. И.",
				activeView: "Одонтограмма",
				messageCount: 6,
				onCompactContext: NOOP,
				compact: true,
			}),
		);
		assert.ok(barHtml.includes("flex-nowrap"));
		assert.ok(barHtml.includes("Кузнецов М. В."));
		assert.ok(barHtml.includes("Сжать контекст"));

		// DentaAssistantDrawer renders cleanly without throwing
		const drawerHtml = renderToStaticMarkup(
			React.createElement(DentaAssistantDrawer, {
				isOpen: true,
				onClose: NOOP,
				patientId: "pat-1",
				patientName: "Кузнецов Михаил Викторович",
				activeTooth: 36,
			}),
		);
		assert.ok(drawerHtml.includes('data-testid="copilot-workspace-panel"'));
		assert.ok(drawerHtml.includes("Кузнецов М. В."));
	});
});

describe("Package 2: Settings / AI / Voice / IT-Admin / MCP regressions (6G)", () => {
	it("2.1 ItAdminSecretsTab stacks card header vertically on <640px (prevents mid-word title break)", () => {
		const qc = createQc();
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminSecretsTab),
			),
		);
		assert.ok(html.includes("flex-col sm:flex-row"));
		assert.ok(html.includes("Зашифрованный сейф секретов"));
		assert.ok(html.includes("Перешифровать сейф"));
	});

	it("2.2 ItAdminMcpAndSkillsTab & ItAdminSkillsAndHooksView eliminate Lazy/slug/mcp_config.json/SKILL.md dev jargon", () => {
		const qc = createQc();
		qc.setQueryData(["c1c4", "mcp", "servers"], [
			{
				id: "srv-eager-1",
				slug: "calendar-rf",
				title: "Календарь клиники",
				transportType: "cloud_streamable_http",
				workstationId: null,
				endpointUrl: "https://calendar.clinic.ru/stream",
				command: null,
				argsJson: [],
				envSecretKeysJson: [],
				allowedEgressHosts: [],
				binarySha256: null,
				toolMode: "eager",
				isPrivateLanAllowed: false,
				instructionsMd: null,
				autoWiringRuleJson: {},
				cachedToolsJson: [],
				cachedResourcesJson: [],
				cachedPromptsJson: [],
				isEnabled: true,
				lastHealthOk: true,
				lastHealthCheckedAt: "2026-12-26T00:00:00.000Z",
				lastHealthError: null,
			},
		]);
		const mcpHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminMcpAndSkillsTab),
			),
		);
		assert.equal(mcpHtml.includes("Lazy (по требов"), false);
		assert.equal(mcpHtml.includes("slug (a-z0-9-_)"), false);
		assert.equal(mcpHtml.includes("mcp_config.json"), false);
		assert.equal(mcpHtml.includes("SKILL.md"), false);
		assert.ok(mcpHtml.includes("Код подключения"));
		assert.ok(mcpHtml.includes("Конфигурация сервисов"));
		assert.ok(mcpHtml.includes("Инструкции навыков"));
		assert.ok(mcpHtml.includes("По запросу"));
		assert.ok(mcpHtml.includes("Всегда активен"));

		const skillsHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminSkillsAndHooksView, { skills: [], hooks: [] }),
			),
		);
		assert.equal(skillsHtml.includes("SKILL.md"), false);
		assert.ok(skillsHtml.includes("Редактор инструкций навыков"));
	});

	it("2.3 ItAdminTasksAndUsageView renders explicit labels + human schedule presets and preserves custom cron", () => {
		assert.equal(resolveSchedulePreset("0 9 * * 1-5"), "0 9 * * 1-5");
		assert.equal(resolveSchedulePreset("0 21 * * *"), "0 21 * * *");
		assert.equal(resolveSchedulePreset("0 9 * * 1"), "0 9 * * 1");
		assert.equal(resolveSchedulePreset("15 14 * * 2,4"), "custom");
		assert.equal(formatScheduleHumanLabel("0 9 * * 1-5"), "Каждый будний день в 09:00");
		assert.equal(formatScheduleHumanLabel("15 14 * * 2,4"), "Своё расписание (15 14 * * 2,4)");

		const qc = createQc();
		const tasksHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminTasksAndUsageView, {
					tasks: [
						{
							id: "t-custom",
							title: "Ночная проверка",
							cronExpression: "15 23 * * 1,3,5",
							sqlPrecheckKey: "precheck.unclosed_cash_shifts",
							promptTemplate: "Проверить незакрытые смены.",
							skillId: null,
							maxCostKopecksPerRun: 500,
							maxDailyCostKopecks: 5000,
							spentTodayKopecks: 0,
							consecutiveFailures: 0,
							isEnabled: true,
							lastRunAt: null,
							lastStatus: "ok",
							lastSummaryRu: "Все смены закрыты",
						},
					],
					usageBuckets: [],
				}),
			),
		);
		assert.ok(tasksHtml.includes("Название задания"));
		assert.ok(tasksHtml.includes("Расписание запуска"));
		assert.ok(tasksHtml.includes("Условие проверки"));
		assert.ok(tasksHtml.includes("Каждый будний день в 09:00"));
		assert.ok(tasksHtml.includes("Своё расписание (15 23 * * 1,3,5)"));
		assert.ok(tasksHtml.includes('data-testid="it-admin-task-edit-t-custom"'));
	});

	it("2.4 ItAdminConsoleSection supports controlled activeTab so mobile/desktop resize never resets tab to vault", () => {
		const qc = createQc();
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminConsoleSection, {
					branches: [],
					auditEntries: [],
					isAuditLoading: false,
					isRollingBack: false,
					onRollbackBatch: NOOP,
					renderRegistryList: () => null,
					activeTab: "mcp",
					onActiveTabChange: NOOP,
				}),
			),
		);
		assert.ok(html.includes('data-testid="it-admin-panel-mcp"'));
		assert.equal(html.includes('data-testid="it-admin-secrets-tab"'), false);
	});

	it("2.5 DoctorVoiceStyleCard uses grid-cols-3 on mobile and ClinicSecretVaultInput guards against blank/masked key overwrite", () => {
		assert.equal(isSafeNewSecretValue(""), false);
		assert.equal(isSafeNewSecretValue("   "), false);
		assert.equal(isSafeNewSecretValue("••••1234", "••••1234"), false);
		assert.equal(isSafeNewSecretValue("••••••"), false);
		assert.equal(isSafeNewSecretValue("****abcd"), false);
		assert.equal(isSafeNewSecretValue("sk-live-real-new-key-999", "••••1234"), true);

		const qc = createQc();
		const vaultHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ClinicSecretVaultInput, {
					secretKey: "ai.llm.gemini_api_key",
					providerGroup: "ai",
					label: "Ключ ассистента",
				}),
			),
		);
		assert.ok(vaultHtml.includes("pr-11"));
		assert.ok(vaultHtml.includes("max-sm:pr-12"));

		const styleHtml = renderToStaticMarkup(
			React.createElement(DoctorVoiceStyleCard, {
				initialProfile: {
					doctorUserId: "doc-1",
					organizationId: "org-1",
					diaryTone: "concise_clinical",
					diaryBrevity: "standard",
					preferredAnesthesiaCode: null,
					preferredCompositeBrand: null,
					preferredImplantSystem: null,
					defaultMaterials: {},
					preferredTemplates: [],
					topComboTriples: [],
					sampleVisitsCount: 0,
					isFrozenByDoctor: false,
					lastRecomputedAt: null,
					updatedAt: "2026-12-26T00:00:00.000Z",
				},
			}),
		);
		assert.ok(styleHtml.includes("grid-cols-3"));
	});
});

describe("Package 3: Dental Lab ZTL overdue SSOT, timeline, mobile card & partners (6G)", () => {
	const REF_NOW_MOSCOW = "2026-12-26T09:00:00.000Z"; // 2026-12-26 12:00 Europe/Moscow
	const YESTERDAY_DATE = "2026-12-25";

	it("3.1 Overdue logic is strictly synchronized: ready/delivered/completed are NEVER overdue; active past-due IS overdue in header, table & mobile", () => {
		for (const readyStatus of ["ready", "ready_in_clinic", "in_clinic", "received", "completed", "delivered_to_patient", "installed_completed"]) {
			assert.equal(isLabOrderCompletedOrReadyStatus(readyStatus), true);
			const order: DentalLabOrderData = {
				id: `ord-${readyStatus}`,
				patientName: "Тест Пациент",
				status: readyStatus,
				dueDate: YESTERDAY_DATE,
			};
			assert.equal(
				isLabOrderOverdueByClinicDate(order, "Europe/Moscow", REF_NOW_MOSCOW),
				false,
				`Status "${readyStatus}" must NEVER be counted as overdue in KPI header`,
			);
			const badge = getLabDueStatus(order, "Europe/Moscow", REF_NOW_MOSCOW);
			assert.equal(badge.status, "ready");
			const mob = formatMobileDeadlineAndTimer(order, "Europe/Moscow", REF_NOW_MOSCOW);
			assert.equal(mob.isUrgent, false);
		}

		// Active in_progress order past dueDate IS overdue everywhere
		const overdueOrder: DentalLabOrderData = {
			id: "ord-overdue-1",
			patientName: "Просроченный Пациент",
			status: "in_progress",
			dueDate: YESTERDAY_DATE,
		};
		assert.equal(isLabOrderOverdueByClinicDate(overdueOrder, "Europe/Moscow", REF_NOW_MOSCOW), true);
		const dueInfo = getLabDueStatus(overdueOrder, "Europe/Moscow", REF_NOW_MOSCOW);
		assert.equal(dueInfo.status, "burning");
		assert.equal(dueInfo.label, "Просрочен");
		const badgeHtml = renderToStaticMarkup(renderLabDueBadge(overdueOrder, "Europe/Moscow"));
		assert.ok(badgeHtml.includes('data-testid="lab-due-burning"'));
		const mobOverdue = formatMobileDeadlineAndTimer(overdueOrder, "Europe/Moscow", REF_NOW_MOSCOW);
		assert.equal(mobOverdue.isUrgent, true);

		// Midnight boundary: 2026-12-25T16:00:00Z is 2026-12-26 in Vladivostok (+10), still 2026-12-25 in Moscow (+3)
		const midnightRef = "2026-12-25T16:00:00.000Z";
		const todayMoscowOrder: DentalLabOrderData = {
			id: "ord-tz-boundary",
			patientName: "Полночь",
			status: "in_progress",
			dueDate: "2026-12-25",
		};
		assert.equal(isLabOrderOverdueByClinicDate(todayMoscowOrder, "Europe/Moscow", midnightRef), false);
		assert.equal(isLabOrderOverdueByClinicDate(todayMoscowOrder, "Asia/Vladivostok", midnightRef), true);
	});

	it("3.2 DentalLabStageTrackingTimeline syncs stages count to CANONICAL_5_CLINICAL_LAB_STATUSES.length and separates dueDate & [X]", () => {
		const html = renderToStaticMarkup(
			React.createElement(DentalLabStageTrackingTimeline, {
				order: {
					id: "ord-tl-1",
					orderNumber: "ЗТЛ-0042",
					patientName: "Кузнецов М. В.",
					status: "in_progress",
					dueDate: "2026-12-28",
				},
				onClose: NOOP,
			}),
		);
		assert.ok(html.includes(`(${CANONICAL_5_CLINICAL_LAB_STATUSES.length} этапов)`));
		assert.equal(html.includes("(6 этапов)"), false);
		assert.ok(html.includes('data-testid="timeline-close-btn"'));
		assert.ok(html.includes("gap-3"));
	});

	it("3.3 MobileLabOrderCard hides empty phone block (0px), keeps tooth chip whitespace-nowrap, and MobileLabOrderStatusSheet renders details + timeline", () => {
		const emptyContactOrder: DentalLabOrderData = {
			id: "ord-mob-empty",
			orderNumber: "ЗТЛ-001",
			patientName: "Иванов И. И.",
			toothFdi: "36",
			status: "in_progress",
			dueDate: "2026-12-30",
			labName: "",
			technicianName: "",
			labPhone: "",
		};
		const cardHtml = renderToStaticMarkup(
			React.createElement(MobileLabOrderCard, {
				order: emptyContactOrder,
				onSelect: NOOP,
			}),
		);
		assert.equal(cardHtml.includes("mobile-lab-contact-row"), false, "Empty phone/lab block must render 0px");
		assert.ok(cardHtml.includes("whitespace-nowrap"));
		assert.ok(cardHtml.includes("Зуб 36"));

		const sheetHtml = renderToStaticMarkup(
			React.createElement(MobileLabOrderStatusSheet, {
				isOpen: true,
				onClose: NOOP,
				order: emptyContactOrder,
				onStatusChange: NOOP,
				onPrintOrder: NOOP,
				onTechnicianComment: NOOP,
				onAttachScan: NOOP,
				onReclamation: NOOP,
				copyPortalLink: NOOP,
				disablePortal: true,
			}),
		);
		assert.ok(sheetHtml.includes('data-testid="mobile-lab-order-status-sheet"'));
		assert.ok(sheetHtml.includes('data-testid="dental-lab-stage-tracking-timeline"'));
		assert.ok(sheetHtml.includes("rounded-t-[24px]"));
	});

	it("3.4 LabPartnersAndTokensPanel replaces awkward labels and formatLabMaterial neutralizes Prettau brand", () => {
		assert.equal(formatLabMaterial("Диоксид циркония (ZrO2 Prettau)"), "Диоксид циркония");
		assert.equal(formatLabMaterial("Диоксид циркония Prettau Anterior"), "Диоксид циркония");

		const qc = createQc();
		const partnersHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(LabPartnersAndTokensPanel),
			),
		);
		assert.equal(partnersHtml.includes("Телефон техника"), false);
		assert.equal(partnersHtml.includes("Старший техник"), false);
		assert.equal(partnersHtml.includes("Цифровой CAD/CAM центр"), false);
		assert.ok(partnersHtml.includes("Контактный телефон"));
		assert.ok(partnersHtml.includes("Контактное лицо лаборатории"));
		assert.ok(partnersHtml.includes("Например, Лаборатория Дент"));
	});
});

describe("Package 4: CBCT Darkroom UI patient binding, compact header & mobile 4-col projections (6G)", () => {
	it("4.1 CbctMprImplantStudioModal renders the PASSED patient (never phantom 'Захаров Иван') and shows compact header without ellipsis", () => {
		assert.equal(formatCompactCbctPatientName("Кузнецов Михаил Викторович"), "Кузнецов М. В.");
		assert.equal(formatCompactCbctPatientName("Иванов А. С."), "Иванов А. С.");

		const modalHtml = renderToStaticMarkup(
			React.createElement(CbctMprImplantStudioModal, {
				isOpen: true,
				onClose: NOOP,
				patientId: "01950000-0000-7000-8000-000000000123",
				patientName: "Кузнецов Михаил Викторович",
				autoLoadDemo: false,
			}),
		);
		assert.ok(modalHtml.includes("Кузнецов М. В."));
		assert.equal(modalHtml.includes("Захаров Иван"), false);
		assert.ok(modalHtml.includes('data-testid="cbct-header-planning-status"'));

		const headerHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderPatientInfo, {
				resolvedPatientName: "Кузнецов Михаил Викторович",
				loadedSliceCount: 312,
				volume: null,
			}),
		);
		assert.ok(headerHtml.includes("Кузнецов М. В."));
		assert.equal(headerHtml.includes("truncate"), false);
	});

	it("4.2 CbctMprGridMobileNav renders symmetric grid-cols-4 primary projections and CbctVolume3DViewport has 0 trailing ellipsis", () => {
		const navHtml = renderToStaticMarkup(
			React.createElement(CbctMprGridMobileNav, {
				mobileActiveTab: "axial",
				onSelectMobileTab: NOOP,
				studioMode: "diagnostic",
				onSelectStudioMode: NOOP,
			}),
		);
		assert.ok(navHtml.includes('data-testid="cbct-mobile-primary-projections"'));
		assert.ok(navHtml.includes("grid-cols-4"));
		assert.ok(navHtml.includes("Аксиал"));
		assert.ok(navHtml.includes("Коронал"));
		assert.ok(navHtml.includes("Сагиттал"));
		assert.equal(navHtml.includes("Аксиал."), false);
		assert.equal(navHtml.includes("Коронал."), false);
		assert.equal(navHtml.includes("Сагиттал."), false);
		assert.ok(navHtml.includes(">3D<"));

		const v3dHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DViewport, {
				volume: null,
			}),
		);
		assert.ok(v3dHtml.includes("Готовим 3D-объём"));
		assert.equal(v3dHtml.includes("Ожидаем 3D-объём"), false);
		assert.equal(v3dHtml.includes("Готовим 3D-объём…"), false);
		assert.equal(v3dHtml.includes("Готовим 3D-объём..."), false);
	});
});

describe("Package 5: Prescriptions compact 8am footer, patient picker & zero phantom K02.1/K04.0 (6G)", () => {
	it("5.1 PrescriptionFooterActions renders strictly 1 Primary CTA and compact 4-control bar (not 6 buttons in a row), 0 disabled", () => {
		const footerHtml = renderToStaticMarkup(
			React.createElement(PrescriptionFooterActions, {
				onPrint: NOOP,
				onCopyPatientMemo: NOOP,
				isMemoCopied: false,
				onCopySoap: NOOP,
				isSoapCopied: false,
				hasActiveVisitContext: false,
				onCancel: NOOP,
				onIssueAndSubmit: NOOP,
			}),
		);

		const primaryMatches = footerHtml.match(/dente-btn-primary/g) ?? [];
		assert.equal(primaryMatches.length, 1, "Footer must have strictly 1 Primary CTA");
		const buttonCount = (footerHtml.match(/<button\b/g) ?? []).length;
		assert.equal(buttonCount, 4, "Footer bar must render exactly 4 visible buttons (Печать, Ещё, Отмена, Выписать рецепт)");
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(footerHtml), false, "Primary CTA and actions must NEVER be disabled");
	});

	it("5.2 PrescriptionModal shows patient picker on deep-link without patient and never fabricates phantom K02.1/K04.0", () => {
		const deepLinkHtml = renderToStaticMarkup(
			React.createElement(PrescriptionModal, {
				isOpen: true,
				onClose: NOOP,
				patient: null,
				disablePortal: true,
			}),
		);
		assert.ok(deepLinkHtml.includes('data-testid="prescription-patient-picker-banner"'));
		assert.ok(deepLinkHtml.includes("Выбрать пациента"));
		assert.equal(deepLinkHtml.includes("K02.1"), false, "Must never fabricate phantom K02.1 when diary diagnosis is empty");
		assert.equal(deepLinkHtml.includes("K04.0"), false, "Must never fabricate phantom K04.0 when diagnosis is empty");
	});
});
