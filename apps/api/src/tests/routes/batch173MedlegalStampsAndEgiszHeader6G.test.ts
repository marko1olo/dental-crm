/**
 * batch173MedlegalStampsAndEgiszHeader6G.test.ts
 *
 * Batch173 6G behavioral & real PG18 FORCE RLS tests (zero any / ! / as unknown as / source-grep):
 * 1. injectVisualSignatureStampIntoHtml emits #0f766e border & title on #f8fafc (>= 4.5:1 WCAG AA),
 *    removes failing #0d9488 (3.58:1), and escapes untrusted signerName.
 * 2. buildOfficialPepAttestationSvg emits #0f766e stroke & title on #f8fafc (>= 4.5:1 WCAG AA),
 *    keeps body fills >= 4.5:1, removes #0d9488, and strips XML-special characters.
 * 3. EGISZ outbox OpenAPI schemas omit legacy organizationid & x-organization-id headers;
 *    outboxHeadersSchema rejects invalid idempotency-key and does not fail valid requests.
 * 4. Real PG18 + FORCE RLS (withTxLocalRlsTesterRole, NOSUPERUSER NOBYPASSRLS):
 *    - unauthenticated spoofed x-organization-id / organizationid -> 401
 *    - authenticated ORG_A spoofing x-organization-id=ORG_B & organizationid=ORG_B on
 *      POST /api/egisz/outbox/:OUTBOX_B/retry -> 404, OUTBOX_B untouched
 *    - authenticated ORG_A spoofing x-organization-id=ORG_B & organizationid=ORG_B on
 *      POST /api/egisz/outbox/dispatch -> 200 processedCount=0, OUTBOX_B untouched
 *    - malformed idempotency-key -> 400 ValidationError without organizationid in message
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	egiszOutbox,
	organizations,
	patients,
	users,
	visits,
} from "../../db/schema.js";
import {
	outboxHeadersSchema,
} from "../../routes/egisz/outbox/outboxActionHandlers.js";
import { registerEgiszOutboxRoutes } from "../../routes/egisz/outboxRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { injectVisualSignatureStampIntoHtml } from "../../services/medlegal/signingEngine/frozenPdfService.js";
import { buildOfficialPepAttestationSvg } from "../../services/medlegal/signingEngine/signingEngine.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch173MedlegalStampsAndEgiszHeader6G";

const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 11);
const OWNER_B = fixtureUuid(NS, 12);
const PATIENT_B = fixtureUuid(NS, 21);
const VISIT_B = fixtureUuid(NS, 31);
const OUTBOX_B = fixtureUuid(NS, 41);

function srgbToLinear(channel: number): number {
	const c = channel / 255;
	return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
	const clean = hex.replace("#", "");
	const r = Number.parseInt(clean.slice(0, 2), 16);
	const g = Number.parseInt(clean.slice(2, 4), 16);
	const b = Number.parseInt(clean.slice(4, 6), 16);
	return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
	const l1 = relativeLuminance(hexA);
	const l2 = relativeLuminance(hexB);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("Batch173 — Medlegal WCAG stamps & EGISZ outbox header spoof isolation (6G)", () => {
	test("1. injectVisualSignatureStampIntoHtml uses WCAG-safe #0f766e on #f8fafc and escapes HTML", () => {
		const html = injectVisualSignatureStampIntoHtml("<html><body><p>Тест</p></body></html>", {
			signerName: '<script>alert("xss")</script> Тестов П.П.',
			legalSignatureClass: "pep_63fz_sms",
			signedAtIso: "2026-12-30T10:00:00.000Z",
			frozenPdfSha256: "a".repeat(64),
			phoneMasked: "+7***1234",
		});

		assert.equal(html.includes("#0d9488"), false, "Failing #0d9488 must not appear in HTML stamp");
		assert.equal(html.includes("<script>"), false, "Untrusted signerName must be HTML-escaped");
		assert.equal(html.includes("&lt;script&gt;"), true);

		const borderMatch = /border:1\.5px solid (#[0-9a-fA-F]{6})/.exec(html);
		const titleColorMatch = /font-weight:700;color:(#[0-9a-fA-F]{6})/.exec(html);
		const bgMatch = /background:(#[0-9a-fA-F]{6})/.exec(html);

		const borderHex = borderMatch?.[1]?.toLowerCase() ?? "";
		const titleHex = titleColorMatch?.[1]?.toLowerCase() ?? "";
		const bgHex = bgMatch?.[1]?.toLowerCase() ?? "";

		assert.equal(borderHex, "#0f766e");
		assert.equal(titleHex, "#0f766e");
		assert.equal(bgHex, "#f8fafc");
		assert.ok(contrastRatio(titleHex, bgHex) >= 4.5);
		assert.ok(contrastRatio("#0d9488", bgHex) < 4.5);
	});

	test("2. buildOfficialPepAttestationSvg uses WCAG-safe #0f766e stroke/fill and strips XML specials", () => {
		const svg = buildOfficialPepAttestationSvg({
			signerName: '<img src=x onerror="alert(1)"> Тестова М.И.',
			signedAtLabel: "30.12.2026 10:00",
			phoneMasked: "+7***5678",
			legalSignatureClass: "pep_63fz_sms",
			frozenPdfSha256: "b".repeat(64),
		});

		assert.equal(svg.includes("#0d9488"), false, "Failing #0d9488 must not appear in SVG stamp");
		assert.equal(svg.includes("<img"), false, "XML angle brackets must be stripped from signerName");

		const rectStrokeMatch = /fill="(#[0-9a-fA-F]{6})" stroke="(#[0-9a-fA-F]{6})"/.exec(svg);
		const bgHex = rectStrokeMatch?.[1]?.toLowerCase() ?? "";
		const strokeHex = rectStrokeMatch?.[2]?.toLowerCase() ?? "";
		assert.equal(bgHex, "#f8fafc");
		assert.equal(strokeHex, "#0f766e");

		const textFillMatches = Array.from(svg.matchAll(/<text[^>]*fill="(#[0-9a-fA-F]{6})"/g));
		assert.equal(textFillMatches.length, 4);
		assert.equal(textFillMatches[0]?.[1]?.toLowerCase(), "#0f766e");
		for (const match of textFillMatches) {
			const fgHex = match[1]?.toLowerCase() ?? "";
			assert.ok(
				contrastRatio(fgHex, bgHex) >= 4.5,
				`Text fill ${fgHex} must satisfy WCAG AA >= 4.5:1 on ${bgHex}, got ${contrastRatio(fgHex, bgHex).toFixed(2)}`,
			);
		}
	});

	test("3. EGISZ outbox OpenAPI schemas omit legacy organizationid & x-organization-id headers", async () => {
		const capturedHeaders = new Map<string, Record<string, unknown>>();
		const schemaApp = Fastify({ logger: false });
		schemaApp.addHook("onRoute", (routeOptions) => {
			const rawHeaders: unknown = routeOptions.schema?.headers;
			if (rawHeaders && typeof rawHeaders === "object") {
				const props: unknown = Reflect.get(rawHeaders, "properties");
				if (props && typeof props === "object") {
					const out: Record<string, unknown> = {};
					for (const [k, v] of Object.entries(props)) {
						out[k] = v;
					}
					capturedHeaders.set(`${String(routeOptions.method)} ${routeOptions.url}`, out);
				}
			}
		});

		try {
			registerEgiszOutboxRoutes(schemaApp);
			await schemaApp.ready();

			for (const routeKey of [
				"POST /api/egisz/outbox/dispatch",
				"POST /api/egisz/outbox/:outboxId/retry",
			]) {
				const props = capturedHeaders.get(routeKey);
				assert.ok(props !== undefined, `Expected header schema on ${routeKey}`);
				assert.equal("idempotency-key" in props, true);
				assert.equal("organizationid" in props, false, `${routeKey} must omit organizationid`);
				assert.equal("x-organization-id" in props, false, `${routeKey} must omit x-organization-id`);
			}

			assert.equal(outboxHeadersSchema.safeParse({ "idempotency-key": randomUUID() }).success, true);
			assert.equal(outboxHeadersSchema.safeParse({ "idempotency-key": "bad-key" }).success, false);
			assert.equal(
				outboxHeadersSchema.safeParse({ organizationid: "not-a-uuid-ignored" }).success,
				true,
			);
		} finally {
			await schemaApp.close();
		}
	});

	describe("4. Real PG18 FORCE RLS spoof isolation on /api/egisz/outbox", () => {
		let app: FastifyInstance;
		let ownerAToken = "";
		const prevEnv = {
			DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
			DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
			DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		};

		before(async () => {
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

			invalidateRoleMatrixCache();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_A,
					name: "Batch173 Clinic A",
					clinicMode: "small_clinic",
				});
				await tx.insert(users).values({
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец А",
					role: "owner",
					isActive: true,
				});
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_B,
					name: "Batch173 Clinic B",
					clinicMode: "small_clinic",
				});
				await tx.insert(users).values({
					id: OWNER_B,
					organizationId: ORG_B,
					fullName: "Владелец Б",
					role: "owner",
					isActive: true,
				});
				await tx.insert(patients).values({
					id: PATIENT_B,
					organizationId: ORG_B,
					fullName: "Пациент Б",
				});
				await tx.insert(visits).values({
					id: VISIT_B,
					organizationId: ORG_B,
					patientId: PATIENT_B,
					status: "signed",
				});
				await tx.insert(egiszOutbox).values({
					id: OUTBOX_B,
					organizationId: ORG_B,
					visitId: VISIT_B,
					patientId: PATIENT_B,
					doctorId: OWNER_B,
					docTypeNsiCode: "108",
					status: "failed",
					attempts: 1,
					maxAttempts: 5,
					payloadXml: "<ClinicalDocument>TenantB</ClinicalDocument>",
					payloadHashSha256: "c".repeat(64),
					doctorSignaturePkcs7: "pkcs7-b173",
					doctorCertSerial: "111222",
					doctorCertSubject: "CN=Владелец Б",
					dedupeKey: "b173-outbox-b",
					remdDocumentId: "DOC-B173-B",
				});
			});

			ownerAToken = signToken(
				{ organizationId: ORG_A, userId: OWNER_A, role: "owner" },
				authTokenSecret(),
				3600,
			);

			app = await createTenantTestApp();
			registerEgiszOutboxRoutes(app);
			await app.ready();
		});

		after(async () => {
			await app?.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
			for (const [k, v] of Object.entries(prevEnv)) {
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			invalidateRoleMatrixCache();
		});

		test("ignores spoofed organizationid/x-organization-id headers and enforces FORCE RLS tenant isolation", async () => {
			// Verify under real NOSUPERUSER NOBYPASSRLS role that ORG_A sees 0 rows of ORG_B
			const visibleToA = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_A, selectTables: ["egisz_outbox"] },
				(tx) => tx.select({ id: egiszOutbox.id }).from(egiszOutbox).where(eq(egiszOutbox.id, OUTBOX_B)),
			);
			assert.equal(visibleToA.length, 0);

			// Unauthenticated spoofed headers -> 401
			const unauthRetry = await app.inject({
				method: "POST",
				url: `/api/egisz/outbox/${OUTBOX_B}/retry`,
				headers: {
					"x-organization-id": ORG_B,
					organizationid: ORG_B,
					"idempotency-key": randomUUID(),
				},
			});
			assert.equal(unauthRetry.statusCode, 401);

			// Authenticated ORG_A spoofing ORG_B on single-item retry -> 404
			const spoofRetry = await app.inject({
				method: "POST",
				url: `/api/egisz/outbox/${OUTBOX_B}/retry`,
				headers: {
					authorization: `Bearer ${ownerAToken}`,
					"x-organization-id": ORG_B,
					organizationid: ORG_B,
					"idempotency-key": randomUUID(),
				},
			});
			assert.equal(spoofRetry.statusCode, 404, spoofRetry.body);

			// Authenticated ORG_A spoofing ORG_B on dispatch -> 200 with 0 processed rows
			const spoofDispatch = await app.inject({
				method: "POST",
				url: "/api/egisz/outbox/dispatch",
				headers: {
					authorization: `Bearer ${ownerAToken}`,
					"x-organization-id": ORG_B,
					organizationid: ORG_B,
					"idempotency-key": randomUUID(),
				},
			});
			assert.equal(spoofDispatch.statusCode, 200, spoofDispatch.body);
			const dispatchJson: unknown = spoofDispatch.json();
			assert.equal(
				dispatchJson && typeof dispatchJson === "object"
					? Reflect.get(dispatchJson, "processedCount")
					: undefined,
				0,
			);

			// Invalid idempotency-key returns 400 with clean message omitting organizationid
			const badKeyRes = await app.inject({
				method: "POST",
				url: "/api/egisz/outbox/dispatch",
				headers: {
					authorization: `Bearer ${ownerAToken}`,
					"idempotency-key": "not-a-uuid",
				},
			});
			assert.equal(badKeyRes.statusCode, 400);
			assert.equal(badKeyRes.body.includes("organizationid"), false);

			// Verify ORG_B row remains intact in real PG18
			const rowsB = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_B, selectTables: ["egisz_outbox"] },
				(tx) =>
					tx
						.select({
							id: egiszOutbox.id,
							status: egiszOutbox.status,
							attempts: egiszOutbox.attempts,
						})
						.from(egiszOutbox)
						.where(and(eq(egiszOutbox.organizationId, ORG_B), eq(egiszOutbox.id, OUTBOX_B))),
			);
			assert.equal(rowsB.length, 1);
			assert.equal(rowsB[0]?.status, "failed");
			assert.equal(rowsB[0]?.attempts, 1);
		});
	});
});
