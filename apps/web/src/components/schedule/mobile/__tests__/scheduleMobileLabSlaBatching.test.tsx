import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Appointment, LabSlaAlertDto } from "@dental/shared";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../../../../lib/query/clinicQueryKeys";
import { useWorkspaceProfileStore } from "../../../../hooks/useWorkspaceProfile";
import {
	buildLabOrderLookupMaps,
	buildLabSlaAlertLookupMaps,
	findLabSlaAlertO1,
} from "../../appointmentCard/labOrderLookup";
import { ScheduleMobileAgendaView } from "../ScheduleMobileAgendaView";
import { ScheduleMobileTimeline } from "../ScheduleMobileTimeline";
import { ScheduleMobileTimelineRow } from "../ScheduleMobileTimelineRow";
import type { TimelineItem } from "../scheduleMobileAgendaTypes";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "../../__tests__/scheduleTestFixtures";

const APPOINTMENT_LABELS: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "Пришёл",
	in_treatment: "В кресле",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Не явился",
};

const DATE_KEY = "2026-12-21";

function toLocalMsk(iso: string): string {
	return new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString().slice(0, 16);
}

function makeAlert(overrides: Partial<LabSlaAlertDto> & Pick<LabSlaAlertDto, "labOrderId" | "appointmentId">): LabSlaAlertDto {
	return {
		orderNumber: "ЗТЛ-101",
		labPartnerId: "lab-partner-1",
		labPartnerName: "CAD Центр",
		appointmentStartsAt: "2026-12-21T07:00:00.000Z",
		hoursUntilAppointment: 4,
		orderStatus: "in_progress",
		toothFdi: "16",
		severity: "critical",
		title: "Задержка ЗТЛ",
		message: "До приёма 4 ч, заказ ещё в лаборатории",
		...overrides,
	};
}

function buildTwentyFiveAppointments() {
	const patients = Array.from({ length: 25 }, (_, i) =>
		createTestPatient({
			id: `pat-${i + 1}`,
			fullName: `Пациент Тестовый ${i + 1}`,
			balanceRub: 0,
			allergies: null,
		}),
	);
	const appointments: Appointment[] = Array.from({ length: 25 }, (_, i) => {
		const startHourUtc = 6 + Math.floor(i / 4);
		const startMin = (i % 4) * 15;
		const startsAt = `2026-12-21T${String(startHourUtc).padStart(2, "0")}:${String(startMin).padStart(2, "0")}:00.000Z`;
		const endMs = Date.parse(startsAt) + 15 * 60 * 1000;
		return createTestAppointment({
			id: `appt-${i + 1}`,
			patientId: i === 24 ? null : `pat-${i + 1}`,
			doctorUserId: "doc-1",
			chairId: "chair-1",
			status: "confirmed",
			startsAt,
			endsAt: new Date(endMs).toISOString(),
			reason: `Осмотр ${i + 1}`,
		});
	});
	return { patients, appointments };
}

describe("ScheduleMobileAgendaView: O(1) lab SLA alert batching (eliminates N+1 per-row query)", () => {
	it("buildLabSlaAlertLookupMaps handles empty/null input, prioritizes appointmentId, and preserves first duplicate", () => {
		assert.equal(findLabSlaAlertO1(buildLabSlaAlertLookupMaps(null), "appt-1", "ord-1"), null);
		assert.equal(findLabSlaAlertO1(buildLabSlaAlertLookupMaps([]), "appt-1", "ord-1"), null);
		assert.equal(findLabSlaAlertO1(null, "appt-1", "ord-1"), null);

		const firstByAppt = makeAlert({
			labOrderId: "ord-first",
			appointmentId: "appt-1",
			orderNumber: "ЗТЛ-FIRST",
		});
		const duplicateByAppt = makeAlert({
			labOrderId: "ord-dup",
			appointmentId: "appt-1",
			orderNumber: "ЗТЛ-DUP",
		});
		const byOrderOnly = makeAlert({
			labOrderId: "ord-2",
			appointmentId: "appt-other",
			orderNumber: "ЗТЛ-ORDER-2",
		});

		const maps = buildLabSlaAlertLookupMaps([firstByAppt, duplicateByAppt, byOrderOnly]);
		assert.equal(findLabSlaAlertO1(maps, "appt-1", "ord-2")?.orderNumber, "ЗТЛ-FIRST");
		assert.equal(findLabSlaAlertO1(maps, "appt-999", "ord-2")?.orderNumber, "ЗТЛ-ORDER-2");
		assert.equal(findLabSlaAlertO1(maps, "appt-999", "ord-missing"), null);
	});

	it("ScheduleMobileTimelineRow registers 0 React Query cache entries across 25 rows and gap items", () => {
		const { patients, appointments } = buildTwentyFiveAppointments();
		const dashboard = createTestDashboard({
			patients,
			clinicSettings: {
				staff: [createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович" })],
				chairs: [createTestChair({ id: "chair-1", name: "Кабинет 1" })],
				profile: { timezone: "Europe/Moscow" },
			},
		});
		const labOrderLookup = buildLabOrderLookupMaps([]);
		const directAlert = makeAlert({ labOrderId: "ord-3", appointmentId: "appt-3" });
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

		try {
			const htmlParts: string[] = [];
			htmlParts.push(
				renderToStaticMarkup(
					<QueryClientProvider client={queryClient}>
						<ScheduleMobileTimelineRow
							item={{
								type: "gap",
								startsAt: "2026-12-21T05:00:00.000Z",
								endsAt: "2026-12-21T06:00:00.000Z",
								durationMinutes: 60,
								startsAtLocal: "08:00",
								endsAtLocal: "09:00",
							}}
							effectiveDateKey={DATE_KEY}
							selectedDoctorId={null}
							selectedChairId={null}
							dashboard={dashboard}
							patientName={(pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Без пациента"}
							appointmentLabels={APPOINTMENT_LABELS}
							onSelectMobileAppt={() => {}}
						/>
					</QueryClientProvider>,
				),
			);

			for (const appt of appointments) {
				htmlParts.push(
					renderToStaticMarkup(
						<QueryClientProvider client={queryClient}>
							<ScheduleMobileTimelineRow
								item={{
									type: "appointment",
									appointment: appt,
									startsAtLocal: toLocalMsk(appt.startsAt).slice(11, 16),
									endsAtLocal: toLocalMsk(appt.endsAt).slice(11, 16),
									durationMinutes: 15,
								}}
								effectiveDateKey={DATE_KEY}
								selectedDoctorId={null}
								selectedChairId={null}
								dashboard={dashboard}
								patientName={(pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Без пациента"}
								appointmentLabels={APPOINTMENT_LABELS}
								onSelectMobileAppt={() => {}}
								labOrderLookup={labOrderLookup}
								matchedSlaAlert={appt.id === "appt-3" ? directAlert : null}
							/>
						</QueryClientProvider>,
					),
				);
			}

			const joined = htmlParts.join("\n");
			assert.equal(
				queryClient.getQueryCache().getAll().length,
				0,
				"ScheduleMobileTimelineRow must not subscribe to React Query inside individual rows",
			);
			const badgeMatches = joined.match(/data-testid="mobile-appointment-lab-badge-/g) ?? [];
			assert.equal(badgeMatches.length, 1, "Only the matched row should render an SLA badge");
			assert.ok(joined.includes('data-testid="mobile-appointment-lab-badge-appt-3"'));
			assert.ok(joined.includes("Задержка ЗТЛ (&lt; 24ч)") || joined.includes("Задержка ЗТЛ (< 24ч)"));
		} finally {
			queryClient.clear();
		}
	});

	it("ScheduleMobileTimeline matches SLA alerts by appointmentId and by labOrderId (via patientId fallback) with 0px noise elsewhere", () => {
		const { patients, appointments } = buildTwentyFiveAppointments();
		const dashboard = {
			...createTestDashboard({
				patients,
				clinicSettings: {
					staff: [createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович" })],
					chairs: [createTestChair({ id: "chair-1", name: "Кабинет 1" })],
					profile: { timezone: "Europe/Moscow" },
				},
			}),
			labOrders: [
				{
					id: "ord-pat-7",
					orderNumber: "ЗТЛ-707",
					patientId: "pat-7",
					appointmentId: "appt-previous-day",
					status: "in_progress",
					dueDate: "2026-12-22",
					toothFdi: "26",
					workType: "Коронка ZrO2",
				},
			],
		};

		const items: TimelineItem[] = appointments.map((appointment) => ({
			type: "appointment",
			appointment,
			startsAtLocal: toLocalMsk(appointment.startsAt).slice(11, 16),
			endsAtLocal: toLocalMsk(appointment.endsAt).slice(11, 16),
			durationMinutes: 15,
		}));
		const slaAlertLookup = buildLabSlaAlertLookupMaps([
			makeAlert({ labOrderId: "ord-direct-2", appointmentId: "appt-2" }),
			makeAlert({ labOrderId: "ord-pat-7", appointmentId: "appt-previous-day" }),
		]);

		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		try {
			const html = renderToStaticMarkup(
				<QueryClientProvider client={queryClient}>
					<ScheduleMobileTimeline
						timelineItems={items}
						effectiveDateKey={DATE_KEY}
						selectedDoctorId={null}
						selectedChairId={null}
						dashboard={dashboard}
						patientName={(pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Без пациента"}
						appointmentLabels={APPOINTMENT_LABELS}
						onSelectMobileAppt={() => {}}
						onAddAppointment={() => {}}
						slaAlertLookup={slaAlertLookup}
					/>
				</QueryClientProvider>,
			);

			assert.equal(queryClient.getQueryCache().getAll().length, 0);
			assert.ok(html.includes('data-testid="mobile-appointment-lab-badge-appt-2"'), "Direct appointmentId match renders SLA chip");
			assert.ok(html.includes('data-testid="mobile-appointment-lab-badge-appt-7"'), "labOrderId match via patientId fallback renders SLA chip");
			assert.ok(!html.includes('data-testid="mobile-appointment-lab-badge-appt-25"'), "Appointment with null patientId has 0px lab noise");
			const badgeMatches = html.match(/data-testid="mobile-appointment-lab-badge-/g) ?? [];
			assert.equal(badgeMatches.length, 2, "Strictly 2 matched rows should render SLA badges");
		} finally {
			queryClient.clear();
		}
	});

	it("ScheduleMobileAgendaView creates at most 1 slaAlerts query entry for 25 patient appointments", () => {
		const { patients, appointments } = buildTwentyFiveAppointments();
		const dashboard = createTestDashboard({
			patients,
			appointments,
			clinicSettings: {
				staff: [createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович" })],
				chairs: [createTestChair({ id: "chair-1", name: "Кабинет 1" })],
				profile: { timezone: "Europe/Moscow" },
			},
		});
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const orgId = resolveActiveClinicQueryOrgId();
		queryClient.setQueryData(clinicQueryKeys.labExchange.slaAlerts(orgId, 24), {
			alerts: [makeAlert({ labOrderId: "ord-5", appointmentId: "appt-5" })],
		});
		const prevHasDentalLab = useWorkspaceProfileStore.getState().hasDentalLab;
		useWorkspaceProfileStore.setState({ hasDentalLab: true });

		try {
			const html = renderToStaticMarkup(
				<QueryClientProvider client={queryClient}>
					<ScheduleMobileAgendaView
						dashboard={dashboard}
						dateKey={DATE_KEY}
						appointments={appointments}
						onDateChange={() => {}}
						patientName={(pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Без пациента"}
						formatTime={(iso) => toLocalMsk(iso).slice(11, 16)}
						toDateTimeLocalValue={toLocalMsk}
						appointmentLabels={APPOINTMENT_LABELS}
						timezone="Europe/Moscow"
					/>
				</QueryClientProvider>,
			);

			const queries = queryClient.getQueryCache().getAll();
			assert.equal(queries.length, 1, "Expected exactly 1 React Query entry for all 25 rows");
			assert.deepEqual(queries[0]?.queryKey, clinicQueryKeys.labExchange.slaAlerts(orgId, 24));
			assert.equal(queries[0]?.options.enabled, true, "SLA query must be enabled when hasDentalLab is true and appointments have patients");
			assert.ok(html.includes('data-testid="mobile-appointment-lab-badge-appt-5"'));
			const badgeMatches = html.match(/data-testid="mobile-appointment-lab-badge-/g) ?? [];
			assert.equal(badgeMatches.length, 1, "Only appointment 5 should display the SLA badge");
		} finally {
			useWorkspaceProfileStore.setState({ hasDentalLab: prevHasDentalLab });
			queryClient.clear();
		}
	});

	it("ScheduleMobileAgendaView disables SLA query and renders 0px lab badges when hasDentalLab is false", () => {
		const { patients, appointments } = buildTwentyFiveAppointments();
		const dashboard = {
			...createTestDashboard({
				patients,
				appointments,
				clinicSettings: {
					staff: [createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович" })],
					chairs: [createTestChair({ id: "chair-1", name: "Кабинет 1" })],
					profile: { mode: "solo_doctor", timezone: "Europe/Moscow" },
				},
			}),
			labOrders: [
				{
					id: "ord-stale-1",
					orderNumber: "ЗТЛ-STALE",
					patientId: "pat-1",
					appointmentId: "appt-1",
					status: "in_progress",
					dueDate: "2026-12-20",
					toothFdi: "16",
					workType: "Коронка ZrO2",
				},
			],
		};
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const orgId = resolveActiveClinicQueryOrgId();
		queryClient.setQueryData(clinicQueryKeys.labExchange.slaAlerts(orgId, 24), {
			alerts: [makeAlert({ labOrderId: "ord-stale-2", appointmentId: "appt-2" })],
		});
		const prevHasDentalLab = useWorkspaceProfileStore.getState().hasDentalLab;
		useWorkspaceProfileStore.setState({ hasDentalLab: false });

		try {
			const html = renderToStaticMarkup(
				<QueryClientProvider client={queryClient}>
					<ScheduleMobileAgendaView
						dashboard={dashboard}
						dateKey={DATE_KEY}
						appointments={appointments}
						onDateChange={() => {}}
						patientName={(pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Без пациента"}
						formatTime={(iso) => toLocalMsk(iso).slice(11, 16)}
						toDateTimeLocalValue={toLocalMsk}
						appointmentLabels={APPOINTMENT_LABELS}
						timezone="Europe/Moscow"
					/>
				</QueryClientProvider>,
			);

			const queries = queryClient.getQueryCache().getAll();
			assert.equal(queries.length, 1, "Single disabled query slot, zero per-row entries");
			assert.equal(
				queries[0]?.options.enabled,
				false,
				"When hasDentalLab is disabled, SLA query must have enabled=false (0 network fetches)",
			);
			assert.equal(
				html.includes('data-testid="mobile-appointment-lab-badge-'),
				false,
				"When hasDentalLab is disabled, 0px lab badges should render even if stale labOrders or SLA alerts exist",
			);
		} finally {
			useWorkspaceProfileStore.setState({ hasDentalLab: prevHasDentalLab });
			queryClient.clear();
		}
	});
});
