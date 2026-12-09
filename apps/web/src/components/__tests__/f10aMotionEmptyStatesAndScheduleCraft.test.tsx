import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard, Patient, User } from "@dental/shared";
import {
	DenteEmptyState,
	EmptyStateIllustration,
	EMPTY_STATE_ILLUSTRATION_KINDS,
	DenteSegmented,
} from "../ui";
import { EmptyState } from "../EmptyState";
import { PendingOnlineBookingsEmptyState } from "../schedule/PendingOnlineBookingsEmptyState";
import { BookingSlotsEmptyState } from "../booking/BookingSlotsEmptyState";
import { TimelineEmptyState } from "../schedule/timelineModules/TimelineEmptyState";
import { ScheduleZeroChairsEmptyState } from "../schedule/grid/ScheduleZeroChairsEmptyState";
import { ImagingStudyListEmptyState } from "../imaging/ImagingStudyListEmptyState";
import { PatientRadiologyEmptyState } from "../patients/tabs/radiology/PatientRadiologyEmptyState";
import { HistoryEmptyState } from "../patients/patientHistory/HistoryEmptyState";
import { DocumentGridEmptyState } from "../../documentsView/templateGridModules/DocumentGridEmptyState";
import { ThreeTierComparisonPanel } from "../treatment-plans/threeTier";
import { FamilyEmptyState } from "../portal/patientCabinet/tabs/family/FamilyEmptyState";
import { TreatmentPlanEmptyState } from "../portal/patientCabinet/tabs/treatmentPlan/TreatmentPlanEmptyState";
import { DoctorShiftVisitsEmptyState } from "../shift/visitsKpi/DoctorShiftVisitsEmptyState";
import {
	AppointmentGridCard,
	buildLabOrderLookupMaps,
	findLabOrderO1,
	getGridAppointmentCardContainerClasses,
} from "../schedule/AppointmentGridCard";
import { ScheduleCurrentTimeIndicator } from "../schedule/grid/ScheduleCurrentTimeIndicator";
import { GridAppointmentHoverHud } from "../schedule/GridAppointmentHoverHud";
import { AuthArtBackground, calculateAdaptiveScrimAlpha } from "../auth/AuthArtBackground";

describe("F10-A Motion, Empty States, Schedule Craft & Login Inquisition", () => {
	it("1. Renders all 8 thin-line SVG EmptyStateIllustrations < 2KB with strokeWidth=1.25 and unique useId() prefixes", () => {
		assert.equal(EMPTY_STATE_ILLUSTRATION_KINDS.length, 8);

		for (const kind of EMPTY_STATE_ILLUSTRATION_KINDS) {
			const pairHtml = renderToStaticMarkup(
				React.createElement(
					"div",
					null,
					React.createElement(EmptyStateIllustration, { kind }),
					React.createElement(EmptyStateIllustration, { kind }),
				),
			);
			const singleHtml = renderToStaticMarkup(
				React.createElement(EmptyStateIllustration, { kind }),
			);
			assert.ok(Buffer.byteLength(singleHtml, "utf8") < 2048, `${kind} SVG must be < 2KB`);
			assert.ok(singleHtml.includes('stroke-width="1.25"'), `${kind} SVG must use strokeWidth 1.25`);
			assert.ok(singleHtml.includes("currentColor"), `${kind} SVG must use currentColor`);

			const ids = [...pairHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
			assert.equal(ids.length, 2, `${kind} pair must contain 2 gradient IDs`);
			assert.notEqual(ids[0], ids[1], `${kind} duplicate render must have distinct useId()`);
		}
	});

	it("2. Consolidates EmptyStates around DenteEmptyState without backdropFilter or dev jargon", () => {
		const mockDashboard: Dashboard = {
			patients: [],
			appointments: [],
			invoices: [],
			payments: [],
			clinicSettings: {
				profile: { organizationId: "org-1", name: "Клиника" },
				chairs: [],
				staff: [],
				services: [],
				workingHours: {},
			},
		} as unknown as Dashboard;

		const renderedSamples: Array<{ name: string; html: string }> = [
			{
				name: "DenteEmptyState",
				html: renderToStaticMarkup(
					React.createElement(DenteEmptyState, {
						illustration: "schedule",
						title: "На выбранный день записей нет",
						description: "Создайте запись или выберите другую дату.",
						actionLabel: "Записать",
						onAction: () => {},
					}),
				),
			},
			{
				name: "EmptyState",
				html: renderToStaticMarkup(
					React.createElement(EmptyState, {
						title: "Пустой список",
						description: "Нет записей для отображения",
						glass: true,
					}),
				),
			},
			{
				name: "PendingOnlineBookingsEmptyState",
				html: renderToStaticMarkup(React.createElement(PendingOnlineBookingsEmptyState)),
			},
			{
				name: "BookingSlotsEmptyState",
				html: renderToStaticMarkup(
					React.createElement(BookingSlotsEmptyState, { onJoinWaitlist: () => {} }),
				),
			},
			{
				name: "TimelineEmptyState",
				html: renderToStaticMarkup(
					React.createElement(TimelineEmptyState, { onNewAppointmentClick: () => {} }),
				),
			},
			{
				name: "ScheduleZeroChairsEmptyState",
				html: renderToStaticMarkup(
					React.createElement(ScheduleZeroChairsEmptyState, {
						isInternalAddChairModalOpen: false,
						setIsInternalAddChairModalOpen: () => {},
						doctors: [],
						dashboard: mockDashboard,
						handleConfirmAssignDoctor: () => {},
						handleOpenAddChair: () => {},
					}),
				),
			},
			{
				name: "ImagingStudyListEmptyState",
				html: renderToStaticMarkup(
					React.createElement(ImagingStudyListEmptyState, {
						activePatient: null,
						activeImagingStudies: [],
						effectiveToothFilter: "all",
						imagingKindFilter: "all",
						imagingKindLabels: {},
						onClearToothFilter: () => {},
						onClearKindFilter: () => {},
					}),
				),
			},
			{
				name: "PatientRadiologyEmptyState",
				html: renderToStaticMarkup(
					React.createElement(PatientRadiologyEmptyState, { onUpload: () => {} }),
				),
			},
			{
				name: "HistoryEmptyState",
				html: renderToStaticMarkup(React.createElement(HistoryEmptyState, { searchQuery: "" })),
			},
			{
				name: "DocumentGridEmptyState",
				html: renderToStaticMarkup(
					React.createElement(DocumentGridEmptyState, { searchQuery: "ИДС" }),
				),
			},
			{
				name: "ThreeTierComparisonPanelEmptyState",
				html: renderToStaticMarkup(
					React.createElement(ThreeTierComparisonPanel, {
						tiers: [],
						selectedTierId: "optimum",
						onSelectTier: () => {},
					}),
				),
			},
			{
				name: "FamilyEmptyState",
				html: renderToStaticMarkup(
					React.createElement(FamilyEmptyState, {
						isAddingMember: false,
						onStartAddMember: () => {},
					}),
				),
			},
			{
				name: "TreatmentPlanEmptyState",
				html: renderToStaticMarkup(
					React.createElement(TreatmentPlanEmptyState, { onBookAppointment: () => {} }),
				),
			},
			{
				name: "DoctorShiftVisitsEmptyState",
				html: renderToStaticMarkup(
					React.createElement(DoctorShiftVisitsEmptyState, {
						hasAnyAppointments: false,
						totalCount: 0,
						onResetFilter: () => {},
						onOpenSchedule: () => {},
					}),
				),
			},
		];

		for (const sample of renderedSamples) {
			assert.equal(sample.html.includes("backdrop-filter"), false, `${sample.name} must not set backdropFilter`);
			assert.equal(sample.html.includes("backdrop-blur"), false, `${sample.name} must not use backdrop-blur`);
			assert.equal(/1\s*клик/i.test(sample.html), false, `${sample.name} must not expose '1 клик'`);
			assert.ok(sample.html.length > 40, `${sample.name} must render non-empty HTML`);
		}
	});

	it("3. DenteSegmented preserves accessible tablist structure and active highlight", () => {
		const html = renderToStaticMarkup(
			React.createElement(DenteSegmented, {
				value: "week",
				onChange: () => {},
				options: [
					{ value: "day", label: "День" },
					{ value: "week", label: "Неделя" },
					{ value: "month", label: "Месяц" },
				],
			}),
		);
		assert.ok(html.includes("dente-segmented-bar"));
		assert.ok(html.includes('aria-selected="true"'));
	});

	it("4. LabOrder O(1) lookup map resolves by appointmentId, labOrderId, and patientId", () => {
		const orders = [
			{ id: "lab-1", appointmentId: "appt-1", patientId: "pat-1", status: "ready_in_clinic", workType: "Коронка" },
			{ id: "lab-2", appointmentId: null, patientId: "pat-2", status: "in_progress", workType: "Винир" },
		];
		const maps = buildLabOrderLookupMaps(orders);

		assert.equal(findLabOrderO1(maps, "appt-1", null, null)?.id, "lab-1");
		assert.equal(findLabOrderO1(maps, "unknown", "lab-2", null)?.id, "lab-2");
		assert.equal(findLabOrderO1(maps, "unknown", null, "pat-2")?.id, "lab-2");
		assert.equal(findLabOrderO1(maps, "unknown", "missing", "pat-999"), undefined);
	});

	it("5. Schedule cards use 3px left status border, zero animate-pulse, and keep contain on hover", () => {
		const plannedClasses = getGridAppointmentCardContainerClasses("planned");
		const inChairClasses = getGridAppointmentCardContainerClasses("in_treatment");
		const citoClasses = getGridAppointmentCardContainerClasses("planned", { isCito: true });
		assert.ok(plannedClasses.includes("border-l-[3px]"));
		assert.ok(inChairClasses.includes("border-l-[3px]"));
		assert.ok(citoClasses.includes("border-l-[3px]"));
		assert.equal(plannedClasses.includes("border-l-[4px]"), false);

		const patient: Patient = {
			id: "pat-1",
			organizationId: "org-1",
			fullName: "Смирнова Анна Петровна",
			phone: "+79001112233",
			status: "active",
		} as unknown as Patient;

		const doctor: User = {
			id: "doc-1",
			fullName: "Иванов Сергей Викторович",
			role: "doctor",
		} as unknown as User;

		const citoAppointment: Appointment = {
			id: "appt-cito-1",
			organizationId: "org-1",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			startsAt: "2026-12-03T10:00:00.000Z",
			endsAt: "2026-12-03T10:30:00.000Z",
			status: "planned",
			reason: "Острая боль CITO",
			comment: "",
		};

		const dashboard: Dashboard = {
			patients: [patient],
			appointments: [citoAppointment],
			invoices: [],
			payments: [],
			labOrders: [
				{ id: "lab-1", appointmentId: "appt-cito-1", patientId: "pat-1", status: "ready_in_clinic", workType: "Коронка e.MAX" },
			],
			clinicSettings: {
				profile: { organizationId: "org-1", name: "Клиника" },
				chairs: [{ id: "chair-1", organizationId: "org-1", name: "Кресло 1", active: true }],
				staff: [doctor],
				services: [],
				workingHours: {},
			},
		} as unknown as Dashboard;

		const patientMap = new Map<string, Patient>([["pat-1", patient]]);
		const staffMap = new Map<string, User>([["doc-1", doctor]]);
		const labMap = buildLabOrderLookupMaps((dashboard as unknown as { labOrders: unknown[] }).labOrders);

		const cardHtml = renderToStaticMarkup(
			React.createElement(AppointmentGridCard, {
				densityMode: "informative",
				appointment: citoAppointment,
				chair: { id: "chair-1", name: "Кресло 1" },
				effectiveChairs: [{ id: "chair-1", name: "Кресло 1" }],
				doctors: [{ id: "doc-1", fullName: "Иванов Сергей Викторович" }],
				patientLookupMap: patientMap,
				staffLookupMap: staffMap,
				labOrderLookupMap: labMap,
				collisionMap: new Map([
					["appt-cito-1", { sameChair: true }],
				]),
				dashboard,
				timezone: "Europe/Moscow",
				toDateTimeLocalValue: (iso: string) => iso.slice(0, 16),
				appointmentLabels: {
					planned: "Запланирован",
					confirmed: "Подтверждён",
					arrived: "В холле",
					in_treatment: "В кресле",
					completed: "Завершён",
					cancelled: "Отменён",
					no_show: "Не явился",
				},
				isHovered: true,
				isStatusPickerOpen: false,
				isMenuOpen: false,
				isNearBottom: false,
				isNearRightEdge: false,
				onAppointmentClick: () => {},
				onSelectMobileAppt: () => {},
				onAdjustDuration: () => {},
				onShiftLateness: () => {},
				onReassignChair: () => {},
				onReassignDoctor: () => {},
				onFreeSlotToWaitlist: () => {},
				onMouseEnter: () => {},
				onMouseLeave: () => {},
				onKeepHovered: () => {},
				onToggleStatusPicker: () => {},
				onToggleMenu: () => {},
				onCloseStatusPicker: () => {},
				onCloseMenu: () => {},
			}),
		);

		assert.equal(cardHtml.includes("animate-pulse"), false, "AppointmentGridCard must not contain animate-pulse");
		assert.equal(cardHtml.includes("contain:none"), false, "Hovered AppointmentGridCard must not reset contain:none");
		assert.ok(cardHtml.includes("border-l-[3px]"), "AppointmentGridCard must render 3px left marker");

		const hudHtml = renderToStaticMarkup(
			React.createElement(GridAppointmentHoverHud, {
				appointment: citoAppointment,
				pName: "Смирнова А.П.",
				pBalance: 1500,
				patObj: patient,
				docObj: doctor,
				docTheme: null,
				pAllergyAlert: "Аллергия: Артикаин",
				chair: { id: "chair-1", name: "Кресло 1" },
				aStart: "10:00",
				aEnd: "10:30",
				appointmentLabels: {
					planned: "Запланирован",
					confirmed: "Подтверждён",
					arrived: "В холле",
					in_treatment: "В кресле",
					completed: "Завершён",
					cancelled: "Отменён",
					no_show: "Не явился",
				},
				isNearRightEdge: false,
				isNearBottom: false,
				dashboard,
				staffLookupMap: staffMap,
				labOrderLookupMap: labMap,
				onKeepHovered: () => {},
				onMouseLeave: () => {},
				onAdjustDuration: () => {},
				onShiftLateness: () => {},
			}),
		);
		assert.equal(hudHtml.includes("animate-pulse"), false, "GridAppointmentHoverHud must not contain animate-pulse");
		assert.ok(hudHtml.includes("schedule-grid-patient-hover-preview"));

		const timeHtml = renderToStaticMarkup(
			React.createElement(ScheduleCurrentTimeIndicator, {
				timeSlots: ["09:00", "09:30", "10:00"],
				gridStep: 30,
				dateKey: "2026-12-03",
				timezone: "UTC",
				now: new Date("2026-12-03T09:15:00.000Z"),
			}),
		);
		assert.ok(timeHtml.includes('data-testid="schedule-current-time-indicator"'));
		assert.equal(timeHtml.includes("animate-pulse"), false, "ScheduleCurrentTimeIndicator must not contain animate-pulse");
	});

	it("6. AuthArtBackground & scrim helper handle themes and invalid colors safely without setInterval", () => {
		assert.ok(calculateAdaptiveScrimAlpha(null, 0.25, "dark") >= 0.35);
		assert.ok(calculateAdaptiveScrimAlpha("not-a-hex", 0.25, "light") >= 0.35);
		assert.ok(calculateAdaptiveScrimAlpha("#ffffff", 0.25, "light") <= 0.25);
		assert.ok(calculateAdaptiveScrimAlpha("#ffffff", 0.25, "dark") >= 0.55);

		const authBgHtml = renderToStaticMarkup(
			React.createElement(AuthArtBackground, { settings: { enabled: true } }),
		);
		assert.ok(authBgHtml.includes("auth-art-background"));
		const disabledHtml = renderToStaticMarkup(
			React.createElement(AuthArtBackground, { settings: { enabled: false } }),
		);
		assert.equal(disabledHtml, "");
	});
});
