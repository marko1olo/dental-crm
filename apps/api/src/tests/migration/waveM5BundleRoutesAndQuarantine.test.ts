import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import {
	bundleClarifyResponseSchema,
	bundleProbeResponseSchema,
	bundleQuarantineListResponseSchema,
	bundleQuarantineResolveResponseSchema,
	bundleReconciliationResponseSchema,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import yazl from "yazl";
import {
	migrationBundleSources,
	migrationBundles,
	migrationDeltaWatermarks,
	migrationEntityLinks,
	migrationQuarantineRecords,
	migrationReconciliations,
	migrationRuns,
	migrationStagingRecords,
	organizations,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { idempotencyKeys } from "../../db/schema/idempotency.js";
import { registerMigrationRoutes } from "../../routes/migration.js";
import { registerMigrationRunRoutes } from "../../routes/migrationRunRoutes/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = "m5BundleUi";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const ADMIN_A_ID = fixtureUuid(NS, 10);
const ADMIN_B_ID = fixtureUuid(NS, 12);
const SESSION_ID = "m5-bundles-session-active";

function staffHeaders(token: string, extra?: Record<string, string>) {
	return {
		"x-dente-clinic-token": token,
		"x-dente-staff-token": token,
		...extra,
	};
}

async function buildZipBuffer(
	entries: ReadonlyArray<{ readonly name: string; readonly content: string }>,
): Promise<Buffer> {
	return new Promise<Buffer>((resolve, reject) => {
		const zip = new yazl.ZipFile();
		const chunks: Buffer[] = [];
		zip.outputStream.on("data", (chunk: Buffer) => {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
		});
		zip.outputStream.on("error", reject);
		zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
		for (const entry of entries) {
			zip.addBuffer(Buffer.from(entry.content, "utf8"), entry.name, {
				compress: true,
			});
		}
		zip.end();
	});
}

describe("Wave M5 — Interactive Bundle Routes (Probe, Clarify, Spec, SSE, Reconciliation Act, Quarantine)", () => {
	let app: FastifyInstance;
	let adminAToken = "";
	let adminBToken = "";
	let uploadTempDir = "";
	let previousUploadDir: string | undefined;

	before(async () => {
		process.env.NODE_ENV = "test";
		previousUploadDir = process.env.DENTAL_MIGRATION_UPLOAD_DIR;
		uploadTempDir = await mkdtemp(path.join(tmpdir(), "dente-m5-bundle-up-"));
		process.env.DENTAL_MIGRATION_UPLOAD_DIR = uploadTempDir;

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		for (const orgId of [ORG_A_ID, ORG_B_ID]) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.delete(idempotencyKeys)
					.where(eq(idempotencyKeys.clinicId, orgId));
				await tx
					.delete(migrationDeltaWatermarks)
					.where(eq(migrationDeltaWatermarks.organizationId, orgId));
				await tx
					.delete(migrationBundleSources)
					.where(eq(migrationBundleSources.organizationId, orgId));
				await tx
					.delete(migrationReconciliations)
					.where(eq(migrationReconciliations.organizationId, orgId));
				await tx
					.delete(migrationEntityLinks)
					.where(eq(migrationEntityLinks.organizationId, orgId));
				await tx
					.delete(migrationQuarantineRecords)
					.where(eq(migrationQuarantineRecords.organizationId, orgId));
				await tx
					.delete(migrationStagingRecords)
					.where(eq(migrationStagingRecords.organizationId, orgId));
				await tx
					.delete(migrationRuns)
					.where(eq(migrationRuns.organizationId, orgId));
				await tx
					.delete(migrationBundles)
					.where(eq(migrationBundles.organizationId, orgId));
				await tx.delete(payments).where(eq(payments.organizationId, orgId));
				await tx.delete(patients).where(eq(patients.organizationId, orgId));
			});
		}

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A_ID, name: "Клиника M5 A" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец M5 A",
					role: "admin",
					currentSessionId: SESSION_ID,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "admin", currentSessionId: SESSION_ID },
				});
		});

		await withFixtureTenant(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B_ID, name: "Клиника M5 B" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Владелец M5 B",
					role: "admin",
					currentSessionId: SESSION_ID,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "admin", currentSessionId: SESSION_ID },
				});
		});

		const secret = authTokenSecret();
		adminAToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: ADMIN_A_ID,
				role: "admin",
				sessionId: SESSION_ID,
			},
			secret,
		);
		adminBToken = signToken(
			{
				organizationId: ORG_B_ID,
				userId: ADMIN_B_ID,
				role: "admin",
				sessionId: SESSION_ID,
			},
			secret,
		);

		app = await createIdempotentTenantTestApp();
		await registerMigrationRoutes(app);
		await registerMigrationRunRoutes(app);
		await app.ready();
	});

	after(async () => {
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		if (previousUploadDir === undefined) {
			delete process.env.DENTAL_MIGRATION_UPLOAD_DIR;
		} else {
			process.env.DENTAL_MIGRATION_UPLOAD_DIR = previousUploadDir;
		}
		if (uploadTempDir) {
			await rm(uploadTempDir, { recursive: true, force: true });
		}
	});

	test("full M5 flow: upload -> probe -> clarify -> spec -> execute -> SSE -> reconciliation act -> quarantine resolve + tenant isolation", async () => {
		// 1. Create bundle
		const createRes = await app.inject({
			method: "POST",
			url: "/api/migration/bundles",
			headers: staffHeaders(adminAToken, {
				"idempotency-key": randomUUID(),
			}),
			payload: {
				title: "Перенос iDent M5 тест",
				connectorKind: "file_bundle",
				syncMode: "initial",
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const createdJson: unknown = JSON.parse(createRes.body);
		const bundleId =
			typeof createdJson === "object" &&
			createdJson !== null &&
			"bundle" in createdJson &&
			typeof createdJson.bundle === "object" &&
			createdJson.bundle !== null &&
			"id" in createdJson.bundle &&
			typeof createdJson.bundle.id === "string"
				? createdJson.bundle.id
				: "";
		assert.ok(bundleId, "Bundle ID must be returned");

		// 2. Upload multi-table ZIP (patients + payments, with one broken patient row for quarantine)
		const zipBuffer = await buildZipBuffer([
			{
				name: "patients.csv",
				content: [
					"PCODE;FIO;PHONE;BIRTHDATE;TOOTH_NUM",
					"P-1;Иванов Иван Иванович;+79161112233;1988-05-14;16",
					"P-2;Петрова Анна Сергеевна;+79162223344;1992-11-03;24",
					"P-3;;+79163334455;1995-01-20;11",
				].join("\n"),
			},
			{
				name: "payments.csv",
				content: [
					"PAY_ID;PCODE;SUMMA;PAID_AT",
					"PAY-1;P-1;4500.50;2025-12-01",
					"PAY-2;P-2;-500.00;2025-12-02",
				].join("\n"),
			},
		]);

		const uploadRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${bundleId}/upload`,
			headers: staffHeaders(adminAToken, {
				"content-type": "application/octet-stream",
				"x-migration-filename": encodeURIComponent("ident_export.zip"),
				"idempotency-key": randomUUID(),
			}),
			payload: zipBuffer,
		});
		assert.equal(uploadRes.statusCode, 201, uploadRes.body);

		// 3. Probe bundle (Zero-PII clarification generation + dryRunPreview)
		const probeRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${bundleId}/probe`,
			headers: staffHeaders(adminAToken, {
				"idempotency-key": randomUUID(),
			}),
			payload: { allowLlm: false },
		});
		assert.equal(probeRes.statusCode, 200, probeRes.body);
		const parsedProbe = bundleProbeResponseSchema.safeParse(
			JSON.parse(probeRes.body),
		);
		assert.equal(parsedProbe.success, true, JSON.stringify(parsedProbe));
		assert.ok(parsedProbe.success);
		assert.ok(parsedProbe.data.sourcesPreview.length >= 2);
		assert.ok(
			parsedProbe.data.clarificationSession.pendingQuestions.length >= 1,
			"Expected clarification questions for tooth_notation / negative_amount_semantics",
		);

		// 4. Answer first clarification question (safe "Не знаю" on first question if present, else first option)
		const firstCard = parsedProbe.data.clarificationSession.pendingQuestions[0];
		assert.ok(firstCard);
		const chosenOption =
			firstCard.options.find((o) => o.isSafeDontKnow) ?? firstCard.options[0];
		assert.ok(chosenOption);

		const clarifyRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${bundleId}/clarify`,
			headers: staffHeaders(adminAToken, {
				"idempotency-key": randomUUID(),
			}),
			payload: {
				answer: {
					questionId: firstCard.questionId,
					selectedOptionId: chosenOption.optionId,
				},
			},
		});
		assert.equal(clarifyRes.statusCode, 200, clarifyRes.body);
		const parsedClarify = bundleClarifyResponseSchema.safeParse(
			JSON.parse(clarifyRes.body),
		);
		assert.equal(parsedClarify.success, true);

		// 5. Update expert spec
		const specRes = await app.inject({
			method: "PUT",
			url: `/api/migration/bundles/${bundleId}/spec`,
			headers: staffHeaders(adminAToken, {
				"idempotency-key": randomUUID(),
			}),
			payload: {
				allowLlm: false,
				openingBalancesPolicy: "import_as_deposit_and_debt",
				notes: "Тестовая спецификация M5",
				tableOverrides: [],
			},
		});
		assert.equal(specRes.statusCode, 200, specRes.body);

		// 6. Execute bundle
		const execRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${bundleId}/execute`,
			headers: staffHeaders(adminAToken, {
				"idempotency-key": randomUUID(),
			}),
			payload: { dryRun: false },
		});
		assert.equal(execRes.statusCode, 200, execRes.body);

		// 7. Read SSE snapshot stream
		const sseRes = await app.inject({
			method: "GET",
			url: `/api/migration/bundles/${bundleId}/events?once=true`,
			headers: staffHeaders(adminAToken),
		});
		assert.equal(sseRes.statusCode, 200, sseRes.body);
		assert.ok(sseRes.headers["content-type"]?.includes("text/event-stream"));
		assert.ok(sseRes.body.includes("event: snapshot"));
		assert.ok(sseRes.body.includes(`"bundleId":"${bundleId}"`));

		// 8. Reconciliation JSON & HTML Act
		const recRes = await app.inject({
			method: "GET",
			url: `/api/migration/bundles/${bundleId}/reconciliation`,
			headers: staffHeaders(adminAToken),
		});
		assert.equal(recRes.statusCode, 200, recRes.body);
		const parsedRec = bundleReconciliationResponseSchema.safeParse(
			JSON.parse(recRes.body),
		);
		assert.equal(parsedRec.success, true, JSON.stringify(parsedRec));

		const htmlRes = await app.inject({
			method: "GET",
			url: `/api/migration/bundles/${bundleId}/reconciliation.html`,
			headers: staffHeaders(adminAToken),
		});
		assert.equal(htmlRes.statusCode, 200);
		assert.ok(htmlRes.headers["content-type"]?.includes("text/html"));
		assert.ok(htmlRes.body.includes("Акт сверки переноса данных"));

		// 9. List quarantine and resolve the broken P-3 patient row
		const qListRes = await app.inject({
			method: "GET",
			url: `/api/migration/bundles/${bundleId}/quarantine?onlyOpen=true`,
			headers: staffHeaders(adminAToken),
		});
		assert.equal(qListRes.statusCode, 200, qListRes.body);
		const parsedQList = bundleQuarantineListResponseSchema.safeParse(
			JSON.parse(qListRes.body),
		);
		assert.equal(parsedQList.success, true);
		assert.ok(parsedQList.success);

		if (parsedQList.data.items.length > 0) {
			const qItem = parsedQList.data.items[0];
			assert.ok(qItem);
			const resolveRes = await app.inject({
				method: "POST",
				url: `/api/migration/bundles/${bundleId}/quarantine/resolve`,
				headers: staffHeaders(adminAToken, {
					"idempotency-key": randomUUID(),
				}),
				payload: {
					items: [
						{
							quarantineId: qItem.id,
							action: "patch_and_retry",
							patchedFields: {
								FIO: "Сидоров Павел Петрович",
							},
						},
					],
				},
			});
			assert.equal(resolveRes.statusCode, 200, resolveRes.body);
			const parsedResolve = bundleQuarantineResolveResponseSchema.safeParse(
				JSON.parse(resolveRes.body),
			);
			assert.equal(parsedResolve.success, true);
		}

		// 10. Cross-tenant isolation check (Org B cannot read Org A bundle)
		const isoProbe = await app.inject({
			method: "GET",
			url: `/api/migration/bundles/${bundleId}/reconciliation`,
			headers: staffHeaders(adminBToken),
		});
		assert.equal(isoProbe.statusCode, 404);
	});
});
