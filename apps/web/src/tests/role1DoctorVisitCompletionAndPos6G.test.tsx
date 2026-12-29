import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard } from "@dental/shared";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import { useAppStore } from "../store/appStore.js";
import { useSettingsStore } from "../store/settingsStore.js";
import { useVisitStore } from "../store/visitStore.js";
import type { ToastEventDetail } from "../components/GlobalToast.js";
import {
	createSmartSequentialAppointment,
	findSmartNextStageSlot,
	SMART_CLINICAL_PROTOCOLS,
} from "../components/schedule/smartSequentialVisitsEngine.js";
import {
	executeTreatmentPlanItemCompletion,
	extractTreatmentPlansFromPayload,
	type VisitPostCompletionContext,
} from "../components/visit/completionModules/visitCompletionPipeline.js";
import { VisitSummaryModal } from "../components/visit/VisitSummaryModal.js";
import {
	buildNextStageAppointmentDraft,
	mapSummaryServicesToEstimateItems,
	syncAppendedServicesToVisitStore,
	useVisitSummaryModalState,
	type VisitSummaryModalState,
} from "../components/visit/summaryModal/useVisitSummaryModalState.js";
import type {
	ChairsideSummaryServiceItem,
	VisitSummaryCompletePayload,
	VisitSummaryModalProps,
} from "../components/visit/summaryModal/types.js";
import { useVisitCompletion, type UseVisitCompletionReturn } from "../components/visit/useVisitCompletion.js";
import {
	scheduleNextVisitFromFooterAction,
	VisitActionFooter,
} from "../components/visit/view/VisitActionFooter.js";
import type { VisitActionFooterProps } from "../components/visit/view/types.js";

const PATIENT_UUID = "01950000-0000-7000-8000-000000000101";
const VISIT_UUID = "01950000-0000-7000-8000-000000000202";
const PLAN_THERAPY_UUID = "01950000-0000-7000-8000-000000000301";
const PLAN_IMPLANT_UUID = "01950000-0000-7000-8000-000000000302";
const DOCTOR_1_UUID = "01950000-0000-7000-8000-000000000401";
const DOCTOR_2_UUID = "01950000-0000-7000-8000-000000000402";
const DOCTOR_3_UUID = "01950000-0000-7000-8000-000000000403";
const CHAIR_1_UUID = "01950000-0000-7000-8000-000000000501";
const CHAIR_2_UUID = "01950000-0000-7000-8000-000000000502";
const ORG_REAL_UUID = "01950000-0000-7000-8000-000000000601";

const originalFetch = globalThis.fetch;

function resetStores() {
	useVisitStore.getState().resetPatientVisitSession();
	useAppStore.setState({
		selectedWorkspaceRole: "owner",
		dashboard: null,
	});
	useSettingsStore.setState({
		clinicMode: null,
	});
}

afterEach(() => {
	globalThis.fetch = originalFetch;
	resetStores();
});

function buildStubAppLogic(partial: Record<string, unknown>): Partial<AppLogicContextType> {
	return partial;
}

function buildStubDashboard(partial: Record<string, unknown>): Dashboard {
	return Object.assign(
		{
			appointments: [],
			patients: [],
			clinicSettings: {
				profile: {
					organizationId: ORG_REAL_UUID,
					timezone: "Europe/Moscow",
				},
			},
		},
		partial,
	) as Dashboard;
}

function buildCompletionContext(overrides?: Partial<VisitPostCompletionContext>): VisitPostCompletionContext {
	return {
		effectiveVisitId: VISIT_UUID,
		effectivePatientId: PATIENT_UUID,
		effectivePatientName: "Петров Сергей Иванович",
		effectiveDoctorName: "Д-р Смирнова А.В.",
		effectiveDiary: {
			complaint: "Боль в зубе 36",
			anamnesis: "Соматически здоров.",
			statusLocalis: "Зуб 36: подготовка под имплантацию.",
			diagnosisIcd10: "K08.1",
			diagnosisTooth: "36",
			treatmentDescription: "Установка дентального имплантата Osstem 36",
		},
		effectiveCompletedPlan: [],
		result: {
			visitId: VISIT_UUID,
			invoiceId: "",
			receiptNumber: "СМЕТА-1",
			patientId: PATIENT_UUID,
			patientName: "Петров Сергей Иванович",
			doctorName: "Д-р Смирнова А.В.",
			totalGrossRub: 38000,
			totalDiscountRub: 0,
			totalNetRub: 38000,
			totalNetKop: 3_800_000,
			items: [
				{
					id: "srv-implant-36",
					code: "A16.07.054",
					name: "Установка дентального имплантата Osstem",
					priceRub: 38000,
					quantity: 1,
					discountRub: 0,
					totalRub: 38000,
					category: "surgery",
					toothNumber: 36,
				},
			],
			status: "ready_for_payment",
			statusBannerText: "Смета сформирована",
			sbpQrUrl: "",
			sbpQrPayload: "",
			form043uSaved: true,
			completedAtIso: new Date().toISOString(),
		},
		...overrides,
	};
}

describe("Package A — Role 1 Doctor: Plan Auto-Close, Local TZ Next Visit, Own Doctor/Chair, 8n POS & Zero-Ruble Invoices (6G)", () => {
	it("1. executeTreatmentPlanItemCompletion unwraps Response.json() + Fastify envelope and targets the relevant plan when 2 active plans exist", async () => {
		const calls: Array<{ url: string; method: string; body: unknown }> = [];

		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = init?.method ?? "GET";
			const parsedBody: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
			calls.push({ url, method, body: parsedBody });

			if (method === "GET" && url.includes(`/api/patients/${PATIENT_UUID}/treatment-plans`)) {
				return new Response(
					JSON.stringify({
						success: true,
						data: {
							plans: [
								{
									id: PLAN_THERAPY_UUID,
									title: "План 1: Терапевтическая санация",
									status: "Active",
									items: [
										{
											id: "item-caries-16",
											toothNumber: 16,
											priceId: "A16.07.002",
											name: "Лечение кариеса 16",
											isCompleted: false,
										},
										{
											id: "item-implant-36-already-done",
											toothNumber: 36,
											priceId: "A16.07.054",
											name: "Установка дентального имплантата Osstem",
											status: "completed",
											isCompleted: true,
										},
									],
								},
								{
									id: PLAN_IMPLANT_UUID,
									title: "План 2: Имплантация нижней челюсти",
									status: "Active",
									items: [
										{
											id: "item-implant-36",
											toothNumber: 36,
											priceId: "A16.07.054",
											name: "Установка дентального имплантата Osstem",
											isCompleted: false,
										},
									],
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}

			if (method === "POST" && url.includes("/complete-items")) {
				return new Response(JSON.stringify({ success: true, completedItemIds: ["item-implant-36"] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}

			return new Response(JSON.stringify({ success: true }), { status: 200 });
		}) as typeof globalThis.fetch;

		await executeTreatmentPlanItemCompletion(buildCompletionContext());

		const getCall = calls.find((c) => c.method === "GET" && c.url.includes("/treatment-plans"));
		assert.ok(getCall, "Must fetch patient treatment plans when targetPlanId is omitted");

		const postCall = calls.find((c) => c.method === "POST" && c.url.includes("/complete-items"));
		assert.ok(postCall, "Must POST complete-items after parsing Response.json() + Fastify envelope");
		assert.ok(
			postCall.url.includes(`/treatment-plans/${PLAN_IMPLANT_UUID}/complete-items`),
			`Must target Plan 2 (implant on tooth 36), NOT blindly pick Plan 1 (therapy on tooth 16); got ${postCall.url}`,
		);
		assert.equal(
			postCall.url.includes(PLAN_THERAPY_UUID),
			false,
			"Must NOT close items in unrelated first active plan",
		);

		assert.equal(extractTreatmentPlansFromPayload({ plans: [{ id: PLAN_THERAPY_UUID }] }).length, 1);
		assert.equal(extractTreatmentPlansFromPayload({ success: true, data: [{ id: PLAN_IMPLANT_UUID }] }).length, 1);
		assert.equal(extractTreatmentPlansFromPayload([{ id: PLAN_IMPLANT_UUID }]).length, 1);
	});

	it("2. findSmartNextStageSlot converts clinic wall clock to exact UTC in Moscow (+03), Yekaterinburg (+05), and Vladivostok (+10) on both preferred and nearest-window branches", () => {
		const protocol = SMART_CLINICAL_PROTOCOLS.endo_stage_2;
		const baseDate = "2026-08-01T07:00:00.000Z";

		const zones: ReadonlyArray<{
			readonly tz: string;
			readonly preferredStartUtc: string;
			readonly preferredEndUtc: string;
			readonly busyEndUtc: string;
			readonly shiftedStartUtc: string;
			readonly shiftedEndUtc: string;
		}> = [
			{
				tz: "Europe/Moscow",
				preferredStartUtc: "2026-08-11T07:00:00.000Z",
				preferredEndUtc: "2026-08-11T07:45:00.000Z",
				busyEndUtc: "2026-08-11T07:30:00.000Z",
				shiftedStartUtc: "2026-08-11T07:30:00.000Z",
				shiftedEndUtc: "2026-08-11T08:15:00.000Z",
			},
			{
				tz: "Asia/Yekaterinburg",
				preferredStartUtc: "2026-08-11T05:00:00.000Z",
				preferredEndUtc: "2026-08-11T05:45:00.000Z",
				busyEndUtc: "2026-08-11T05:30:00.000Z",
				shiftedStartUtc: "2026-08-11T05:30:00.000Z",
				shiftedEndUtc: "2026-08-11T06:15:00.000Z",
			},
			{
				tz: "Asia/Vladivostok",
				preferredStartUtc: "2026-08-11T00:00:00.000Z",
				preferredEndUtc: "2026-08-11T00:45:00.000Z",
				busyEndUtc: "2026-08-11T00:30:00.000Z",
				shiftedStartUtc: "2026-08-11T00:30:00.000Z",
				shiftedEndUtc: "2026-08-11T01:15:00.000Z",
			},
		];

		for (const z of zones) {
			const preferred = findSmartNextStageSlot({
				baseDate,
				preferredTime: "10:00",
				protocol,
				timezone: z.tz,
				chairId: CHAIR_1_UUID,
				doctorUserId: DOCTOR_1_UUID,
			});
			assert.equal(preferred.targetDate, "2026-08-11", `${z.tz}: targetDate`);
			assert.equal(preferred.startTime, "10:00", `${z.tz}: preferred startTime`);
			assert.equal(preferred.startsAtIso, z.preferredStartUtc, `${z.tz}: preferred startsAtIso must reflect TZ offset`);
			assert.equal(preferred.endsAtIso, z.preferredEndUtc, `${z.tz}: preferred endsAtIso`);

			const busyAppt: Appointment = {
				id: `busy-${z.tz}`,
				organizationId: ORG_REAL_UUID,
				chairId: CHAIR_1_UUID,
				doctorUserId: DOCTOR_1_UUID,
				patientId: "other-patient",
				startsAt: z.preferredStartUtc,
				endsAt: z.busyEndUtc,
				status: "confirmed",
				reason: "Занятый слот",
				comment: null,
			};

			const shifted = findSmartNextStageSlot({
				baseDate,
				preferredTime: "10:00",
				protocol,
				existingAppointments: [busyAppt],
				timezone: z.tz,
				chairId: CHAIR_1_UUID,
				doctorUserId: DOCTOR_1_UUID,
			});
			assert.equal(shifted.isAlternativeTime, true, `${z.tz}: must mark alternative time when preferred is busy`);
			assert.equal(shifted.startTime, "10:30", `${z.tz}: shifted startTime`);
			assert.equal(shifted.endTime, "11:15", `${z.tz}: shifted endTime`);
			assert.equal(shifted.startsAtIso, z.shiftedStartUtc, `${z.tz}: nearest-window startsAtIso must preserve TZ offset`);
			assert.equal(shifted.endsAtIso, z.shiftedEndUtc, `${z.tz}: nearest-window endsAtIso`);
		}

		// Midnight-crossing boundaries: Vladivostok (+10) 09:00 -> previous UTC day 23:00Z; Honolulu (-10) 21:00 -> next UTC day 07:00Z
		const vvoMorning = findSmartNextStageSlot({
			baseDate: "2026-08-01T00:00:00.000Z",
			preferredTime: "09:00",
			protocol,
			timezone: "Asia/Vladivostok",
			chairId: CHAIR_1_UUID,
			doctorUserId: DOCTOR_1_UUID,
		});
		assert.equal(vvoMorning.targetDate, "2026-08-11");
		assert.equal(vvoMorning.startsAtIso, "2026-08-10T23:00:00.000Z", "Vladivostok 09:00 crosses UTC midnight cleanly to previous day 23:00Z");

		const hnlEvening = findSmartNextStageSlot({
			baseDate: "2026-08-01T20:00:00.000Z",
			preferredTime: "20:30",
			protocol,
			timezone: "Pacific/Honolulu",
			chairId: CHAIR_1_UUID,
			doctorUserId: DOCTOR_1_UUID,
		});
		assert.equal(hnlEvening.targetDate, "2026-08-11");
		assert.equal(hnlEvening.startTime, "20:30");
		assert.equal(hnlEvening.startsAtIso, "2026-08-12T06:30:00.000Z", "Honolulu 20:30 crosses UTC midnight cleanly to next day 06:30Z");

		// Honolulu 21:00 + 45m exceeds 21:30 workdayEnd -> nearest window clamps to 20:45 (06:45Z next UTC day)
		const hnlClamped = findSmartNextStageSlot({
			baseDate: "2026-08-01T20:00:00.000Z",
			preferredTime: "21:00",
			protocol,
			timezone: "Pacific/Honolulu",
			chairId: CHAIR_1_UUID,
			doctorUserId: DOCTOR_1_UUID,
		});
		assert.equal(hnlClamped.targetDate, "2026-08-11");
		assert.equal(hnlClamped.startTime, "20:45");
		assert.equal(hnlClamped.startsAtIso, "2026-08-12T06:45:00.000Z", "Honolulu clamped nearest window 20:45 crosses UTC midnight cleanly to 06:45Z");
	});

	it("2b. VisitActionFooter renders repeat controls and scheduleNextVisitFromFooterAction passes timezone, existingAppointments, updates store, emits refresh, and shows local time toast", async () => {
		const toasts: ToastEventDetail[] = [];
		const refreshEvents: Array<{ reason?: string; appointmentId?: string }> = [];
		const offToast = onClinicEvent("toast:show", (detail) => toasts.push(detail));
		const offRefresh = onClinicEvent("schedule:refresh", (detail) => refreshEvents.push(detail));
		let capturedStartsAt = "";
		let capturedEndsAt = "";

		const busyAppt: Appointment = {
			id: "busy-ekb-1",
			organizationId: ORG_REAL_UUID,
			patientId: "pat-other",
			doctorUserId: DOCTOR_2_UUID,
			chairId: CHAIR_2_UUID,
			startsAt: "2026-08-08T05:00:00.000Z",
			endsAt: "2026-08-08T05:30:00.000Z",
			status: "confirmed",
			reason: "Занято",
			comment: null,
		};

		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
			capturedStartsAt = String(body.startsAt ?? "");
			capturedEndsAt = String(body.endsAt ?? "");
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						appointment: {
							id: "created-next-stage-001",
							organizationId: ORG_REAL_UUID,
							patientId: PATIENT_UUID,
							doctorUserId: DOCTOR_2_UUID,
							chairId: CHAIR_2_UUID,
							status: "planned",
							startsAt: capturedStartsAt,
							endsAt: capturedEndsAt,
							reason: String(body.reason ?? ""),
							comment: String(body.comment ?? ""),
						},
					},
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof globalThis.fetch;

		const initialDashboard = buildStubDashboard({
			appointments: [busyAppt],
			clinicSettings: {
				profile: {
					organizationId: ORG_REAL_UUID,
					timezone: "Asia/Yekaterinburg",
				},
			},
		});
		useAppStore.setState({ dashboard: initialDashboard });

		const activeAppointment = {
			id: "parent-appt-ekb",
			patientId: PATIENT_UUID,
			doctorUserId: DOCTOR_2_UUID,
			chairId: CHAIR_2_UUID,
			startsAt: "2026-08-01T05:00:00.000Z",
			status: "in_treatment",
			reason: "Контроль",
		};
		const footerViewProps = { dashboard: initialDashboard } as VisitActionFooterProps["props"];
		const footerAppLogic = buildStubAppLogic({
			dashboard: initialDashboard,
			selectedWorkspaceRole: "doctor",
		});

		try {
			const footerHtml = renderToStaticMarkup(
				createElement(AppLogicProvider, {
					value: footerAppLogic,
					children: createElement(VisitActionFooter, {
						loadedTreatmentPlan: null,
						activeAppointment,
						activePatient: { id: PATIENT_UUID, fullName: "Тестов А.Б." },
						visitSubViewTab: "emk",
						safeVisitPrimaryAction: { label: "Сохранить", detail: "ОК", onClick: () => {} },
						isTreatmentPlanExpiredSoft: false,
						treatmentPlanAgeDays: 0,
						props: footerViewProps,
						transcript: "",
						setIsPriceValidatorModalOpen: () => {},
						setIsStagePaymentModalOpen: () => {},
					}),
				}),
			);
			assert.ok(footerHtml.includes("visit-repeat-btn-7d"), "VisitActionFooter must render 7-day repeat button");
			assert.ok(
				footerHtml.includes("visit-smart-next-stage-primary-btn"),
				"VisitActionFooter must render recommended protocol next-stage button",
			);

			const bookingRes = await scheduleNextVisitFromFooterAction({
				activeAppointment,
				dashboard: initialDashboard,
				protocolKey: "interval_7d",
				customIntervalDays: 7,
			});
			assert.equal(bookingRes.success, true, "scheduleNextVisitFromFooterAction must succeed");
			assert.equal(
				capturedStartsAt,
				"2026-08-08T05:30:00.000Z",
				"Must avoid existingAppointments collision and convert EKB 10:30 to 05:30Z",
			);
			assert.equal(
				capturedEndsAt,
				"2026-08-08T06:00:00.000Z",
				"interval_7d duration is 30 min -> 11:00 EKB = 06:00Z",
			);

			const updatedAppointments = useAppStore.getState().dashboard?.appointments ?? [];
			assert.ok(
				updatedAppointments.some((a) => a.id === "created-next-stage-001"),
				"VisitActionFooter onSuccess must update dashboard.appointments immediately",
			);
			assert.ok(
				refreshEvents.some((e) => e.appointmentId === "created-next-stage-001"),
				"VisitActionFooter onSuccess must emit schedule:refresh event",
			);

			const directRes = await createSmartSequentialAppointment({
				parentAppointment: {
					id: "parent-2",
					patientId: PATIENT_UUID,
					doctorUserId: DOCTOR_2_UUID,
					chairId: CHAIR_2_UUID,
					startsAt: "2026-08-01T05:00:00.000Z",
				},
				protocolKey: "interval_7d",
				existingAppointments: [busyAppt],
				timezone: "Asia/Yekaterinburg",
			});
			assert.equal(directRes.success, true);
			assert.ok(
				toasts.some((t) => t.text.includes("10:30") && (t.text.includes("8 авг") || t.text.includes("08.08"))),
				`Toast must display local clinic date & time (8 авг / 10:30), got: ${toasts.map((t) => t.text).join(" | ")}`,
			);
		} finally {
			offToast();
			offRefresh();
		}
	});

	it("3. buildNextStageAppointmentDraft & useVisitSummaryModalState pick active visit doctor/chair (never first staff or 'org-1') and preserve appendedServices into onCompleteVisit and visitStore", async () => {
		const appLogicMock = buildStubAppLogic({
			selectedWorkspaceRole: "doctor",
			activeVisitId: VISIT_UUID,
			activeAppointment: {
				id: "appt-own-1",
				doctorUserId: DOCTOR_3_UUID,
				chairId: CHAIR_2_UUID,
			},
			activeDoctor: {
				id: DOCTOR_3_UUID,
				fullName: "Д-р Третий В.В.",
				specialties: ["Терапевт"],
			},
			dashboard: {
				activeVisit: {
					id: VISIT_UUID,
					organizationId: ORG_REAL_UUID,
					doctorId: DOCTOR_3_UUID,
					chairId: CHAIR_2_UUID,
					completedServices: [],
				},
				clinicSettings: {
					profile: {
						organizationId: ORG_REAL_UUID,
						mode: "small_clinic",
						timezone: "Europe/Moscow",
					},
					staff: [
						{ id: DOCTOR_1_UUID, active: true, role: "owner", fullName: "Д-р Первый" },
						{ id: DOCTOR_2_UUID, active: true, role: "doctor", fullName: "Д-р Второй" },
						{ id: DOCTOR_3_UUID, active: true, role: "doctor", fullName: "Д-р Третий" },
					],
					chairs: [
						{ id: CHAIR_1_UUID, active: true, name: "Кресло 1" },
						{ id: CHAIR_2_UUID, active: true, name: "Кресло 2" },
					],
					priceList: [
						{
							id: "srv-anes",
							code: "B01.003.004",
							title: "Анестезия инфильтрационная",
							category: "anesthesia",
							basePriceRub: 800,
							active: true,
						},
					],
				},
			},
		});

		const draft = buildNextStageAppointmentDraft({
			patientId: PATIENT_UUID,
			diagnosisIcd10: "K02.1",
			appLogic: appLogicMock,
		});
		assert.equal(draft.doctorUserId, DOCTOR_3_UUID, "Must pick current visit doctor, NOT first staff doctor");
		assert.equal(draft.chairId, CHAIR_2_UUID, "Must pick current visit chair, NOT first chair");
		assert.equal(draft.organizationId, ORG_REAL_UUID, "Must use real organizationId");
		assert.notEqual(draft.organizationId, "org-1", "Must never emit phantom 'org-1'");

		const appLogicWithoutOrg = buildStubAppLogic({
			selectedWorkspaceRole: "doctor",
			activeVisitId: VISIT_UUID,
			activeAppointment: {
				id: "appt-own-1",
				doctorUserId: DOCTOR_3_UUID,
				chairId: CHAIR_2_UUID,
			},
			dashboard: {
				activeVisit: { id: VISIT_UUID, doctorId: DOCTOR_3_UUID, chairId: CHAIR_2_UUID },
				clinicSettings: {
					profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
					staff: [
						{ id: DOCTOR_1_UUID, active: true, role: "owner", fullName: "Д-р Первый" },
						{ id: DOCTOR_3_UUID, active: true, role: "doctor", fullName: "Д-р Третий" },
					],
					chairs: [
						{ id: CHAIR_1_UUID, active: true, name: "Кресло 1" },
						{ id: CHAIR_2_UUID, active: true, name: "Кресло 2" },
					],
				},
			},
		});
		const draftNoOrg = buildNextStageAppointmentDraft({
			patientId: PATIENT_UUID,
			diagnosisIcd10: "K02.1",
			appLogic: appLogicWithoutOrg,
		});
		assert.equal(draftNoOrg.organizationId, "", "Empty orgId must stay '', never 'org-1'");
		assert.equal(draftNoOrg.doctorUserId, DOCTOR_3_UUID);
		assert.equal(draftNoOrg.chairId, CHAIR_2_UUID);

		const initialService: ChairsideSummaryServiceItem = {
			id: "srv-filling-16",
			code: "A16.07.002",
			name: "Пломба светового отверждения",
			priceRub: 4500,
			quantity: 1,
			totalRub: 4500,
			toothNumber: 16,
		};
		const appendedAnesthesia: ChairsideSummaryServiceItem = {
			id: "srv-anes-1",
			serviceId: "srv-anes-1",
			code: "B01.003.004",
			name: "Анестезия инфильтрационная",
			category: "anesthesia",
			priceRub: 800,
			quantity: 1,
			totalRub: 800,
		};

		syncAppendedServicesToVisitStore([appendedAnesthesia]);
		const syncedInStore = useVisitStore.getState().completedServices;
		assert.equal(syncedInStore.length, 1, "syncAppendedServicesToVisitStore must persist added service to visitStore");
		assert.equal(syncedInStore[0]?.serviceId, "srv-anes-1");
		assert.equal(syncedInStore[0]?.priceRub, 800);

		const mappedItems = mapSummaryServicesToEstimateItems([initialService, appendedAnesthesia]);
		assert.equal(mappedItems.length, 2);
		assert.equal(mappedItems[0]?.toothNumber, 16);
		assert.equal(mappedItems[1]?.category, "anesthesia");
		assert.equal(mappedItems[1]?.totalRub, 800);

		const codelessService: ChairsideSummaryServiceItem = {
			id: "srv-codeless-1",
			serviceId: "srv-codeless-1",
			name: "Индивидуальная консультация",
			priceRub: 1200,
			quantity: 1,
		};
		const whitespaceCodeService: ChairsideSummaryServiceItem = {
			id: "srv-whitespace-code-1",
			serviceId: "srv-whitespace-code-1",
			code: "   ",
			code804n: "  ",
			name: "Снятие швов",
			priceRub: 500,
			quantity: 1,
		};
		const mappedCodeless = mapSummaryServicesToEstimateItems([codelessService, whitespaceCodeService]);
		assert.equal(mappedCodeless[0]?.code, undefined, "Missing code must stay undefined, never phantom A16.07.002");
		assert.equal(mappedCodeless[1]?.code, undefined, "Whitespace-only code must stay undefined, never phantom A16.07.002");
		assert.equal(JSON.stringify(mappedCodeless).includes("A16.07.002"), false);

		useVisitStore.getState().resetPatientVisitSession();
		syncAppendedServicesToVisitStore([codelessService, whitespaceCodeService, appendedAnesthesia]);
		const syncedCodeless = useVisitStore.getState().completedServices;
		assert.equal(syncedCodeless.length, 3);
		assert.equal(syncedCodeless[0]?.code, undefined, "syncAppendedServicesToVisitStore must not emit phantom A16.07.002");
		assert.equal(syncedCodeless[0]?.serviceCode, undefined, "syncAppendedServicesToVisitStore must not emit phantom serviceCode A16.07.002");
		assert.equal(syncedCodeless[1]?.code, undefined);
		assert.equal(syncedCodeless[1]?.serviceCode, undefined);
		assert.equal(syncedCodeless[2]?.code, "B01.003.004");
		assert.equal(syncedCodeless[2]?.serviceCode, "B01.003.004");
		useVisitStore.getState().resetPatientVisitSession();

		let capturedState: VisitSummaryModalState | null = null;
		let capturedCompletePayload: VisitSummaryCompletePayload | undefined;
		let closeCalled = false;

		const modalProps: VisitSummaryModalProps = {
			isOpen: true,
			onClose: () => {
				closeCalled = true;
			},
			patient: { id: PATIENT_UUID, fullName: "Сидоров Павел Олегович" },
			diary: {
				anamnesis: "Здоров",
				statusLocalis: "Кариес зуба 16",
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "16",
				treatmentDescription: "Инфильтрационная анестезия Ультракаин 1.7 мл. Изоляция коффердам. Пломба 16.",
				complications: "",
				comorbidities: "",
			},
			services: [initialService, appendedAnesthesia],
			onCompleteVisit: async (payload) => {
				capturedCompletePayload = payload;
			},
		};

		function StateHarness() {
			capturedState = useVisitSummaryModalState(modalProps, appLogicMock);
			return null;
		}
		renderToStaticMarkup(createElement(StateHarness));

		assert.ok(capturedState !== null, "useVisitSummaryModalState must return initialized state");
		assert.equal(capturedState.canUseChairsidePos, false, "Non-solo doctor must have canUseChairsidePos=false");
		assert.equal(capturedState.effectiveTotalDueRub, 5300, "Total due must include both base and appended services");

		await capturedState.handleCompleteVisitAction();
		assert.equal(closeCalled, true, "Modal must close after completion");
		assert.ok(capturedCompletePayload, "onCompleteVisit must receive structured payload");
		assert.equal(capturedCompletePayload.services.length, 2, "Payload must carry all effective services");
		assert.equal(capturedCompletePayload.additionalServices.length, 2, "Payload must carry mapped estimate items");
		assert.equal(capturedCompletePayload.totalDueRub, 5300);
	});

	it("4. VisitSummaryModal enforces 8n POS isolation for non-solo doctor and honest dynamic Primary CTA labels", () => {
		const baseProps: VisitSummaryModalProps = {
			isOpen: true,
			onClose: () => {},
			patient: { id: PATIENT_UUID, fullName: "Кузнецова Ольга Петровна", depositRub: 2000 },
			diary: {
				anamnesis: "Здорова",
				statusLocalis: "Зуб 24",
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "24",
				treatmentDescription: "Лечение кариеса 24",
				complications: "",
				comorbidities: "",
			},
			doctorName: "Д-р Смирнова А.В.",
			defaultDocsDropupOpen: true,
		};

		const nonSoloContext = buildStubAppLogic({
			selectedWorkspaceRole: "doctor",
			activeVisitId: VISIT_UUID,
			dashboard: {
				activeVisit: { id: VISIT_UUID },
				clinicSettings: { profile: { mode: "small_clinic", timezone: "Europe/Moscow" } },
			},
		});

		const soloContext = buildStubAppLogic({
			selectedWorkspaceRole: "doctor",
			activeVisitId: VISIT_UUID,
			dashboard: {
				activeVisit: { id: VISIT_UUID },
				clinicSettings: { profile: { mode: "solo_doctor", timezone: "Europe/Moscow" } },
			},
		});

		const nonSoloPaidHtml = renderToStaticMarkup(
			createElement(AppLogicProvider, {
				value: nonSoloContext,
				children: createElement(VisitSummaryModal, {
					...baseProps,
					totalDueRub: 4500,
					isPaid: false,
				}),
			}),
		);
		assert.equal(nonSoloPaidHtml.includes("summary-quick-pay-btn"), false, "Non-solo doctor must NOT see summary-quick-pay-btn in dropup");
		assert.equal(nonSoloPaidHtml.includes("chairside-pay-sbp-qr-btn"), false, "Non-solo doctor must NOT see SBP QR POS button");
		assert.equal(nonSoloPaidHtml.includes("chairside-pay-card-btn"), false, "Non-solo doctor must NOT see Card POS button");
		assert.equal(nonSoloPaidHtml.includes("chairside-pay-cash-btn"), false, "Non-solo doctor must NOT see Cash POS button");
		assert.equal(nonSoloPaidHtml.includes("chairside-pay-deposit-btn"), false, "Non-solo doctor must NOT see Deposit POS button");
		assert.equal(nonSoloPaidHtml.includes("chairside-pay-split-btn"), false, "Non-solo doctor must NOT see Split POS button");
		assert.ok(nonSoloPaidHtml.includes("Смета оказанных услуг"), "Non-solo doctor sees estimate summary title instead of chairside POS");
		assert.ok(nonSoloPaidHtml.replace(/[\u00a0\u202f\s]+/g, " ").includes("4 500 ₽"), "Non-solo doctor still sees rendered total");
		assert.ok(nonSoloPaidHtml.includes("Завершить и отправить на кассу"), "Primary CTA for non-solo doctor with >0 sum must be 'Завершить и отправить на кассу'");
		assert.equal(nonSoloPaidHtml.includes("Завершить приём и чек"), false, "Non-solo doctor must NOT see 'Завершить приём и чек'");

		const nonSoloFreeHtml = renderToStaticMarkup(
			createElement(AppLogicProvider, {
				value: nonSoloContext,
				children: createElement(VisitSummaryModal, {
					...baseProps,
					totalDueRub: 0,
					isPaid: false,
				}),
			}),
		);
		assert.ok(nonSoloFreeHtml.includes("Завершить приём"), "Free visit CTA must be 'Завершить приём'");
		assert.equal(nonSoloFreeHtml.includes("Завершить и отправить на кассу"), false, "Free visit must NOT say 'отправить на кассу'");
		assert.equal(nonSoloFreeHtml.includes("Завершить приём и чек"), false, "Free visit must NOT say 'и чек'");

		const soloPaidHtml = renderToStaticMarkup(
			createElement(AppLogicProvider, {
				value: soloContext,
				children: createElement(VisitSummaryModal, {
					...baseProps,
					totalDueRub: 4500,
					isPaid: false,
				}),
			}),
		);
		assert.ok(soloPaidHtml.includes("summary-quick-pay-btn"), "Solo doctor sees quick pay in dropup");
		assert.ok(soloPaidHtml.includes("chairside-pay-sbp-qr-btn"), "Solo doctor sees SBP QR button");
		assert.ok(soloPaidHtml.includes("chairside-pay-card-btn"), "Solo doctor sees Bank Card button");
		assert.ok(soloPaidHtml.includes("Завершить приём и чек"), "Solo doctor with payable visit sees 'Завершить приём и чек'");

		const soloFreeHtml = renderToStaticMarkup(
			createElement(AppLogicProvider, {
				value: soloContext,
				children: createElement(VisitSummaryModal, {
					...baseProps,
					totalDueRub: 0,
					isPaid: false,
				}),
			}),
		);
		assert.equal(soloFreeHtml.includes("summary-quick-pay-btn"), false, "Free visit hides quick pay in dropup even for solo doctor");
		assert.equal(soloFreeHtml.includes("chairside-pay-sbp-qr-btn"), false, "Free visit hides payment buttons even for solo doctor");
		assert.ok(soloFreeHtml.includes("Завершить приём"), "Free visit CTA must be 'Завершить приём'");
		assert.equal(soloFreeHtml.includes("Завершить приём и чек"), false, "Free visit CTA must NOT say 'и чек'");
	});

	it("5. useVisitCompletion skips POST /api/invoices for 0 ₽ visits, posts for paid visits (4500 ₽), and guards against double-click duplicates", async () => {
		const invoiceCalls: Array<{ body: Record<string, unknown>; idempotencyKey: string | null }> = [];
		let resolveSlowInvoice: (() => void) | null = null;
		let delayNextInvoice = false;

		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url === "/api/invoices" && init?.method === "POST") {
				const headers = new Headers(init.headers);
				const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
				invoiceCalls.push({ body, idempotencyKey: headers.get("Idempotency-Key") });
				if (delayNextInvoice) {
					delayNextInvoice = false;
					await new Promise<void>((resolve) => {
						resolveSlowInvoice = resolve;
					});
				}
				return new Response(
					JSON.stringify({
						success: true,
						invoice: {
							id: "01950000-0000-7000-8000-000000000999",
							invoiceNumber: "СЧ-2026-000999",
							totalAmountRub: Number(body.totalAmountRub ?? 0),
							status: "issued",
						},
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ success: true, data: { plans: [] } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof globalThis.fetch;

		let hookApi: UseVisitCompletionReturn | null = null;
		function CompletionHarness() {
			hookApi = useVisitCompletion({
				visitId: VISIT_UUID,
				patientId: PATIENT_UUID,
				patientName: "Смирнов Алексей",
				doctorName: "Д-р Смирнова А.В.",
			});
			return null;
		}
		renderToStaticMarkup(createElement(CompletionHarness));
		assert.ok(hookApi !== null, "useVisitCompletion hook must initialize");

		const resFree = await hookApi.completeVisit({
			diary: { treatmentDescription: "Контрольный осмотр и снятие швов" },
			additionalServices: [
				{
					id: "srv-warranty-0",
					code: "B01.065.002",
					name: "Контрольный осмотр / снятие швов (0 ₽)",
					priceRub: 0,
					quantity: 1,
					totalRub: 0,
					category: "surgery",
				},
			],
		});
		assert.equal(resFree.totalNetRub, 0);
		assert.equal(resFree.invoiceId, "");
		assert.equal(invoiceCalls.length, 0, "Free 0 ₽ visit must NOT call POST /api/invoices");

		const res100Discount = await hookApi.completeVisit({
			diary: { treatmentDescription: "Гарантийная коррекция пломбы" },
			additionalServices: [
				{
					id: "srv-fill-disc",
					code: "A16.07.002",
					name: "Коррекция пломбы по гарантии",
					priceRub: 4500,
					quantity: 1,
					totalRub: 4500,
					category: "therapy",
				},
			],
			discountPercent: 100,
		});
		assert.equal(res100Discount.totalNetRub, 0);
		assert.equal(invoiceCalls.length, 0, "100%-discounted 0 ₽ visit must NOT create issued invoice");

		delayNextInvoice = true;
		const paidInput = {
			diary: { treatmentDescription: "Лечение кариеса 16" },
			additionalServices: [
				{
					id: "srv-caries-4500",
					code: "A16.07.002",
					name: "Лечение кариеса дентина",
					priceRub: 4500,
					quantity: 1,
					totalRub: 4500,
					category: "therapy" as const,
					toothNumber: 16,
				},
			],
		};

		const p1 = hookApi.completeVisit(paidInput);
		const p2 = hookApi.completeVisit(paidInput);
		await new Promise((r) => setTimeout(r, 15));
		resolveSlowInvoice?.();
		const [r1, r2] = await Promise.all([p1, p2]);
		assert.equal(r1.totalNetRub, 4500);
		assert.equal(r1.invoiceId, "01950000-0000-7000-8000-000000000999");
		assert.equal(r2.invoiceId, r1.invoiceId);

		assert.equal(invoiceCalls.length, 1, "Double-click on paid visit must produce exactly ONE POST /api/invoices");
		assert.equal(invoiceCalls[0]?.body.totalAmountRub, 4500);
		assert.equal(invoiceCalls[0]?.body.totalAmountKopecks, 450000);
		assert.equal(invoiceCalls[0]?.body.status, "issued");
		assert.match(
			invoiceCalls[0]?.idempotencyKey ?? "",
			/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
			"Invoice creation must send RFC 9562 UUIDv7 Idempotency-Key",
		);
	});
});
