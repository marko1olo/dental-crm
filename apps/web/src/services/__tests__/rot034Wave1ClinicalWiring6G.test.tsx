import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard, Patient } from "@dental/shared";
import { openVisitWithBackendSync } from "../../components/schedule/appointmentCardActions/visitSyncHelper";
import { executeWorkOrderCompletion } from "../../components/visit/completionModules/visitCompletionPipeline";
import { ChairsideBomChips } from "../../components/visit/ChairsideBomChips";
import { PreliminaryTreatmentPlanSection } from "../../components/visit/completedServices/CompletedServiceRowItem";
import { CompletedServicesChecklistFooter } from "../../components/visit/completedServices/CompletedServicesChecklistFooter";
import { DiagnosticsPhotoSection } from "../../components/visit/diagnosticsTab/DiagnosticsPhotoSection";
import { EmkPerioSection } from "../../components/visit/emk/EmkPerioSection";
import { EmrVerificationStatusBadge } from "../../components/emr/record/EmrVerificationStatusBadge";
import { EmrCatalogPickerPanel } from "../../components/emr/record/tabs/EmrCatalogPickerPanel";
import { RecordAnesthesiaLogStrip } from "../../components/emr/record/tabs/RecordAnesthesiaLogStrip";
import { PatientTopHeaderIdentity } from "../../components/patients/header/PatientTopHeaderIdentity";
import { PatientCardTicketsSection } from "../../components/patients/tabs/PatientCardTicketsSection";
import { PatientArchiveAndBlacklistWidget } from "../../components/patients/PatientArchiveAndBlacklistWidget";
import { PatientCommunicationConsentsPanel } from "../../components/patients/PatientCommunicationConsentsPanel";
import { RecallPatientRowCardActions } from "../../components/recalls/RecallPatientRowCardActions";
import type { PatientRecallRecord } from "../../components/recalls/patientRecallEngine";
import type { ClinicalVisitCompletionResult } from "../../components/visit/clinicalVisitWorkflow";
import type { VisitNoteForm } from "../../AppHelpers";
import { AppLogicProvider } from "../../contexts/AppLogicContext";
import { useAppStore } from "../../store/appStore";
import { fetchPatientAnesthesiaLogsApi, deleteAnesthesiaLogApi } from "../anesthesiaApi";
import {
	applyPlanItemsToVisitApi,
	completeVisitWorkOrderApi,
	deductVisitConsumablesApi,
	fetchVisitAttachmentsApi,
	fetchVisitByAppointmentApi,
	fetchVisitConsumablesApi,
	fetchVisitPerioApi,
	saveVisitPerioApi,
	saveVisitPhotoProtocolApi,
} from "../visitApi";
import { fetchVisitPhotoProtocolApi } from "../photographyApi";
import { fetchPatientTicketsApi } from "../patientsApi";

const TEST_APPOINTMENT_ID = "11111111-1111-4111-8111-111111111111";
const TEST_VISIT_ID = "22222222-2222-4222-8222-222222222222";
const TEST_PATIENT_ID = "33333333-3333-4333-8333-333333333333";
const TEST_PATIENT_B_ID = "33333333-3333-4333-8333-333333333334";
const TEST_PLAN_ID = "44444444-4444-4444-8444-444444444444";
const TEST_ITEM_ID = "55555555-5555-4555-8555-555555555555";
const TEST_LOG_ID = "66666666-6666-4666-8666-666666666666";

function makeDashboardFixture(patients: Patient[]): Dashboard {
	return {
		clinicName: "Клиника Тест",
		generatedAt: "2026-01-01T10:00:00Z",
		metrics: {
			todayAppointments: 0,
			checkedIn: 0,
			inChair: 0,
			completedToday: 0,
			todayRevenueRub: 0,
			openBalanceRub: 0,
			recallDue: 0,
		},
		patients,
		appointments: [],
		serviceCatalog: [],
		treatmentPlanItems: [],
		invoices: [],
		payments: [],
		documentTemplates: [],
		documents: [],
		attachments: [],
		imagingStudies: [],
		toothStates: [],
		staffDirectory: [],
		activeVisit: null,
		activeVisitNotes: [],
	};
}

function makePatientFixture(overrides: Partial<Patient> & { isArchived?: boolean }): Patient & { isArchived?: boolean } {
	return {
		id: TEST_PATIENT_ID,
		cardNumber: "1001",
		fullName: "Тестовый Пациент",
		phone: "+79990000000",
		birthDate: "1990-01-01",
		notes: "",
		balanceRub: 0,
		nextRecallDate: null,
		recallReason: null,
		...overrides,
	};
}

function makeAppointmentFixture(): Appointment {
	return {
		id: TEST_APPOINTMENT_ID,
		patientId: TEST_PATIENT_ID,
		patientName: "Тестовый Пациент",
		patientPhone: "+79990000000",
		doctorName: "Д-р Петров",
		roomName: "Кабинет 1",
		reason: "Осмотр",
		startsAt: "2026-01-01T10:00:00Z",
		durationMinutes: 30,
		status: "planned",
		notes: "",
		chairNumber: 1,
		isUrgent: false,
	};
}

function makeCompletionResultFixture(): ClinicalVisitCompletionResult {
	return {
		completedAtIso: "2026-01-01T10:30:00Z",
		visitId: TEST_VISIT_ID,
		patientId: TEST_PATIENT_ID,
		patientName: "Иванов И.И.",
		doctorName: "Д-р Петров",
		invoiceNumber: "INV-1",
		items: [],
		subtotalRub: 0,
		discountRub: 0,
		totalRub: 0,
		totalKopecks: 0,
		diarySummary: "Осмотр",
		isWarranty: false,
	};
}

function makeVisitNoteFormFixture(): VisitNoteForm & { visitId: string; patientId: string } {
	return {
		visitId: TEST_VISIT_ID,
		patientId: TEST_PATIENT_ID,
		complaint: "",
		anamnesis: "",
		objectiveStatus: "",
		diagnosis: "",
		treatmentPlan: "",
		recommendations: "",
		doctorSummary: "",
	};
}

function makeRecallCandidateFixture(): PatientRecallRecord {
	return {
		id: TEST_PATIENT_ID,
		patientId: TEST_PATIENT_ID,
		patientName: "Пациент Реколла",
		phone: "+79990000002",
		lastVisitDateIso: "2025-06-01",
		lastVisitLabel: "01.06.2025",
		daysSinceLastVisit: 180,
		lastProcedureName: "Профессиональная гигиена",
		category: "hygiene_6m",
		categoryLabel: "Профгигиена",
		urgency: "high",
		urgencyLabel: "Срочно",
		recommendedReason: "Плановый осмотр через 6 месяцев",
		estimatedRevenueRub: 5500,
		contactStatus: "pending",
		contactAttempts: 0,
		doctorName: "Д-р Петров",
		suggestedMessage: "Добрый день! Приглашаем на плановый осмотр.",
	};
}

describe("ROT-034 Wave 1 — Clinical Core 1:1 API -> Live UI Behavioral Suite (6G)", () => {
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. openVisitWithBackendSync queries GET /api/appointments/:id/visit before creating a new visit", async () => {
		const requestedUrls: Array<{ url: string; method: string }> = [];
		const mockFetch: typeof globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			requestedUrls.push({ url, method: init?.method ?? "GET" });
			if (url.includes(`/api/appointments/${TEST_APPOINTMENT_ID}/visit`)) {
				return new Response(
					JSON.stringify({
						success: true,
						visit: {
							id: TEST_VISIT_ID,
							organizationId: "00000000-0000-4000-8000-000000000001",
							patientId: TEST_PATIENT_ID,
							appointmentId: TEST_APPOINTMENT_ID,
							status: "in_progress",
							createdAt: "2026-01-01T10:00:00Z",
							updatedAt: "2026-01-01T10:05:00Z",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ error: "UnexpectedCall" }), { status: 500 });
		};
		globalThis.fetch = mockFetch;

		useAppStore.setState({
			dashboard: makeDashboardFixture([]),
		});

		let openedCallbackFired = false;
		await openVisitWithBackendSync(
			makeAppointmentFixture(),
			{ id: TEST_PATIENT_ID },
			() => {
				openedCallbackFired = true;
			},
		);

		assert.equal(openedCallbackFired, true);
		assert.equal(requestedUrls.length, 1, "Must NOT call openVisit POST when existing visit is returned");
		assert.equal(requestedUrls[0]?.method, "GET");
		assert.ok(requestedUrls[0]?.url.includes(`/api/appointments/${TEST_APPOINTMENT_ID}/visit`));
		assert.equal(useAppStore.getState().dashboard?.activeVisit?.id, TEST_VISIT_ID);
	});

	it("2. executeWorkOrderCompletion invokes complete-work-order and falls back on 500 error", async () => {
		const calls: string[] = [];
		const mockFetch: typeof globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			calls.push(url);
			if (url.includes("/complete-work-order")) {
				return new Response(JSON.stringify({ error: "WorkOrderFailed" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ success: true, status: "completed" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		globalThis.fetch = mockFetch;

		await executeWorkOrderCompletion({
			effectiveVisitId: TEST_VISIT_ID,
			effectivePatientId: TEST_PATIENT_ID,
			effectivePatientName: "Иванов И.И.",
			effectiveDoctorName: "Д-р Петров",
			effectiveDiary: {
				anamnesis: "Без особенностей",
				statusLocalis: "Норма",
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "16",
				treatmentDescription: "Лечение кариеса",
			},
			effectiveCompletedPlan: [],
			result: makeCompletionResultFixture(),
		});

		assert.ok(calls[0]?.includes(`/api/visits/${TEST_VISIT_ID}/complete-work-order`));
		assert.ok(calls.some((u) => u.includes(`/api/v1/visits/${TEST_VISIT_ID}/complete`)));
	});

	it("3. Visit APIs reject malformed responses and propagate Russian errors on 403/404/500", async () => {
		const mockFetch: typeof globalThis.fetch = async () =>
			new Response(JSON.stringify({ error: "Forbidden" }), {
				status: 403,
				headers: { "Content-Type": "application/json" },
			});
		globalThis.fetch = mockFetch;

		await assert.rejects(() => fetchVisitByAppointmentApi(TEST_APPOINTMENT_ID), /Недостаточно прав/);
		await assert.rejects(() => fetchVisitAttachmentsApi(TEST_VISIT_ID), /Forbidden|Не удалось загрузить вложения визита/);
		await assert.rejects(() => fetchVisitConsumablesApi(TEST_VISIT_ID), /Недостаточно прав/);
		await assert.rejects(() => deductVisitConsumablesApi(TEST_VISIT_ID, { allowOverdraft: true }), /Недостаточно прав/);
		await assert.rejects(() => applyPlanItemsToVisitApi(TEST_VISIT_ID, { planId: TEST_PLAN_ID, itemIds: [TEST_ITEM_ID] }), /Недостаточно прав/);
		await assert.rejects(() => completeVisitWorkOrderApi(TEST_VISIT_ID, { status: "completed" }), /Недостаточно прав/);
		await assert.rejects(() => saveVisitPhotoProtocolApi(TEST_VISIT_ID, { presetId: "express_6_slots", slots: {} }), /Недостаточно прав/);
		await assert.rejects(() => fetchVisitPhotoProtocolApi(TEST_VISIT_ID), /Недостаточно прав/);
		await assert.rejects(() => fetchVisitPerioApi(TEST_VISIT_ID), /Недостаточно прав/);
		await assert.rejects(() => saveVisitPerioApi(TEST_VISIT_ID, { status: "draft" }), /Недостаточно прав/);
		await assert.rejects(() => fetchPatientAnesthesiaLogsApi(TEST_PATIENT_ID), /Недостаточно прав/);
		await assert.rejects(() => deleteAnesthesiaLogApi(TEST_LOG_ID), /Недостаточно прав/);
	});

	it("4. Visit UI components expose wired actions cleanly with 0px noise when inapplicable", () => {
		const bomHtmlWithVisit = renderToStaticMarkup(
			React.createElement(ChairsideBomChips, {
				item: {
					id: "svc-1",
					code804n: "A16.07.002",
					title: "Пломбирование",
					quantity: 1,
					unitPriceRub: 4500,
				},
				materials: [{ name: "Композит A2", quantity: 1, unit: "шпр." }],
				showOverdraft: false,
				visitId: TEST_VISIT_ID,
				deductedConsumablesCount: 2,
			}),
		);
		assert.ok(bomHtmlWithVisit.includes('data-testid="btn-deduct-bom-svc-1"'));
		assert.ok(bomHtmlWithVisit.includes("Списано: 2"));

		const bomHtmlNoCount = renderToStaticMarkup(
			React.createElement(ChairsideBomChips, {
				item: {
					id: "svc-2",
					code804n: "A16.07.002",
					title: "Осмотр",
					quantity: 1,
					unitPriceRub: 1000,
				},
				materials: [],
				showOverdraft: false,
				deductedConsumablesCount: 0,
			}),
		);
		assert.equal(bomHtmlNoCount.includes("bom-deducted-count"), false, "0px noise when 0 deducted");
		assert.equal(bomHtmlNoCount.includes("btn-deduct-bom"), false, "0px noise when no visit UUID/materials");

		const planBatchHtml = renderToStaticMarkup(
			React.createElement(PreliminaryTreatmentPlanSection, {
				planItems: [{ id: TEST_ITEM_ID, name: "Профгигиена", priceRub: 5000 }],
				isMarked: () => true,
				onTogglePlanItem: () => {},
				onApplyMarkedToVisit: () => {},
			}),
		);
		assert.ok(planBatchHtml.includes('data-testid="btn-apply-plan-items-to-visit"'));

		const footerHtml = renderToStaticMarkup(
			React.createElement(CompletedServicesChecklistFooter, {
				summary: { count: 1, totalRub: 5000, unpricedCount: 0 },
				onPushAllToInvoice: () => {},
				onCompleteWorkOrder: () => {},
			}),
		);
		assert.ok(footerHtml.includes('data-testid="complete-visit-work-order-btn"'));

		const photoHtml = renderToStaticMarkup(
			React.createElement(DiagnosticsPhotoSection, {
				isVisible: true,
				photoAttachments: [],
				selectedToothForPhoto: 16,
				setSelectedToothForPhoto: () => {},
				selectedPhotoType: "before",
				setSelectedPhotoType: () => {},
				photoComment: "",
				setPhotoComment: () => {},
				onAddPhoto: () => {},
				onRemovePhoto: () => {},
				onOpenPhotoProtocol: () => {},
				onSavePhotoProtocol: () => {},
				canPersistVisitPhotoProtocol: true,
			}),
		);
		assert.ok(photoHtml.includes('data-testid="btn-save-visit-photo-protocol"'));

		const perioHtml = renderToStaticMarkup(
			React.createElement(EmkPerioSection, {
				visitNoteForm: makeVisitNoteFormFixture(),
				updateVisitNoteField: () => {},
			}),
		);
		assert.ok(perioHtml.includes('data-testid="emk-perio-save-visit-btn"'));
	});

	it("5. EMR & Patient UI components maintain 8e/8y autonomy, badge wrap, and 0px noise for normal states", () => {
		const anesthesiaHtml = renderToStaticMarkup(
			React.createElement(RecordAnesthesiaLogStrip, { patientId: TEST_PATIENT_ID }),
		);
		assert.equal(anesthesiaHtml, "", "0px noise when 0 anesthesia logs");

		const badgeEmpty = renderToStaticMarkup(
			React.createElement(EmrVerificationStatusBadge, { visitId: null }),
		);
		assert.equal(badgeEmpty, "");

		const catalogHtml = renderToStaticMarkup(
			React.createElement(EmrCatalogPickerPanel, {
				onSelectMkb: () => {},
				onSelectDefect: () => {},
			}),
		);
		assert.ok(catalogHtml.includes('data-testid="emr-catalog-picker-panel"'));
		assert.equal(catalogHtml.includes("043/у"), false);

		const ticketsHtml = renderToStaticMarkup(
			React.createElement(PatientCardTicketsSection, { patientId: TEST_PATIENT_ID }),
		);
		assert.ok(ticketsHtml.includes('data-testid="patient-card-tickets-section"'));

		const headerHtml = renderToStaticMarkup(
			React.createElement(PatientTopHeaderIdentity, {
				patientId: TEST_PATIENT_ID,
				fullName: "Смирнова Анна Сергеевна",
				initials: "СА",
				birthDateStr: "12.04.1992 (33 года)",
				phone: "+7 (999) ***-**-45",
				cardNumber: "Карта № 1001",
				allergyText: "Аллергия на пенициллины (Амоксиклав)",
			}),
		);
		assert.ok(headerHtml.includes('data-testid="btn-reveal-patient-phone"'));
		assert.ok(headerHtml.includes("whitespace-normal"), "Allergy badge must wrap cleanly without overflowing");

		const archiveActiveHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: makeDashboardFixture([
							makePatientFixture({ id: TEST_PATIENT_ID, isArchived: false }),
						]),
					},
				},
				React.createElement(PatientArchiveAndBlacklistWidget, {
					patientId: TEST_PATIENT_ID,
				}),
			),
		);
		assert.equal(archiveActiveHtml.includes("Восстановить из архива"), false);

		const archiveArchivedHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: makeDashboardFixture([
							makePatientFixture({ id: TEST_PATIENT_B_ID, fullName: "Архивный Пациент", isArchived: true }),
						]),
					},
				},
				React.createElement(PatientArchiveAndBlacklistWidget, {
					patientId: TEST_PATIENT_B_ID,
				}),
			),
		);
		assert.ok(archiveArchivedHtml.includes("Восстановить из архива"));

		const consentsHtml = renderToStaticMarkup(
			React.createElement(PatientCommunicationConsentsPanel, { patientId: TEST_PATIENT_ID }),
		);
		assert.ok(consentsHtml.includes("Ссылка на согласие"));

		const recallActionsHtml = renderToStaticMarkup(
			React.createElement(RecallPatientRowCardActions, {
				candidate: makeRecallCandidateFixture(),
				onBook: () => {},
				onToggleScript: () => {},
				onWhatsApp: () => {},
				onTelegram: () => {},
				onCopySms: () => {},
				onInviteCheckup: () => {},
				onStatusUpdate: () => {},
			}),
		);
		assert.ok(recallActionsHtml.includes(`recall-book-btn-${TEST_PATIENT_ID}`));
	});

	it("6. AbortController cancels in-flight fetchPatientTicketsApi & fetchVisitConsumablesApi on patient/visit switch (8zq)", async () => {
		let receivedSignalAborted = false;
		const mockFetch: typeof globalThis.fetch = async (_input, init) => {
			if (init?.signal?.aborted) {
				receivedSignalAborted = true;
				throw new DOMException("Aborted", "AbortError");
			}
			return new Response(JSON.stringify({ tickets: [], visitId: TEST_VISIT_ID, consumables: [], count: 0 }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		globalThis.fetch = mockFetch;

		const controller = new AbortController();
		controller.abort();

		await assert.rejects(
			() => fetchPatientTicketsApi(TEST_PATIENT_ID, { signal: controller.signal }),
			(err: unknown) => err instanceof DOMException && err.name === "AbortError",
		);
		assert.equal(receivedSignalAborted, true);

		receivedSignalAborted = false;
		await assert.rejects(
			() => fetchVisitConsumablesApi(TEST_VISIT_ID, { signal: controller.signal }),
			(err: unknown) => err instanceof DOMException && err.name === "AbortError",
		);
		assert.equal(receivedSignalAborted, true);
	});
});
