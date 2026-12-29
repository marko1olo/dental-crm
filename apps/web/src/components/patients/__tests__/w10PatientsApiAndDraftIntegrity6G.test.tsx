import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import {
	buildPatientsMutationHeaders,
	buildPatientsReadHeaders,
	createPatientRecord,
	PatientConflictError,
	updatePatientCoreRecord,
} from "../../../services/patientsApi";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { executePatientCardModalSaveAutonomy } from "../patientAutonomy/patientModalApiPersistence";
import { savePatientCardModal } from "../patientCardModalModules/patientCardSaveAction";
import { createHealthySomaticNormProfile } from "../safetyMath";
import type { PatientSectionSaveState } from "../patientCardSavePill";
import { PatientCardModal } from "../PatientCardModal";
import { PatientNoShowRiskStats } from "../PatientNoShowRisk";
import { PatientMasterRow } from "../masterListModules/PatientMasterRow";
import { WhatsappSendActions } from "../whatsapp/WhatsappSendActions";
import { WhatsappStatusHeader } from "../whatsapp/WhatsappStatusHeader";

const PATIENT_UUID = "11111111-1111-4111-8111-111111111111";
const ORG_UUID = "22222222-2222-4222-8222-222222222222";

function buildTestPatient(overrides: Partial<Patient> = {}): Patient {
	const nowIso = "2026-12-01T10:00:00.000Z";
	return {
		id: PATIENT_UUID,
		organizationId: ORG_UUID,
		status: "active",
		fullName: "Соколова Анна Сергеевна",
		phone: "89165550102",
		email: "anna@example.test",
		birthDate: "1991-04-12",
		gender: "female",
		notes: null,
		administrativeProfile: null,
		balanceRub: 0,
		balanceKopecks: 0,
		createdAt: nowIso,
		updatedAt: nowIso,
		...overrides,
	};
}

function createMemoryStorage(): Storage {
	const store = new Map<string, string>();
	return {
		get length() {
			return store.size;
		},
		clear() {
			store.clear();
		},
		getItem(key: string) {
			return store.get(key) ?? null;
		},
		key(index: number) {
			return Array.from(store.keys())[index] ?? null;
		},
		removeItem(key: string) {
			store.delete(key);
		},
		setItem(key: string, value: string) {
			store.set(key, String(value));
		},
	};
}

describe("W10 (H-9) Patients SSOT API, Draft Integrity & 6 W22 Defect Fixes (6G)", () => {
	it("1. patientsApi headers prioritize staffToken over clinicToken, strip x-dente-admin-secret, and emit RFC 9562 UUIDv7 Idempotency-Key", () => {
		const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
		const mem = createMemoryStorage();
		mem.setItem("dente_clinic_token", "clinic-tok-123");
		mem.setItem("dente_staff_token", "staff-tok-999");
		(globalThis as { localStorage: Storage }).localStorage = mem;

		try {
			const readHeaders = buildPatientsReadHeaders({
				"x-dente-admin-secret": "should-never-leak",
			});
			assert.equal(readHeaders["Accept"], "application/json");
			assert.equal(readHeaders["Authorization"], "Bearer staff-tok-999");
			assert.equal(readHeaders["x-dente-admin-secret"], undefined);

			const mutHeaders = buildPatientsMutationHeaders({
				"x-dente-admin-secret": "should-never-leak",
			});
			assert.equal(mutHeaders["Authorization"], "Bearer staff-tok-999");
			assert.equal(mutHeaders["x-dente-admin-secret"], undefined);
			assert.match(
				mutHeaders["Idempotency-Key"] ?? "",
				/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
			);
		} finally {
			if (prevStorage === undefined) {
				delete (globalThis as { localStorage?: Storage }).localStorage;
			} else {
				(globalThis as { localStorage: Storage }).localStorage = prevStorage;
			}
		}
	});

	it("2. patientsApi unwraps Fastify DTO envelope cleanly and fails closed on HTTP 422/500 without returning []", async () => {
		const originalFetch = globalThis.fetch;
		const samplePatient = buildTestPatient({ balanceKopecks: 150000 });
		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ success: true, data: samplePatient }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			const updated = await updatePatientCoreRecord(PATIENT_UUID, { fullName: "Соколова Анна Сергеевна" });
			assert.ok(updated);
			assert.equal(updated.id, PATIENT_UUID);
			assert.equal(updated.balanceKopecks, 150000);

			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({ ok: false, message: "Пациент с таким телефоном уже существует", duplicateId: "dup-7" }),
					{ status: 409, headers: { "Content-Type": "application/json" } },
				);
			await assert.rejects(
				() => createPatientRecord({ fullName: "Тест", phone: "+79165550102" }),
				(err: unknown) =>
					err instanceof PatientConflictError &&
					err.status === 409 &&
					err.message.includes("уже существует"),
			);

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ ok: false, message: "Внутренняя ошибка БД" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				});
			await assert.rejects(
				() => updatePatientCoreRecord("pat-w10-001", { fullName: "Тест" }),
				(err: unknown) => err instanceof HttpResponseError && err.status === 500,
			);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("3. savePatientCardModal & executePatientCardModalSaveAutonomy preserve dirty draft and keep modal open on HTTP 422/500", async () => {
		const originalFetch = globalThis.fetch;
		const prevWindow = (globalThis as { window?: unknown }).window;
		const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
		const mem = createMemoryStorage();
		mem.setItem(`dente_patient_card_draft_${PATIENT_UUID}`, '{"fullName":"Несохранённый черновик"}');
		(globalThis as { localStorage: Storage }).localStorage = mem;
		(globalThis as { window: unknown }).window = {};

		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ message: "Некорректный формат СНИЛС" }), {
					status: 422,
					headers: { "Content-Type": "application/json" },
				});

			let closeCalled = 0;
			let dirtyResetCalled = 0;
			const states: PatientSectionSaveState[] = [];
			const inFlightRef = { current: false };

			await savePatientCardModal({
				inFlightRef,
				patientData: { id: PATIENT_UUID, fullName: "Соколова Анна", phone: "+79165550102" },
				safetyProfile: createHealthySomaticNormProfile(),
				onClose: () => {
					closeCalled += 1;
				},
				setIsDirty: (dirty) => {
					if (!dirty) dirtyResetCalled += 1;
				},
				setSaveState: (next) => {
					states.push(next);
				},
			});

			assert.equal(closeCalled, 0, "Modal must NOT close on API 422 failure");
			assert.equal(dirtyResetCalled, 0, "isDirty must remain true on API 422 failure");
			assert.deepEqual(states, ["saving", "error"]);
			assert.equal(inFlightRef.current, false);
			assert.ok(
				mem.getItem(`dente_patient_card_draft_${PATIENT_UUID}`),
				"Offline draft must remain preserved on API error",
			);

			await assert.rejects(
				() =>
					executePatientCardModalSaveAutonomy({
						selectedPatient: buildTestPatient(),
						updatedGeneral: { id: PATIENT_UUID, fullName: "Соколова Анна", phone: "+79165550102" },
						updatedSafety: createHealthySomaticNormProfile(),
						updatePatientCoreDraft: () => {},
						updatePatientAdministrativeProfileDraft: () => {},
					}),
				(err: unknown) => err instanceof HttpResponseError && err.status === 422,
			);

			const okPatient = buildTestPatient({ fullName: "Соколова Анна Обновлена" });
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ success: true, data: okPatient }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});

			await savePatientCardModal({
				inFlightRef,
				patientData: { id: PATIENT_UUID, fullName: "Соколова Анна Обновлена", phone: "+79165550102" },
				safetyProfile: createHealthySomaticNormProfile(),
				onClose: () => {
					closeCalled += 1;
				},
				setIsDirty: (dirty) => {
					if (!dirty) dirtyResetCalled += 1;
				},
				setSaveState: (next) => {
					states.push(next);
				},
			});

			assert.equal(closeCalled, 1);
			assert.equal(dirtyResetCalled, 1);
			assert.equal(states[states.length - 1], "saved");
			assert.equal(mem.getItem(`dente_patient_card_draft_${PATIENT_UUID}`), null);
		} finally {
			globalThis.fetch = originalFetch;
			if (prevWindow === undefined) {
				delete (globalThis as { window?: unknown }).window;
			} else {
				(globalThis as { window: unknown }).window = prevWindow;
			}
			if (prevStorage === undefined) {
				delete (globalThis as { localStorage?: Storage }).localStorage;
			} else {
				(globalThis as { localStorage: Storage }).localStorage = prevStorage;
			}
		}
	});

	it("4. W22 #patients UI defects 1..5: Secondary WA CTA, non-clipped icon-only row trigger, clinical copy, formatted phone + dark tokens, and single-line NoShow stats", () => {
		const waActionsHtml = renderToStaticMarkup(
			<WhatsappSendActions
				busy={false}
				cleanPhone="79165550102"
				phoneHint="+7 (916) 555-01-02"
				message="Напоминание о приёме"
				channel="whatsapp"
				onSend={() => {}}
				onOpenWebWhatsApp={() => {}}
			/>,
		);
		assert.equal(waActionsHtml.includes("bg-[var(--primary)]"), false);
		assert.ok(waActionsHtml.includes("Отправить в WhatsApp"));

		const waHeaderHtml = renderToStaticMarkup(
			<WhatsappStatusHeader
				phoneHint="89165550102"
				nameHint="Иванов Иван"
				error={null}
				lastOk={null}
				channel="whatsapp"
				onChannelChange={() => {}}
			/>,
		);
		assert.equal(waHeaderHtml.includes("Омниканальная"), false);
		assert.ok(waHeaderHtml.includes("+7 (916) 555-01-02"));
		assert.equal(waHeaderHtml.includes('data-testid="patient-whatsapp-send-ok"'), false);
		assert.equal(waHeaderHtml.includes('data-testid="patient-whatsapp-send-error"'), false);

		const waHeaderOkHtml = renderToStaticMarkup(
			<WhatsappStatusHeader
				phoneHint="89165550102"
				nameHint="Иванов Иван"
				error={null}
				lastOk="Сообщение отправлено"
				channel="whatsapp"
				onChannelChange={() => {}}
			/>,
		);
		assert.ok(waHeaderOkHtml.includes('data-testid="patient-whatsapp-send-ok"'));
		assert.ok(waHeaderOkHtml.includes("var(--success-ink)"));
		assert.ok(waHeaderOkHtml.includes("var(--success-soft)"));
		assert.ok(waHeaderOkHtml.includes("var(--success-line)"));
		assert.equal(waHeaderOkHtml.includes("border-[var(--success-soft)]"), false);

		const waHeaderErrHtml = renderToStaticMarkup(
			<WhatsappStatusHeader
				phoneHint="89165550102"
				nameHint="Иванов Иван"
				error="Нет связи с каналом"
				lastOk={null}
				channel="whatsapp"
				onChannelChange={() => {}}
			/>,
		);
		assert.ok(waHeaderErrHtml.includes('data-testid="patient-whatsapp-send-error"'));
		assert.ok(waHeaderErrHtml.includes("var(--danger-ink)"));
		assert.ok(waHeaderErrHtml.includes("var(--danger-soft)"));
		assert.ok(waHeaderErrHtml.includes("var(--danger-line)"));
		assert.equal(waHeaderErrHtml.includes("border-[var(--danger-soft)]"), false);

		const noShowHtml = renderToStaticMarkup(
			<PatientNoShowRiskStats
				riskData={{
					riskLevel: "low",
					history: { attended: 0, noShows: 0, cancellations: 0, consideredAppointments: 0 },
					factors: [],
					recommendedAction: "",
				}}
			/>,
		);
		assert.ok(noShowHtml.includes("grid-cols-2"));
		assert.ok(noShowHtml.includes("whitespace-nowrap"));
		assert.ok(noShowHtml.includes("Дисциплина"));
		assert.ok(noShowHtml.includes("Нет истории"));

		const dummyRowMenuRef: React.RefObject<HTMLDivElement | null> = { current: null };
		const masterRowHtml = renderToStaticMarkup(
			<PatientMasterRow
				patient={buildTestPatient()}
				isSelected={false}
				riskDistinguishes={false}
				nextActionDistinguishes={false}
				money={(v) => `${v} ₽`}
				isRowMenuOpen={false}
				rowMenuRef={dummyRowMenuRef}
				onToggleRowMenu={() => {}}
				onCloseRowMenu={() => {}}
				onSelectPatient={() => {}}
				onOpenVisit={() => {}}
				onBookAppointment={() => {}}
				onOpenPatientCard={() => {}}
			/>,
		);
		assert.equal(
			/<button[^>]*aria-label="Действия с пациентом"[^>]*>.*<span[^>]*class="[^"]*truncate[^"]*"/.test(
				masterRowHtml,
			),
			false,
			"Icon-only menu button must use leftIcon without wrapping SVG inside truncate span",
		);
	});

	it("5. PatientCardModal hides 0,00 ₽ badge, keeps 1 [×] close button, formats phone, and renders Отмена left of 1 Primary CTA", () => {
		const patient = buildTestPatient({ balanceKopecks: 0 });
		const html = renderToStaticMarkup(
			<PatientCardModal
				isOpen={true}
				onClose={() => {}}
				mode="view"
				patient={patient}
			/>,
		);
		assert.equal(html.includes('data-testid="patient-studio-balance"'), false);
		assert.equal(html.includes("0,00"), false);
		assert.ok(html.includes("+7 (916) 555-01-02"));
		assert.equal(html.match(/aria-label="Закрыть"/g)?.length, 1);
		assert.ok(html.includes("Отмена"));
		assert.ok(html.indexOf("Отмена") < html.indexOf('data-testid="btn-save-patient-card"'));
	});

	it("6. parseStrict & fetchClinicFiscal/patientsApi/Perio/DMS/History/TreatmentPlan reject malformed payloads and avoid float drift", async () => {
		const { fetchClinicFiscal } = await import("../../settings/clinic/taxationModules/fiscalApiService");
		const { fetchPatientFieldRequirementsApi, updatePatientFieldRequirementsApi } = await import("../../../services/patientsApi");
		const { parseTimelineResponse } = await import("../../perio/PerioHealingProgressChart");
		const { resolveStrictDmsKopecks } = await import("../../insurance/studio/DmsRegistriesLifecycleSection");
		const { calculateHistoryFinancialSummary, groupVisitsByMonth } = await import("../patientHistory/patientHistoryTimelineCalc");
		const { TreatmentPlanTab } = await import("../../portal/patientCabinet/tabs/TreatmentPlanTab");

		const originalFetch = globalThis.fetch;
		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ message: "Ошибка сервера" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				});
			await assert.rejects(() => fetchClinicFiscal({}), /Не удалось загрузить настройки кассы/);

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ success: true, data: { taxationSystem: 123 } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			await assert.rejects(() => fetchClinicFiscal({}), /Некорректный ответ сервера по настройкам кассы/);

			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({ success: true, data: { taxationSystem: "usn_income", ofdProvider: null } }),
					{
						status: 200,
						headers: { "Content-Type": "application/json" },
					},
				);
			const unconfiguredFiscal = await fetchClinicFiscal({});
			assert.equal(unconfiguredFiscal.taxationSystem, "usn_income");
			assert.equal(unconfiguredFiscal.ofdProvider, null);

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ success: true, data: { requirePhone: "invalid" } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			await assert.rejects(() => fetchPatientFieldRequirementsApi(), /некорректный ответ сервера/);
			await assert.rejects(
				() =>
					updatePatientFieldRequirementsApi({
						requirePhone: true,
						requireAdvertisingSource: false,
						requireSnils: false,
						requireBirthDate: false,
						requireIdentityDocument: false,
					}),
				/некорректный ответ сервера/,
			);
		} finally {
			globalThis.fetch = originalFetch;
		}

		assert.throws(
			() =>
				parseTimelineResponse({
					patientId: "p-1",
					points: [{ snapshotId: "not-a-uuid" }],
					deltaSummary: {},
				}),
			/некорректную точку динамики заживления/,
		);

		assert.throws(
			() => resolveStrictDmsKopecks(undefined, "abc", "Всего", "Консультация"),
			/Некорректная сумма «Всего»/,
		);
		assert.equal(resolveStrictDmsKopecks(150050, 999, "Всего", "Консультация"), 150050);

		const historySummary = calculateHistoryFinancialSummary([
			{
				id: "v1",
				date: "2026-12-01",
				year: 2026,
				monthNumber: 12,
				monthNameRu: "Декабрь 2026",
				diagnosisCode: "K02.1",
				diagnosisTitle: "Кариес",
				doctorName: "Врач",
				specialty: "therapy",
				specialtyLabelRu: "Терапия",
				amountRub: 0.1,
				isPaid: true,
				paymentStatus: "paid",
			},
			{
				id: "v2",
				date: "2026-12-02",
				year: 2026,
				monthNumber: 12,
				monthNameRu: "Декабрь 2026",
				diagnosisCode: "K02.1",
				diagnosisTitle: "Кариес",
				doctorName: "Врач",
				specialty: "therapy",
				specialtyLabelRu: "Терапия",
				amountRub: 0.2,
				isPaid: true,
				paymentStatus: "paid",
			},
		]);
		assert.equal(historySummary.totalBilledRub, 0.3);
		assert.equal(historySummary.totalPaidRub, 0.3);
		const groups = groupVisitsByMonth([
			{
				id: "v1",
				date: "2026-12-01",
				year: 2026,
				monthNumber: 12,
				monthNameRu: "Декабрь 2026",
				diagnosisCode: "K02.1",
				diagnosisTitle: "Кариес",
				doctorName: "Врач",
				specialty: "therapy",
				specialtyLabelRu: "Терапия",
				amountRub: 0.1,
				isPaid: true,
				paymentStatus: "paid",
			},
			{
				id: "v2",
				date: "2026-12-02",
				year: 2026,
				monthNumber: 12,
				monthNameRu: "Декабрь 2026",
				diagnosisCode: "K02.1",
				diagnosisTitle: "Кариес",
				doctorName: "Врач",
				specialty: "therapy",
				specialtyLabelRu: "Терапия",
				amountRub: 0.2,
				isPaid: true,
				paymentStatus: "paid",
			},
		]);
		assert.equal(groups[0]?.totalAmountRub, 0.3);

		const planHtml = renderToStaticMarkup(
			<TreatmentPlanTab
				data={{
					patientId: "pat-plan-test",
					fullName: "Тестов Иван",
					phone: "+79001112233",
					curatingDoctor: "Врач",
					loyaltyBonusBalance: 0,
					loyaltyTierRu: "Базовый",
					appointments: [],
					warranties: [],
					treatmentPlans: [
						{
							id: "plan-A",
							planNumber: "ПЛ-1",
							titleRu: "План А",
							curatingDoctor: "Врач",
							createdAtIso: "2026-12-01",
							totalCostRub: 50000,
							paidCostRub: 0,
							remainingDueRub: 50000,
							progressPercent: 0,
							status: "in_progress",
							stages: [
								{
									id: "st-1",
									orderIndex: 1,
									titleRu: "Этап 1",
									categoryRu: "Терапия",
									teethFdi: ["16"],
									costRub: 50000,
									status: "planned",
									procedures: ["Пломба"],
								},
							],
						},
					],
					threeTierModel: {
						selectedTier: "standard",
						tiers: [
							{
								tierId: "standard",
								nameRu: "Оптимум",
								descriptionRu: "Стандарт",
								totalCostRub: 50000,
								isRecommended: true,
								features: [],
								stages: [
									{
										id: "st-1",
										orderIndex: 1,
										titleRu: "Этап 1",
										categoryRu: "Терапия",
										teethFdi: ["16"],
										costRub: 50000,
										status: "planned",
										procedures: ["Пломба"],
									},
								],
							},
						],
					},
					invoices: [
						{
							id: "inv-standalone",
							invoiceNumber: "СЧ-1",
							issueDateIso: "2026-12-01",
							titleRu: "Отдельный счёт",
							totalAmountRub: 20000,
							paidAmountRub: 20000,
							remainingAmountRub: 0,
							status: "paid",
							items: [],
						},
					],
				}}
				dentalPassport={{
					patientName: "Тестов Иван",
					cardNumber: "1",
					generatedAtIso: "2026-12-01",
					clinicName: "Клиника",
					totalTreatedTeethCount: 0,
					entries: [],
				}}
				onPayStageWithSbp={() => {}}
				onBookAppointment={() => {}}
			/>,
		);
		assert.ok(planHtml.includes("50\u00A0000\u00A0₽"), "Remaining plan total must stay 50 000 ₽");
		assert.equal(planHtml.includes("30\u00A0000\u00A0₽"), false, "Standalone invoice must NOT reduce active plan remaining due");
	});
});
