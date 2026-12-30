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
	FALLBACK_CLINIC_LICENSE_NUMBER,
	FALLBACK_CLINIC_LICENSE_DATE,
	FALLBACK_CLINIC_LICENSE_ISSUER,
} from "../documents/informedConsent1051nModules/constants.js";
import { generateFnsNdflPrintHtml } from "../documents/ndfl/xmlBuilderCore.js";
import { renderUkepDigitalSignatureBlock } from "../documents/renderers/sharedStyles.js";
import {
	createDemonstrationGostSignature,
	generateXadesXmlSignatureBlock,
} from "../cda/signature.js";
import {
	createDeterministicGostCmsTestSignature,
	buildDeterministicGostCmsTestContainer,
} from "../crypto/cadespluginFacade.js";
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

	it("clinicProfileOnboardingSchema requires non-empty clinicName and defaults phone to empty string", () => {
		assert.equal(clinicProfileOnboardingSchema.safeParse({}).success, false);
		assert.equal(clinicProfileOnboardingSchema.safeParse({ clinicName: "   " }).success, false);
		const parsed = clinicProfileOnboardingSchema.parse({ clinicName: "  Клиника Тест  " });
		assert.equal(parsed.clinicName, "Клиника Тест");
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
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicFullName, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicBrandName, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicAddress, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicPhone, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicEmail, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicInn, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicKpp, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.clinicOgrn, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.medicalLicenseNumber, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.medicalLicenseDate, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.medicalLicenseIssuer, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_REQUISITES.chiefDoctorFullName, "");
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

	it("never fabricates MinTsifry CA, cert validity dates, or Moscow 1051n license when omitted", () => {
		assert.equal(FALLBACK_CLINIC_LICENSE_NUMBER, "");
		assert.equal(FALLBACK_CLINIC_LICENSE_DATE, "");
		assert.equal(FALLBACK_CLINIC_LICENSE_ISSUER, "");

		const demoSig = createDemonstrationGostSignature({
			doctorName: "Тестов Врач",
			doctorSnils: "11223344595",
			clinicName: "Клиника Тест",
		});
		const demoIssuer = demoSig.certificateIssuer ?? "";
		assert.equal(demoIssuer.includes("Минцифры"), false);
		assert.equal(demoIssuer.includes("Головной Удостоверяющий"), false);

		const xadesWithoutIssuer = generateXadesXmlSignatureBlock({
			...demoSig,
			certificateIssuer: "",
		});
		assert.equal(xadesWithoutIssuer.includes("Минцифры"), false);
		assert.equal(xadesWithoutIssuer.includes("X509IssuerSerial"), false);
		assert.equal(xadesWithoutIssuer.includes("X509IssuerName"), false);

		const cmsTestSig = createDeterministicGostCmsTestSignature({
			documentId: "doc-1",
			documentKind: "043u",
			documentHashHex: "a".repeat(64),
			doctorFullName: "Тестов Врач",
		});
		assert.equal(cmsTestSig.certificateIssuer.includes("Минцифры"), false);

		const rawDer = buildDeterministicGostCmsTestContainer({
			documentHashSha256Hex: "b".repeat(64),
			doctorFullName: "Тестов Врач",
			certificateSerialNumber: "00AA11BB",
			validFromIso: "2026-01-01",
			validToIso: "2027-01-01",
		});
		assert.equal(rawDer.toString("utf8").includes("Минцифры"), false);

		const ukepBlock = renderUkepDigitalSignatureBlock({
			certificateSerialNumber: "00AA11BB",
		});
		for (const forbidden of [
			"Минцифры",
			"Головной УЦ",
			"Врач-специалист",
			"Удостоверяющий центр:",
			"Срок действия:",
			"Дата и время подписания:",
			"Алгоритм ЭП:",
		]) {
			assert.equal(ukepBlock.includes(forbidden), false, `renderUkepDigitalSignatureBlock leaked "${forbidden}"`);
		}

		const ndflHtml = generateFnsNdflPrintHtml(
			{
				documentNumber: "1",
				documentDate: "2026-03-01",
				taxYear: 2025,
				taxInspectionCode: "7701",
				clinic: { name: "ООО Тест", inn: "7701234560", ogrn: "1027700132195" },
				payer: {
					fullName: { family: "Иванов", given: "Иван" },
					birthDate: "1990-01-01",
				},
				patient: { patientKinshipCode: "1" },
				expenses: { code1AmountRub: 10000, code2AmountRub: 0 },
			},
			{ certificateSerialNumber: "00AA11BB" },
		);
		for (const forbidden of ["Минцифры", "Головной УЦ", "Кем выдан:", "Действителен:"]) {
			assert.equal(ndflHtml.includes(forbidden), false, `generateFnsNdflPrintHtml leaked "${forbidden}"`);
		}
	});
});
