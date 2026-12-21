import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PatientAdministrativeProfile } from "@dental/shared";
import { rowToPatient } from "../../db/patientsQueryModules/patientSearchCore.js";

/**
 * D2 (S18-2): колонки gender в таблице patients нет, пол живёт в jsonb
 * administrative_profile. rowToPatient обязан прокидывать его в Patient,
 * иначе верхнеуровневое поле схемы — фантом, а UI молча подменяет null на
 * «male». Отсутствие пола — это null, а НЕ «male».
 */

const ORG_ID = "4a3420d1-6ffb-4459-bd8f-7f7087f5e191";
const PATIENT_ID = "5755a8aa-73e3-40ce-9faf-e7bebe399cd4";

function fakeRow(
	administrativeProfile: Partial<PatientAdministrativeProfile> | null,
): Parameters<typeof rowToPatient>[0] {
	return {
		id: PATIENT_ID,
		organizationId: ORG_ID,
		status: "active",
		fullName: "Иванова Анна Петровна",
		birthDate: "1990-01-01",
		phone: null,
		email: null,
		notes: null,
		weightKg: null,
		administrativeProfile,
		familyGroupId: null,
		homeClinicId: null,
		mergedIntoPatientId: null,
		isSynced: false,
		isTrainingSandbox: false,
		version: 1,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
	};
}

describe("rowToPatient: gender из administrativeProfile jsonb (D2)", () => {
	it("прокидывает female из administrativeProfile в Patient.gender", () => {
		const patient = rowToPatient(
			fakeRow({ gender: "female" }),
		);
		assert.equal(patient.gender, "female");
	});

	it("прокидывает male из administrativeProfile в Patient.gender", () => {
		const patient = rowToPatient(fakeRow({ gender: "male" }));
		assert.equal(patient.gender, "male");
	});

	it("прокидывает other из administrativeProfile без подмены", () => {
		const patient = rowToPatient(fakeRow({ gender: "other" }));
		assert.equal(patient.gender, "other");
	});

	it("без пола в jsonb Patient.gender равен null, а не male", () => {
		const patient = rowToPatient(fakeRow({}));
		assert.equal(patient.gender, null);
	});

	it("без administrativeProfile Patient.gender равен null, а не male", () => {
		const patient = rowToPatient(fakeRow(null));
		assert.equal(patient.gender, null);
	});

	it("мусор в jsonb-поле не роняет разбор и даёт null", () => {
		const rawCorruptProfile: Partial<PatientAdministrativeProfile> = JSON.parse('{"gender":42}');
		const patient = rowToPatient(fakeRow(rawCorruptProfile));
		assert.equal(patient.gender, null);
	});
});
