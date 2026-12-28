/**
 * w07rScheduleRedesignAndSwap6G.test.tsx
 *
 * W07-R + W62 / H-34 Behavioral Verification Suite:
 * 1. ScheduleSwapPreviewModal renders Было -> Станет for both patients + conflictWarning and triggers onConfirm/onClose.
 * 2. ScheduleAppointmentTrack Drag-and-Drop onto occupied slot opens Swap modal instead of silent overbooking,
 *    and confirming swaps both appointments cleanly via onAppointmentMove.
 * 3. Contiguous off-duty slots coalesce into a single gridRow span overlay ("Нет смены" / "Вне смены · HH:MM–HH:MM").
 * 4. ScheduleUnifiedToolbar renders 1st-layer "Свободные окна" and "Ожидают даты" buttons, day summary text,
 *    and suppresses fake "Показаны все дни" / duplicate "Только сегодня" chips.
 * 5. ScheduleCurrentTimeIndicator keeps time pill strictly inside left time-axis gutter (left: 0, width: leftOffset).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment } from "@dental/shared";
import { ScheduleSwapPreviewModal } from "../grid/ScheduleSwapPreviewModal";
import { ScheduleAppointmentTrack } from "../grid/ScheduleAppointmentTrack";
import {
	executeConfirmedAppointmentSwap,
	resolveOccupiedSlotSwapPreview,
} from "../grid/scheduleAppointmentTrackModules/useAppointmentTrackController";
import { ScheduleUnifiedToolbar } from "../ScheduleUnifiedToolbar";
import { ScheduleCurrentTimeIndicator } from "../grid/ScheduleCurrentTimeIndicator";
import { AppointmentGridCard } from "../AppointmentGridCard";
import { resolveSuggestedDoctorForChair } from "../grid/chairDuty/chairDutyDoctorResolution";
import { DateNavigator } from "../toolbarModules/DateNavigator";
import { ScheduleMobileGridMode } from "../mobile/ScheduleMobileGridMode";
import { ScheduleMobileTimelineRow } from "../mobile/ScheduleMobileTimelineRow";
import { AppointmentCard } from "../AppointmentCard";
import { AppointmentProcedureBadge } from "../appointmentCardModules/AppointmentProcedureBadge";
import { ScheduleInspectorAppointmentDetails } from "../inspector/ScheduleInspectorAppointmentDetails";
import { ScheduleInspectorEmptyState } from "../inspector/ScheduleInspectorEmptyState";
import { buildQuickBookingPayload } from "../quickBookingSubmitPayload";
import {
	calcAppointmentsSpan,
	calcBaseSlotHeightPx,
} from "../grid/scheduleAppointmentTrackModules/appointmentTrackUtils";
import {
	calculateProportionalCardHeight,
	extractTeethList,
	formatProcedureAndTeethDisplay,
	mergeReasonAndTeethForPayload,
} from "../appointmentCardHelpers";
import { createMockFn } from "./scheduleMockDomHarness";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "./scheduleTestFixtures";
import type { SlotCellData } from "../grid/scheduleAppointmentTrackModules/types";

describe("Wave W07-R & W62: Schedule Artisan Redesign, Swap Preview & Toolbar Clarity", () => {
	const findReactPropFn = (
		node: React.ReactNode,
		testId: string,
		propName: string,
	): (() => void) | null => {
		if (!node || typeof node !== "object") return null;
		if (Array.isArray(node)) {
			for (const item of node) {
				const hit = findReactPropFn(item, testId, propName);
				if (hit) return hit;
			}
			return null;
		}
		if (React.isValidElement(node)) {
			const props = node.props as Record<string, unknown>;
			if (props["data-testid"] === testId) {
				const fn = props[propName];
				if (typeof fn === "function") return () => fn();
			}
			return findReactPropFn(props.children as React.ReactNode, testId, propName);
		}
		return null;
	};

	it("1. ScheduleSwapPreviewModal displays Было -> Станет and invokes onConfirm / onClose", () => {
		const source = createTestAppointment({
			id: "appt-swap-1",
			patientId: "pat-1",
			chairId: "chair-1",
			startsAt: "2026-12-13T10:00:00.000Z",
			endsAt: "2026-12-13T11:00:00.000Z",
		});
		const target = createTestAppointment({
			id: "appt-swap-2",
			patientId: "pat-2",
			chairId: "chair-1",
			startsAt: "2026-12-13T11:30:00.000Z",
			endsAt: "2026-12-13T12:15:00.000Z",
		});
		const onConfirm = createMockFn<[], void>();
		const onClose = createMockFn<[], void>();

		const modalProps = {
			isOpen: true,
			sourceAppointment: source,
			targetAppointment: target,
			sourceLabel: "Соколов Дмитрий",
			targetLabel: "Волкова Анна",
			sourceTimeRange: "10:00 – 11:00",
			targetTimeRange: "11:30 – 12:15",
			conflictWarning: "Проверьте совместимость длительности",
			onConfirm,
			onClose,
		};

		const modalHtml = renderToStaticMarkup(<ScheduleSwapPreviewModal {...modalProps} />);
		assert.ok(modalHtml.includes('data-testid="schedule-swap-preview-modal"'), "Swap preview modal must render");
		assert.ok(modalHtml.includes("Соколов Дмитрий"), "Must render source patient");
		assert.ok(modalHtml.includes("Волкова Анна"), "Must render target patient");
		assert.ok(modalHtml.includes("Было:"), "Must show Было label");
		assert.ok(modalHtml.includes("Станет:"), "Must show Станет label");
		assert.ok(modalHtml.includes("Проверьте совместимость длительности"), "Must render conflict warning");

		const elTree = ScheduleSwapPreviewModal(modalProps);
		const footerProp = React.isValidElement(elTree)
			? (elTree.props as { footer?: React.ReactNode }).footer
			: null;
		const triggerConfirm = findReactPropFn(footerProp, "schedule-swap-confirm-btn", "onClick");
		const triggerCancel = findReactPropFn(footerProp, "schedule-swap-cancel-btn", "onClick");
		assert.ok(triggerConfirm, "Confirm button must expose onClick");
		assert.ok(triggerCancel, "Cancel button must expose onClick");

		triggerConfirm();
		assert.equal(onConfirm.calls.length, 1, "Confirm must invoke onConfirm");

		triggerCancel();
		assert.equal(onClose.calls.length, 1, "Cancel must invoke onClose");
	});

	it("2. ScheduleAppointmentTrack coalesces contiguous off-duty slots and opens Swap preview on occupied drop", async () => {
		const chairs = [
			createTestChair({ id: "chair-1", name: "Кресло 1", specialization: "therapist" }),
		];
		const patients = [
			createTestPatient({ id: "pat-1", fullName: "Соколов Дмитрий" }),
			createTestPatient({ id: "pat-2", fullName: "Волкова Анна" }),
		];
		const staff = [createTestStaffMember({ id: "doc-1", fullName: "Орлов А.В." })];
		const appt1 = createTestAppointment({
			id: "appt-1",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			startsAt: "2026-12-13T06:00:00.000Z", // 09:00 MSK
			endsAt: "2026-12-13T06:30:00.000Z",
			status: "confirmed",
		});
		const appt2 = createTestAppointment({
			id: "appt-2",
			patientId: "pat-2",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			startsAt: "2026-12-13T07:00:00.000Z", // 10:00 MSK
			endsAt: "2026-12-13T07:30:00.000Z",
			status: "planned",
		});
		const dashboard = createTestDashboard({
			patients,
			clinicSettings: { staff, chairs },
		});

		const emptyCell: SlotCellData = {
			cellAppointments: [],
			continuingAppointments: [],
			cellMaintenance: [],
		};
		const cellMap = new Map<string, SlotCellData>();
		cellMap.set("chair-1_540", { cellAppointments: [appt1], continuingAppointments: [], cellMaintenance: [] });
		cellMap.set("chair-1_600", { cellAppointments: [appt2], continuingAppointments: [], cellMaintenance: [] });

		const moveCalls: Array<[string, Record<string, unknown>]> = [];
		const onAppointmentMove = async (id: string, patch: Record<string, unknown>) => {
			moveCalls.push([id, patch]);
			return true;
		};

		const patientLookupMap = new Map(patients.map((p) => [p.id, p]));
		const staffLookupMap = new Map(staff.map((s) => [s.id, s]));
		const collisionMap = new Map();

		const toDateTimeLocal = (iso: string) => {
			const d = new Date(iso);
			const msk = new Date(d.getTime() + 3 * 3600 * 1000);
			return msk.toISOString().slice(0, 16);
		};

		const trackHtml = renderToStaticMarkup(
			<ScheduleAppointmentTrack
				densityMode="comfortable"
				timeSlots={["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00", "12:30"]}
				gridStep={30}
				effectiveChairs={chairs}
				dateKey="2026-12-13"
				timezone="Europe/Moscow"
				appointments={[appt1, appt2]}
				dashboard={dashboard}
				doctors={staff}
				patientLookupMap={patientLookupMap}
				staffLookupMap={staffLookupMap}
				collisionMap={collisionMap}
				patientName={(pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Пациент"}
				toDateTimeLocalValue={toDateTimeLocal}
				appointmentLabels={{
					planned: "Запланирован",
					confirmed: "Подтверждён",
					arrived: "Прибыл",
					in_treatment: "В кресле",
					awaiting_payment: "Оплата",
					completed: "Завершён",
					cancelled: "Отменён",
					no_show: "Неявка",
				}}
				effectiveChairAssignments={{
					"chair-1": {
						chairId: "chair-1",
						doctorId: "doc-1",
						doctorName: "Орлов А.В.",
						shiftPreset: "morning",
						shiftLabel: "Утро",
						shiftHours: "09:00–11:00",
					},
				}}
				effectiveMaintenanceBlocks={[]}
				emergencyReserveSlots={[]}
				chairSlotCellMap={cellMap}
				EMPTY_SLOT_CELL_DATA={emptyCell}
				getDoctorForChairAndHour={(_cid, hr) => (hr < "11:00" ? "doc-1" : null)}
				selectedDoctorId={null}
				hoveredApptId={null}
				activeMenuApptId={null}
				activeStatusPickerApptId={null}
				handleRemoveMaintenance={() => {}}
				handleSelectMobileAppt={() => {}}
				handleAdjustAppointmentDuration={() => {}}
				handleShiftAppointmentLateness={() => {}}
				handleReassignAppointmentChair={() => {}}
				handleReassignAppointmentDoctor={() => {}}
				handleFreeSlotToWaitlist={() => {}}
				handleAppointmentMouseEnter={() => {}}
				handleAppointmentMouseLeave={() => {}}
				handleKeepHovered={() => {}}
				handleToggleStatusPicker={() => {}}
				handleToggleMenu={() => {}}
				handleCloseStatusPicker={() => {}}
				handleCloseMenu={() => {}}
				onSlotClick={() => {}}
				onAppointmentClick={() => {}}
				onAppointmentMove={onAppointmentMove}
			/>,
		);

		assert.ok(trackHtml.includes("Вне смены · 11:00–13:00"), `Expected coalesced off-duty label, got: ${trackHtml}`);
		assert.ok(trackHtml.includes('data-testid="btn-slot-chair-1-1100"'), "Start off-duty slot 11:00 must exist");
		assert.equal(trackHtml.includes('data-testid="btn-slot-chair-1-1130"'), false, "11:30 must be coalesced");
		assert.equal(trackHtml.includes('data-testid="btn-slot-chair-1-1200"'), false, "12:00 must be coalesced");

		const pendingSwap = resolveOccupiedSlotSwapPreview({
			sourceAppt: appt1,
			targetStartIso: appt2.startsAt,
			targetEndIso: appt2.endsAt,
			targetChairId: "chair-1",
			appointments: [appt1, appt2],
			timezone: "Europe/Moscow",
			toDateTimeLocalValue: toDateTimeLocal,
		});
		assert.ok(pendingSwap, "Dropping onto an occupied slot must produce Swap preview");
		assert.equal(pendingSwap.source.id, "appt-1");
		assert.equal(pendingSwap.target.id, "appt-2");
		assert.equal(moveCalls.length, 0, "Swap must NOT mutate until user confirms in preview modal");

		const confirmed = await executeConfirmedAppointmentSwap({
			pendingSwap,
			onAppointmentMove,
			patients,
			patientName: (pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Пациент",
		});
		assert.equal(confirmed, true);
		assert.equal(moveCalls.length, 2, "Confirming swap must move both appointments");
		assert.equal(moveCalls[0]?.[0], "appt-1");
		assert.equal(moveCalls[0]?.[1]?.startsAt, appt2.startsAt);
		assert.equal(moveCalls[0]?.[1]?.allowOverbooking, true);
		assert.equal(moveCalls[1]?.[0], "appt-2");
		assert.equal(moveCalls[1]?.[1]?.startsAt, appt1.startsAt);
		assert.equal(moveCalls[1]?.[1]?.allowOverbooking, true);
	});

	it("3. ScheduleUnifiedToolbar moves secondary modes into Опции, pins + Запись rightmost, and hides fake chip soup", () => {
		const html = renderToStaticMarkup(
			<ScheduleUnifiedToolbar
				scheduleDateFilter="2026-12-13"
				todayIso="2026-12-13"
				setScheduleDateFilter={() => {}}
				stepScheduleDay={() => {}}
				onSelectWholeWeek={() => {}}
				onQuickBooking={() => {}}
				onOpenDoctorFreeSlots={() => {}}
				onOpenWaitlist={() => {}}
				onOpenTimeReservation={() => {}}
				waitlistCount={3}
				daySummaryText="2 записи · 1 ч 45 мин"
				chairs={[
					{ id: "c1", name: "Кресло 1", active: true, specialization: "therapist" },
					{ id: "c2", name: "Кресло 2", active: true, specialization: "surgeon" },
				]}
				staffMembers={[
					{ id: "d1", fullName: "Орлов А.В.", active: true, role: "doctor" },
				]}
			/>,
		);

		assert.ok(html.includes('data-testid="schedule-options-free-slots-btn"'), "Must expose Свободные окна inside Опции menu");
		assert.ok(html.includes("Свободные окна"));
		assert.ok(html.includes('data-testid="schedule-options-waitlist-btn"'), "Must expose Ожидают даты inside Опции menu");
		assert.ok(html.includes("Ожидают даты"));
		assert.ok(html.includes('data-testid="schedule-options-time-reservation-btn"'), "Must expose Резерв времени inside Опции menu");
		assert.ok(!html.includes('data-testid="schedule-toolbar-free-slots-btn"'), "Secondary free-slots button must not sit outside Опции");
		assert.ok(!html.includes('data-testid="schedule-toolbar-waitlist-btn"'), "Secondary waitlist button must not sit outside Опции");
		assert.ok(!html.includes('data-testid="schedule-toolbar-time-reservation-btn"'), "Secondary reservation button must not sit outside Опции");
		assert.ok(
			html.indexOf('data-testid="schedule-toolbar-options-btn"') <
				html.indexOf('data-testid="schedule-toolbar-primary-quick-booking-btn"'),
			"Primary + Запись CTA must be pinned to the right of Опции",
		);
		assert.ok(html.includes("2 записи · 1 ч 45 мин"), "Must render calm day summary text");
		assert.ok(!html.includes("Показаны все дни"), "Fake count pill must never reappear");
		assert.ok(!html.includes("Только сегодня"), "Duplicate Только сегодня button must never reappear");
	});

	it("4. ScheduleCurrentTimeIndicator positions pill strictly inside left time-axis gutter", () => {
		const html = renderToStaticMarkup(
			<ScheduleCurrentTimeIndicator
				timeSlots={["09:00", "09:30", "10:00", "10:30", "11:00"]}
				gridStep={30}
				dateKey="2026-12-13"
				timezone="Europe/Moscow"
				baseSlotHeightPx={46}
				leftOffset="clamp(100px, 7vw, 112px)"
				now={new Date("2026-12-13T07:30:00.000Z")} // 10:30 MSK
			/>,
		);

		assert.ok(html.includes('data-time-formatted="10:30"'));
		assert.ok(html.includes("sticky left-0 shrink-0 flex items-center justify-end pr-2"));
		assert.ok(html.includes("width:clamp(100px, 7vw, 112px)"));
		assert.ok(html.includes("flex-1 min-w-0"));
	});

	it("5. Chronological grid heights/spans match compact 30m=38px, 60m=80px, 10:15-10:45 spans 2 rows, and 30m card uses unified canonical template", () => {
		const base30 = calcBaseSlotHeightPx(30);
		assert.equal(base30, 42);
		assert.equal(calculateProportionalCardHeight(30, 30, base30), 38);
		assert.equal(calculateProportionalCardHeight(45, 30, base30), 59);
		assert.equal(calculateProportionalCardHeight(60, 30, base30), 80);

		const offStartAppt = createTestAppointment({
			id: "appt-offset",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			startsAt: "2026-12-13T07:15:00.000Z", // 10:15 MSK inside 10:00 slot
			endsAt: "2026-12-13T07:45:00.000Z", // 10:45 MSK
			status: "arrived",
			reason: "Консультация",
		});
		const toLocal = (iso: string) => {
			const msk = new Date(Date.parse(iso) + 3 * 3600 * 1000);
			return msk.toISOString().slice(0, 16);
		};
		const span = calcAppointmentsSpan([offStartAppt], 30, 24, 4, 600, toLocal, "Europe/Moscow");
		assert.equal(span, 2, "10:15–10:45 starting in 10:00 slot must span 2 rows across 10:30");

		const patient = createTestPatient({ id: "pat-1", fullName: "Кузнецова Мария Сергеевна" });
		const doctor = createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович" });
		const dashboard = createTestDashboard({
			patients: [patient],
			clinicSettings: { staff: [doctor], chairs: [createTestChair({ id: "chair-1", name: "Кресло 1" })] },
		});
		const html = renderToStaticMarkup(
			<AppointmentGridCard
				appointment={offStartAppt}
				gridStep={30}
				baseSlotHeightPx={82}
				exactCardHeightPx={78}
				chair={{ id: "chair-1", name: "Кресло 1" }}
				effectiveChairs={[{ id: "chair-1", name: "Кресло 1" }]}
				doctors={[doctor]}
				patientLookupMap={new Map([[patient.id, patient]])}
				staffLookupMap={new Map([[doctor.id, doctor]])}
				collisionMap={new Map()}
				dashboard={dashboard}
				timezone="Europe/Moscow"
				toDateTimeLocalValue={toLocal}
				appointmentLabels={{
					planned: "Запланирован",
					confirmed: "Подтверждён",
					arrived: "Пришёл",
					in_treatment: "В кресле",
					completed: "Завершён",
					cancelled: "Отменён",
					no_show: "Не явился",
				}}
				isHovered={false}
				isStatusPickerOpen={false}
				isMenuOpen={false}
				isNearBottom={false}
				isNearRightEdge={false}
				onAppointmentClick={() => {}}
				onSelectMobileAppt={() => {}}
				onQuickStatusChange={() => {}}
				onAdjustDuration={() => {}}
				onShiftLateness={() => {}}
				onReassignChair={() => {}}
				onReassignDoctor={() => {}}
				onFreeSlotToWaitlist={() => {}}
				onMouseEnter={() => {}}
				onMouseLeave={() => {}}
				onKeepHovered={() => {}}
				onToggleStatusPicker={() => {}}
				onToggleMenu={() => {}}
				onCloseStatusPicker={() => {}}
				onCloseMenu={() => {}}
			/>,
		);
		assert.ok(html.includes("appointment-card-grid-unified"), "30-min card must use unified canonical card layout");
		assert.ok(!html.includes("appointment-card-row-compact"), "30-min card must not diverge into separate compact layout");
		assert.ok(html.includes("height:78px"), "30-min card must enforce exact 78px height");
		assert.ok(html.includes("h-7 min-h-[28px] max-h-[28px]"), "30-min card must use uniform 28px action height");
		assert.ok(html.includes("Ждёт "), "Arrived live timer telemetry hook must include Ждёт prefix");
	});

	it("6. resolveSuggestedDoctorForChair avoids assigning surgeon of Chair 2 to unspecialized Chair 1; DateNavigator & MobileGridMode polish", () => {
		const chairs = [
			createTestChair({ id: "c1", name: "Кресло 1", specialization: undefined }),
			createTestChair({ id: "c2", name: "Кресло 2", specialization: "surgeon" }),
		];
		const docSurgeon = createTestStaffMember({ id: "doc-s", fullName: "Соколова Анна Павловна", specialties: ["surgeon"] });
		const docTherapist = createTestStaffMember({ id: "doc-t", fullName: "Орлов Алексей Викторович", specialties: ["therapist"] });
		const picked1 = resolveSuggestedDoctorForChair("c1", chairs, [docSurgeon, docTherapist]);
		const picked2 = resolveSuggestedDoctorForChair("c2", chairs, [docSurgeon, docTherapist]);
		assert.equal(picked1?.id, "doc-t", "Chair 1 must pick unclaimed Орлов instead of duplicating surgeon Соколова");
		assert.equal(picked2?.id, "doc-s", "Chair 2 must pick matching surgeon Соколова");

		const navHtml = renderToStaticMarkup(
			<DateNavigator
				formattedCurrentDate="week"
				currentDateIso="week"
				todayIso="2026-12-13"
				isToday={false}
				isWholeWeek={true}
				onStepDay={() => {}}
				onSetDate={() => {}}
				onSelectWholeWeek={() => {}}
			/>,
		);
		assert.ok(navHtml.includes("13 дек, вс"), "Week mode date pill must still show formatted today date without Вся неделя duplication");
		assert.ok(!navHtml.includes(">Вся неделя<"), "Date pill must not duplicate Неделя button text");
		assert.ok(navHtml.includes('aria-pressed="true"') && navHtml.includes("var(--primary-soft)"), "Active Неделя button must show active primary-soft styling");

		const mobilePat = createTestPatient({ id: "pat-mob", fullName: "Смирнов Иван Олегович" });
		const mobAppt = createTestAppointment({
			id: "appt-mob",
			patientId: "pat-mob",
			doctorUserId: "doc-t",
			chairId: "c1",
			startsAt: "2026-12-13T07:00:00.000Z",
			endsAt: "2026-12-13T08:00:00.000Z",
			status: "confirmed",
			reason: "Лечение кариеса 16",
			toothNumber: 16,
		});
		const mobHtml = renderToStaticMarkup(
			<ScheduleMobileGridMode
				chairs={[chairs[0]]}
				appointments={[mobAppt]}
				effectiveDateKey="2026-12-13"
				selectedDoctorId={null}
				dashboard={createTestDashboard({
					patients: [mobilePat],
					clinicSettings: { staff: [docTherapist], chairs },
				})}
				patientName={() => "Смирнов Иван О."}
				appointmentLabels={{ confirmed: "Подтверждён" }}
				toDateTimeLocalValue={(iso) => {
					const msk = new Date(Date.parse(iso) + 3 * 3600 * 1000);
					return msk.toISOString().slice(0, 16);
				}}
				timezone="Europe/Moscow"
				onSelectMobileAppt={() => {}}
			/>,
		);
		assert.ok(mobHtml.includes("Зуб 16"), "Mobile grid card must render Зуб 16 badge");
		assert.ok(mobHtml.includes("Орлов А. В."), "Mobile grid card must render doctor short name");
		assert.ok(mobHtml.includes("bg-emerald-500"), "Mobile grid card must render unified status stripe");
		assert.ok(!mobHtml.includes("Лечение кариеса 16"), "Mobile grid card must strip duplicate trailing tooth number");
	});

	it("7. 45-min grid card uses unified canonical 32px controls without clipping and 08:00-20:00 DB shift maps to full preset", async () => {
		const { buildChairDoctorAssignmentsFromShifts } = await import("../view/scheduleViewShifts");
		const shifts = buildChairDoctorAssignmentsFromShifts(
			[
				{
					id: "s-full-1",
					doctorId: "doc-1",
					doctorName: "Орлов Алексей Викторович",
					chairId: "c1",
					dateIso: "2026-12-13",
					startTime: "08:00",
					endTime: "20:00",
					doctorRole: "therapist",
					assistantId: null,
					assistantName: null,
					cabinetId: "c1",
					archetypeId: "custom",
					durationHours: 12,
					breakMinutes: 0,
					isNight: false,
					nightHours: 0,
					status: "scheduled",
				},
			],
			"2026-12-13",
		);
		assert.equal(shifts.c1?.shiftPreset, "full", "08:00-20:00 shift must map to 'full' preset");

		const pat = createTestPatient({ id: "pat-45", fullName: "Соколов Дмитрий Сергеевич" });
		const doc = createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович" });
		const appt45 = createTestAppointment({
			id: "appt-45",
			patientId: "pat-45",
			doctorUserId: "doc-1",
			chairId: "c1",
			startsAt: "2026-12-13T06:00:00.000Z",
			endsAt: "2026-12-13T06:45:00.000Z",
			status: "arrived",
			reason: "Профессиональная гигиена",
		});
		const html45 = renderToStaticMarkup(
			<AppointmentGridCard
				appointment={appt45}
				gridStep={30}
				baseSlotHeightPx={76}
				exactCardHeightPx={110}
				chair={{ id: "c1", name: "Кабинет 1" }}
				effectiveChairs={[{ id: "c1", name: "Кабинет 1" }]}
				doctors={[doc]}
				patientLookupMap={new Map([[pat.id, pat]])}
				staffLookupMap={new Map([[doc.id, doc]])}
				collisionMap={new Map()}
				dashboard={createTestDashboard({
					patients: [pat],
					clinicSettings: { staff: [doc], chairs: [createTestChair({ id: "c1", name: "Кабинет 1" })] },
				})}
				timezone="Europe/Moscow"
				toDateTimeLocalValue={(iso) => new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString().slice(0, 16)}
				appointmentLabels={{ arrived: "В холле" }}
				isHovered={false}
				isStatusPickerOpen={false}
				isMenuOpen={false}
				isNearBottom={false}
				isNearRightEdge={false}
				onAppointmentClick={() => {}}
				onSelectMobileAppt={() => {}}
				onQuickStatusChange={() => {}}
				onAdjustDuration={() => {}}
				onShiftLateness={() => {}}
				onReassignChair={() => {}}
				onReassignDoctor={() => {}}
				onFreeSlotToWaitlist={() => {}}
				onMouseEnter={() => {}}
				onMouseLeave={() => {}}
				onKeepHovered={() => {}}
				onToggleStatusPicker={() => {}}
				onToggleMenu={() => {}}
				onCloseStatusPicker={() => {}}
				onCloseMenu={() => {}}
			/>,
		);
		assert.ok(html45.includes("height:110px"), "45-min card must enforce 110px height");
		assert.ok(html45.includes("appointment-card-row-footer"), "45-min card must keep uniform footer row");
		assert.ok(html45.includes("Орлов А.В."), "45-min card must show doctor short name");
		assert.ok(html45.includes("h-7 min-h-[28px] max-h-[28px]"), "45-min card must use uniform 28px button height across all durations");
	});

	it("8. Mobile timeline merges overlapping multi-chair intervals so free gap starts after max occupied end time", async () => {
		const { useMobileTimelineItems } = await import("../mobile/useMobileTimelineItems");
		const appts: Appointment[] = [
			createTestAppointment({
				id: "a-volkova",
				chairId: "c1",
				startsAt: "2026-12-13T07:00:00.000Z", // 10:00 MSK
				endsAt: "2026-12-13T08:00:00.000Z",   // 11:00 MSK
				status: "confirmed",
			}),
			createTestAppointment({
				id: "a-morozov",
				chairId: "c2",
				startsAt: "2026-12-13T07:15:00.000Z", // 10:15 MSK
				endsAt: "2026-12-13T07:45:00.000Z",   // 10:45 MSK
				status: "in_treatment",
			}),
			createTestAppointment({
				id: "a-kuznetsova",
				chairId: "c1",
				startsAt: "2026-12-13T09:00:00.000Z", // 12:00 MSK
				endsAt: "2026-12-13T09:30:00.000Z",   // 12:30 MSK
				status: "planned",
			}),
		];
		let capturedItems: ReturnType<typeof useMobileTimelineItems> = [];
		function Harness() {
			capturedItems = useMobileTimelineItems({
				filteredDayAppointments: appts,
				toDateTimeLocalValue: (iso) => {
					const msk = new Date(Date.parse(iso) + 3 * 3600 * 1000);
					return msk.toISOString().slice(0, 16);
				},
				timezone: "Europe/Moscow",
			});
			return null;
		}
		renderToStaticMarkup(<Harness />);
		const gaps = capturedItems.filter((item) => item.type === "gap");
		assert.equal(gaps.length, 1, "Must find exactly 1 free gap after merged busy intervals");
		assert.equal(gaps[0]?.durationMinutes, 60, "Gap must be 60 min (11:00-12:00), NOT 75 min (10:45-12:00)");
		assert.equal(gaps[0]?.startsAtLocal, "11:00");
		assert.equal(gaps[0]?.endsAtLocal, "12:00");
	});

	it("9. Empty reason, multi-tooth lists/ranges, and arbitrary non-tooth procedures parse & render cleanly across all 4 views + Inspector", () => {
		// A) Parser accuracy (no false-positive teeth from sutures/days/sizes/cabinets)
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: null })), []);
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: "Профессиональная гигиена" })), []);
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: "КЛКТ челюстей 16х10" })), []);
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: "Снятие 12 швов" })), []);
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: "Консультация ортопеда через 14 дней" })), []);
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: "Осмотр 15 мин в каб 12" })), []);
		assert.deepEqual(
			extractTeethList(createTestAppointment({ reason: "Лечение кариеса зубы 16, 17, 26", toothNumber: 16 })),
			["16", "17", "26"],
		);
		assert.deepEqual(
			extractTeethList(createTestAppointment({ reason: "Реставрация 11–21", toothNumber: 11 })),
			["11–21"],
		);

		const multiDisplay = formatProcedureAndTeethDisplay(
			createTestAppointment({ reason: "Реставрация зубы 16, 17, 26" }),
		);
		assert.equal(multiDisplay.procedureLabel, "Реставрация");
		assert.equal(multiDisplay.compactTeethBadge, "Зубы 16, 17, 26");

		const emptyDisplay = formatProcedureAndTeethDisplay(createTestAppointment({ reason: null }));
		assert.equal(emptyDisplay.procedureLabel, "");
		assert.equal(emptyDisplay.compactTeethBadge, "");

		// B) Payload builder: allows null reason and merges multi-tooth input cleanly without breaking .strict()
		const payloadEmpty = buildQuickBookingPayload({
			params: {
				doctorUserId: "doc-1",
				dutyDoctorId: null,
				doctors: [{ id: "doc-1" }],
				chairId: "c1",
				chairs: [{ id: "c1" }],
				assistantUserId: null,
				isSoloClinic: true,
				reason: "",
				teethInput: "",
				comment: "",
				status: "planned",
				initialSlot: null,
			} as never,
			activePatientId: "pat-1",
			startsAtIso: "2026-12-13T09:00:00.000Z",
			endsAtIso: "2026-12-13T09:30:00.000Z",
			isEmergency: false,
		});
		assert.equal(payloadEmpty.reason, null, "Non-emergency empty reason must emit null instead of Приём врача");
		assert.equal(payloadEmpty.toothNumber, null);

		const mergedMulti = mergeReasonAndTeethForPayload("Реставрация", "16, 17, 26");
		assert.equal(mergedMulti.effectiveReason, "Реставрация зубы 16, 17, 26");
		assert.equal(mergedMulti.toothNumber, null);

		const mergedSingle = mergeReasonAndTeethForPayload("Лечение кариеса", "16");
		assert.equal(mergedSingle.effectiveReason, "Лечение кариеса зуб 16");
		assert.equal(mergedSingle.toothNumber, 16);

		// C) Render verification across PC Grid, PC Timeline, Mobile Timeline, Mobile Grid, ProcedureBadge, and Inspector
		const pat = createTestPatient({ id: "pat-cases", fullName: "Волкова Анна Петровна" });
		const doc = createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович" });
		const chair = createTestChair({ id: "c1", name: "Кабинет 1" });
		const dash = createTestDashboard({
			patients: [pat],
			clinicSettings: { staff: [doc], chairs: [chair] },
		});
		const toLocal = (iso: string) => new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString().slice(0, 16);

		const emptyAppt = createTestAppointment({
			id: "appt-empty-reason",
			patientId: "pat-cases",
			doctorUserId: "doc-1",
			chairId: "c1",
			startsAt: "2026-12-13T09:00:00.000Z",
			endsAt: "2026-12-13T09:30:00.000Z",
			reason: null,
			status: "planned",
		});
		const multiAppt = createTestAppointment({
			id: "appt-multi-teeth",
			patientId: "pat-cases",
			doctorUserId: "doc-1",
			chairId: "c1",
			startsAt: "2026-12-13T10:00:00.000Z",
			endsAt: "2026-12-13T10:45:00.000Z",
			reason: "Реставрация зубы 16, 17, 26",
			status: "confirmed",
		});
		const nonToothAppt = createTestAppointment({
			id: "appt-sutures",
			patientId: "pat-cases",
			doctorUserId: "doc-1",
			chairId: "c1",
			startsAt: "2026-12-13T11:00:00.000Z",
			endsAt: "2026-12-13T11:30:00.000Z",
			reason: "Снятие 12 швов",
			status: "confirmed",
		});

		const gridBaseProps = {
			gridStep: 30 as const,
			baseSlotHeightPx: 76,
			exactCardHeightPx: 110,
			chair,
			effectiveChairs: [chair],
			doctors: [doc],
			patientLookupMap: new Map([[pat.id, pat]]),
			staffLookupMap: new Map([[doc.id, doc]]),
			collisionMap: new Map(),
			dashboard: dash,
			timezone: "Europe/Moscow",
			toDateTimeLocalValue: toLocal,
			appointmentLabels: { planned: "Запланирован", confirmed: "Подтверждён" },
			isHovered: false,
			isStatusPickerOpen: false,
			isMenuOpen: false,
			isNearBottom: false,
			isNearRightEdge: false,
			onAppointmentClick: () => {},
			onSelectMobileAppt: () => {},
			onQuickStatusChange: () => {},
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
		};

		const gridEmptyHtml = renderToStaticMarkup(<AppointmentGridCard {...gridBaseProps} appointment={emptyAppt} />);
		assert.ok(!gridEmptyHtml.includes(">Приём<"), "PC Grid empty reason must not show fake Приём text");
		assert.ok(!gridEmptyHtml.includes("· Орлов"), "PC Grid empty reason must not render dangling dot before doctor");
		assert.ok(gridEmptyHtml.includes("Орлов А.В."), "PC Grid empty reason must still show doctor name");

		const gridMultiHtml = renderToStaticMarkup(<AppointmentGridCard {...gridBaseProps} appointment={multiAppt} />);
		assert.ok(gridMultiHtml.includes("Реставрация"));
		assert.ok(gridMultiHtml.includes("Зубы 16, 17, 26"), "PC Grid must render full multi-tooth badge");

		const gridSuturesHtml = renderToStaticMarkup(<AppointmentGridCard {...gridBaseProps} appointment={nonToothAppt} />);
		assert.ok(gridSuturesHtml.includes("Снятие 12 швов"));
		assert.ok(!gridSuturesHtml.includes("Зуб 12"), "Non-tooth procedure must never invent Зуб 12");

		const tlEmptyHtml = renderToStaticMarkup(
			<AppointmentCard
				appointment={emptyAppt}
				dashboard={dash}
				appointmentLabels={{ planned: "Запланирован" }}
				appointmentDraft={emptyAppt}
				appointmentEditing={false}
				appointmentHasOpenVisit={false}
				appointmentMissingSteps={[]}
				appointmentReadyToSave={true}
				formatTime={(iso) => toLocal(iso).slice(11, 16)}
				patientName={() => pat.fullName}
				openAppointmentEditor={() => {}}
				repeatAppointment={() => {}}
				copyAppointmentToBuffer={() => {}}
				closeAppointmentEditor={() => {}}
				updateAppointmentScheduleDraft={() => {}}
				saveAppointmentSchedule={async () => true}
				normalizedAppointmentStatus="planned"
				toDateTimeLocalValue={toLocal}
				fromDateTimeLocalValue={(v) => v}
				useManualSelects={false}
				activeVisitLockedAppointmentStatuses={new Set()}
			/>,
		);
		assert.ok(!tlEmptyHtml.includes("Консультация"), "PC Timeline empty reason must not render fake Консультация");

		const mobRowEmptyHtml = renderToStaticMarkup(
			<ScheduleMobileTimelineRow
				item={{ type: "appointment", appointment: emptyAppt, startsAtLocal: "12:00", endsAtLocal: "12:30", durationMinutes: 30 }}
				effectiveDateKey="2026-12-13"
				selectedDoctorId={null}
				selectedChairId={null}
				dashboard={dash}
				patientName={() => pat.fullName}
				appointmentLabels={{ planned: "Запланирован" }}
				onSelectMobileAppt={() => {}}
			/>,
		);
		assert.ok(!mobRowEmptyHtml.includes("Первичный осмотр"), "Mobile timeline empty reason must not render fake fallback");

		const mobGridMultiHtml = renderToStaticMarkup(
			<ScheduleMobileGridMode
				chairs={[chair]}
				appointments={[multiAppt, nonToothAppt]}
				effectiveDateKey="2026-12-13"
				selectedDoctorId={null}
				dashboard={dash}
				patientName={() => pat.fullName}
				appointmentLabels={{ confirmed: "Подтверждён" }}
				toDateTimeLocalValue={toLocal}
				timezone="Europe/Moscow"
				onSelectMobileAppt={() => {}}
			/>,
		);
		assert.ok(mobGridMultiHtml.includes("Зубы 16, 17, 26"), "Mobile grid must render compact multi-tooth badge");
		assert.ok(!mobGridMultiHtml.includes("Зуб 12"), "Mobile grid must not invent Зуб 12 from Снятие 12 швов");

		const procBadgeNoTooth = renderToStaticMarkup(
			<AppointmentProcedureBadge appointment={nonToothAppt} procedureLabel="Снятие 12 швов" teethList={[]} />,
		);
		assert.ok(!procBadgeNoTooth.includes("<svg") || !procBadgeNoTooth.includes("M12 2.5"), "Non-tooth procedure must not force DentalToothIcon");

		const inspEmptyHtml = renderToStaticMarkup(
			<ScheduleInspectorAppointmentDetails
				appointment={emptyAppt}
				onDeselect={() => {}}
				dashboard={dash}
				patientLookupMap={new Map([[pat.id, pat]])}
				staffLookupMap={new Map([[doc.id, doc]])}
				toDateTimeLocalValue={toLocal}
			/>,
		);
		assert.ok(inspEmptyHtml.includes("Причина не указана"));
		assert.ok(!inspEmptyHtml.includes("Консультация и осмотр"));

		const inspMultiHtml = renderToStaticMarkup(
			<ScheduleInspectorAppointmentDetails
				appointment={multiAppt}
				onDeselect={() => {}}
				dashboard={dash}
				patientLookupMap={new Map([[pat.id, pat]])}
				staffLookupMap={new Map([[doc.id, doc]])}
				toDateTimeLocalValue={toLocal}
			/>,
		);
		assert.ok(inspMultiHtml.includes("Реставрация"), "Inspector must render cleaned procedure title");
		assert.ok(!inspMultiHtml.includes("Реставрация зубы 16, 17, 26"), "Inspector must not duplicate teeth string in title above FDI pills");
		assert.ok(inspMultiHtml.includes("Зубы FDI:") && inspMultiHtml.includes(">16<") && inspMultiHtml.includes(">26<"), "Inspector must render individual FDI pills");
	});

	it("10. ScheduleMobileGridMode and ScheduleInspectorEmptyState strictly sort unsorted appointments chronologically by startsAt", () => {
		const chair = createTestChair({ id: "c1", name: "Кабинет 1 (Терапия)" });
		const doc = createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович" });
		const p12 = createTestPatient({ id: "p-12", fullName: "Кузнецова Ольга Николаевна" });
		const p09 = createTestPatient({ id: "p-09", fullName: "Соколов Дмитрий Сергеевич" });
		const p10 = createTestPatient({ id: "p-10", fullName: "Волкова Анна Петровна" });
		const unsortedAppointments: Appointment[] = [
			createTestAppointment({
				id: "appt-12",
				patientId: "p-12",
				doctorUserId: "doc-1",
				chairId: "c1",
				startsAt: "2026-12-13T09:00:00.000Z", // 12:00 MSK
				endsAt: "2026-12-13T09:30:00.000Z",
				status: "planned",
				reason: null,
			}),
			createTestAppointment({
				id: "appt-09",
				patientId: "p-09",
				doctorUserId: "doc-1",
				chairId: "c1",
				startsAt: "2026-12-13T06:00:00.000Z", // 09:00 MSK
				endsAt: "2026-12-13T06:45:00.000Z",
				status: "arrived",
				reason: "Профессиональная гигиена",
			}),
			createTestAppointment({
				id: "appt-10",
				patientId: "p-10",
				doctorUserId: "doc-1",
				chairId: "c1",
				startsAt: "2026-12-13T07:00:00.000Z", // 10:00 MSK
				endsAt: "2026-12-13T08:00:00.000Z",
				status: "confirmed",
				reason: "Лечение кариеса зуб 16",
			}),
		];
		const dash = createTestDashboard({
			patients: [p12, p09, p10],
			clinicSettings: { staff: [doc], chairs: [chair] },
		});
		const toLocal = (iso: string) => new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString().slice(0, 16);

		const mobGridHtml = renderToStaticMarkup(
			<ScheduleMobileGridMode
				chairs={[chair]}
				appointments={unsortedAppointments}
				effectiveDateKey="2026-12-13"
				selectedDoctorId={null}
				dashboard={dash}
				patientName={(pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Пациент"}
				appointmentLabels={{ planned: "Запланирован", arrived: "В холле", confirmed: "Подтверждён" }}
				toDateTimeLocalValue={toLocal}
				timezone="Europe/Moscow"
				onSelectMobileAppt={() => {}}
			/>,
		);
		const mobIdx09 = mobGridHtml.indexOf("09:00");
		const mobIdx10 = mobGridHtml.indexOf("10:00");
		const mobIdx12 = mobGridHtml.indexOf("12:00");
		assert.ok(mobIdx09 > -1 && mobIdx10 > -1 && mobIdx12 > -1, "Mobile grid must render all 3 times");
		assert.ok(mobIdx09 < mobIdx10 && mobIdx10 < mobIdx12, `Mobile grid must sort chronologically (09:00 < 10:00 < 12:00), got indices ${mobIdx09}, ${mobIdx10}, ${mobIdx12}`);

		const inspectorEmptyHtml = renderToStaticMarkup(
			<ScheduleInspectorEmptyState
				appointments={unsortedAppointments}
				dateKey="2026-12-13"
				patientLookupMap={new Map([p12, p09, p10].map((p) => [p.id, p]))}
				staffLookupMap={new Map([[doc.id, doc]])}
				toDateTimeLocalValue={toLocal}
				timezone="Europe/Moscow"
				appointmentLabels={{ planned: "Запланирован", arrived: "В холле", confirmed: "Подтверждён" }}
				onSelectAppointment={() => {}}
			/>,
		);
		const inspIdx09 = inspectorEmptyHtml.indexOf("09:00");
		const inspIdx10 = inspectorEmptyHtml.indexOf("10:00");
		const inspIdx12 = inspectorEmptyHtml.indexOf("12:00");
		assert.ok(inspIdx09 > -1 && inspIdx10 > -1 && inspIdx12 > -1, "Inspector queue must render all 3 times");
		assert.ok(inspIdx09 < inspIdx10 && inspIdx10 < inspIdx12, `Inspector queue must sort chronologically (09:00 < 10:00 < 12:00), got indices ${inspIdx09}, ${inspIdx10}, ${inspIdx12}`);
	});
});
