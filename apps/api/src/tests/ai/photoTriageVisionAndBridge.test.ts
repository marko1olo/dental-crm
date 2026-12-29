import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { after, before, describe, it, mock } from "node:test";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { applyModelManifestV2, resetModelManifestV2Cache, SEED_MODEL_MANIFEST_V2 } from "../../ai/modelManifestV2.js";
import { runPhotoTriageVision } from "../../ai/vision/photoTriageVisionService.js";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { aiUsageLedger, auditEvents, systemBackgroundJobs } from "../../db/schema.js";
import { wsBroker } from "../../services/websocketBroker.js";

async function makeTestPng(width: number, height: number): Promise<Buffer> {
	// Generate varied pixel texture so blur stdev heuristic passes on high-res photos
	const channels = 3;
	const raw = Buffer.alloc(width * height * channels);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const idx = (y * width + x) * channels;
			raw[idx] = (x * 7 + y * 3) % 255;
			raw[idx + 1] = (x * 5 + y * 11) % 255;
			raw[idx + 2] = (x * 13 + y * 2) % 255;
		}
	}
	return sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
}

describe("Background photo_triage_vision Pipeline & Confidence Gates", () => {
	const ORG_ID = randomUUID();
	const USER_ID = randomUUID();
	const PATIENT_ID = randomUUID();

	before(async () => {
		await pool.query(
			`INSERT INTO organizations (id, name, inn) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
			[ORG_ID, "Photo Triage Test Clinic", "7701999222"],
		);
		await pool.query(
			`INSERT INTO users (id, organization_id, full_name, role, is_active) VALUES ($1, $2, $3, $4, true) ON CONFLICT (id) DO NOTHING`,
			[USER_ID, ORG_ID, "Др. Фототриаж", "doctor"],
		);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.execute(
				`INSERT INTO patients (id, organization_id, full_name) VALUES ('${PATIENT_ID}', '${ORG_ID}', 'Пациент Фототриажа') ON CONFLICT (id) DO NOTHING`,
			);
		});
	});

	after(async () => {
		resetModelManifestV2Cache();
		try {
			await pool.query(`DELETE FROM ai_usage_ledger WHERE organization_id = $1`, [ORG_ID]);
			await pool.query(`DELETE FROM system_background_jobs WHERE organization_id = $1`, [ORG_ID]);
			await pool.query(`DELETE FROM users WHERE organization_id = $1`, [ORG_ID]);
		} catch (cleanupErr: unknown) {
			console.warn("Cleanup notice in photoTriage test:", cleanupErr);
		}
	});

	it("1. Auto-assigns protocol slot & mirror flag at confidence >= 0.85 and strips PHI/EXIF", async () => {
		const img = await makeTestPng(320, 240);
		let capturedPrompt = "";
		let capturedImageUrl = "";
		const wsEvents: Array<{ type: string; payload: unknown }> = [];
		const origBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
		wsBroker.broadcastToOrganization = (_orgId, event) => {
			const rawType = Reflect.get(event, "type");
			const rawPayload = Reflect.get(event, "payload");
			wsEvents.push({
				type: typeof rawType === "string" ? rawType : "",
				payload: rawPayload,
			});
		};

		try {
			const res = await runPhotoTriageVision({
				organizationId: ORG_ID,
				attachmentId: randomUUID(),
				patientId: PATIENT_ID,
				mimeType: "image/png",
				imageBuffer: img,
				privacyModeOverride: "anonymized_cloud",
				persistToDb: false,
				visionTextFn: async ({ prompt, imageDataUrl }) => {
					capturedPrompt = prompt;
					capturedImageUrl = imageDataUrl;
					return JSON.stringify({
						category: "upper_occlusal",
						confidence: 0.94,
						isMirroredThroughMirror: true,
						blurScore: 0.12,
						suggestedCaption: "Окклюзионный снимок верхней челюсти (в зеркале)",
					});
				},
			});

			assert.equal(res.decision, "auto_assigned");
			assert.equal(res.category, "upper_occlusal");
			assert.equal(res.protocolSlotId, "upper_arch");
			assert.equal(res.isMirroredThroughMirror, true);
			assert.ok(res.confidence >= 0.85);
			assert.equal(capturedPrompt.includes(PATIENT_ID), false);
			assert.ok(capturedImageUrl.startsWith("data:image/png;base64,"));
			assert.ok(wsEvents.some((e) => e.type === "photo_bridge:triage_completed"));
		} finally {
			wsBroker.broadcastToOrganization = origBroadcast;
		}
	});

	it("2. Routes medium confidence (0.55..0.85) to needs_confirmation and low confidence (<0.55) to untagged_silent", async () => {
		const img = await makeTestPng(320, 240);

		const mediumRes = await runPhotoTriageVision({
			organizationId: ORG_ID,
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: img,
			privacyModeOverride: "anonymized_cloud",
			persistToDb: false,
			visionTextFn: async () =>
				JSON.stringify({
					category: "lateral_left",
					confidence: 0.72,
					isMirroredThroughMirror: false,
				}),
		});
		assert.equal(mediumRes.decision, "needs_confirmation");
		assert.equal(mediumRes.protocolSlotId, "left_buccal");

		const lowRes = await runPhotoTriageVision({
			organizationId: ORG_ID,
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: img,
			privacyModeOverride: "anonymized_cloud",
			persistToDb: false,
			visionTextFn: async () =>
				JSON.stringify({
					category: "frontal_smile",
					confidence: 0.39,
					isMirroredThroughMirror: false,
				}),
		});
		assert.equal(lowRes.decision, "untagged_silent");
	});

	it("3. Rejects tiny/blurry images non-destructively via heuristic gate without blocking Save CTA", async () => {
		const tinyImg = await makeTestPng(64, 64);
		let vlmCalled = false;

		const res = await runPhotoTriageVision({
			organizationId: ORG_ID,
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: tinyImg,
			privacyModeOverride: "anonymized_cloud",
			persistToDb: false,
			visionTextFn: async () => {
				vlmCalled = true;
				return "{}";
			},
		});

		assert.equal(vlmCalled, false);
		assert.equal(res.category, "blur_reject");
		assert.equal(res.decision, "rejected_quality");
		assert.equal(res.protocolSlotId, null);
	});

	it("4. Respects privacyMode='disabled' (0 outbound calls) and 'rf_only' real RF endpoint HTTP call without double ledger rows", async () => {
		const img = await makeTestPng(320, 240);
		let vlmCalls = 0;

		const disabledRes = await runPhotoTriageVision({
			organizationId: ORG_ID,
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: img,
			privacyModeOverride: "disabled",
			persistToDb: false,
			visionTextFn: async () => {
				vlmCalls += 1;
				return "{}";
			},
		});
		assert.equal(vlmCalls, 0);
		assert.equal(disabledRes.decision, "untagged_silent");

		// Real HTTP RF endpoint call + real PG18 persistToDb (systemBackgroundJobs + auditEvents + single ai_usage_ledger row)
		let rfEndpointHit = 0;
		const rfServer = http.createServer((_req, res) => {
			rfEndpointHit += 1;
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(
				JSON.stringify({
					choices: [
						{
							message: {
								content: JSON.stringify({
									category: "portrait",
									confidence: 0.91,
									isMirroredThroughMirror: false,
								}),
							},
						},
					],
				}),
			);
		});
		await new Promise<void>((resolve) => rfServer.listen(0, "127.0.0.1", () => resolve()));
		const addr = rfServer.address();
		assert.ok(addr && typeof addr === "object");

		const prevGigachatKey = process.env.GIGACHAT_API_KEY;
		process.env.GIGACHAT_API_KEY = "dummy-rf-gigachat-test-key";
		const bridgeToken = `triage-token-${randomUUID()}`;
		const attachmentId = randomUUID();

		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 1,
			rfRelayBaseUrl: `http://127.0.0.1:${addr.port}/v1`,
		});

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(systemBackgroundJobs).values({
				organizationId: ORG_ID,
				queueName: "photo_bridge_session",
				taskName: bridgeToken,
				status: "pending",
				payload: {
					token: bridgeToken,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					photos: [
						{
							id: attachmentId,
							slotId: "extra",
							url: `/api/attachments/${attachmentId}/download`,
							fileName: "portrait.png",
							mimeType: "image/png",
							sizeBytes: img.byteLength,
							uploadedAt: new Date().toISOString(),
						},
					],
				},
			});
		});

		try {
			const usageBefore = await withTenantReadCtx(ORG_ID, async (tx) =>
				tx
					.select()
					.from(aiUsageLedger)
					.where(
						and(
							eq(aiUsageLedger.organizationId, ORG_ID),
							eq(aiUsageLedger.feature, "photo_triage_vision"),
						),
					),
			);

			const rfRes = await runPhotoTriageVision({
				organizationId: ORG_ID,
				userId: USER_ID,
				attachmentId,
				patientId: PATIENT_ID,
				token: bridgeToken,
				currentSlotId: "extra",
				mimeType: "image/png",
				imageBuffer: img,
				privacyModeOverride: "rf_only",
				persistToDb: true,
			});

			assert.equal(rfEndpointHit, 1);
			assert.equal(rfRes.decision, "auto_assigned");
			assert.equal(rfRes.protocolSlotId, "portrait_rest");
			assert.equal(rfRes.providerUsed, "gigachat");
			assert.equal(rfRes.modelUsed, "GigaChat-2-Max");

			// Verify real PG18 persistence updated session photo slotId + wrote audit_events + single ai_usage_ledger row
			const dbCheck = await withTenantReadCtx(ORG_ID, async (tx) => {
				const jobs = await tx
					.select()
					.from(systemBackgroundJobs)
					.where(
						and(
							eq(systemBackgroundJobs.organizationId, ORG_ID),
							eq(systemBackgroundJobs.taskName, bridgeToken),
						),
					);
				const audits = await tx
					.select()
					.from(auditEvents)
					.where(
						and(
							eq(auditEvents.organizationId, ORG_ID),
							eq(auditEvents.entityId, attachmentId),
							eq(auditEvents.action, "photo_triage_vision"),
						),
					);
				const usage = await tx
					.select()
					.from(aiUsageLedger)
					.where(
						and(
							eq(aiUsageLedger.organizationId, ORG_ID),
							eq(aiUsageLedger.feature, "photo_triage_vision"),
						),
					);
				return { jobs, audits, usage };
			});

			assert.equal(dbCheck.audits.length, 1);
			assert.equal(dbCheck.usage.length - usageBefore.length, 1);
			assert.equal(
				dbCheck.usage.some((row) => row.userId === USER_ID),
				true,
				"RF photo triage usage ledger row must record explicit userId",
			);
			const jobPhotos = Reflect.get(dbCheck.jobs[0]?.payload || {}, "photos");
			assert.ok(Array.isArray(jobPhotos) && jobPhotos.length === 1);
			assert.equal(Reflect.get(jobPhotos[0] || {}, "slotId"), "portrait_rest");
		} finally {
			if (prevGigachatKey === undefined) {
				delete process.env.GIGACHAT_API_KEY;
			} else {
				process.env.GIGACHAT_API_KEY = prevGigachatKey;
			}
			resetModelManifestV2Cache();
			await new Promise<void>((resolve) => rfServer.close(() => resolve()));
		}
	});

	it("5. Propagates explicit userId into cloud visionSlot outside ALS and writes ai_usage_ledger.user_id", async () => {
		const img = await makeTestPng(320, 240);
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		const prevGemini = process.env.GEMINI_API_KEY;
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		process.env.GEMINI_API_KEY = "AIza-test-photo-triage-user-key";

		const fetchMock = mock.method(globalThis, "fetch", async () =>
			new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: JSON.stringify({
									category: "frontal_smile",
									confidence: 0.92,
									isMirroredThroughMirror: false,
								}),
							},
						},
					],
					usage: { prompt_tokens: 90, completion_tokens: 25 },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);

		try {
			const res = await runPhotoTriageVision({
				organizationId: ORG_ID,
				userId: USER_ID,
				attachmentId: randomUUID(),
				patientId: PATIENT_ID,
				mimeType: "image/png",
				imageBuffer: img,
				privacyModeOverride: "anonymized_cloud",
				persistToDb: false,
			});

			assert.equal(res.decision, "auto_assigned");
			assert.equal(res.protocolSlotId, "intraoral_front");

			const cloudRows = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({
						organizationId: aiUsageLedger.organizationId,
						userId: aiUsageLedger.userId,
						feature: aiUsageLedger.feature,
					})
					.from(aiUsageLedger)
					.where(
						and(
							eq(aiUsageLedger.organizationId, ORG_ID),
							eq(aiUsageLedger.feature, "vision_cascade"),
						),
					),
			);
			assert.equal(cloudRows.length, 1);
			assert.equal(cloudRows[0]?.organizationId, ORG_ID);
			assert.equal(cloudRows[0]?.userId, USER_ID);
		} finally {
			fetchMock.mock.restore();
			if (prevDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
			if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prevGemini;
		}
	});
});
