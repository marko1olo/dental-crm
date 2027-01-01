import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { requireAuthTokenSecret } from "../../accessGuard.js";
import { db } from "../../db/client.js";
import {
	organizations,
	patientConsents,
	patients,
} from "../../db/schema.js";
import { portalRoutes } from "../../routes/portal/index.js";
import { registerConsentRoutes } from "../../routes/consents/index.js";
import { issuePepSmsOtpInTx } from "../../routes/documents/pepOtpCore.js";
import {
	createSignatureRecord,
	validateSignaturePng,
} from "../../services/portalBudget/pepSignatureEngine.js";
import { buildOfficialPepAttestationSvg } from "../../services/medlegal/signingEngine/signingEngine.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "portalConsentsAutonomy";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const PATIENT_ID = fixtureUuid(FIXTURE, 2);
const PATIENT_PHONE = "+7 913 770-99-88";

describe("Patient Portal Consents Autonomy (Mandates 8e, 8i, 8k)", () => {
	let app: FastifyInstance;
	let validToken: string;
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "development";
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "portal-autonomy-test-secret-32-chars-key!";

		validToken = signToken(
			{
				sub: PATIENT_ID,
				organizationId: ORG_ID,
				kind: "portal",
			},
			requireAuthTokenSecret(),
			3600,
		);

		app = Fastify({ logger: false });
		await app.register(portalRoutes, { prefix: "/api/portal" });
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_ID,
				name: "Стоматология ДЕНТЕ Автономия Согласий",
			});

			await db.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Иванов Иван Иванович",
				phone: PATIENT_PHONE,
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await app.close();
		for (const key of Object.keys(process.env)) {
			if (!(key in originalEnv)) delete process.env[key];
		}
		Object.assign(process.env, originalEnv);
	});

	test("Test 1: POST /api/portal/consents/pd_152/sign rejects empty body or unsigned portal_pep (no PEP bypass)", async () => {

		const res = await app.inject({
			method: "POST",
			url: "/api/portal/consents/pd_152/sign",
			headers: {
				authorization: `Bearer ${validToken}`,
				"x-forwarded-for": "10.0.0.15",
			},
			payload: {},
		});

		assert.equal(res.statusCode, 400);
		assert.equal(res.json<{ error: string }>().error, "SignatureMethodRequired");

		const resPepWithoutProof = await app.inject({
			method: "POST",
			url: "/api/portal/consents/pd_152/sign",
			headers: {
				authorization: `Bearer ${validToken}`,
			},
			payload: { signatureMethod: "portal_pep" },
		});
		assert.equal(resPepWithoutProof.statusCode, 403);
		assert.equal(resPepWithoutProof.json<{ error: string }>().error, "RemoteOtpRequired");

		const resXssSvg = await app.inject({
			method: "POST",
			url: "/api/portal/consents/pd_152/sign",
			headers: {
				authorization: `Bearer ${validToken}`,
			},
			payload: {
				signatureMethod: "touch_screen",
				signatureSvg: `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><path d="M0 0"/></svg>`,
			},
		});
		assert.equal(resXssSvg.statusCode, 400);

		const validSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><path d="M10 30 L80 20 L150 40" stroke="#111827" fill="none"/></svg>`;
		const resRemoteTouch = await app.inject({
			method: "POST",
			url: "/api/portal/consents/pd_152/sign",
			headers: {
				authorization: `Bearer ${validToken}`,
			},
			payload: {
				signatureMethod: "touch_screen",
				signatureSvg: validSvg,
			},
		});
		assert.equal(resRemoteTouch.statusCode, 403);
		assert.equal(resRemoteTouch.json<{ error: string }>().error, "RemoteOtpRequired");

		const consentsInDb = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(patientConsents)
				.where(
					and(
						eq(patientConsents.patientId, PATIENT_ID),
						eq(patientConsents.kind, "pd_152"),
					),
				),
		);
		assert.equal(consentsInDb.length, 0, "Unsigned or remote touch_screen requests must not persist consent");

		const issuedOtp = await withFixtureTenant(ORG_ID, (tx) =>
			issuePepSmsOtpInTx({
				tx,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				phone: PATIENT_PHONE,
				dedupeScopeKey: "pd_152_test",
				smsBody: (code) => `Код: ${code}`,
				enforceCooldown: false,
			}),
		);
		assert.equal(issuedOtp.status, "sent");
		if (issuedOtp.status !== "sent") return;

		const resValidOtp = await app.inject({
			method: "POST",
			url: "/api/portal/consents/pd_152/sign",
			headers: {
				authorization: `Bearer ${validToken}`,
			},
			payload: {
				signatureMethod: "sms_otp",
				pepCode: issuedOtp.otpCode,
				signatureSvg: validSvg,
			},
		});
		assert.equal(resValidOtp.statusCode, 200);
		const bodyOtp = resValidOtp.json<{
			success: boolean;
			documentId: string;
			signatureMethod: string;
			integrityHash: string;
			signatureSvg: string;
		}>();
		assert.equal(bodyOtp.success, true);
		assert.equal(bodyOtp.signatureMethod, "sms_otp");
		assert.equal(bodyOtp.integrityHash.length, 64);
		assert.ok(bodyOtp.signatureSvg.includes("<path"));

		const docHtmlRes = await app.inject({
			method: "GET",
			url: `/api/portal/documents/${bodyOtp.documentId}/html`,
			headers: { authorization: `Bearer ${validToken}` },
		});
		assert.equal(docHtmlRes.statusCode, 200);
		assert.ok(docHtmlRes.body.includes("<!DOCTYPE html>"));
	});

	test("Test 2: POST /api/portal/consents/id_treatment_general/sign rejects signatureMethod: 'paper_physical' from patient portal (403)", async () => {

		const res = await app.inject({
			method: "POST",
			url: "/api/portal/consents/id_treatment_general/sign",
			remoteAddress: "10.0.0.22",
			headers: {
				authorization: `Bearer ${validToken}`,
			},
			payload: {
				signatureMethod: "paper_physical",
			},
		});

		assert.equal(res.statusCode, 403);
		assert.equal(res.json<{ error: string }>().error, "PaperSignatureStaffOnly");

		const consentsInDb = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(patientConsents)
				.where(
					and(
						eq(patientConsents.patientId, PATIENT_ID),
						eq(patientConsents.kind, "id_treatment_general"),
					),
				),
		);
		assert.equal(consentsInDb.length, 0, "Patient portal token must never record paper_physical consent");
	});

	test("Test 3: pepSignatureEngine supports both Canvas PNG and SigningEngine PEP SVG stamps without fake fallbacks", () => {
		const attestationSvg = buildOfficialPepAttestationSvg({
			signerName: "Иванов Иван Иванович",
			signedAtLabel: "2026-10-13T10:00:00.000Z",
			phoneMasked: "+***1234",
			legalSignatureClass: "pep_63fz_portal",
		});
		const pepDataUrl = `data:image/svg+xml;base64,${Buffer.from(attestationSvg, "utf-8").toString("base64")}`;
		assert.ok(pepDataUrl.startsWith("data:image/svg+xml;base64,"));

		const validation = validateSignaturePng(pepDataUrl);
		assert.equal(validation.valid, true);

		const emptyValidation = validateSignaturePng("");
		assert.equal(emptyValidation.valid, false);
		assert.equal(emptyValidation.error, "InvalidSignature");

		const decodedSvg = Buffer.from(
			pepDataUrl.replace("data:image/svg+xml;base64,", ""),
			"base64",
		).toString("utf-8");
		assert.ok(decodedSvg.includes("ПРОСТОЙ ЭЛЕКТРОННОЙ ПОДПИСЬЮ"));
		assert.ok(decodedSvg.includes("Иванов Иван Иванович"));

		const record = createSignatureRecord({
			signaturePng: "",
			signedByName: "Петрова Анна Сергеевна",
			clientIp: "127.0.0.1",
			ipHash: "abc123",
			signedAtIso: "2026-10-13T12:00:00.000Z",
			documentHash: "deadbeef",
			verifiedPepAttestation: true,
		});
		assert.ok(record.signaturePng.startsWith("data:image/svg+xml;base64,"));
	});

	test("Test 4: POST /api/public/consents/sign is exempt from Idempotency-Key requirement under idempotencyPlugin", async () => {

		const idemApp = await createIdempotentTenantTestApp();
		await registerConsentRoutes(idemApp);
		try {
			const publicToken = signToken(
				{ scope: "consent_share", pid: PATIENT_ID, oid: ORG_ID, kind: "informed_consent" },
				requireAuthTokenSecret(),
				3600,
			);
			const res = await idemApp.inject({
				method: "POST",
				url: "/api/public/consents/sign",
				payload: {
					token: publicToken,
					signatureType: "patient_portal",
				},
			});
			assert.equal(res.statusCode, 201, res.body);
			const body = JSON.parse(res.body) as { success: boolean };
			assert.equal(body.success, true);
		} finally {
			await idemApp.close();
		}
	});
});
