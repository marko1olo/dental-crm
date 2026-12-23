import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import { generatedDocuments, organizations, patients, users } from "../../db/schema.js";
import { registerConsentRoutes } from "../../routes/consents/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

/**
 * DEF-R20-P0-1 / DEF-R20-P0-2 (Факт-Досье R20, находки #1 и #2):
 *
 * P0-1 — recordPatientConsentEntry при переданном documentId перезаписывал
 *        подпись выданного документа (без already-signed guard и без FOR UPDATE),
 *        хотя тот же документ через routes/documents/signature.ts защищён
 *        тройным замком.
 * P0-2 — клиентский integrityHash (синтетика key_patientId_time_paper)
 *        записывался сервером без пересчёта и без проверки формата.
 *
 * Ожидаемое поведение после фикса:
 *  - повторное подписание согласия через консентный маршрут → 409;
 *  - подделанный/чужой клиентский hash → игнорируется, в БД пишется
 *    серверный SHA-256 канонического текста (64-hex).
 */

const FIXTURE = "consentsSignatureRewriteGuard";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const DOCTOR_ID = fixtureUuid(FIXTURE, 2);
const PATIENT_ID = fixtureUuid(FIXTURE, 3);

const SVG_A = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M 10 20 L 50 60"/></svg>';
const SVG_B = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M 60 20 L 100 60"/></svg>';

async function createTestApp() {
	const app = Fastify();
	await registerConsentRoutes(app);
	return app;
}

function staffHeaders() {
	const token = signToken(
		{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" },
		authTokenSecret(),
	);
	return {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		"idempotency-key": generateUuidV7(),
	};
}

describe("Consent signature rewrite guard (R20 P0 #1/#2)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника DENTE Guard" })
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					role: "doctor",
					fullName: "Д-р Хранитель Подписей",
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Подписантин Подпись Подписичевич",
					phone: "+79991234568",
					administrativeProfile: { gender: "male" },
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. DEF-R20-P0-1: повторное подписание по documentId на уже подписанном документе → 409, подпись не перезаписана", async () => {
		const app = await createTestApp();
		const originalHash = "a".repeat(64);

		const [doc] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.insert(generatedDocuments)
				.values({
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "informed_consent",
					status: "issued",
					title: "Согласие, уже подписанное пациентом",
					signatureSvg: SVG_A,
					issuedSnapshotSha256: originalHash,
					issuedAt: new Date(),
				})
				.returning(),
		);
		assert.ok(doc, "fixture document must be created");

		const res = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: staffHeaders(),
			body: JSON.stringify({
				documentId: doc.id,
				kind: "informed_consent",
				title: "Согласие, уже подписанное пациентом",
				isSigned: true,
				signatureSvg: SVG_B,
				integrityHash: "b".repeat(64),
				verificationMethod: "tablet_stylus",
			}),
		});

		assert.strictEqual(res.statusCode, 409, `Expected 409, got ${res.statusCode}: ${res.body}`);

		const [afterRow] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(generatedDocuments).where(eq(generatedDocuments.id, doc.id)).limit(1),
		);
		assert.strictEqual(
			afterRow?.signatureSvg,
			SVG_A,
			"Existing signature must remain untouched",
		);
		assert.strictEqual(
			afterRow?.issuedSnapshotSha256,
			originalHash,
			"Existing integrity hash must remain untouched",
		);
	});

	it("2. DEF-R20-P0-2: подделанный клиентский integrityHash игнорируется — в БД пишется серверный 64-hex SHA-256", async () => {
		const app = await createTestApp();

		const [doc] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.insert(generatedDocuments)
				.values({
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "procedure_specific_consent_packet",
					status: "draft",
					title: "Согласие на хирургическое лечение",
				})
				.returning(),
		);
		assert.ok(doc, "fixture document must be created");

		const forgedHash = "deadbeef".repeat(8);
		const res = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: staffHeaders(),
			body: JSON.stringify({
				documentId: doc.id,
				kind: "procedure_specific_consent_packet",
				title: "Согласие на хирургическое лечение",
				isSigned: true,
				signatureSvg: SVG_B,
				integrityHash: forgedHash,
				verificationMethod: "digital_canvas",
			}),
		});

		assert.strictEqual(res.statusCode, 201, `Expected 201, got ${res.statusCode}: ${res.body}`);
		const body = res.json();
		assert.match(body.integrityHash, /^[0-9a-f]{64}$/, "Stored hash must be 64-hex SHA-256");
		assert.notStrictEqual(
			body.integrityHash,
			forgedHash,
			"Forged client hash must not be persisted verbatim",
		);

		const [afterRow] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(generatedDocuments).where(eq(generatedDocuments.id, doc.id)).limit(1),
		);
		assert.strictEqual(afterRow?.issuedSnapshotSha256, body.integrityHash);
		assert.strictEqual(afterRow?.signatureSvg, SVG_B);
	});

	it("3. Первое подписание неподписанного документа по documentId работает как прежде (201)", async () => {
		const app = await createTestApp();

		const [doc] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.insert(generatedDocuments)
				.values({
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "informed_consent",
					status: "draft",
					title: "Свежее согласие без подписи",
				})
				.returning(),
		);
		assert.ok(doc, "fixture document must be created");

		const res = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: staffHeaders(),
			body: JSON.stringify({
				documentId: doc.id,
				kind: "informed_consent",
				title: "Свежее согласие без подписи",
				isSigned: true,
				signatureSvg: SVG_A,
				verificationMethod: "digital_canvas",
			}),
		});

		assert.strictEqual(res.statusCode, 201, `Expected 201, got ${res.statusCode}: ${res.body}`);
		const body = res.json();
		assert.strictEqual(body.documentId, doc.id, "Must sign the existing document, not duplicate it");
		assert.strictEqual(body.signatureSvg, SVG_A);
	});

	it("4. Некорректный формат integrityHash (не 64-hex) → 400 ValidationError", async () => {
		const app = await createTestApp();

		const res = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: staffHeaders(),
			body: JSON.stringify({
				kind: "informed_consent",
				title: "Проверка формата хеша",
				isSigned: true,
				signatureSvg: SVG_A,
				integrityHash: "DENTE-SSOT-TEST-HASH-12345678",
			}),
		});

		assert.strictEqual(res.statusCode, 400, `Expected 400, got ${res.statusCode}: ${res.body}`);
	});
});
