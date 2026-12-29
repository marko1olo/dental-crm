import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { Patient } from "@dental/shared";
import { setRuntimeDemoMode } from "../../../../lib/demoMode";
import { resolvePatientDocumentCardNumber } from "../documents/PatientDocumentsModalsWrapper";
import { formatTreatmentPlanContractNumber } from "../TreatmentPlansTab";
import { useTreatmentPlansHydration } from "../treatmentPlans/useTreatmentPlansHydration";
import { formatPatientPhotoDate } from "../PatientPhotosTab";
import { formatReclamationDate } from "../PatientReclamationsHistoryTab";

function makePatient(overrides: Partial<Patient> & { cardNumber?: string; medicalCardNumber?: string } = {}): Patient {
	return {
		id: "01960f00-1234-7000-8000-000000000001",
		organizationId: "01960f00-1234-7000-8000-0000000000aa",
		status: "active",
		fullName: "Тестовый Пациент",
		phone: null,
		birthDate: null,
		gender: "male",
		email: null,
		notes: null,
		balanceRub: 0,
		balanceKopecks: 0,
		familyGroupId: null,
		administrativeProfile: null,
		createdAt: "2026-12-01T10:00:00.000Z",
		updatedAt: "2026-12-01T10:00:00.000Z",
		...overrides,
	};
}

describe("Patient tabs SSOT hardening (no fake card numbers, UUIDv7 prefix collision, or local TZ drift)", () => {
	it("resolvePatientDocumentCardNumber returns only real card numbers and never fabricates МК-2026-01 or UUID slices", () => {
		assert.equal(resolvePatientDocumentCardNumber(makePatient({ id: "" })), undefined);
		assert.equal(resolvePatientDocumentCardNumber(makePatient()), undefined);
		assert.equal(
			resolvePatientDocumentCardNumber(makePatient({ cardNumber: "  К-402/26  " })),
			"К-402/26",
		);
		assert.equal(
			resolvePatientDocumentCardNumber(makePatient({ medicalCardNumber: "МК-908" })),
			"МК-908",
		);
		const emptyResult = resolvePatientDocumentCardNumber(makePatient({ id: "" }));
		assert.notEqual(emptyResult, "МК-2026-01");
	});

	it("formatTreatmentPlanContractNumber distinguishes same-millisecond UUIDv7 IDs and honors clinicTimezone year boundary", () => {
		const uuid1 = "01960f00-1234-7000-8000-000000000001";
		const uuid2 = "01960f00-1234-7000-8000-000000000002";
		const vvoMidnight = new Date("2026-12-31T14:30:00Z");
		const c1 = formatTreatmentPlanContractNumber(uuid1, "Asia/Vladivostok", vvoMidnight);
		const c2 = formatTreatmentPlanContractNumber(uuid2, "Asia/Vladivostok", vvoMidnight);
		assert.equal(c1, "D-2027-000001");
		assert.equal(c2, "D-2027-000002");
		assert.notEqual(c1, c2);

		const mskSameInstant = formatTreatmentPlanContractNumber(uuid1, "Europe/Moscow", vvoMidnight);
		assert.equal(mskSameInstant, "D-2026-000001");

		const emptyCode = formatTreatmentPlanContractNumber("", "Asia/Vladivostok", vvoMidnight);
		assert.equal(emptyCode, "D-2027");
		assert.equal(emptyCode.includes("000000"), false);
	});

	it("useTreatmentPlansHydration never emits 'Клиника DENTE' or '000000' in prod mode when clinicName is absent", () => {
		setRuntimeDemoMode(false);
		try {
			let capturedClinicName: string | null = null;
			let capturedContractNumber: string | null = null;
			const Probe: React.FC = () => {
				const state = useTreatmentPlansHydration({
					patientId: "01960f00-1234-7000-8000-000000000042",
					clinicTimezone: "Asia/Vladivostok",
					plans: [
						{
							id: "plan-1",
							patientId: "01960f00-1234-7000-8000-000000000042",
							name: "План терапии",
							status: "draft",
							totalPrice: 5000,
							createdAt: "2026-12-31T14:30:00Z",
						},
					],
				});
				capturedClinicName = state.completedActData.clinicName;
				capturedContractNumber = state.completedActData.contractNumber;
				return null;
			};

			renderToString(React.createElement(Probe));
			assert.notEqual(capturedClinicName, null);
			assert.notEqual(capturedContractNumber, null);
			assert.notEqual(capturedClinicName, "Клиника DENTE");
			assert.equal(capturedClinicName, "Стоматологическая клиника");
			const contractNumber = String(capturedContractNumber);
			assert.ok(contractNumber.endsWith("-000042"));
			assert.equal(contractNumber.includes("01960F"), false);
			assert.equal(contractNumber.includes("000000"), false);
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("formatPatientPhotoDate and formatReclamationDate respect Asia/Vladivostok midnight rollover", () => {
		const instant = "2026-12-31T14:30:00Z";

		const photoVvo = formatPatientPhotoDate(instant, "Asia/Vladivostok");
		const photoMsk = formatPatientPhotoDate(instant, "Europe/Moscow");
		assert.ok(photoVvo.includes("1 янв"), `Expected 1 янв in VVO, got ${photoVvo}`);
		assert.ok(photoMsk.includes("31 дек"), `Expected 31 дек in MSK, got ${photoMsk}`);
		assert.equal(formatPatientPhotoDate("not-a-date", "Asia/Vladivostok"), "");

		const recVvo = formatReclamationDate(instant, "Asia/Vladivostok");
		const recMsk = formatReclamationDate(instant, "Europe/Moscow");
		assert.ok(recVvo.includes("01 янв") && recVvo.includes("2027") && recVvo.includes("00:30"), `Got ${recVvo}`);
		assert.ok(recMsk.includes("31 дек") && recMsk.includes("2026") && recMsk.includes("17:30"), `Got ${recMsk}`);
		assert.equal(formatReclamationDate("not-a-date", "Asia/Vladivostok"), "Дата не указана");
		assert.equal(formatReclamationDate("", "Asia/Vladivostok"), "Дата не указана");
	});
});
