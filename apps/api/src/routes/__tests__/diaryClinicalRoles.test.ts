import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDoctorOrClinicalSigner } from "../diary.js";

describe("Diary Clinical Roles & Doctor Autonomy (Mandates 8e, 8n)", () => {
	it("allows all core clinical dental specialties to sign and lock diaries", () => {
		const clinicalSpecialties = [
			"doctor",
			"therapist",
			"surgeon",
			"orthopedist",
			"orthodontist",
			"periodontist",
			"implantologist",
			"hygienist",
			"radiologist",
		];

		for (const role of clinicalSpecialties) {
			assert.equal(
				isDoctorOrClinicalSigner(role),
				true,
				`Specialty role «${role}» must be permitted to sign and lock diaries without 403`,
			);
		}
	});

	it("allows clinic leadership with medical signing authority and rejects bare non-clinical admin", () => {
		const leadershipRoles = [
			"owner",
			"head_doctor",
			"chief_doctor",
			"chiefdoctor",
			"cmo",
		];

		for (const role of leadershipRoles) {
			assert.equal(
				isDoctorOrClinicalSigner(role),
				true,
				`Leadership role «${role}» must be permitted to sign diaries`,
			);
		}
		assert.equal(
			isDoctorOrClinicalSigner("admin"),
			false,
			"Bare «admin» without clinicalRole or canSignMedicalRecords must NOT be allowed to sign diaries",
		);
		assert.equal(
			isDoctorOrClinicalSigner("admin", { canSignMedicalRecords: true }),
			true,
			"Clinical admin with canSignMedicalRecords must be permitted",
		);
		assert.equal(
			isDoctorOrClinicalSigner("admin", { clinicalRole: "therapist" }),
			true,
			"Admin with clinicalRole=therapist must be permitted",
		);
		assert.equal(
			isDoctorOrClinicalSigner("admin", { canSignMedicalRecords: true, isMedicalWorker: false }),
			false,
			"isMedicalWorker=false must fail-closed even for admin with canSignMedicalRecords",
		);
		assert.equal(
			isDoctorOrClinicalSigner("doctor", { isMedicalWorker: false }),
			false,
			"isMedicalWorker=false must fail-closed",
		);
	});

	it("handles case-insensitive role names gracefully", () => {
		assert.equal(isDoctorOrClinicalSigner("Doctor"), true);
		assert.equal(isDoctorOrClinicalSigner("SURGEON"), true);
		assert.equal(isDoctorOrClinicalSigner("Chief_Doctor"), true);
		assert.equal(isDoctorOrClinicalSigner("ADMIN"), false);
		assert.equal(isDoctorOrClinicalSigner("ADMIN", { canSignMedicalRecords: true }), true);
	});

	it("forbids non-doctor/non-clinical-signer roles from signing medical diaries", () => {
		const nonSignerRoles = [
			"marketer",
			"receptionist",
			"patient",
			"accountant",
			"cashier",
			"assistant",
			"nurse",
			"call_center",
			"guest",
			"",
		];

		for (const role of nonSignerRoles) {
			assert.equal(
				isDoctorOrClinicalSigner(role),
				false,
				`Non-signer role «${role}» must not be authorized to sign diaries`,
			);
		}
	});
});
