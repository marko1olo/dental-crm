import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildA4PatientRequisites } from "./a4ClinicPatientDefaults.js";
import type { Patient } from "@dental/shared";

/**
 * D2 (S18-2): печатные реквизиты А4 не имеют права молча превращать
 * null/«other» в «male». Известный пол проходит насквозь; неизвестный
 * остаётся неизвестным (null) — таблица паспорта покажет «—».
 */

const ORG_ID = "4a3420d1-6ffb-4459-bd8f-7f7087f5e191";

function existingPatient(overrides: Partial<Patient>): Patient {
	return {
		id: "5755a8aa-73e3-40ce-9faf-e7bebe399cd4",
		organizationId: ORG_ID,
		status: "active",
		fullName: "Иванова Анна Петровна",
		birthDate: "1990-01-01",
		gender: null,
		phone: null,
		email: null,
		notes: null,
		allergies: null,
		somaticNotes: null,
		isAnonymous: false,
		anonymousCode: null,
		administrativeProfile: null,
		familyGroupId: null,
		mergedIntoPatientId: null,
		balanceRub: 0,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	} as Patient;
}

describe("buildA4PatientRequisites: без silent null→male (D2)", () => {
	it("существующий пациент female отображается female (верхнеуровневое поле)", () => {
		const req = buildA4PatientRequisites(
			existingPatient({ gender: "female" }),
		);
		assert.equal(req.gender, "female");
	});

	it("существующий пациент male отображается male", () => {
		const req = buildA4PatientRequisites(existingPatient({ gender: "male" }));
		assert.equal(req.gender, "male");
	});

	it("unknown (null) у существующего пациента НЕ подменяется на male", () => {
		const req = buildA4PatientRequisites(existingPatient({ gender: null }));
		assert.notEqual(req.gender, "male");
		assert.equal(req.gender, null);
	});

	it("other у существующего пациента НЕ подменяется на male", () => {
		const req = buildA4PatientRequisites(existingPatient({ gender: "other" }));
		assert.notEqual(req.gender, "male");
	});

	it("пол берётся из administrativeProfile, когда верхнеуровневого нет", () => {
		const req = buildA4PatientRequisites(
			existingPatient({
				gender: null,
				administrativeProfile: { gender: "female" },
			}),
		);
		assert.equal(req.gender, "female");
	});

	it("заполненный блок реквизитов: female проходит насквозь", () => {
		const req = buildA4PatientRequisites({
			fullName: "Иванова Анна Петровна",
			gender: "female",
			passportSeries: "1234",
			passportNumber: "567890",
			passportIssuedBy: "ОВД",
		});
		assert.equal(req.gender, "female");
	});

	it("заполненный блок реквизитов: отсутствующий пол не становится male", () => {
		const req = buildA4PatientRequisites({
			fullName: "Иванова Анна Петровна",
			passportSeries: "1234",
			passportNumber: "567890",
			passportIssuedBy: "ОВД",
		});
		assert.notEqual(req.gender, "male");
	});
});
