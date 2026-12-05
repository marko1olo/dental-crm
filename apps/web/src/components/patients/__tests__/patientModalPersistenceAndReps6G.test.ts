/**
 * patientModalPersistenceAndReps6G.test.ts — 6Г тесты сохранения карты пациента
 * и парсера семейных связей (без silent-catch и слепых кастов).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	executePatientCardModalSaveAutonomy,
	persistPatientCardModalToApi,
} from "../patientAutonomy/patientModalApiPersistence";
import { parseFamilyRelationshipsPayload } from "../tabs/generalInfo/usePatientRepresentativesLogic";
import type { Dashboard, Patient } from "@dental/shared";
import type { PatientGeneralInfo } from "../tabs/PatientGeneralInfoTab";
import { DEFAULT_SOMATIC_HEALTHY_NORM } from "../safetyMath";

const PATIENT_UUID = "11111111-1111-4111-8111-111111111111";
const ORG_UUID = "22222222-2222-4222-8222-222222222222";
const VISIT_UUID = "33333333-3333-4333-8333-333333333333";

function makeTestDashboard(patients: Patient[]): Dashboard {
	return {
		clinicName: "DENTE",
		todayIso: "2026-12-04",
		clinicSettings: {
			profile: {
				organizationId: ORG_UUID,
				clinicName: "DENTE",
				legalName: null,
				inn: null,
				address: null,
				phone: null,
				medicalLicenseIssuedAt: null,
				mode: "small_clinic",
				timezone: "Europe/Moscow",
				defaultVisitMinutes: 30,
				scheduleDefaults: {
					workdayStart: "09:00",
					workdayEnd: "21:00",
					slotStepMinutes: 30,
					bufferMinutes: 0,
					allowOverbooking: true,
					requireAssistantForBooking: false,
				},
				networkEnabled: false,
				egiszEnabled: false,
				updatedAt: "2026-12-04T10:00:00.000Z",
			},
			staff: [],
			chairs: [],
			integrationPresets: [],
			workspaceProfiles: [],
			roleAccessPolicies: [],
			modeHints: [],
		},
		shiftIntelligence: {
			modeFit: {
				mode: "small_clinic",
				title: "Малая клиника",
				fitScore: 100,
				blockers: [],
				upgrades: [],
				lowFrictionNextStep: "Готово к приёму",
			},
			doctorLoads: [],
			assistantLoads: [],
			chairLoads: [],
			roleQueues: [],
			scheduleWarnings: [],
		},
		patients,
		patientInsights: [],
		recommendedActions: [],
		appointments: [],
		appointmentReadiness: [],
		scheduleSuggestions: [],
		activeVisit: null,
		visitCloseChecklist: {
			visitId: VISIT_UUID,
			readyToSign: true,
			score: 100,
			nextAction: "Готово",
			blockingItems: 0,
			items: [],
		},
		documents: [],
		imagingStudies: [],
		protocolTemplates: [],
		serviceCatalog: [],
		treatmentPlanItems: [],
		treatmentPlanScenarios: [],
		clinicalRules: [],
		clinicalRuleEvaluations: [],
		clinicalRuleSummary: {
			activeRules: 0,
			evaluatedRules: 0,
			unresolved: 0,
			blockers: 0,
			warnings: 0,
			requiredServices: 0,
			coveredRules: 0,
		},
		payments: [],
		billingSummary: {
			totalPlannedRub: 0,
			totalDiscountRub: 0,
			totalPaidRub: 0,
			totalDueRub: 0,
			taxDeductionEligibleRub: 0,
			draftDocumentAmountRub: 0,
			openTreatmentItems: 0,
			unpaidDocuments: 0,
		},
		communicationTemplates: [],
		communicationTasks: [],
		communicationEvents: [],
		communicationSummary: {
			openTasks: 0,
			urgentTasks: 0,
			dueToday: 0,
			overdue: 0,
			completedToday: 0,
			appointmentConfirmations: 0,
			paymentReminders: 0,
			postVisitInstructions: 0,
		},
		importBatches: [],
		speechProviders: [],
		auditEvents: [],
		complianceWarnings: [],
	};
}

describe("Patient Modal Persistence & Representatives Parser (6G)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. persistPatientCardModalToApi throws structured server error on HTTP 422", async () => {
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Некорректный формат СНИЛС" }), {
				status: 422,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		const general: PatientGeneralInfo = {
			id: PATIENT_UUID,
			fullName: "Иванов Сергей Петрович",
			snils: "123",
		};

		await assert.rejects(
			() => persistPatientCardModalToApi(general, DEFAULT_SOMATIC_HEALTHY_NORM),
			/Некорректный формат СНИЛС/,
		);
	});

	it("2. persistPatientCardModalToApi propagates HTTP 500 even when error body stream fails", async () => {
		globalThis.fetch = (async () =>
			({
				ok: false,
				status: 500,
				text: async () => {
					throw new Error("stream broken");
				},
			}) as Response) as typeof fetch;

		const general: PatientGeneralInfo = {
			id: PATIENT_UUID,
			fullName: "Иванов Сергей Петрович",
		};

		await assert.rejects(
			() => persistPatientCardModalToApi(general, DEFAULT_SOMATIC_HEALTHY_NORM),
			/HTTP 500/,
		);
	});

	it("3. executePatientCardModalSaveAutonomy unwraps Fastify envelope and validates Patient schema", async () => {
		const updatedPatient: Patient = {
			id: PATIENT_UUID,
			organizationId: ORG_UUID,
			status: "active",
			fullName: "Иванов Сергей Обновлённый",
			birthDate: "1990-05-12",
			gender: "male",
			phone: "+79991112233",
			email: "ivanov@example.com",
			notes: "Примечание врача",
			administrativeProfile: null,
			balanceRub: 0,
			balanceKopecks: 0,
			createdAt: "2026-12-01T10:00:00.000Z",
			updatedAt: "2026-12-04T10:00:00.000Z",
		};

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ success: true, data: updatedPatient }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		let dashboardFullName = "";
		await executePatientCardModalSaveAutonomy({
			selectedPatient: { ...updatedPatient, fullName: "Старое ФИО" },
			updatedGeneral: {
				id: PATIENT_UUID,
				fullName: "Иванов Сергей Обновлённый",
				identityDocument: "4510 123456",
			},
			updatedSafety: DEFAULT_SOMATIC_HEALTHY_NORM,
			updatePatientCoreDraft: () => {},
			updatePatientAdministrativeProfileDraft: () => {},
			setDashboard: (updater) => {
				const initial = makeTestDashboard([{ ...updatedPatient, fullName: "Старое ФИО" }]);
				const next = updater(initial);
				dashboardFullName = next?.patients[0]?.fullName ?? "";
			},
		});

		assert.equal(dashboardFullName, "Иванов Сергей Обновлённый");
	});

	it("4. parseFamilyRelationshipsPayload unwraps envelope and filters malformed entries", () => {
		const valid = parseFamilyRelationshipsPayload({
			success: true,
			data: {
				relationships: [
					{
						id: "rel-1",
						relatedPatientName: "Иванова Мария",
						relationshipLabelRu: "Мать",
						relatedPatientPhone: "+79990001122",
					},
					{ id: 123, relatedPatientName: "Битая запись" },
				],
			},
		});
		assert.ok(valid !== null);
		assert.equal(valid.length, 1);
		assert.equal(valid[0]?.relatedPatientName, "Иванова Мария");

		assert.equal(parseFamilyRelationshipsPayload({ error: "Forbidden" }), null);
	});
});
