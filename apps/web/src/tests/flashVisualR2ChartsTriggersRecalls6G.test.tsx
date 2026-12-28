import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DenteFunnelChart } from "../components/ui/charts/DenteFunnelChart";
import {
	formatAverageReferenceKopecks,
	formatCompactRublesRu,
} from "../components/ui/charts/chartFormatting";
import {
	formatAreaAverageValue,
	resolveAveragePillPlacement,
	shouldInlineAveragePill,
} from "../components/ui/charts/DenteAreaChartImpl";
import { useClinicKpiTargetCorridor } from "../components/ui/charts/clinicKpiTargetPreset";
import { LostPatientsRecallCohortsTable } from "../components/analytics/LostPatientsRecallCohortsTable";
import { deriveRecallCohorts } from "../components/analytics/lostPatientsModules/useLostPatientsData";
import { CuratorKpiCardsGrid } from "../components/analytics/curatorModules/CuratorKpiCardsGrid";
import { RecallPatientRowCard } from "../components/recalls/RecallPatientRowCard";
import { CommunicationOutcomeSelector } from "../components/communications/CommunicationOutcomeSelector";
import { AutopilotActionFeed } from "../features/revenue-autopilot/AutopilotActionFeed";
import { formatOutboxStatusRu } from "../features/revenue-autopilot/revenueAutopilotContracts";
import {
	renderMessageTemplatePreview,
	tokenizeTemplatePlaceholders,
} from "../features/settings-onboarding/sections/integrations/MessageTemplatesPanel";
import { RevenueKpiStrip } from "../features/revenue-autopilot/RevenueKpiStrip";
import { BookingDoctorsAndServicesCard } from "../components/settings/booking/BookingDoctorsAndServicesCard";
import { BookingLinkShareCard } from "../components/settings/booking/BookingLinkShareCard";
import { ReminderCadencePanel } from "../features/settings-onboarding/sections/integrations/ReminderCadencePanel";
import { buildRomiBarChartData } from "../components/marketing/MarketingRomiTable";
import { PipelineCardItem } from "../pages/coordinator/pipeline/PipelineCardItem";
import { LeadsKanbanBoardGrid } from "../components/leads/kanbanView/LeadsKanbanBoardGrid";
import { resolveInitialMobileMessengerSection } from "../components/communications/mobileMessenger/useMobileMessengerLogic";
import { resolveSafeDialogInitials } from "../components/communications/mobileMessenger/utils";
import {
	isCallEventSummaryText,
	sanitizeCommunicationDisplayText,
} from "../components/communications/communicationsTextSanitizer";
import { DialogItemRow } from "../components/communications/mobileMessenger/DialogItemRow";
import { PatientCockpitInfoCard } from "../shiftViewModules/PatientCockpitInfoCard";
import { DoctorShiftVisitItem } from "../components/shift/visitsKpi/DoctorShiftVisitItem";
import { formatClockTime } from "../components/shift/visitsKpi/visitsKpiTypes";
import { createRecallCandidatesLoader, useRecallHubState } from "./../components/recalls/useRecallHubState";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import { setRuntimeDemoMode } from "../lib/demoMode";
import type { AdvertisingChannelMetric, CuratorConversionMetrics } from "@dental/shared";
import type { CockpitPatient } from "../shiftViewModules/shiftViewTypes";

describe("Flash Visual R2 (86-PNG audit 7124a51f) — 6G Negative & Regression Suite", () => {
	test("1. DenteFunnelChart: empty stage & prevCount=0 NEVER show deceptive conversion or drop-off", () => {
		const html = renderToStaticMarkup(
			React.createElement(DenteFunnelChart, {
				stages: [
					{ key: "s1", label: "Консультация", count: 5, amountKopecks: 50_000_00 },
					{
						key: "s2",
						label: "Согласование",
						count: 0,
						amountKopecks: 0,
						fromEntryPct: 75,
						stepConversionPct: 75,
						dropOffCount: 2,
					},
					{
						key: "s3",
						label: "В лечении",
						count: 3,
						amountKopecks: 30_000_00,
						stepConversionPct: 75,
						dropOffCount: 1,
					},
				],
			}),
		);
		assert.equal(html.includes("Конверсия шага:"), false, "Empty stage and post-empty stage must not show fake step conversion");
		assert.equal(html.includes("75%"), false, "Must never render deceptive 75% on empty stage or prevCount=0");
		assert.equal(html.includes("Потери: 2 шт."), false, "Must never render deceptive drop-off count on empty stage");
		assert.ok(html.includes("Нет планов на этом шаге"), "Empty stage should display honest calm note");
	});

	test("2. LostPatientsRecallCohortsTable & deriveRecallCohorts: real months, 4 categories, neutral empty badge", () => {
		setRuntimeDemoMode(false);
		const now = new Date("2026-12-26T10:00:00.000Z");
		const cohorts = deriveRecallCohorts(
			[
				{
					id: "p1",
					organizationId: "org-1",
					patientName: "Тест Один",
					phone: "+79001112233",
					daysSinceLastVisit: 25,
					hasFutureAppointment: false,
					createdAt: "2026-12-01T00:00:00.000Z",
					lastTreatmentCategory: "orthodontics",
				},
				{
					id: "p2",
					organizationId: "org-1",
					patientName: "Тест Два",
					phone: "+79001112234",
					daysSinceLastVisit: 120,
					hasFutureAppointment: false,
					createdAt: "2026-08-28T00:00:00.000Z",
					lastTreatmentCategory: "general_therapy",
				},
				{
					id: "p3",
					organizationId: "org-1",
					patientName: "Тест Три",
					phone: "+79001112235",
					daysSinceLastVisit: 200,
					hasFutureAppointment: false,
					createdAt: "2026-06-09T00:00:00.000Z",
					lastTreatmentCategory: "implantation",
				},
			],
			{ now, clinicTimezone: "Europe/Moscow" },
		);

		const ortho = cohorts.find((c) => c.category === "orthodontics");
		const therapy = cohorts.find((c) => c.category === "general_therapy");
		const impl = cohorts.find((c) => c.category === "implantation");
		const san = cohorts.find((c) => c.category === "sanitation");
		assert.equal(ortho?.cohortMonth, "декабрь 2026 г.");
		assert.equal(therapy?.cohortMonth, "август 2026 г.");
		assert.equal(impl?.cohortMonth, "июнь 2026 г.");
		assert.equal(san?.totalPatients, 0);

		const tableHtml = renderToStaticMarkup(
			React.createElement(LostPatientsRecallCohortsTable, { recallCohorts: cohorts }),
		);
		assert.ok(tableHtml.includes("Ортодонтия"));
		assert.ok(tableHtml.includes("Терапия и эндодонтия"));
		assert.ok(tableHtml.includes("Санация полости рта"));
		assert.ok(tableHtml.includes("Имплантация"));
		assert.ok(tableHtml.includes("Нет записей"), "0-patient row must render neutral Нет записей instead of Отток");
		assert.equal(tableHtml.includes("0\u00a0₽"), false, "Non-demo zero revenue row must show honest dash instead of 0 ₽");
	});

	test("3. chartFormatting & DenteAreaChartImpl: Russian тыс./млн ₽ and non-overlapping pill placement", () => {
		assert.equal(formatCompactRublesRu(57_000), "57\u00a0тыс.\u00a0₽");
		assert.equal(formatAverageReferenceKopecks(5_700_000), "57\u00a0тыс.\u00a0₽");
		assert.equal(formatAverageReferenceKopecks(150_000_000n), "1,5\u00a0млн\u00a0₽");
		assert.equal(formatAreaAverageValue(5_700_000, "kopecks"), "57\u00a0тыс.\u00a0₽");
		assert.equal(/K/.test(formatAverageReferenceKopecks(5_700_000)), false, "No Latin K allowed");

		const rightPeak = resolveAveragePillPlacement(
			[
				{ d: "1", v: 10 },
				{ d: "2", v: 12 },
				{ d: "3", v: 11 },
				{ d: "4", v: 12 },
				{ d: "5", v: 98 },
				{ d: "6", v: 100 },
			],
			["v"],
			40,
		);
		assert.notEqual(
			rightPeak.align === "right" && rightPeak.verticalPlacement === "above",
			true,
			"Right-edge peak must push average pill away from peak",
		);

		const leftPeak = resolveAveragePillPlacement(
			[
				{ d: "1", v: 100 },
				{ d: "2", v: 95 },
				{ d: "3", v: 12 },
				{ d: "4", v: 11 },
				{ d: "5", v: 10 },
				{ d: "6", v: 12 },
			],
			["v"],
			40,
		);
		assert.notEqual(
			leftPeak.align === "left" && leftPeak.verticalPlacement === "above",
			true,
			"Left-edge peak must push average pill away from peak",
		);

		const centerPeak = resolveAveragePillPlacement(
			[
				{ d: "1", v: 10 },
				{ d: "2", v: 12 },
				{ d: "3", v: 100 },
				{ d: "4", v: 96 },
				{ d: "5", v: 10 },
				{ d: "6", v: 11 },
			],
			["v"],
			40,
		);
		assert.equal(shouldInlineAveragePill(250), true, "Narrow mobile plot (<360px) must move average pill to header");
		assert.equal(shouldInlineAveragePill(359), true);
		assert.equal(shouldInlineAveragePill(360), false, "Desktop plot (>=360px) keeps average pill inside chart");
		assert.equal(shouldInlineAveragePill(0), false, "Zero unmeasured width must not force inline average");

		assert.notEqual(
			centerPeak.align === "center" && centerPeak.verticalPlacement === "above",
			true,
			"Center peak must push average pill away from peak",
		);
	});

	test("4. useClinicKpiTargetCorridor (useSyncExternalStore SSR safety) & CuratorKpiCardsGrid (no DollarSign)", () => {
		const qc = new QueryClient();
		let capturedLabel: string | undefined;
		function Probe() {
			const res = useClinicKpiTargetCorridor({ targetPreset: "chair_occupancy" });
			capturedLabel = res.label;
			return React.createElement("span", null, res.shortLabel ?? "");
		}
		const probeHtml = renderToStaticMarkup(
			React.createElement(QueryClientProvider, { client: qc }, React.createElement(Probe)),
		);
		assert.ok(probeHtml.includes("65–85%"));
		assert.ok(capturedLabel?.includes("65–85%"));

		const metrics: CuratorConversionMetrics = {
			totalPlansCount: 5,
			totalPlansSumKopecks: 500_000_00,
			totalCollectedRevenueKopecks: 200_000_00,
			completedPlansCount: 2,
			overallConversionPercent: 40,
			effectiveCommissionRatePercent: 5,
			commissionEarnedKopecks: 10_000_00,
			stagesBreakdown: [],
		};
		const curatorHtml = renderToStaticMarkup(
			React.createElement(CuratorKpiCardsGrid, { metrics }),
		);
		assert.ok(curatorHtml.includes("Портфель"));
		assert.equal(curatorHtml.includes("lucide-dollar-sign"), false, "Must not use DollarSign icon for ruble clinic");
	});

	test("5. Block 2: MessageTemplatesPanel chips/preview, RevenueKpiStrip, Booking labels, ReminderCadencePanel, MarketingRomiTable", () => {
		const tokens = tokenizeTemplatePlaceholders(
			"{doctor_role} · {chair_number} · {clinic_address} · {portal_link} · {sbp_payment_link} · {total_amount_rub} · {unknown_internal_key}",
		);
		const chipValues = tokens.filter((t) => t.kind === "chip").map((t) => t.value);
		for (const rawKey of [
			"doctor_role",
			"chair_number",
			"clinic_address",
			"portal_link",
			"sbp_payment_link",
			"total_amount_rub",
			"unknown_internal_key",
		]) {
			assert.equal(
				chipValues.includes(rawKey),
				false,
				`Raw snake_case key ${rawKey} must never leak into chip label`,
			);
		}
		assert.ok(chipValues.includes("Специализация врача"));
		assert.ok(chipValues.includes("Кабинет"));
		assert.ok(chipValues.includes("Адрес клиники"));
		assert.ok(chipValues.includes("Личный кабинет"));
		assert.ok(chipValues.includes("Параметр"));

		const preview = renderMessageTemplatePreview(
			"{doctor_role}, {chair_number}, {clinic_address}, {portal_link}, {total_amount_rub}",
		);
		assert.equal(preview.includes("{"), false, "Preview must resolve all supported placeholders");

		const kpiHtml = renderToStaticMarkup(
			React.createElement(RevenueKpiStrip, {
				earnedNetKopecks: 0,
				paidReceiptsCount: 0,
				potentialInWorkKopecks: 0,
				filledGapsCount: 0,
				filledGapsKopecks: 0,
				averageNpsRating: null,
				negativeInterceptedCount: 0,
				onOpenReceiptsModal: () => {},
			}),
		);
		assert.ok(kpiHtml.includes("В кассе"));
		assert.equal(kpiHtml.includes("Заработано в кассе"), false);

		const servicesHtml = renderToStaticMarkup(
			React.createElement(BookingDoctorsAndServicesCard, {
				config: {
					requirePhoneOtp: false,
					honeypotSpamShield: true,
					bookingHorizonDays: 14,
					maxActiveBookingsPerPhone: 2,
					onlyDoctorsWithActiveShifts: true,
					showDoctorExperience: true,
					showDoctorPhoto: true,
					allowedServicesMode: "consultations_only",
					slotDurationMinutes: 30,
					minHoursBeforeAppointment: 2,
				},
				onChange: () => {},
			}),
		);
		assert.ok(servicesHtml.includes("Консультации"));
		assert.equal(servicesHtml.includes("Первичные консультации"), false);

		const shareHtml = renderToStaticMarkup(
			React.createElement(BookingLinkShareCard, {
				bookingUrl: "https://clinic.dente.ru/public/booking/demo",
				clinicName: "Клиника",
			}),
		);
		assert.ok(shareHtml.includes("Код для сайта"));
		assert.equal(shareHtml.includes(">Получить код для сайта и Яндекс.Карт<"), false);

		const cadenceHtml = renderToStaticMarkup(React.createElement(ReminderCadencePanel));
		assert.ok(
			/class="[^"]*\bblock\b[^"]*mb-1\.5[^"]*"[^>]*>\s*Приоритетный канал отправки/.test(cadenceHtml),
			"Priority channel label must render as block with bottom margin",
		);

		const romiRows = buildRomiBarChartData([
			{
				id: "1",
				channelKey: "yandex_maps",
				nameRu: "Яндекс Карты и Бизнес Профиль",
				categoryRu: "Карты",
				spentKopecks: 100_000,
				leadsCount: 5,
				primaryPatientsCount: 2,
				revenueKopecks: 500_000,
				romiPercent: 400,
				romiStatus: "profitable",
				cacKopecks: 50_000,
				cplKopecks: 20_000,
				leadToPatientConversionPercent: 40,
				averageCheckKopecks: 250_000,
			} as AdvertisingChannelMetric,
		]);
		assert.equal(romiRows[0]?.channel.includes("…"), false, "ROMI chart must not slice channel names with …");
	});

	test("6. Block 3: PipelineCardItem kanban label & phone touch target + LeadsKanbanBoardGrid 290px", () => {
		const cardHtml = renderToStaticMarkup(
			React.createElement(PipelineCardItem, {
				stageKey: "awaiting_decision",
				viewMode: "kanban",
				copiedToken: null,
				isGeneratingLink: null,
				onCopyOrGenerateLink: () => {},
				card: {
					id: "pl-1",
					patientId: "pt-1",
					patientName: "Смирнова Анна",
					patientPhone: "+79991112233",
					title: "Имплантация",
					totalRub: 100_000,
					totalKopecks: 10_000_000,
					daysSinceLastActivity: 3,
					hasFutureAppointment: false,
					isDropoutRisk: false,
				},
			}),
		);
		assert.ok(cardHtml.includes(">План<"), "Kanban card CTA must use concise 'План' without truncation");
		assert.equal(cardHtml.includes("Презентация"), false, "Kanban card must not render overflowing 'Презентация'");
		assert.ok(cardHtml.includes("min-h-[28px] max-md:min-h-[44px]"));

		const leadsHtml = renderToStaticMarkup(
			React.createElement(LeadsKanbanBoardGrid, {
				activeColumns: [
					{ id: "new", label: "Новые", color: "#0d9488", slaHours: 2 },
					{ id: "contacted", label: "В работе", color: "#0284c7", slaHours: 4 },
					{ id: "consult_booked", label: "Записаны", color: "#16a34a", slaHours: 24 },
					{ id: "showed_up", label: "Пришли", color: "#0d9488", slaHours: 24 },
					{ id: "no_answer", label: "Недозвон", color: "#d97706", slaHours: 12 },
				],
				filteredLeads: [],
				draggedLeadId: null,
				creatingPatientLeadId: null,
				borderColor: "var(--line)",
				cardBg: "var(--paper)",
				onDragOver: () => {},
				onDrop: () => {},
				onExpandColumn: () => {},
				onDragStart: () => {},
				onEditLead: () => {},
				onStatusChange: () => {},
				onCreatePatient: () => {},
				onSchedule: () => {},
				onQuickSchedule: () => {},
				onOpenPatientCard: () => {},
			}),
		);
		assert.ok(leadsHtml.includes("minmax(290px"), "Leads kanban must enforce canonical 290px min column width");
	});

	test("7. Block 4: Mobile messenger initials (no '+('), call sanitizer, default tab selection", () => {
		assert.equal(resolveSafeDialogInitials("+7 (999) 123-45-67"), null);
		assert.equal(resolveSafeDialogInitials("   "), null);
		assert.equal(resolveSafeDialogInitials("Иванова Анна"), "ИА");
		assert.equal(resolveSafeDialogInitials("Алексей"), "АЛ");

		assert.equal(
			sanitizeCommunicationDisplayText("Зависший исходящий звонок Звонок не принят"),
			"Исходящий звонок без ответа",
		);
		assert.equal(
			sanitizeCommunicationDisplayText("Локальный входящий звонок завершён (первичный абонент)"),
			"Входящий звонок · новый номер",
		);
		assert.equal(isCallEventSummaryText("Исходящий звонок без ответа"), true);

		const rowHtml = renderToStaticMarkup(
			React.createElement(DialogItemRow, {
				onSelectDialog: () => {},
				dialog: {
					patientId: "unknown-phone",
					patientName: "+7 (999) 123-45-67",
					patientPhone: "+79991234567",
					lastMessage: "Исходящий звонок без ответа",
					lastMessageAt: "2026-12-26T09:00:00.000Z",
					channel: "phone",
					direction: "outbound",
					unreadCount: 0,
				},
			}),
		);
		assert.equal(rowHtml.includes("+("), false, "Phone dialog avatar must never render '+('");
		assert.equal(rowHtml.includes("Вы:"), false, "Call event summary must not prepend 'Вы:'");

		assert.equal(
			resolveInitialMobileMessengerSection([{ status: "needs_call" }]),
			"tasks",
		);
		assert.equal(
			resolveInitialMobileMessengerSection([{ status: "completed" }]),
			"dialogs",
		);
		assert.equal(resolveInitialMobileMessengerSection([]), "dialogs");
	});

	test("8. Block 5: PatientCockpitInfoCard (no UUID prefix), DoctorShiftVisitItem (line-clamp-2 + doctor line + flex-wrap)", () => {
		const patient: CockpitPatient = {
			id: "01a00099-1111-2222-3333-444455556666",
			fullName: "Петрова Мария",
			birthDate: "1992-05-10",
			phone: "+79995556677",
			notes: "",
		};
		const cardHtml = renderToStaticMarkup(
			React.createElement(PatientCockpitInfoCard, { activePatient: patient }),
		);
		assert.equal(cardHtml.includes("01a000"), false, "Must never expose UUID prefix in PatientCockpitInfoCard");
		assert.equal(cardHtml.includes("карта №"), false, "Must render 0px card number when missing");

		const visitHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftVisitItem, {
				isCurrent: false,
				manyDoctors: true,
				patient: { id: "pt-1", fullName: "Иванов Сергей" },
				doctor: { id: "doc-1", fullName: "Соколов А.И." },
				app: {
					id: "apt-1",
					startsAt: "2026-12-26T09:00:00.000Z",
					endsAt: "2026-12-26T10:00:00.000Z",
					status: "planned",
					reason: "Профессиональная гигиена и подробный осмотр всех зубов",
				},
			}),
		);
		assert.ok(visitHtml.includes("line-clamp-2"));
		assert.ok(visitHtml.includes("shrink-0"));
		assert.ok(visitHtml.includes("block max-w-full"));
		assert.ok(visitHtml.includes("Соколов А.И."));
		assert.ok(visitHtml.includes("flex-wrap"));
		assert.ok(visitHtml.includes("overflow-visible"));

		// RecallPatientRowCard: formatted phone + >=28px desktop / >=44px mobile touch target
		const recallRowHtml = renderToStaticMarkup(
			React.createElement(RecallPatientRowCard, {
				candidate: {
					id: "rec-1",
					patientId: "pt-1",
					fullName: "Ковалёва Ольга",
					phone: "+79059823306",
					cycleType: "hygiene_6m",
					lastVisitDate: "2026-06-01",
					dueDate: "2026-12-01",
					daysOverdue: 25,
					urgencyStatus: "overdue_30",
					status: "pending",
				},
				onBook: () => {},
				onToggleScript: () => {},
				onWhatsApp: () => {},
				onTelegram: () => {},
				onCopySms: () => {},
				onStatusUpdate: () => {},
			}),
		);
		assert.ok(recallRowHtml.includes("+7 (905) 982-33-06"), `Expected formatted phone in: ${recallRowHtml}`);
		assert.equal(recallRowHtml.includes(">+79059823306<"), false, "Raw E.164 phone must not be rendered visibly");
		assert.ok(recallRowHtml.includes('href="tel:+79059823306"'), "tel: link must keep normalized digits");
		assert.ok(recallRowHtml.includes("min-h-[28px] max-md:min-h-[44px]"));

		// CommunicationOutcomeSelector: 'Завершить' instead of 'Закрыть'
		const outcomeHtml = renderToStaticMarkup(
			React.createElement(CommunicationOutcomeSelector, {
				taskId: "t-1",
				taskTitle: "Перезвонить",
				selectedOutcome: "",
				setSelectedOutcome: () => {},
				onComplete: () => {},
				isTaskSaving: false,
				disabled: false,
				completionNoteDescriptionId: "desc-1",
				savingStatusId: "save-1",
			}),
		);
		assert.ok(outcomeHtml.includes(">Завершить<"));
		assert.equal(outcomeHtml.includes(">Закрыть<"), false);

		// 3-timezone clinicTimezone check for formatClockTime around midnight UTC (Moscow +3, Samara +4, Vladivostok +10)
		assert.equal(formatClockTime("2026-12-31T22:30:00.000Z", "Europe/Moscow"), "01:30");
		assert.equal(formatClockTime("2026-12-31T22:30:00.000Z", "Europe/Samara"), "02:30");
		assert.equal(formatClockTime("2026-12-31T22:30:00.000Z", "Asia/Vladivostok"), "08:30");
		assert.equal(formatClockTime("2026-12-31T22:30:00.000Z", "Invalid/Zone"), "01:30");

		// DoctorShiftVisitItem negative edges: unlinked patient (no dead buttons/role=button), unknown status, Sentence case default
		const orphanVisitHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftVisitItem, {
				isCurrent: false,
				patient: null,
				clinicTimezone: "Asia/Vladivostok",
				app: {
					id: "apt-orphan",
					startsAt: "2026-12-31T22:30:00.000Z",
					endsAt: "2026-12-31T23:15:00.000Z",
					status: "rescheduled",
					reason: "",
				},
			}),
		);
		assert.ok(orphanVisitHtml.includes("08:30–09:15"), `Expected Vladivostok clinic time in: ${orphanVisitHtml}`);
		assert.ok(orphanVisitHtml.includes("Статус не указан"), "Unknown status must not pretend patient is waiting");
		assert.equal(orphanVisitHtml.includes("Ожидает приёма"), false);
		assert.ok(orphanVisitHtml.includes("Плановый осмотр"), "Default reason must be Sentence case");
		assert.ok(orphanVisitHtml.includes("Карта не привязана"), "Unlinked patient must explain missing card");
		assert.equal(orphanVisitHtml.includes('role="button"'), false, "Unlinked patient card must not expose dead role=button");
		assert.equal(orphanVisitHtml.includes("Вызвать в кабинет"), false, "Unlinked patient must not render dead call button");

		// AutopilotActionFeed: aggregates duplicate/null outbox statuses & translates to Russian (no React duplicate key 'unknown')
		assert.equal(formatOutboxStatusRu("queued"), "в очереди");
		assert.equal(formatOutboxStatusRu("pending"), "в очереди");
		assert.equal(formatOutboxStatusRu("sending"), "отправляется");
		assert.equal(formatOutboxStatusRu("sent"), "отправлено");
		assert.equal(formatOutboxStatusRu("delivered"), "доставлено");
		assert.equal(formatOutboxStatusRu("failed"), "ошибка отправки");
		assert.equal(formatOutboxStatusRu("cancelled"), "отменено");
		assert.equal(formatOutboxStatusRu("suppressed"), "пропущено");
		assert.equal(formatOutboxStatusRu(null), "в работе");
		assert.equal(formatOutboxStatusRu(undefined), "в работе");

		const feedDupHtml = renderToStaticMarkup(
			React.createElement(AutopilotActionFeed, {
				isSoloDoctor: false,
				npsItems: [],
				calls: [],
				offers: [],
				sequences: [],
				channels: [],
				outboxByStatus: [
					{ status: null, count: 2 },
					{ status: undefined, count: 3 },
					{ status: "queued", count: 4 },
					{ status: "sent", count: 5 },
				],
				busyItemId: null,
				onResolveNps: async () => {},
				onSendCallRescue: async () => {},
				onDismissCall: async () => {},
				onLaunchGapOffer: async () => {},
				onStopSequence: async () => {},
			}),
		);
		assert.equal(feedDupHtml.includes("autopilot-channels-health-panel"), false, "Default tab is shield, not channels");
	});

	test("9. Block 5: RecallCandidatesLoader prevents ref-churn storm, stops cleanly on 429, handles StrictMode abort", async () => {
		const loader = createRecallCandidatesLoader();
		let callCount = 0;
		const signals: AbortSignal[] = [];

		// 1. Simulate HTTP 429 response
		const fetch429: typeof fetch = async (_input, init) => {
			callCount += 1;
			if (init?.signal) signals.push(init.signal);
			return new Response(JSON.stringify({ message: "Too Many Requests" }), {
				status: 429,
				headers: { "Content-Type": "application/json" },
			});
		};

		const first = await loader.load({
			scopeKey: "org-1|tok|",
			buildHeaders: () => ({ Authorization: "Bearer tok" }),
			fetchImpl: fetch429,
		});
		assert.equal(first.status, "error");
		assert.equal(first.errorMessage?.includes("429"), false, "Must not leak raw HTTP 429 code into visible UI message");
		assert.ok(first.errorMessage?.includes("Слишком много запросов"));
		assert.ok(first.errorMessage?.includes("Повторить"));
		assert.equal(callCount, 1);

		// 1b. Simulate HTTP 500 response — human copy without raw status code
		const err500Loader = createRecallCandidatesLoader();
		const res500 = await err500Loader.load({
			scopeKey: "org-500||",
			buildHeaders: () => ({}),
			fetchImpl: async () => new Response("fail", { status: 500 }),
		});
		assert.equal(res500.status, "error");
		assert.equal(res500.errorMessage?.includes("500"), false, "Must not leak raw HTTP 500 code into visible UI message");
		assert.ok(res500.errorMessage?.includes("Карты пациентов в порядке"));
		assert.ok(res500.errorMessage?.includes("Повторить"));

		// Repeated calls with same scopeKey (simulating auth object / [] ref churn) MUST skip!
		const second = await loader.load({
			scopeKey: "org-1|tok|",
			buildHeaders: () => ({ Authorization: "Bearer tok" }),
			fetchImpl: fetch429,
		});
		const third = await loader.load({
			scopeKey: "org-1|tok|",
			buildHeaders: () => ({ Authorization: "Bearer tok" }),
			fetchImpl: fetch429,
		});
		assert.equal(second.status, "skipped");
		assert.equal(third.status, "skipped");
		assert.equal(callCount, 1, "Must NEVER loop/refetch after HTTP 429 without manual force");

		// 2. Manual retry (force: true) recovers cleanly
		const fetchOk: typeof fetch = async (_input, init) => {
			callCount += 1;
			if (init?.signal) signals.push(init.signal);
			return new Response(
				JSON.stringify({
					candidates: [
						{ id: "c1", patientId: "p1", fullName: "Иванов И.", phone: "+79991112233", monthsSinceLastVisit: 7 },
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};
		const forced = await loader.load({
			scopeKey: "org-1|tok|",
			force: true,
			buildHeaders: () => ({ Authorization: "Bearer tok" }),
			fetchImpl: fetchOk,
		});
		assert.equal(forced.status, "loaded");
		assert.equal(forced.candidates?.length, 1);
		assert.equal(callCount, 2);

		// 3. StrictMode double-mount abort cleans up in-flight request and allows second mount to finish
		const strictLoader = createRecallCandidatesLoader();
		let strictCalls = 0;
		const fetchDelayed: typeof fetch = async (_input, init) => {
			strictCalls += 1;
			const attempt = strictCalls;
			return new Promise<Response>((resolve, reject) => {
				const timer = setTimeout(() => {
					resolve(
						new Response(JSON.stringify({ candidates: [{ id: `c-${attempt}`, patientId: `p-${attempt}`, fullName: "Тест" }] }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}, 20);
				init?.signal?.addEventListener("abort", () => {
					clearTimeout(timer);
					const err = new Error("Aborted");
					err.name = "AbortError";
					reject(err);
				});
			});
		};
		const p1 = strictLoader.load({
			scopeKey: "org-strict||",
			buildHeaders: () => ({}),
			fetchImpl: fetchDelayed,
		});
		strictLoader.abortPending();
		const r1 = await p1;
		assert.equal(r1.status, "aborted");
		const r2 = await strictLoader.load({
			scopeKey: "org-strict||",
			buildHeaders: () => ({}),
			fetchImpl: fetchDelayed,
		});
		assert.equal(r2.status, "loaded");
		assert.equal(strictCalls, 2);

		// 4. Hook initializes cleanly in SSR inside AppLogicProvider without throwing
		function HookProbe() {
			const state = useRecallHubState(true, []);
			return React.createElement("span", { "data-err": state.fetchError ?? "" }, String(state.candidates.length));
		}
		const ssrHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(HookProbe),
			),
		);
		assert.ok(ssrHtml.includes('data-err=""'));
	});
});
