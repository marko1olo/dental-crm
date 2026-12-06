import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Patient } from "@dental/shared";
import { mergePatientRecordsNonDestructive } from "../patientMerger";

function makePatient(overrides: Partial<Patient> & { id: string; fullName: string }): Patient {
	return {
		organizationId: "org-1",
		status: "active",
		birthDate: null,
		gender: null,
		phone: null,
		email: null,
		notes: null,
		balanceRub: 0,
		balanceKopecks: 0,
		administrativeProfile: null,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

describe("mergePatientRecordsNonDestructive (6G Runtime & Kopeck Safety)", () => {
	it("merges kopeck balances, contact fields, allergies, and somatic risks non-destructively", () => {
		const primary = makePatient({
			id: "00000000-0000-4000-8000-000000000001",
			fullName: "Орлов Павел Сергеевич",
			phone: "+7 999 100-20-30",
			balanceRub: 1200.5,
			allergies: "Лидокаин",
			notes: "Первичный приём",
			administrativeProfile: {
				identityDocument: null,
				taxpayerInn: null,
				registrationAddress: null,
				residentialAddress: null,
				insurancePolicyNumber: null,
				snils: null,
				legalRepresentativeFullName: null,
				legalRepresentativeRelationship: null,
				legalRepresentativeIdentityDocument: null,
				legalRepresentativePhone: null,
				preferredDocumentRecipient: null,
				preferredAppointmentWeekdays: [],
				preferredAppointmentStart: null,
				preferredAppointmentEnd: null,
				preferredAppointmentNote: null,
				dataProcessingBasisNote: null,
				clinicalSafetyProfile: { hasLidocaineAllergy: true },
			},
		});

		const duplicate = makePatient({
			id: "00000000-0000-4000-8000-000000000002",
			fullName: "Орлов Павел",
			birthDate: "1985-04-10",
			email: "orlov@example.com",
			balanceRub: 300.25,
			allergies: ["Лидокаин", "Пенициллин"],
			notes: "Вторая карта",
			administrativeProfile: {
				identityDocument: "4510 123456",
				taxpayerInn: null,
				registrationAddress: "Москва",
				residentialAddress: null,
				insurancePolicyNumber: null,
				snils: null,
				legalRepresentativeFullName: null,
				legalRepresentativeRelationship: null,
				legalRepresentativeIdentityDocument: null,
				legalRepresentativePhone: null,
				preferredDocumentRecipient: null,
				preferredAppointmentWeekdays: [],
				preferredAppointmentStart: null,
				preferredAppointmentEnd: null,
				preferredAppointmentNote: null,
				dataProcessingBasisNote: null,
				clinicalSafetyProfile: { takesAnticoagulants: true },
			},
		});

		const result = mergePatientRecordsNonDestructive(primary, duplicate, "Склейка дубля");

		assert.equal(result.combinedBalanceRub, 1500.75);
		assert.equal(result.primaryPatient.balanceRub, 1500.75);
		assert.equal(result.primaryPatient.birthDate, "1985-04-10");
		assert.equal(result.primaryPatient.email, "orlov@example.com");
		assert.equal(result.primaryPatient.administrativeProfile?.identityDocument, "4510 123456");
		assert.equal(result.primaryPatient.administrativeProfile?.registrationAddress, "Москва");
		assert.equal(
			result.primaryPatient.administrativeProfile?.clinicalSafetyProfile?.hasLidocaineAllergy,
			true,
		);
		assert.equal(
			result.primaryPatient.administrativeProfile?.clinicalSafetyProfile?.takesAnticoagulants,
			true,
		);
		assert.ok(result.unitedAllergies.includes("Лидокаин"));
		assert.ok(result.unitedAllergies.includes("Пенициллин"));
		assert.equal(result.archivedDuplicatePatient.status, "archived");
		assert.equal(result.archivedDuplicatePatient.mergedIntoPatientId, primary.id);
	});

	it("rejects merging a patient record with itself", () => {
		const patient = makePatient({
			id: "00000000-0000-4000-8000-000000000099",
			fullName: "Сам С Собой",
		});

		assert.throws(
			() => mergePatientRecordsNonDestructive(patient, patient),
			/саму с собой/,
		);
	});
});
