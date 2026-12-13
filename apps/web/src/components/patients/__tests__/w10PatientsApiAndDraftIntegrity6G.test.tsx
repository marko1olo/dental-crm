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
		assert.ok(waHeaderHtml.includes("var(--success-ink)"));
		assert.ok(waHeaderHtml.includes("var(--success-soft)"));
		assert.ok(waHeaderHtml.includes("var(--success-line)"));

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
});
