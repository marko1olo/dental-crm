/**
 * Unit tests for documentIssueSignatureAttestationSchema & issueDocumentSchema verificationClass rules.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	documentIssueSignatureAttestationSchema,
	documentIssueVerificationClassSchema,
	issueDocumentSchema,
} from "../schemas/paymentRefundAndGeneratedDocSchemas.js";

const BASE_ATTESTATION = {
	mode: "simple_electronic_signature" as const,
	signedAt: "2026-12-30T10:00:00.000Z",
	recipientFullName: "Пациент Тестов",
	recipientRole: "пациент",
	staffFullName: "Врач Тестов",
	staffRole: "doctor",
	identityChecked: true,
	documentOpenedAndChecked: true as const,
	recipientSigned: true as const,
	clinicRepresentativeSigned: true as const,
};

describe("documentIssueSignatureAttestationSchema verificationClass", () => {
	it("exposes the 3 canonical verification classes", () => {
		assert.deepEqual(documentIssueVerificationClassSchema.options, [
			"touch_vector_advisory",
			"otp_verified",
			"qualified_ukep",
		]);
		assert.equal(documentIssueVerificationClassSchema.safeParse("sms_magic").success, false);
	});

	it("preserves backward compatibility when verificationClass is omitted", () => {
		for (const mode of [
			"paper_signed",
			"simple_electronic_signature",
			"enhanced_non_qualified_electronic_signature",
			"qualified_electronic_signature",
		] as const) {
			const okRes = documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode,
				identityChecked: true,
			});
			assert.equal(okRes.success, true, `mode=${mode} with identityChecked=true must pass`);

			const badRes = documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode,
				identityChecked: false,
			});
			assert.equal(badRes.success, false, `mode=${mode} without verificationClass must reject identityChecked=false`);
		}
	});

	it("allows identityChecked=false only for touch_vector_advisory with simple_electronic_signature", () => {
		const falseRes = documentIssueSignatureAttestationSchema.safeParse({
			...BASE_ATTESTATION,
			mode: "simple_electronic_signature",
			verificationClass: "touch_vector_advisory",
			identityChecked: false,
		});
		assert.equal(falseRes.success, true);
		assert.equal(falseRes.data.identityChecked, false);
		assert.equal(falseRes.data.verificationClass, "touch_vector_advisory");

		const trueRes = documentIssueSignatureAttestationSchema.safeParse({
			...BASE_ATTESTATION,
			mode: "simple_electronic_signature",
			verificationClass: "touch_vector_advisory",
			identityChecked: true,
		});
		assert.equal(trueRes.success, true);

		for (const wrongMode of [
			"paper_signed",
			"enhanced_non_qualified_electronic_signature",
			"qualified_electronic_signature",
		] as const) {
			const mismatch = documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode: wrongMode,
				verificationClass: "touch_vector_advisory",
				identityChecked: false,
			});
			assert.equal(mismatch.success, false, `touch_vector_advisory must reject mode=${wrongMode}`);
		}
	});

	it("keeps strict identityChecked=true and mode alignment for otp_verified and qualified_ukep", () => {
		assert.equal(
			documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode: "simple_electronic_signature",
				verificationClass: "otp_verified",
				identityChecked: true,
			}).success,
			true,
		);
		assert.equal(
			documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode: "enhanced_non_qualified_electronic_signature",
				verificationClass: "otp_verified",
				identityChecked: true,
			}).success,
			true,
		);
		assert.equal(
			documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode: "simple_electronic_signature",
				verificationClass: "otp_verified",
				identityChecked: false,
			}).success,
			false,
		);
		assert.equal(
			documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode: "paper_signed",
				verificationClass: "otp_verified",
				identityChecked: true,
			}).success,
			false,
		);
		assert.equal(
			documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode: "qualified_electronic_signature",
				verificationClass: "otp_verified",
				identityChecked: true,
			}).success,
			false,
		);

		assert.equal(
			documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode: "qualified_electronic_signature",
				verificationClass: "qualified_ukep",
				identityChecked: true,
			}).success,
			true,
		);
		assert.equal(
			documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode: "qualified_electronic_signature",
				verificationClass: "qualified_ukep",
				identityChecked: false,
			}).success,
			false,
		);
		assert.equal(
			documentIssueSignatureAttestationSchema.safeParse({
				...BASE_ATTESTATION,
				mode: "simple_electronic_signature",
				verificationClass: "qualified_ukep",
				identityChecked: true,
			}).success,
			false,
		);
	});

	it("preserves .strict() rejection of unknown fields and validates issueDocumentSchema wrapper", () => {
		const extraField = documentIssueSignatureAttestationSchema.safeParse({
			...BASE_ATTESTATION,
			bypassOtp: true,
		});
		assert.equal(extraField.success, false);

		const issueOk = issueDocumentSchema.safeParse({
			signatureAttestation: {
				...BASE_ATTESTATION,
				verificationClass: "otp_verified",
			},
			pepCode: "123456",
		});
		assert.equal(issueOk.success, true);

		const issueBad = issueDocumentSchema.safeParse({
			signatureAttestation: {
				...BASE_ATTESTATION,
				identityChecked: false,
			},
		});
		assert.equal(issueBad.success, false);
	});
});
