import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildEgiszRemdSubmissionPackage,
	canonicalizeCdaXml,
	type EgiszRemdPackage,
} from "../../services/cda/signature.js";
import {
	OiisGatewayClient,
} from "../../services/egisz/OiisGatewayClient.js";
import {
	appendEgiszAuditLog,
	computeAuditEntryHash,
	computePayloadSha256,
	GENESIS_HASH,
	verifyAuditLogChain,
} from "../../services/egisz/EgiszAuditService.js";

describe("EGISZ REMD Dental SEMD 108 & OIIS Gateway Client Tests", () => {
	const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<ClinicalDocument xmlns="urn:hl7-org:v3" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <typeId root="2.16.840.1.113883.1.3" extension="POCD_HD000040"/>
  <templateId root="1.2.643.5.1.13.13.11.108"/>
  <id root="1.2.643.5.1.13.13.12.2.77.1001" extension="VISIT-2026-001"/>
  <code code="108" codeSystem="1.2.643.5.1.13.13.11.108" displayName="Протокол стоматологической консультации"/>
  <title>Протокол стоматологической консультации</title>
</ClinicalDocument>`;

	it("1.1 Successfully canonicalizes XML removing BOM and normalizing CRLF to LF", () => {
		const dirtyXml = `\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n<ClinicalDocument>\r\n  <id extension="123"/>\r\n</ClinicalDocument>   \r\n`;
		const canonical = canonicalizeCdaXml(dirtyXml);

		assert.ok(!canonical.startsWith("\uFEFF"), "BOM must be stripped");
		assert.ok(!canonical.includes("\r"), "Carriage return CRLF must be normalized to LF");
		assert.ok(canonical.startsWith("<?xml"), "XML declaration preserved");
	});

	it("1.2 Builds compliant REMD submission package with double detached CAdES-BES signatures", () => {
		const pkg = buildEgiszRemdSubmissionPackage({
			documentId: "a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d",
			documentVersion: 1,
			rawXml: sampleXml,
			doctorSignature: {
				signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQExDzANBglghkgBZQMEAgEFADALBgkqhkiG9w0BAQswggE1Bgk...",
				certificateSerialNumber: "20267701001",
				certificateSubject: "Иванов Иван Иванович (Врач-стоматолог)",
				signedAt: "2026-08-19T10:30:00.000Z",
				algorithmOid: "1.2.643.7.1.1.1.1",
			},
			moSignature: {
				signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQExDzANBglghkgBZQMEAgEFADALBgkqhkiG9w0BAQswggE2Bgk...",
				certificateSerialNumber: "20267709999",
				certificateSubject: "ООО ДЕНТЕ (Медицинская организация)",
				signedAt: "2026-08-19T10:35:00.000Z",
				algorithmOid: "1.2.643.7.1.1.1.1",
			},
			patientSnils: "11223344595",
			clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
			clinicOgrn: "1157746123456",
			docTypeNsiCode: "108",
		});

		assert.equal(pkg.documentId, "a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d");
		assert.equal(pkg.documentVersion, 1);
		assert.equal(pkg.metadata.docTypeNsiCode, "108");
		assert.ok(pkg.doctorSignature.signatureBase64);
		assert.ok(pkg.moSignature?.signatureBase64);
	});

	it("1.3 OiisGatewayClient validates patient SNILS checksum and rejects invalid packages", async () => {
		const client = new OiisGatewayClient({ isSandbox: true });

		const invalidPkg = {
			documentId: "a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d",
			documentVersion: 1,
			xmlCanonicalPayload: sampleXml,
			doctorSignature: {
				signatureBase64: "MIIBagYJKoZI...",
				certificateSerialNumber: "123",
				certificateSubject: "Врач",
				signedAt: "2026-08-19T10:00:00.000Z",
				algorithmOid: "1.2.643.7.1.1.1.1",
			},
			metadata: {
				patientSnils: "11111111111", // Invalid checksum
				clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
				docTypeNsiCode: "108",
			},
		};

		const res = await client.sendRemdDocument(invalidPkg);
		assert.equal(res.success, false);
		assert.equal(res.status, "Rejected");
		assert.match(res.errorMessage || "", /СНИЛС/i);
	});

	it("1.4 OiisGatewayClient transmits valid package in sandbox/emulated mode", async () => {
		const client = new OiisGatewayClient({ isSandbox: true });

		const validPkg = {
			documentId: "a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d",
			documentVersion: 1,
			xmlCanonicalPayload: sampleXml,
			doctorSignature: {
				signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQExDzANBglghkgBZQMEAgEFADALBgkqhkiG9w0BAQswggE1Bgk...",
				certificateSerialNumber: "20267701001",
				certificateSubject: "Иванов И.И.",
				signedAt: "2026-08-19T10:00:00.000Z",
				algorithmOid: "1.2.643.7.1.1.1.1",
			},
			metadata: {
				patientSnils: "11223344595", // Valid checksum (sum=95)
				clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
				docTypeNsiCode: "108",
			},
		};

		const res = await client.sendRemdDocument(validPkg);
		assert.equal(res.success, true);
		assert.equal(res.status, "Sent");
		assert.ok(res.transactionId);
		assert.ok(res.remdDocumentId);
	});

	it("1.5 OiisGatewayClient queries document registration status", async () => {
		const client = new OiisGatewayClient({ isSandbox: true });
		const statusRes = await client.getRemdDocumentStatus("REMD-12345678");

		assert.equal(statusRes.status, "Sent");
		assert.match(statusRes.statusDescription || "", /ожидает|шлюз/i);
	});

	it("1.6 Cryptographic hash-chaining verification validates intact ledger", () => {
		const rows = [
			{
				id: "log-1",
				organizationId: "org-1",
				sequenceNumber: 1,
				previousHash: GENESIS_HASH,
				currentHash: "",
				eventType: "REMD_SEMD_DISPATCHED",
				entityType: "egisz_log",
				entityId: "item-1",
				payloadJson: { docId: "123" },
				payloadSha256: "",
				createdAt: "2026-08-19T12:00:00.000Z",
			},
		];

		const firstRow = rows[0];
		assert.ok(firstRow);
		const payloadHash = computePayloadSha256(firstRow.payloadJson);
		firstRow.payloadSha256 = payloadHash;
		firstRow.currentHash = computeAuditEntryHash({
			previousHash: GENESIS_HASH,
			sequenceNumber: 1,
			organizationId: "org-1",
			eventType: "REMD_SEMD_DISPATCHED",
			entityType: "egisz_log",
			entityId: "item-1",
			payloadSha256: payloadHash,
			timestampIso: "2026-08-19T12:00:00.000Z",
		});

		const verification = verifyAuditLogChain(rows);
		assert.equal(verification.valid, true);
		assert.equal(verification.count, 1);
	});

	it("1.7 OiisGatewayClient handles SEMD 101, 104, 108 and foreign citizen documents without SNILS", async () => {
		const client = new OiisGatewayClient({ isSandbox: true });

		for (const docType of ["101", "104", "108"]) {
			const pkg: EgiszRemdPackage = {
				documentId: `DOC-${docType}-TEST-001`,
				documentVersion: 1,
				xmlCanonicalPayload: `<ClinicalDocument xmlns="urn:hl7-org:v3"><code code="${docType}"/></ClinicalDocument>`,
				doctorSignature: {
					signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQExDzAN...",
					certificateSerialNumber: "20267701001",
					certificateSubject: "Лечащий врач",
					signedAt: new Date().toISOString(),
					algorithmOid: "1.2.643.7.1.1.1.1",
				},
				metadata: {
					patientSnils: undefined, // Foreign citizen without SNILS
					clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
					docTypeNsiCode: docType,
				},
			};

			const res = await client.sendRemdDocument(pkg);
			assert.equal(res.success, true, `SEMD ${docType} should be accepted`);
			assert.equal(res.status, "Sent");
			assert.ok(res.transactionId);
		}
	});

	it("1.8 calculateEgiszRetryDelayMs implements exponential backoff delays", async () => {
		const { calculateEgiszRetryDelayMs } = await import("../../services/egisz/EgiszOutboxDispatcher.js");

		assert.equal(calculateEgiszRetryDelayMs(1), 5_000); // 5s
		assert.equal(calculateEgiszRetryDelayMs(2), 30_000); // 30s
		assert.equal(calculateEgiszRetryDelayMs(3), 300_000); // 5m
		assert.equal(calculateEgiszRetryDelayMs(4), 3_600_000); // 1h
		assert.equal(calculateEgiszRetryDelayMs(5), 86_400_000); // 24h
	});

	it("1.9 Verifies unified SNILS, INN, and OGRN validator exports and signature schemas", async () => {
		const {
			isValidSnils,
			normalizeSnils,
			validateInn,
			validateOgrn,
			validateRussianInn,
			validateRussianOgrn,
		} = await import("../../services/cda/validator.js");
		const {
			detachedSignatureSchema,
			egiszRemdPackageSchema,
		} = await import("../../services/cda/signature.js");

		// SNILS normalization & validation
		assert.equal(normalizeSnils("112-233-445 95"), "11223344595");
		assert.equal(isValidSnils("11223344595"), true);
		assert.equal(isValidSnils("00000000000"), false);
		assert.equal(isValidSnils("123"), false);

		// INN validation
		assert.equal(validateInn("7707083893"), true);
		assert.equal(validateInn("500100732259"), true);
		assert.equal(validateInn("7707083894"), false);
		assert.equal(validateRussianInn("7707083893").isValid, true);

		// OGRN validation
		assert.equal(validateOgrn("1027700132195"), true);
		assert.equal(validateOgrn("304500116000157"), true);
		assert.equal(validateOgrn("1027700132194"), false);
		assert.equal(validateRussianOgrn("1027700132195").isValid, true);

		// Signature schemas
		assert.ok(detachedSignatureSchema);
		assert.ok(egiszRemdPackageSchema);
	});

	it("1.10 OiisGatewayClient does not silently enable sandbox via NODE_ENV=test or EGISZ_SANDBOX=1 and sends live fetch with AbortSignal", async () => {
		const prevNodeEnv = process.env.NODE_ENV;
		const prevSandbox = process.env.EGISZ_SANDBOX;
		const originalFetch = globalThis.fetch;
		process.env.NODE_ENV = "test";
		process.env.EGISZ_SANDBOX = "1";

		let seenUrl = "";
		let seenSignal: AbortSignal | undefined;
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			seenUrl = String(input);
			seenSignal = init?.signal ?? undefined;
			return new Response(
				JSON.stringify({
					transactionId: "live-tx-99",
					status: "Registered",
					remdDocumentId: "remd-live-99",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const client = new OiisGatewayClient({ baseUrl: "https://oiis.example.local/v1" });
			assert.equal(client.getConfig().isSandbox, false);

			const res = await client.sendRemdDocument({
				documentId: "d1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d",
				documentVersion: 1,
				xmlCanonicalPayload: sampleXml,
				doctorSignature: {
					signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQExDzAN...",
					certificateSerialNumber: "20267701001",
					certificateSubject: "Врач",
					signedAt: "2026-08-19T10:00:00.000Z",
					algorithmOid: "1.2.643.7.1.1.1.1",
				},
				metadata: {
					patientSnils: "11223344595",
					clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
					docTypeNsiCode: "108",
				},
			});

			assert.equal(seenUrl, "https://oiis.example.local/v1/remd/documents");
			assert.ok(seenSignal instanceof AbortSignal);
			assert.equal(res.success, true);
			assert.equal(res.transactionId, "live-tx-99");
			assert.equal(res.status, "Registered");
		} finally {
			globalThis.fetch = originalFetch;
			if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
			else delete process.env.NODE_ENV;
			if (prevSandbox !== undefined) process.env.EGISZ_SANDBOX = prevSandbox;
			else delete process.env.EGISZ_SANDBOX;
		}
	});
});


