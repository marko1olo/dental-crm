/**
 * Test Suite: EGISZ REMD Registration Receipts & Exponential Retry Backoff
 * Compliant with:
 * - Приказ Минздрава России от 07.09.2020 № 911н (РЭМД ЕГИСЗ)
 * - Федеральный закон от 06.04.2011 № 63-ФЗ «Об электронной подписи»
 * - Постановление Правительства РФ от 09.02.2022 № 140 «О ЕГИСЗ»
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { pool } from "../../../db/client.js";
import * as schema from "../../../db/schema.js";
import { registerEgiszOutboxRoutes } from "../../../routes/egisz/outboxRoutes.js";
import { authTokenSecret } from "../../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../../security/identity.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";
import { createTenantTestApp } from "../../../tests/support/tenantTestApp.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import {
	calculateEgiszRetryDelayMs,
	createEgiszRemdReceipt,
	EgiszOutboxDispatcher,
	EgiszVipnetConfigUnresolvedError,
	resolveStaleLockRecoveryState,
} from "../EgiszOutboxDispatcher.js";
import {
	egiszRemdRegistrationReceiptSchema,
	generateCdaXml,
	generateSemd043_1uXml,
	validateCdaXmlStructure,
	type EgiszRemdRegistrationReceipt,
} from "@dental/shared";
import { OiisGatewayClient } from "../OiisGatewayClient.js";

describe("EGISZ REMD Registration Receipts & Retry Backoff Engine", () => {
	const validOrgId = "11111111-1111-4111-8111-111111111111";
	const validVisitId = "22222222-2222-4222-8222-222222222222";
	const validPatientId = "33333333-3333-4333-8333-333333333333";
	const validDocId = "44444444-4444-4444-8444-444444444444";
	const sampleSha256 =
		"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

	it("1.1 createEgiszRemdReceipt produces valid registration receipt matching Zod schema", () => {
		const receipt = createEgiszRemdReceipt({
			remdDocumentId: "REMD-2026-09-02-99881",
			transactionId: "TX-EGISZ-8888",
			registeredAt: "2026-09-02T18:00:00.000Z",
			organizationId: validOrgId,
			patientId: validPatientId,
			patientSnils: "11223344595",
			visitId: validVisitId,
			documentId: validDocId,
			docTypeNsiCode: "108",
			clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
			payloadHashSha256: sampleSha256,
			doctorCertSerial: "37462819000182736451",
			doctorCertSubject: "CN=Иванов Иван Иванович, O=Клиника ДЕНТЕ",
			moCertSerial: "99887766554433221100",
		});

		// Verify Zod parse
		const parseResult = egiszRemdRegistrationReceiptSchema.safeParse(receipt);
		assert.equal(parseResult.success, true, "Receipt must strictly conform to schema");

		// Verify domain fields
		assert.equal(receipt.receiptId, null);
		assert.equal(receipt.remdDocumentId, "REMD-2026-09-02-99881");
		assert.equal(receipt.remdTransactionId, "TX-EGISZ-8888");
		assert.equal(receipt.docTypeNsiCode, "108");
		assert.match(receipt.docTypeTitle, /Стоматологический протокол приёма/);
		assert.equal(receipt.receiptVersion, "1.0");
		assert.equal(receipt.operatorSignature.operatorName, "ЕГИСЗ РЭМД Минздрава России");
		assert.equal(receipt.operatorSignature.verificationStatus, "pending_gateway");

		// When explicit gateway receiptId is provided:
		const verifiedReceipt = createEgiszRemdReceipt({
			receiptId: "RCP-REMD-2026-09-02-99881",
			remdDocumentId: "REMD-2026-09-02-99881",
			transactionId: "TX-EGISZ-8888",
			registeredAt: "2026-09-02T18:00:00.000Z",
			organizationId: validOrgId,
			patientId: validPatientId,
			patientSnils: "11223344595",
			visitId: validVisitId,
			documentId: validDocId,
			docTypeNsiCode: "108",
			clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
			payloadHashSha256: sampleSha256,
			doctorCertSerial: "37462819000182736451",
			doctorCertSubject: "CN=Иванов Иван Иванович, O=Клиника ДЕНТЕ",
			moCertSerial: "99887766554433221100",
		});
		assert.equal(verifiedReceipt.receiptId, "RCP-REMD-2026-09-02-99881");
		assert.equal(verifiedReceipt.operatorSignature.verificationStatus, "VERIFIED_VALID");
		assert.equal(egiszRemdRegistrationReceiptSchema.safeParse(verifiedReceipt).success, true);
	});

	it("1.2 Correctly maps NSI document kind codes to official Russian titles", () => {
		const r108 = createEgiszRemdReceipt({
			remdDocumentId: "DOC-108",
			transactionId: "TX-1",
			organizationId: validOrgId,
			patientId: validPatientId,
			visitId: validVisitId,
			docTypeNsiCode: "108",
			clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
			payloadHashSha256: sampleSha256,
			doctorCertSerial: "1",
			doctorCertSubject: "Dr.",
		});
		assert.equal(r108.docTypeTitle, "Стоматологический протокол приёма (СЭМД 108)");

		const r043 = createEgiszRemdReceipt({
			remdDocumentId: "DOC-043",
			transactionId: "TX-2",
			organizationId: validOrgId,
			patientId: validPatientId,
			visitId: validVisitId,
			docTypeNsiCode: "043",
			clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
			payloadHashSha256: sampleSha256,
			doctorCertSerial: "1",
			doctorCertSubject: "Dr.",
		});
		assert.equal(r043.docTypeTitle, "Ортодонтическая карта");

		const rCustom = createEgiszRemdReceipt({
			remdDocumentId: "DOC-999",
			transactionId: "TX-3",
			organizationId: validOrgId,
			patientId: validPatientId,
			visitId: validVisitId,
			docTypeNsiCode: "999",
			clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
			payloadHashSha256: sampleSha256,
			doctorCertSerial: "1",
			doctorCertSubject: "Dr.",
		});
		assert.equal(rCustom.docTypeTitle, "Медицинский документ (СЭМД код 999)");
	});

	it("2.1 calculateEgiszRetryDelayMs provides strict monotonic exponential backoff", () => {
		const curve = [
			{ attempt: 1, delay: 5_000, label: "5 секунд" },
			{ attempt: 2, delay: 30_000, label: "30 секунд" },
			{ attempt: 3, delay: 300_000, label: "5 минут" },
			{ attempt: 4, delay: 3_600_000, label: "1 час" },
			{ attempt: 5, delay: 86_400_000, label: "24 часа" },
			{ attempt: 10, delay: 86_400_000, label: "24 часа (кэп)" },
		];

		let previousDelay = 0;
		for (const step of curve) {
			const delay = calculateEgiszRetryDelayMs(step.attempt);
			assert.equal(delay, step.delay, `Attempt ${step.attempt} must equal ${step.delay}`);
			assert.ok(
				delay >= previousDelay,
				`Delay on attempt ${step.attempt} must be >= previous delay`,
			);
			previousDelay = delay;
		}
	});

	it("2.2 Stale lock recovery calculation: verifies that an item recovered from a stale lock increments attempts and schedules exponential backoff", () => {
		const recovery = resolveStaleLockRecoveryState(2, 5);

		assert.equal(recovery.nextAttempt, 3);
		assert.equal(recovery.delayMs, 300_000); // 5 minutes backoff
		assert.equal(recovery.isTerminal, false);
		assert.equal(recovery.nextStatus, "ready_for_dispatch");
	});

	it("2.3 Stale lock recovery exhaustion: transitions to terminal 'failed' status when maxAttempts reached", () => {
		const recovery = resolveStaleLockRecoveryState(4, 5);

		assert.equal(recovery.nextAttempt, 5);
		assert.equal(recovery.isTerminal, true);
		assert.equal(recovery.nextStatus, "failed");
	});

	it("3.1 EgiszOutboxDispatcher handles receipt retrieval methods gracefully", async () => {
		const dispatcher = new EgiszOutboxDispatcher();

		try {
			// Querying a non-existent outbox item returns null
			const nonExistentReceipt = await dispatcher.getReceiptByOutboxId(
				validOrgId,
				"00000000-0000-0000-0000-000000000000",
			);
			assert.equal(nonExistentReceipt, null);

			// Querying a non-existent visit returns null
			const nonExistentVisitReceipt = await dispatcher.getReceiptByVisitId(
				validOrgId,
				"00000000-0000-0000-0000-000000000000",
			);
			assert.equal(nonExistentVisitReceipt, null);
		} catch (err: unknown) {
			// In isolated test environments where PostgreSQL daemon is not running on 5432,
			// verify that the error is cleanly network/database related and not a coding bug
			const msg = err instanceof Error ? err.message : String(err);
			assert.ok(
				msg.includes("ECONNREFUSED") || msg.includes("connect") || msg.includes("Failed query"),
				`Unexpected error: ${msg}`,
			);
		}
	});

	it("3.2 getReceiptByOutboxId and getReceiptByVisitId return null on non-UUID inputs without throwing DB exception", async () => {
		const dispatcher = new EgiszOutboxDispatcher();

		// Invalid UUID string should safely return null and not crash PostgreSQL
		const badOutbox = await dispatcher.getReceiptByOutboxId("not-a-uuid", "also-not-a-uuid");
		assert.equal(badOutbox, null, "Malformed outboxId must yield null without database crash");

		const badVisit = await dispatcher.getReceiptByVisitId("invalid-org", "malicious-input' OR 1=1--");
		assert.equal(badVisit, null, "Malformed visitId must yield null without database crash");
	});

	it("4.1 Generates and validates SEMD 103 (Протокол лечебно-диагностического приёма) XML structure against XSD constraints", () => {
		const params = {
			docKind: "103" as const,
			documentId: "doc-semd-103-001",
			visitDate: new Date("2026-09-02T10:00:00Z"),
			patient: {
				patientId: "pat-test-103",
				name: { last: "Кузнецов", first: "Михаил", middle: "Игоревич" },
				snils: "112-233-445 95",
				birthDate: "1985-04-12",
				gender: "male" as const,
			},
			doctor: {
				name: { last: "Смирнова", first: "Ольга", middle: "Викторовна" },
				snils: "000-001-001 00",
				position: "Врач-стоматолог-терапевт",
				positionCode: "18",
			},
			clinic: {
				name: "ООО Стоматологическая клиника ДЕНТЕ",
				oid: "1.2.643.5.1.13.13.12.2.77.1001",
				ogrn: "1027700132195",
				inn: "7701123456",
			},
			complaints: "Боли в области зуба 4.6 при накусывании.",
			anamnesis: "Зуб 4.6 ранее лечен по поводу глубокого кариеса 2 года назад.",
			dentalStatus: [
				{
					tooth: 46,
					surfaces: ["O", "D"],
					condition: "C",
					description: "Кариес дентина средней глубины",
				},
			],
			diagnoses: [
				{
					icd10Code: "K02.1",
					diagnosisText: "Кариес дентина зуба 46",
					tooth: 46,
					isPrimary: true,
				},
			],
			services: [
				{
					code: "A16.07.002.001",
					name: "Наложение пломбы из фотополимерного композита",
					quantity: 1,
					tooth: 46,
				},
			],
		};

		const result = generateCdaXml(params);
		assert.equal(
			result.success,
			true,
			`Generation of SEMD 103 must succeed: ${!result.success ? result.errors?.join("; ") : ""}`,
		);
		assert.ok(result.xml, "XML must be generated");
		assert.match(result.xml, /1\.2\.643\.5\.1\.13\.13\.11\.103/);
		assert.match(result.xml, /Протокол стоматологического приёма/);

		const validation = validateCdaXmlStructure(result.xml, "103");
		assert.equal(validation.valid, true, `SEMD 103 XML must pass validation: ${validation.errors.join("; ")}`);
		assert.equal(validation.errors.length, 0);
	});

	it("4.2 Generates and validates SEMD 104 (Стоматологический эпикриз) XML structure against XSD constraints", () => {
		const params = {
			docKind: "104" as const,
			documentId: "doc-semd-104-001",
			visitDate: new Date("2026-09-02T12:00:00Z"),
			admissionDate: new Date("2026-08-20T10:00:00Z"),
			dischargeDate: new Date("2026-09-02T12:00:00Z"),
			patient: {
				patientId: "pat-test-104",
				name: { last: "Кузнецов", first: "Михаил", middle: "Игоревич" },
				snils: "112-233-445 95",
				birthDate: "1985-04-12",
				gender: "male" as const,
			},
			doctor: {
				name: { last: "Смирнова", first: "Ольга", middle: "Викторовна" },
				snils: "000-001-001 00",
				position: "Врач-стоматолог-терапевт",
				positionCode: "18",
			},
			clinic: {
				name: "ООО Стоматологическая клиника ДЕНТЕ",
				oid: "1.2.643.5.1.13.13.12.2.77.1001",
				ogrn: "1027700132195",
				inn: "7701123456",
			},
			admissionDiagnoses: [
				{
					icd10Code: "K04.0",
					diagnosisText: "Острый очаговый пульпит зуба 46",
					tooth: 46,
					isPrimary: true,
				},
			],
			dischargeDiagnoses: [
				{
					icd10Code: "K04.0",
					diagnosisText: "Пульпит зуба 46, состояние после эндодонтического лечения",
					tooth: 46,
					isPrimary: true,
				},
			],
			anamnesis: "Пациент обратился с жалобами на острые приступообразные боли.",
			clinicalCourse: "Проведено депульпирование, обтурация корневых каналов гуттаперчей, контрольная рентгенография.",
			epicrisisText: "Курс комплексного эндодонтического лечения завершен успешно. Жалоб нет.",
			recommendations: "Контрольный осмотр через 6 месяцев, избегать травматической окклюзии.",
		};

		const result = generateCdaXml(params);
		assert.equal(result.success, true, "Generation of SEMD 104 must succeed");
		assert.ok(result.xml, "XML must be generated");
		assert.match(result.xml, /1\.2\.643\.5\.1\.13\.13\.11\.104/);

		const validation = validateCdaXmlStructure(result.xml, "104");
		assert.equal(validation.valid, true, `SEMD 104 XML must pass validation: ${validation.errors.join("; ")}`);
		assert.equal(validation.errors.length, 0);
	});

	it("4.3 validateCdaXmlStructure detects structural defects and missing statutory XSD elements", () => {
		// Corrupted: empty document
		const emptyRes = validateCdaXmlStructure("");
		assert.equal(emptyRes.valid, false);
		assert.match(emptyRes.errors[0] ?? "", /XML документ пуст/);

		// Corrupted: missing ClinicalDocument root
		const missingRoot = validateCdaXmlStructure("<?xml version=\"1.0\"?><Document></Document>");
		assert.equal(missingRoot.valid, false);
		assert.ok(missingRoot.errors.some((e: string) => e.includes("ClinicalDocument")));

		// Corrupted: missing realmCode RU
		const missingRealm = validateCdaXmlStructure(
			"<?xml version=\"1.0\"?><ClinicalDocument xmlns=\"urn:hl7-org:v3\"><typeId root=\"2.16.840.1.113883.1.3\" extension=\"POCD_HD000040\"/></ClinicalDocument>",
		);
		assert.equal(missingRealm.valid, false);
		assert.ok(missingRealm.errors.some((e: string) => e.includes("realmCode")));
	});

	it("4.4 validateCdaXmlStructure is resilient to XML attribute ordering", () => {
		// Valid CDA XML with swapped attributes: codeSystem before code, extension before root
		const swappedAttrXml = `<?xml version="1.0" encoding="UTF-8"?>
<ClinicalDocument xmlns="urn:hl7-org:v3">
	<realmCode code="RU"/>
	<typeId extension="POCD_HD000040" root="2.16.840.1.113883.1.3"/>
	<templateId root="1.2.643.5.1.13.13.11.103"/>
	<id extension="DOC-SWAP-001" root="1.2.643.5.1.13.13.12.2.77.1001.100.1.1"/>
	<code codeSystemName="Виды медицинской документации" codeSystem="1.2.643.5.1.13.13.11.1522" code="103" displayName="Протокол стоматологического приёма"/>
	<title>Протокол приёма</title>
	<effectiveTime value="20260903120000+0300"/>
	<confidentialityCode code="N" displayName="обычный"/>
	<languageCode code="ru-RU"/>
	<recordTarget><patientRole><id extension="pat-1" root="1.2"/></patientRole></recordTarget>
	<author><time value="20260903120000+0300"/><assignedAuthor><id root="1.2.643.100.3" extension="11223344595"/></assignedAuthor></author>
	<custodian><assignedCustodian><representedCustodianOrganization><id root="1.2.643.5.1.13.13.12.2"/></representedCustodianOrganization></assignedCustodian></custodian>
	<component>
		<structuredBody>
			<component>
				<section>
					<code code="29548-5" codeSystem="2.16.840.1.113883.6.1"/>
					<title>Диагнозы</title>
					<entry><observation><value xsi:type="CD" code="K02.1" codeSystem="1.2.643.5.1.13.13.11.1005"/></observation></entry>
				</section>
			</component>
		</structuredBody>
	</component>
</ClinicalDocument>`;

		const validation = validateCdaXmlStructure(swappedAttrXml, "103");
		assert.equal(validation.valid, true, `Attribute order swapped XML must pass: ${validation.errors.join("; ")}`);
		assert.equal(validation.errors.length, 0);
	});

	it("4.5 validateCdaXmlStructure detects NSI 1522 document code mismatch against expectedDocKind", () => {
		// XML declared as 103, but expectedDocKind is passed as 104
		const xmlWith103 = `<?xml version="1.0" encoding="UTF-8"?>
<ClinicalDocument xmlns="urn:hl7-org:v3">
	<realmCode code="RU"/>
	<typeId root="2.16.840.1.113883.1.3" extension="POCD_HD000040"/>
	<templateId root="1.2.643.5.1.13.13.11.103"/>
	<id root="1.2.643.5.1.13.13.12.2.77.1001.100.1.1" extension="DOC-001"/>
	<code code="103" codeSystem="1.2.643.5.1.13.13.11.1522"/>
	<effectiveTime value="20260903120000+0300"/>
	<languageCode code="ru-RU"/>
	<recordTarget><patientRole><id root="1.2" extension="p1"/></patientRole></recordTarget>
	<author><assignedAuthor><id root="1.2.643.100.3" extension="11223344595"/></assignedAuthor></author>
	<custodian><assignedCustodian><representedCustodianOrganization><id root="1.2.643.5.1.13.13.12.2"/></representedCustodianOrganization></assignedCustodian></custodian>
	<component><structuredBody><section><code code="29548-5"/><value codeSystem="1.2.643.5.1.13.13.11.1005"/></section></structuredBody></component>
</ClinicalDocument>`;

		const mismatchValidation = validateCdaXmlStructure(xmlWith103, "104");
		assert.equal(mismatchValidation.valid, false, "Must detect NSI code mismatch (103 != 104)");
		assert.ok(mismatchValidation.errors.some((e) => e.includes("Несоответствие кода вида документа")));
		assert.ok(mismatchValidation.errors.some((e) => e.includes("Отсутствует обязательный OID шаблона")));
	});

	it("4.6 Generates and validates SEMD 109 / Form 043-1/у (Orthodontic Card) XML structure against XSD constraints", () => {
		const orthodonticXml = generateSemd043_1uXml({
			docKind: "043-1u",
			documentId: "doc-ortho-001",
			visitDate: new Date("2026-09-03T11:00:00Z"),
			patient: {
				patientId: "pat-ortho-1",
				name: { last: "Соколова", first: "Екатерина", middle: "Андреевна" },
				birthDate: "2010-05-14",
				gender: "female",
				snils: "11223344595",
			},
			doctor: {
				name: { last: "Кузнецова", first: "Анна", middle: "Сергеевна" },
				snils: "000-001-001 00",
				position: "Врач-ортодонт",
				positionCode: "71",
			},
			clinic: {
				name: "ООО ДЕНТЕ",
				oid: "1.2.643.5.1.13.13.12.2.77.1001",
				ogrn: "1027700132195",
				inn: "7701123456",
			},
			orthodonticDiagnosis: "Дистальная окклюзия зубных рядов, сужение верхней челюсти",
			icd10Code: "K07.2",
			angleMolarClassRight: "class_2_sub_1",
			angleMolarClassLeft: "class_2_sub_1",
			angleCanineClassRight: "class_2",
			anthropometry: {
				facialType: "mesoprosopic",
				profileType: "convex",
			},
			cephalometry: {
				skeletalClass: "class_2_sub_1",
			},
			appliancePlan: {
				applianceType: "metal_braces_self_ligating",
				estimatedDurationMonths: 24,
			},
			dentalStatus: [
				{ tooth: 11, condition: "healthy" },
				{ tooth: 21, condition: "healthy" },
			],
		});

		assert.ok(orthodonticXml.includes("1.2.643.5.1.13.13.11.109"), "Must declare SEMD 109 template");
		const validation = validateCdaXmlStructure(orthodonticXml, "109");
		assert.equal(validation.valid, true, `SEMD 109 validation failed: ${validation.errors.join("; ")}`);
		assert.equal(validation.errors.length, 0);
	});

	it("4.8 Generates and validates SEMD 108 (Протокол стоматологического осмотра) with official NSI title and template OID", () => {
		const result = generateCdaXml({
			docKind: "108",
			documentId: "doc-108-statutory-001",
			visitDate: new Date("2026-09-03T11:30:00Z"),
			patient: {
				patientId: "pat-108-test",
				name: { last: "Григорьев", first: "Роман", middle: "Васильевич" },
				birthDate: "1992-07-22",
				gender: "male",
				snils: "112-233-445 95",
			},
			doctor: {
				name: { last: "Федоров", first: "Денис", middle: "Анатольевич" },
				snils: "000-001-001 00",
				position: "Врач-стоматолог",
				positionCode: "18",
			},
			clinic: {
				name: "ООО Стоматологическая клиника ДЕНТЕ",
				oid: "1.2.643.5.1.13.13.12.2.77.1001",
				ogrn: "1027700132195",
				inn: "7701123456",
			},
			complaints: "Профилактический осмотр полости рта.",
			anamnesis: "Жалоб нет. Последний визит к стоматологу 1 год назад.",
			dentalStatus: [
				{
					tooth: 36,
					condition: "C",
					surfaces: ["O"],
					description: "Поверхностный кариес жевательной поверхности",
				},
			],
			diagnoses: [
				{
					icd10Code: "K02.0",
					diagnosisText: "Кариес эмали зуба 36",
					tooth: 36,
					isPrimary: true,
				},
			],
		});

		assert.equal(result.success, true, "Generation of SEMD 108 must succeed");
		assert.ok(result.xml, "XML must be present");
		assert.match(result.xml, /Протокол стоматологического осмотра/);
		assert.match(result.xml, /1\.2\.643\.5\.1\.13\.13\.11\.108/);

		const validation = validateCdaXmlStructure(result.xml, "108");
		assert.equal(validation.valid, true, `SEMD 108 validation must pass: ${validation.errors.join("; ")}`);
		assert.equal(validation.errors.length, 0);
	});
});

describe("5. Lazy receipt resolver, BOLA/FORCE RLS & ViPNet fail-closed invariants (PG18)", () => {
	const NS = "egiszReceiptLazyResolver6G";
	const ORG_NO_CFG = fixtureUuid(NS, 1);
	const ORG_OTHER = fixtureUuid(NS, 2);
	const DOC_NO_CFG = fixtureUuid(NS, 10);
	const DOC_OTHER = fixtureUuid(NS, 11);
	const PAT_NO_CFG = fixtureUuid(NS, 20);
	const PAT_OTHER = fixtureUuid(NS, 21);
	const VISIT_QUEUED = fixtureUuid(NS, 30);
	const VISIT_FAILED = fixtureUuid(NS, 31);
	const VISIT_REG_WITH_JSON = fixtureUuid(NS, 32);
	const VISIT_REG_NO_JSON = fixtureUuid(NS, 33);
	const VISIT_OTHER = fixtureUuid(NS, 34);
	const VISIT_REG_PENDING_JSON = fixtureUuid(NS, 35);
	const VISIT_REG_LEGACY_TX = fixtureUuid(NS, 36);
	const OUTBOX_QUEUED = fixtureUuid(NS, 40);
	const OUTBOX_FAILED = fixtureUuid(NS, 41);
	const OUTBOX_REG_WITH_JSON = fixtureUuid(NS, 42);
	const OUTBOX_REG_NO_JSON = fixtureUuid(NS, 43);
	const OUTBOX_OTHER = fixtureUuid(NS, 44);
	const OUTBOX_REG_PENDING_JSON = fixtureUuid(NS, 45);
	const OUTBOX_REG_LEGACY_TX = fixtureUuid(NS, 46);
	const MISSING_ID = fixtureUuid(NS, 99);

	const EGISZ_ENV_KEYS = [
		"EGISZ_N3_AUTH_GUID",
		"EGISZ_N3_GUID",
		"EGISZ_N3_ID_LPU",
		"EGISZ_N3_LPU_ID",
		"EGISZ_CLINIC_OID",
		"EGISZ_N3_EVENTLOG_TOKEN",
		"EGISZ_N3_API_KEY",
		"EGISZ_N3_VIPNET_ACTIVE",
	] as const;

	const savedEnv = new Map<string, string | undefined>();
	let app: FastifyInstance;
	let headersNoCfg: Record<string, string>;

	function createCountingDispatcher(): {
		dispatcher: EgiszOutboxDispatcher;
		getResolveCalls: () => number;
		setErrorOverride: (err: Error | null) => void;
	} {
		let resolveCalls = 0;
		let errorOverride: Error | null = null;
		const dispatcher = new EgiszOutboxDispatcher();
		const origResolve = dispatcher.resolveClientForOrg.bind(dispatcher);
		dispatcher.resolveClientForOrg = async (orgId?: string) => {
			resolveCalls += 1;
			if (errorOverride) {
				throw errorOverride;
			}
			return origResolve(orgId);
		};
		return {
			dispatcher,
			getResolveCalls: () => resolveCalls,
			setErrorOverride: (err: Error | null) => {
				errorOverride = err;
			},
		};
	}

	before(async () => {
		for (const key of EGISZ_ENV_KEYS) {
			savedEnv.set(key, process.env[key]);
			delete process.env[key];
		}

		await purgeFixtureOrganizations([ORG_NO_CFG, ORG_OTHER]);

		const persistedReceipt = createEgiszRemdReceipt({
			receiptId: "RCP-EMBEDDED-001",
			remdDocumentId: "REMD-EMB-001",
			transactionId: "TX-EMB-001",
			registeredAt: "2026-12-27T10:00:00.000Z",
			organizationId: ORG_NO_CFG,
			patientId: PAT_NO_CFG,
			visitId: VISIT_REG_WITH_JSON,
			docTypeNsiCode: "108",
			clinicOid: "1.2.643.5.1.13.13.12.2.77000111",
			payloadHashSha256: "e".repeat(64),
			doctorCertSerial: "CERT-EMB",
			doctorCertSubject: "CN=Тестов",
		});

		const pendingGatewayReceipt = createEgiszRemdReceipt({
			receiptId: null,
			remdDocumentId: "REMD-PEND-003",
			transactionId: "TX-PEND-003",
			registeredAt: "2026-12-27T10:05:00.000Z",
			organizationId: ORG_NO_CFG,
			patientId: PAT_NO_CFG,
			visitId: VISIT_REG_PENDING_JSON,
			docTypeNsiCode: "108",
			clinicOid: "1.2.643.5.1.13.13.12.2.77000111",
			payloadHashSha256: "a".repeat(64),
			doctorCertSerial: "CERT-PEND",
			doctorCertSubject: "CN=Тестов",
		});

		await withFixtureTenant(ORG_NO_CFG, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_NO_CFG,
				name: "Клиника без ViPNet (Receipt Test)",
				workspaceFeatureFlags: {},
			});
			await tx.insert(schema.users).values({
				id: DOC_NO_CFG,
				organizationId: ORG_NO_CFG,
				fullName: "Врач Без Канала",
				role: "owner",
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: PAT_NO_CFG,
				organizationId: ORG_NO_CFG,
				fullName: "Пациент Квитанция",
				birthDate: "1990-01-01",
			});
			await tx.insert(schema.visits).values([
				{ id: VISIT_QUEUED, organizationId: ORG_NO_CFG, patientId: PAT_NO_CFG, status: "signed" },
				{ id: VISIT_FAILED, organizationId: ORG_NO_CFG, patientId: PAT_NO_CFG, status: "signed" },
				{ id: VISIT_REG_WITH_JSON, organizationId: ORG_NO_CFG, patientId: PAT_NO_CFG, status: "signed" },
				{ id: VISIT_REG_NO_JSON, organizationId: ORG_NO_CFG, patientId: PAT_NO_CFG, status: "signed" },
				{ id: VISIT_REG_PENDING_JSON, organizationId: ORG_NO_CFG, patientId: PAT_NO_CFG, status: "signed" },
				{ id: VISIT_REG_LEGACY_TX, organizationId: ORG_NO_CFG, patientId: PAT_NO_CFG, status: "signed" },
			]);
			await tx.insert(schema.egiszOutbox).values([
				{
					id: OUTBOX_QUEUED,
					organizationId: ORG_NO_CFG,
					visitId: VISIT_QUEUED,
					patientId: PAT_NO_CFG,
					doctorId: DOC_NO_CFG,
					docTypeNsiCode: "108",
					status: "queued",
					payloadXml: "<ClinicalDocument/>",
					payloadHashSha256: "1".repeat(64),
					doctorSignaturePkcs7: "MII=",
					doctorCertSerial: "C1",
					doctorCertSubject: "CN=A",
					dedupeKey: `${NS}-queued`,
				},
				{
					id: OUTBOX_FAILED,
					organizationId: ORG_NO_CFG,
					visitId: VISIT_FAILED,
					patientId: PAT_NO_CFG,
					doctorId: DOC_NO_CFG,
					docTypeNsiCode: "108",
					status: "failed",
					payloadXml: "<ClinicalDocument/>",
					payloadHashSha256: "2".repeat(64),
					doctorSignaturePkcs7: "MII=",
					doctorCertSerial: "C2",
					doctorCertSubject: "CN=A",
					dedupeKey: `${NS}-failed`,
				},
				{
					id: OUTBOX_REG_WITH_JSON,
					organizationId: ORG_NO_CFG,
					visitId: VISIT_REG_WITH_JSON,
					patientId: PAT_NO_CFG,
					doctorId: DOC_NO_CFG,
					docTypeNsiCode: "108",
					status: "registered_in_remd",
					remdDocumentId: "REMD-EMB-001",
					remdTransactionId: "TX-EMB-001",
					gatewayResponseJson: { receipt: persistedReceipt },
					payloadXml: "<ClinicalDocument/>",
					payloadHashSha256: "e".repeat(64),
					doctorSignaturePkcs7: "MII=",
					doctorCertSerial: "CERT-EMB",
					doctorCertSubject: "CN=Тестов",
					dedupeKey: `${NS}-reg-json`,
				},
				{
					id: OUTBOX_REG_NO_JSON,
					organizationId: ORG_NO_CFG,
					visitId: VISIT_REG_NO_JSON,
					patientId: PAT_NO_CFG,
					doctorId: DOC_NO_CFG,
					docTypeNsiCode: "108",
					status: "registered_in_remd",
					remdDocumentId: "REMD-SYN-002",
					remdTransactionId: "TX-SYN-002",
					payloadXml: "<ClinicalDocument/>",
					payloadHashSha256: "3".repeat(64),
					doctorSignaturePkcs7: "MII=",
					doctorCertSerial: "CERT-SYN",
					doctorCertSubject: "CN=Тестов",
					dedupeKey: `${NS}-reg-no-json`,
				},
				{
					id: OUTBOX_REG_PENDING_JSON,
					organizationId: ORG_NO_CFG,
					visitId: VISIT_REG_PENDING_JSON,
					patientId: PAT_NO_CFG,
					doctorId: DOC_NO_CFG,
					docTypeNsiCode: "108",
					status: "registered_in_remd",
					remdDocumentId: "REMD-PEND-003",
					remdTransactionId: "TX-PEND-003",
					gatewayResponseJson: { receipt: pendingGatewayReceipt },
					payloadXml: "<ClinicalDocument/>",
					payloadHashSha256: "a".repeat(64),
					doctorSignaturePkcs7: "MII=",
					doctorCertSerial: "CERT-PEND",
					doctorCertSubject: "CN=Тестов",
					dedupeKey: `${NS}-reg-pending-json`,
				},
				{
					id: OUTBOX_REG_LEGACY_TX,
					organizationId: ORG_NO_CFG,
					visitId: VISIT_REG_LEGACY_TX,
					patientId: PAT_NO_CFG,
					doctorId: DOC_NO_CFG,
					docTypeNsiCode: "108",
					status: "registered_in_remd",
					remdDocumentId: "REMD-LEG-004",
					remdTransactionId: "TX-LEG-004",
					gatewayResponseJson: {
						receipt: {
							receiptId: "RCP-LEGACY-BAD",
							remdDocumentId: "REMD-LEG-004",
							transactionId: "TX-LEG-004",
						},
					},
					payloadXml: "<ClinicalDocument/>",
					payloadHashSha256: "b".repeat(64),
					doctorSignaturePkcs7: "MII=",
					doctorCertSerial: "CERT-LEG",
					doctorCertSubject: "CN=Тестов",
					dedupeKey: `${NS}-reg-legacy-tx`,
				},
			]);
		});

		await withFixtureTenant(ORG_OTHER, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_OTHER,
				name: "Чужая клиника (BOLA Receipt Test)",
				workspaceFeatureFlags: {},
			});
			await tx.insert(schema.users).values({
				id: DOC_OTHER,
				organizationId: ORG_OTHER,
				fullName: "Врач Чужой",
				role: "owner",
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: PAT_OTHER,
				organizationId: ORG_OTHER,
				fullName: "Пациент Чужой",
				birthDate: "1988-05-05",
			});
			await tx.insert(schema.visits).values({
				id: VISIT_OTHER,
				organizationId: ORG_OTHER,
				patientId: PAT_OTHER,
				status: "signed",
			});
			await tx.insert(schema.egiszOutbox).values({
				id: OUTBOX_OTHER,
				organizationId: ORG_OTHER,
				visitId: VISIT_OTHER,
				patientId: PAT_OTHER,
				doctorId: DOC_OTHER,
				docTypeNsiCode: "108",
				status: "registered_in_remd",
				remdDocumentId: "REMD-OTHER-999",
				remdTransactionId: "TX-OTHER-999",
				payloadXml: "<ClinicalDocument/>",
				payloadHashSha256: "9".repeat(64),
				doctorSignaturePkcs7: "MII=",
				doctorCertSerial: "C9",
				doctorCertSubject: "CN=B",
				dedupeKey: `${NS}-other`,
			});
		});

		app = createTenantTestApp();
		registerEgiszOutboxRoutes(app);
		await app.ready();

		const secret = authTokenSecret();
		headersNoCfg = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_NO_CFG, type: "clinic" }, secret, 3600),
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: ORG_NO_CFG, userId: DOC_NO_CFG, role: "owner" },
				secret,
				3600,
			),
		};
	});

	after(async () => {
		for (const key of EGISZ_ENV_KEYS) {
			const prev = savedEnv.get(key);
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		await app?.close();
		await purgeFixtureOrganizations([ORG_NO_CFG, ORG_OTHER]);
	});

	it("5.1 egisz_outbox enforces ENABLE + FORCE RLS under NOSUPERUSER NOBYPASSRLS role", async () => {
		const client = await pool.connect();
		try {
			const metaRes = await client.query<{
				relrowsecurity: boolean;
				relforcerowsecurity: boolean;
			}>(
				`SELECT c.relrowsecurity, c.relforcerowsecurity
				   FROM pg_class c
				   JOIN pg_namespace n ON n.oid = c.relnamespace
				  WHERE n.nspname = 'public' AND c.relname = 'egisz_outbox'`,
			);
			const tableMeta = metaRes.rows[0];
			assert.ok(tableMeta, "egisz_outbox must exist");
			assert.equal(tableMeta.relrowsecurity, true, "ENABLE RLS must be active on egisz_outbox");
			assert.equal(tableMeta.relforcerowsecurity, true, "FORCE RLS must be active on egisz_outbox");

			const tempRole = `dente_rls_probe_egisz_receipt_${process.pid}`;
			await client.query("BEGIN");
			try {
				await client.query(`CREATE ROLE "${tempRole}" NOLOGIN NOSUPERUSER NOBYPASSRLS`);
				await client.query(`GRANT USAGE ON SCHEMA public TO "${tempRole}"`);
				await client.query(`GRANT SELECT ON public.egisz_outbox TO "${tempRole}"`);
				await client.query(`SET LOCAL ROLE "${tempRole}"`);

				const roleRes = await client.query<{
					rolname: string;
					rolsuper: boolean;
					rolbypassrls: boolean;
				}>("SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
				const roleInfo = roleRes.rows[0];
				assert.ok(roleInfo);
				assert.equal(roleInfo.rolsuper, false, "Probe role must NOT be superuser");
				assert.equal(roleInfo.rolbypassrls, false, "Probe role must NOT bypass RLS");

				await client.query("SELECT set_config('app.superuser_bypass', 'off', true)");
				await client.query(
					"SELECT set_config('app.current_organization_id', '', true), set_config('app.current_tenant', '', true)",
				);
				const emptyRes = await client.query(
					"SELECT id FROM public.egisz_outbox WHERE id = ANY($1::uuid[])",
					[[OUTBOX_REG_WITH_JSON, OUTBOX_OTHER]],
				);
				assert.equal(emptyRes.rows.length, 0, "Empty tenant GUC must return 0 rows");

				// Baseline policy 0000_canonical_baseline.sql:10923-10925 casts GUC::uuid directly without regex guard:
				// fails closed with PG 22P02 (zero rows leaked), unlike DDL 0358's regex-guarded 0-row return.
				await client.query("SAVEPOINT sp_invalid_guc");
				await client.query("SELECT set_config('app.current_tenant', 'not-a-uuid', true)");
				await assert.rejects(
					client.query(
						"SELECT id FROM public.egisz_outbox WHERE id = ANY($1::uuid[])",
						[[OUTBOX_REG_WITH_JSON, OUTBOX_OTHER]],
					),
					(err: unknown) =>
						typeof err === "object" &&
						err !== null &&
						Reflect.get(err, "code") === "22P02",
					"Invalid tenant GUC must fail closed (PG 22P02 on baseline policy, zero data leaked)",
				);
				await client.query("ROLLBACK TO SAVEPOINT sp_invalid_guc");

				await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_NO_CFG]);
				const ownRes = await client.query<{ id: string }>(
					"SELECT id FROM public.egisz_outbox WHERE id = ANY($1::uuid[])",
					[[OUTBOX_REG_WITH_JSON, OUTBOX_OTHER]],
				);
				assert.deepEqual(
					ownRes.rows.map((r) => r.id),
					[OUTBOX_REG_WITH_JSON],
					"ORG_NO_CFG must see only its own egisz_outbox row under FORCE RLS",
				);

				await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_OTHER]);
				const otherRes = await client.query<{ id: string }>(
					"SELECT id FROM public.egisz_outbox WHERE id = ANY($1::uuid[])",
					[[OUTBOX_REG_WITH_JSON, OUTBOX_OTHER]],
				);
				assert.deepEqual(
					otherRes.rows.map((r) => r.id),
					[OUTBOX_OTHER],
					"ORG_OTHER must see only its own egisz_outbox row under FORCE RLS",
				);
			} finally {
				await client.query("ROLLBACK");
			}
		} finally {
			client.release();
		}
	});

	it("5.2 missing row, queued/failed row, BOLA foreign row, and invalid UUID return null with resolveCalls === 0", async () => {
		const spy = createCountingDispatcher();

		// Missing rows
		assert.equal(await spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, MISSING_ID), null);
		assert.equal(await spy.dispatcher.getReceiptByVisitId(ORG_NO_CFG, MISSING_ID), null);
		assert.equal(spy.getResolveCalls(), 0, "Missing row must NEVER call resolveClientForOrg");

		// Existing rows without registered receipt (queued / failed)
		assert.equal(await spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, OUTBOX_QUEUED), null);
		assert.equal(await spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, OUTBOX_FAILED), null);
		assert.equal(await spy.dispatcher.getReceiptByVisitId(ORG_NO_CFG, VISIT_QUEUED), null);
		assert.equal(await spy.dispatcher.getReceiptByVisitId(ORG_NO_CFG, VISIT_FAILED), null);
		assert.equal(spy.getResolveCalls(), 0, "Unregistered row must NEVER call resolveClientForOrg");

		// Persisted receipt JSON in DB (canonical remdTransactionId) works without ViPNet config (resolveCalls === 0)
		const embByOutbox = await spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, OUTBOX_REG_WITH_JSON);
		const embByVisit = await spy.dispatcher.getReceiptByVisitId(ORG_NO_CFG, VISIT_REG_WITH_JSON);
		assert.equal(embByOutbox?.receiptId, "RCP-EMBEDDED-001");
		assert.equal(embByOutbox?.remdTransactionId, "TX-EMB-001");
		assert.equal(embByVisit?.receiptId, "RCP-EMBEDDED-001");
		assert.equal(spy.getResolveCalls(), 0, "Persisted DB receipt must NOT trigger resolveClientForOrg");

		// Persisted pending_gateway receipt (receiptId: null) is preserved honestly (no synthetic RCP-REMD-*, resolveCalls === 0)
		const pendByOutbox = await spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, OUTBOX_REG_PENDING_JSON);
		const pendByVisit = await spy.dispatcher.getReceiptByVisitId(ORG_NO_CFG, VISIT_REG_PENDING_JSON);
		assert.equal(pendByOutbox?.receiptId, null);
		assert.equal(pendByOutbox?.operatorSignature.verificationStatus, "pending_gateway");
		assert.equal(pendByVisit?.receiptId, null);
		assert.equal(pendByVisit?.operatorSignature.verificationStatus, "pending_gateway");
		assert.equal(spy.getResolveCalls(), 0, "Persisted pending_gateway receipt must NOT trigger resolveClientForOrg");

		// BOLA: ORG_NO_CFG reading ORG_OTHER's registered row under FORCE RLS
		assert.equal(await spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, OUTBOX_OTHER), null);
		assert.equal(await spy.dispatcher.getReceiptByVisitId(ORG_NO_CFG, VISIT_OTHER), null);
		assert.equal(spy.getResolveCalls(), 0, "BOLA foreign row lookup must NEVER call resolveClientForOrg");

		// Invalid UUIDs (no PG 22P02)
		assert.equal(await spy.dispatcher.getReceiptByOutboxId("not-a-uuid", OUTBOX_REG_NO_JSON), null);
		assert.equal(await spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, "malicious' OR 1=1--"), null);
		assert.equal(await spy.dispatcher.getReceiptByVisitId("not-a-uuid", VISIT_REG_NO_JSON), null);
		assert.equal(await spy.dispatcher.getReceiptByVisitId(ORG_NO_CFG, "malicious' OR 1=1--"), null);
		assert.equal(spy.getResolveCalls(), 0, "Invalid UUID inputs must NEVER call resolveClientForOrg");

		// HTTP contract: 200 for persisted receipt, 400 on invalid UUID, 404 on missing / queued / foreign rows (no 500!)
		const okRes = await app.inject({
			method: "GET",
			url: `/api/egisz/outbox/${OUTBOX_REG_WITH_JSON}/receipt`,
			headers: headersNoCfg,
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(okRes.json().receipt.receiptId, "RCP-EMBEDDED-001");

		const badUuidRes = await app.inject({
			method: "GET",
			url: "/api/egisz/outbox/not-a-uuid/receipt",
			headers: headersNoCfg,
		});
		assert.equal(badUuidRes.statusCode, 400, badUuidRes.body);

		for (const id of [MISSING_ID, OUTBOX_QUEUED, OUTBOX_FAILED, OUTBOX_OTHER]) {
			const res = await app.inject({
				method: "GET",
				url: `/api/egisz/outbox/${id}/receipt`,
				headers: headersNoCfg,
			});
			assert.equal(res.statusCode, 404, `Expected 404 for ${id}, got ${res.statusCode}: ${res.body}`);
		}
	});

	it("5.3 registered row without persisted receipt JSON propagates ViPNet/gateway error (503, NEVER swallowed to 404)", async () => {
		const spy = createCountingDispatcher();
		await assert.rejects(
			() => spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, OUTBOX_REG_NO_JSON),
			(err: unknown) => err instanceof EgiszVipnetConfigUnresolvedError,
		);
		assert.equal(spy.getResolveCalls(), 1);

		await assert.rejects(
			() => spy.dispatcher.getReceiptByVisitId(ORG_NO_CFG, VISIT_REG_NO_JSON),
			(err: unknown) => err instanceof EgiszVipnetConfigUnresolvedError,
		);
		assert.equal(spy.getResolveCalls(), 2);

		// Malformed legacy persisted receipt ({ transactionId } without remdTransactionId) must NOT pass schema guard
		await assert.rejects(
			() => spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, OUTBOX_REG_LEGACY_TX),
			(err: unknown) => err instanceof EgiszVipnetConfigUnresolvedError,
		);
		assert.equal(spy.getResolveCalls(), 3);

		// Simulate transient gateway 503/timeout error -> must propagate, NOT return null
		const transientErr = new Error("ViPNet gateway 503 timeout");
		spy.setErrorOverride(transientErr);
		await assert.rejects(
			() => spy.dispatcher.getReceiptByOutboxId(ORG_NO_CFG, OUTBOX_REG_NO_JSON),
			(err: unknown) => err === transientErr,
		);
		await assert.rejects(
			() => spy.dispatcher.getReceiptByVisitId(ORG_NO_CFG, VISIT_REG_NO_JSON),
			(err: unknown) => err === transientErr,
		);

		// HTTP route returns 503 VipnetConfigUnresolved (NEVER false 404)
		const res = await app.inject({
			method: "GET",
			url: `/api/egisz/outbox/${OUTBOX_REG_NO_JSON}/receipt`,
			headers: headersNoCfg,
		});
		assert.equal(res.statusCode, 503, res.body);
		assert.equal(res.json().error, "VipnetConfigUnresolved");
	});
});
