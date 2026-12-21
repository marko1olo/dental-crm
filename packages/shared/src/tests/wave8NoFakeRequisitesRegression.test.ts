import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createCadesBesDetachedSignature,
	cadesBesSignatureSchema,
} from "../egisz/egiszCryptoProEngine.js";
import { DEFAULT_CLINIC_PROFILE_1C } from "../finance/commerceMl209/types.js";
import { DEFAULT_CLINIC_FISCAL_REQUISITES } from "../fiscal/fiscalReconciliationStatement.js";
import { formatSeniorNurseDisposalActData } from "../mdlp/nurseDisposalAct.js";
import { clinicProfileOnboardingSchema } from "../onboarding/schemas.js";
import { DEFAULT_CLINIC_LEGAL } from "../sanpin/engine/sanpinNorms.js";
import { generateRetroactiveSanpinBatch } from "../sanpin/retroactiveSanpinBatchEngine.js";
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
import type { DoctorShiftAppointment } from "../doctor-portal/shiftEngine/doctorShiftTypes.js";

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
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.kpp, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.address, "");
		assert.equal(DEFAULT_CLINIC_LEGAL.ogrn, "");
		assert.notEqual(DEFAULT_CLINIC_LEGAL.ogrn, "1027700123456");
		assert.equal(DEFAULT_CLINIC_LEGAL.address, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicAddress, "");
	});

	it("formatSeniorNurseDisposalActData leaves organizationAddress empty when omitted", () => {
		const act = formatSeniorNurseDisposalActData({ items: [] });
		assert.equal(act.organizationAddress, "");
		assert.equal(act.organizationInn, "");
	});

	it("generateRetroactiveSanpinBatch never injects phantom organizationId UUID", () => {
		const batch = generateRetroactiveSanpinBatch({
			startDate: "2026-08-01",
			endDate: "2026-08-02",
			seed: 42,
		});
		for (const rec of batch.refrigeratorRecords) {
			assert.equal(rec.organizationId, "");
			assert.notEqual(rec.organizationId, "00000000-0000-0000-0000-000000000001");
		}
	});

	it("PEP signing helpers omit fake SNILS 123-456-789 00 when doctorSnils is missing", () => {
		const appointments: DoctorShiftAppointment[] = [
			{
				id: "apt-1",
				patientId: "pat-1",
				patientName: "Тестовый Пациент",
				doctorId: "doc-1",
				doctorName: "Врач Тестов",
				chairName: "Кресло 1",
				startsAtIso: "2026-09-01T09:00:00.000Z",
				endsAtIso: "2026-09-01T09:30:00.000Z",
				durationMinutes: 30,
				status: "completed",
				emrCard043uStatus: "pending_signature",
				totalAmountKopecks: 0,
				paidAmountKopecks: 0,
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

	it("CAdES-BES rejects DOCTOR without SNILS and accepts CLINIC_MO without fake zero SNILS", () => {
		const xml = "<ClinicalDocument xmlns=\"urn:hl7-org:v3\"/>";
		assert.throws(
			() =>
				createCadesBesDetachedSignature({
					canonicalXml: xml,
					certificate: "CN=Врач Без СНИЛС, OGRN=1157746123457",
					signerRole: "DOCTOR",
				}),
			/СНИЛС/,
		);

		const moSig = createCadesBesDetachedSignature({
			canonicalXml: xml,
			certificate: "CN=ООО Клиника, OGRN=1157746123457",
			signerRole: "CLINIC_MO",
		});
		assert.equal(moSig.signerSnils, undefined);
		assert.notEqual(moSig.signerSnils, "00000000000");

		const doctorSchemaCheck = cadesBesSignatureSchema.safeParse({
			...moSig,
			signerRole: "DOCTOR",
		});
		assert.equal(doctorSchemaCheck.success, false);
	});
});
