import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify from "fastify";
import { organizations, patients, users, visits } from "../../db/schema.js";
import { registerConsentRoutes } from "../../routes/consents/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE = "consentsAutonomyProof";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const DOCTOR_ID = fixtureUuid(FIXTURE, 2);
const PATIENT_ID = fixtureUuid(FIXTURE, 3);
const VISIT_ID = fixtureUuid(FIXTURE, 4);

describe("Consents & Legal Contracts Red Team Autonomy API Proof", () => {
	const prevPublicAppOrigin = process.env.PUBLIC_APP_ORIGIN;

	before(async () => {
		process.env.PUBLIC_APP_ORIGIN = "https://clinic.example.ru";
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника DENTE Юридический Контур",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					role: "doctor",
					fullName: "Д-р Правдолюбов Ю. В.",
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Иванов Иван Иванович",
					phone: "+79991234567",
					administrativeProfile: {
						gender: "male",
					},
				})
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		if (prevPublicAppOrigin === undefined) delete process.env.PUBLIC_APP_ORIGIN;
		else process.env.PUBLIC_APP_ORIGIN = prevPublicAppOrigin;
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. GET /api/patients/:patientId/consents returns structured patient consents", async () => {
		const app = Fastify();
		await registerConsentRoutes(app);

		const token = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" }, authTokenSecret());

		const res = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: {
				authorization: `Bearer ${token}`,
			},
		});

		assert.strictEqual(res.statusCode, 200);
		const body = res.json();
		assert.ok(Array.isArray(body.consents), "Consents field must be an array");
	});

	it("2. POST /api/patients/:patientId/consents/share-link generates QR and RF-safe share links (SMS/TG/VK/MAX) without forced WhatsApp", async () => {
		const app = Fastify();
		await registerConsentRoutes(app);

		const token = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" }, authTokenSecret());

		const res = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents/share-link`,
			headers: {
				authorization: `Bearer ${token}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				kind: "informed_consent",
				title: "Информированное согласие на анестезию",
				phone: "+7 (999) 123-45-67",
			}),
		});

		assert.strictEqual(res.statusCode, 200);
		const body = res.json();
		assert.ok(body.signUrl.includes("/portal/consents/sign"), "Must contain portal signing URL");
		assert.ok(body.qrSvg.includes("<svg"), "Must return valid vector SVG QR code");
		assert.strictEqual(body.recommendedChannel, "sms", "Default share channel must be RF-safe SMS");
		assert.ok(body.smsUrl.startsWith("sms:+79991234567?body="), "Must generate SMS share link");
		assert.ok(body.telegramUrl.includes("t.me/share/url"), "Must generate Telegram share link");
		assert.ok(body.vkUrl.includes("vk.com/share.php"), "Must generate VK share link");
		assert.ok(body.maxUrl.includes("max.ru/"), "Must generate MAX share link");
		assert.strictEqual("whatsappUrl" in body, false, "Must not leak wa.me URL when WhatsApp channel is not requested");
	});

	it("3. Rejects unauthorized access with 401 when no auth header is provided", async () => {
		const app = Fastify();
		await registerConsentRoutes(app);

		const res = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/consents`,
		});

		assert.strictEqual(res.statusCode, 401);
	});

	it("4. POST /api/patients/:patientId/consents persists signatureSvg and creates generatedDocuments record", async () => {
		const app = Fastify();
		await registerConsentRoutes(app);

		const token = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" }, authTokenSecret());

		const testSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 120"><path d="M 10 20 L 50 60" stroke="#0f172a"/></svg>';
		// Формат валиден (64-hex), но значение клиентское — сервер обязан его проигнорировать
		// и записать собственный SHA-256 канонического текста (DEF-R20-P0-2).
		const clientTamperedHash = "a1b2c3d4".repeat(8);

		const postRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: {
				authorization: `Bearer ${token}`,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			body: JSON.stringify({
				kind: "informed_consent",
				title: "Информированное добровольное согласие на терапевтическое лечение",
				verificationMethod: "tablet_stylus",
				signatureSvg: testSvg,
				integrityHash: clientTamperedHash,
				notes: "Подписано пациентом на планшете стилусом",
			}),
		});

		assert.strictEqual(postRes.statusCode, 201, `Expected 201, got ${postRes.statusCode}: ${postRes.body}`);
		const postBody = postRes.json();
		assert.ok(postBody.id, "Must return patient consent ID");
		assert.ok(postBody.documentId, "Must create and link generated document ID");
		assert.strictEqual(postBody.signatureSvg, testSvg, "Must return preserved signatureSvg");
		assert.match(
			postBody.integrityHash,
			/^[0-9a-f]{64}$/,
			"integrityHash must be server-computed 64-hex SHA-256",
		);
		assert.notStrictEqual(
			postBody.integrityHash,
			clientTamperedHash,
			"DEF-R20-P0-2: client-supplied integrityHash must be ignored in favor of server hash",
		);

		// Проверяем получение через GET с обогащенным JOIN из generatedDocuments
		const getRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: {
				authorization: `Bearer ${token}`,
			},
		});

		assert.strictEqual(getRes.statusCode, 200);
		const getBody = getRes.json();
		assert.ok(Array.isArray(getBody.consents), "Consents must be array");
		const found = (getBody.consents as Array<{ kind?: unknown; signatureSvg?: unknown; integrityHash?: unknown }>).find(
			(c) => c.kind === "informed_consent",
		);
		assert.ok(found, "Must find saved consent");
		assert.strictEqual(found.signatureSvg, testSvg, "GET must return signatureSvg from joined generatedDocuments");
		assert.strictEqual(
			found.integrityHash,
			postBody.integrityHash,
			"GET must return the server-computed integrityHash from joined generatedDocuments",
		);
	});

	it("5. POST /api/patients/:patientId/consents accepts consentType and signatureType from studio", async () => {
		const app = Fastify();
		await registerConsentRoutes(app);

		const token = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" }, authTokenSecret());
		const signedAt = new Date().toISOString();

		const postRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: {
				authorization: `Bearer ${token}`,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			body: JSON.stringify({
				consentType: "implant",
				isSigned: true,
				signedAt,
				signatureType: "digital_canvas",
				doctorFullName: "Д-р Правдолюбов Ю. В.",
			}),
		});

		assert.strictEqual(postRes.statusCode, 201, `Expected 201, got ${postRes.statusCode}: ${postRes.body}`);
		const postBody = postRes.json();
		assert.ok(postBody.id, "Must return consent ID");
		assert.strictEqual(postBody.kind, "implant");
		assert.strictEqual(postBody.isSigned, true);
		assert.strictEqual(postBody.doctorFullName, "Д-р Правдолюбов Ю. В.");
		assert.strictEqual(postBody.signatureType, "digital_canvas");

		const getRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: {
				authorization: `Bearer ${token}`,
			},
		});

		assert.strictEqual(getRes.statusCode, 200);
		const getBody = getRes.json();
		const found = (getBody.consents as Array<{ kind?: unknown; grantedAt?: unknown }>).find(
			(c) => c.kind === "implant",
		);
		assert.ok(found, "Must find saved implant consent in database");
		assert.ok(found.grantedAt, "Must have grantedAt timestamp");
	});

	it("6. Public gateway: share-info validates token and sign registers consent without staff auth", async () => {
		const app = Fastify();
		await registerConsentRoutes(app);

		const staffToken = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" }, authTokenSecret());

		const testVisitId = VISIT_ID;

		// 1. Клиника генерирует ссылку с криптографическим токеном
		const shareRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents/share-link`,
			headers: {
				authorization: `Bearer ${staffToken}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				kind: "informed_consent",
				title: "Информированное согласие на удаленное подписание",
				visitId: testVisitId,
			}),
		});

		assert.strictEqual(shareRes.statusCode, 200);
		const { token: shareToken } = shareRes.json();
		assert.ok(shareToken, "Must return signed shareToken");

		// 2. Внешний пациент без JWT запрашивает инфо по токену
		const infoRes = await app.inject({
			method: "GET",
			url: `/api/public/consents/share-info?token=${encodeURIComponent(shareToken)}`,
		});

		assert.strictEqual(infoRes.statusCode, 200);
		const info = infoRes.json();
		assert.strictEqual(info.valid, true);
		assert.strictEqual(info.patientName, "Иванов Иван Иванович");
		assert.strictEqual(info.clinicName, "Клиника DENTE Юридический Контур");
		assert.strictEqual(info.kind, "informed_consent");
		assert.strictEqual(info.visitId, testVisitId, "share-info must resolve visitId from token vid");

		// 3. Отказ при невалидном токене
		const badInfoRes = await app.inject({
			method: "GET",
			url: "/api/public/consents/share-info?token=invalid.tampered.token",
		});
		assert.strictEqual(badInfoRes.statusCode, 401);

		// 4. Пациент подписывает согласие дистанционно
		const signRes = await app.inject({
			method: "POST",
			url: "/api/public/consents/sign",
			headers: {
				"content-type": "application/json",
			},
			body: JSON.stringify({
				token: shareToken,
				signatureSvg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0,0 L10,10"/></svg>',
				signatureType: "tablet_stylus",
				notes: "Дистанционная подпись пациента",
			}),
		});

		assert.strictEqual(signRes.statusCode, 201);
		const signData = signRes.json();
		assert.strictEqual(signData.success, true);
		assert.ok(signData.consent.id, "Must return recorded consent");
		assert.strictEqual(signData.consent.verificationMethod, "patient_portal");
		assert.strictEqual(signData.consent.visitId, testVisitId, "DEF-CONSENT-01: sign must preserve visitId from token vid");
	});

	it("7. Defect 1 Dual-Doc Bug: passing documentId updates existing document and prevents duplicates", async () => {
		const app = Fastify();
		await registerConsentRoutes(app);

		const staffToken = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" }, authTokenSecret());

		// Сначала создаем документ в generatedDocuments
		const docRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: {
				authorization: `Bearer ${staffToken}`,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			body: JSON.stringify({
				kind: "radiation_xray",
				title: "Согласие на КЛКТ и рентгенографию",
				isSigned: true,
				verificationMethod: "tablet_stylus",
			}),
		});

		assert.strictEqual(docRes.statusCode, 201);
		const firstDoc = docRes.json();
		const docId = firstDoc.documentId;
		assert.ok(docId, "Must return created documentId");

		// Теперь симулируем вызов из useDocumentStudioSignAndIssue c documentId
		const updatedSvg = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="5"/></svg>';
		const secondRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: {
				authorization: `Bearer ${staffToken}`,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			body: JSON.stringify({
				documentId: docId,
				kind: "radiation_xray",
				title: "Согласие на КЛКТ и рентгенографию",
				isSigned: true,
				signatureSvg: updatedSvg,
				integrityHash: "f00ff00f".repeat(8),
				verificationMethod: "tablet_stylus",
			}),
		});

		assert.strictEqual(secondRes.statusCode, 201);
		const secondDoc = secondRes.json();
		// documentId должен совпадать с исходным документом (ноль задвоения!)
		assert.strictEqual(secondDoc.documentId, docId, "Must update existing document without creating duplicate");
		assert.strictEqual(secondDoc.signatureSvg, updatedSvg, "Must update signature in existing document");
		assert.match(
			secondDoc.integrityHash,
			/^[0-9a-f]{64}$/,
			"DEF-R20-P0-2: stored hash must be the server-computed 64-hex SHA-256",
		);
		assert.notStrictEqual(
			secondDoc.integrityHash,
			"f00ff00f".repeat(8),
			"Client-supplied hash must not be persisted verbatim",
		);
	});

	it("8. Rejects XSS signatureSvg payloads (400) and non-existent/foreign documentId (404)", async () => {
		const app = Fastify();
		await registerConsentRoutes(app);
		const staffToken = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" }, authTokenSecret());

		for (const evilSvg of [
			'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
			'<svg onload="alert(1)" xmlns="http://www.w3.org/2000/svg"><path d="M0,0"/></svg>',
			'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+',
		]) {
			const xssRes = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/consents`,
				headers: {
					authorization: `Bearer ${staffToken}`,
					"content-type": "application/json",
					"idempotency-key": generateUuidV7(),
				},
				body: JSON.stringify({
					kind: "informed_consent",
					title: "XSS Probe",
					isSigned: true,
					signatureSvg: evilSvg,
				}),
			});
			assert.strictEqual(xssRes.statusCode, 400, `Expected 400 for dangerous SVG: ${evilSvg}`);
		}

		const missingDocRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: {
				authorization: `Bearer ${staffToken}`,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			body: JSON.stringify({
				documentId: "00000000-0000-4000-8000-000000009999",
				kind: "informed_consent",
				title: "Foreign Doc Probe",
				isSigned: true,
			}),
		});
		assert.strictEqual(missingDocRes.statusCode, 404);
	});
});
