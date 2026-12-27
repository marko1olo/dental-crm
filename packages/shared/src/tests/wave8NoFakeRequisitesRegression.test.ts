import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cadesBesSignatureSchema } from "../egisz/egiszCryptoConstants.js";
import { DEFAULT_CLINIC_PROFILE_1C } from "../finance/commerceMl209/types.js";
import { DEFAULT_CLINIC_FISCAL_REQUISITES } from "../fiscal/fiscalReconciliationStatement.js";
import { clinicProfileOnboardingSchema } from "../onboarding/schemas.js";
import { DEFAULT_CLINIC_LEGAL } from "../sanpin/engine/sanpinNorms.js";
import { DEFAULT_CLINIC_LEGAL_REQUISITES } from "../treatment-plans/engine/contracts/documentContracts.js";
import { paidServiceContract736PayloadSchema } from "../documents/formsContractAndConsents.js";
import {
	initiateBatchEmrSigningSha256,
	verifyAndSignBatchEmrSha256,
} from "../doctor/cockpit/pepSigning.js";
import {
	initiateBatchEmrSigning,
	verifyAndSignBatchEmr,
} from "../doctor-portal/shiftEngine/doctorShiftCore.js";
import type { DoctorShiftAppointment } from "../doctor-portal/shiftEngine/types.js";

describe("Wave 8: packages/shared zero fake requisites, SNILS, addresses & phantom orgId", () => {
	it("paidServiceContract736PayloadSchema does not inject fake KPP 770101001 for IE/default", () => {
		const parsed = paidServiceContract736PayloadSchema.parse({
			contractNumber: "ДОГ-ИП-01",
		});
		assert.equal(parsed.clinicKpp, undefined);
		assert.notEqual(parsed.clinicKpp, "770101001");
	});

	it("clinicProfileOnboardingSchema defaults phone to empty string (no +7 999 000-00-00)", () => {
		const parsed = clinicProfileOnboardingSchema.parse({});
		assert.equal(parsed.phone, "");
		assert.notEqual(parsed.phone, "+7 (999) 000-00-00");
	});

	it("default clinic profiles omit fake INN/KPP/OGRN/Moscow addresses", () => {
		assert.equal(DEFAULT_CLINIC_PROFILE_1C.inn, "");
		assert.equal(DEFAULT_CLINIC_PROFILE_1C.kpp, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.name, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.ogrn, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.kpp, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.address, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.licenseNumber, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.kktRegNumber, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.kktSerialNumber, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.kktModelName, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.fnSerialNumber, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.ofdName, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.chiefExecutiveFullName, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.chiefAccountantFullName, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.defaultCashierFullName, "");
		assert.equal(DEFAULT_CLINIC_LEGAL.ogrn, "");
		assert.notEqual(DEFAULT_CLINIC_LEGAL.ogrn, "1027700123456");
		assert.equal(DEFAULT_CLINIC_LEGAL.address, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicAddress, "");
	});

	it("PEP signing helpers omit fake SNILS 123-456-789 00 when doctorSnils is missing", () => {
		const appointments: DoctorShiftAppointment[] = [
			{
				id: "apt-1",
				patientId: "pat-1",
				patientFullName: "Тестовый Пациент",
				cardNumber: "К-001",
				doctorId: "doc-1",
				doctorFullName: "Врач Тестов",
				chairName: "Кресло 1",
				startsAtIso: "2026-09-01T09:00:00.000Z",
				endsAtIso: "2026-09-01T09:30:00.000Z",
				status: "completed",
				emrCard043uStatus: "pending_signature",
				services: [],
			},
		];

		const shiftSession = initiateBatchEmrSigning({
			doctorId: "doc-1",
			doctorName: "Врач Тестов",
			doctorPhone: "+79001112233",
			appointmentIds: ["apt-1"],
			fixedSecretCode: "123456",
		});
		const shiftResult = verifyAndSignBatchEmr({
			session: shiftSession,
			enteredCode: "123456",
			appointments,
			doctorName: "Врач Тестов",
		});
		assert.equal(shiftResult.success, true);
		assert.equal(shiftResult.updatedAppointments[0]?.emrSignerInfo?.snils, undefined);

		const cockpitSession = initiateBatchEmrSigningSha256({
			doctorId: "doc-1",
			doctorName: "Врач Тестов",
			doctorPhone: "+79001112233",
			appointmentIds: ["apt-1"],
			fixedSecretCode: "123456",
		});
		const cockpitResult = verifyAndSignBatchEmrSha256({
			session: cockpitSession,
			enteredCode: "123456",
			appointments,
			doctorName: "Врач Тестов",
		});
		assert.equal(cockpitResult.success, true);
		assert.equal(cockpitResult.updatedAppointments[0]?.emrSignerInfo?.snils, undefined);
	});

	it("cadesBesSignatureSchema rejects DOCTOR without SNILS and accepts CLINIC_MO without fake zero SNILS", () => {
		const baseSig = {
			signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQExDzANBglghkgBZQMEAgEF",
			certificateSerialNumber: "00A1B2C3D4",
			certificateSubject: "CN=ООО Клиника, OGRN=1157746123457",
			certificateIssuer: "CN=УЦ ФНС России",
			certificateThumbprintSha1: "a".repeat(40),
			certificateThumbprintSha256: "b".repeat(64),
			algorithmOid: "1.2.643.7.1.1.1.1",
			digestAlgorithmOid: "1.2.643.7.1.1.2.2",
			signedAt: "2026-09-01T10:00:00.000Z",
			signatureValueHex: "c".repeat(32),
			messageDigestHex: "d".repeat(64),
			cadesType: "CADES_BES" as const,
			signerOgrn: "1157746123457",
		};

		const moCheck = cadesBesSignatureSchema.safeParse({
			...baseSig,
			signerRole: "CLINIC_MO",
		});
		assert.equal(moCheck.success, true);

		const doctorSchemaCheck = cadesBesSignatureSchema.safeParse({
			...baseSig,
			signerRole: "DOCTOR",
		});
		assert.equal(doctorSchemaCheck.success, false);
	});
});
