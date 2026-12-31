import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU } from "@dental/shared";
import { buildSplitAgentSystemPrompt } from "../../ai/harness/systemPromptBuilder.js";
import { ToolDispatcher } from "../../ai/harness/toolDispatcher.js";
import {
	applyModelManifestV2,
	getActiveModelManifestV2,
	resetModelManifestV2Cache,
	resolveSealedAiGatewayRoute,
	SEED_MODEL_MANIFEST_V2,
} from "../../ai/modelManifestV2.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiPrivacySession,
	type prepareAiOutboundGuard,
} from "../../ai/privacy/index.js";
import { executeDentalTool } from "../../ai/dentalTools/index.js";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	aiActionUndoLedger,
	aiUsageLedger,
	doctorClinicalStyleProfiles,
	radiologyAiFeedback,
	radiologyAiFindings,
	toothStates,
	treatmentItems,
	visitAmbientEvidence,
	visits,
} from "../../db/schema.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerAgentV2V5BrainRoutes } from "../../routes/agent/agentV2V5BrainRoutes.js";
import { registerCbctCriticAndFeedbackRoutes } from "../../routes/imaging/cbctCriticAndFeedbackRoutes.js";
import {
	buildDeterministicGeometricVerdict,
	runCbctImplantCritic,
} from "../../ai/vision/cbctImplantCriticService.js";
import { SAFETY_HALO_NERVE_CLEARANCE_MM } from "@dental/shared/radiology";
import { runCascade } from "../../ai/vision/visionCascadeClient.js";
import { runCephCollageCritic } from "../../services/aesthetic/cephAnalysisAndCriticService.js";
import { runEndoCbctCritic } from "../../services/radiology3d/radiology3dCriticService.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";

describe("Horizon V2-V5 Clinical AI Brain, Critic, Style, Undo Ledger & Ambient Evidence (PG18)", () => {
	const ORG_A = randomUUID();
	const ORG_B = randomUUID();
	const DOCTOR_A = randomUUID();
	const DOCTOR_B = randomUUID();
	const PATIENT_A = randomUUID();
	const PATIENT_B = randomUUID();
	const STUDY_A = randomUUID();
	const VISIT_A_ACTIVE = randomUUID();
	const VISIT_A_SANDBOX = randomUUID();
	const SERVICE_A = randomUUID();

	let app: FastifyInstance;
	let doctorAHeaders: Record<string, string>;
	let capturedCriticPrompts: string[] = [];
	let criticMode: "valid" | "malformed" = "valid";

	function mutHeaders(): Record<string, string> {
		return {
			...doctorAHeaders,
			"x-idempotency-key": randomUUID(),
		};
	}

	async function setupFixtures() {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.superuser_bypass', 'on', true)`);

			await client.query(
				`INSERT INTO organizations (id, name, inn, clinic_mode)
				 VALUES ($1, 'Клиника ИИ Мозг А', '7707000111', 'solo_doctor'),
				        ($2, 'Клиника ИИ Мозг Б', '7707000222', 'solo_doctor')
				 ON CONFLICT (id) DO NOTHING`,
				[ORG_A, ORG_B],
			);

			await client.query(
				`INSERT INTO users (id, organization_id, email, full_name, role, phone, password_hash, is_active)
				 VALUES ($1, $3, $5, 'Др. Ковалёв Илья', 'doctor', '+79161110001', 'hash_unused', true),
				        ($2, $4, $6, 'Др. Врач Б', 'doctor', '+79161110002', 'hash_unused', true)
				 ON CONFLICT (id) DO NOTHING`,
				[
					DOCTOR_A,
					DOCTOR_B,
					ORG_A,
					ORG_B,
					`doc_a_${DOCTOR_A}@test.local`,
					`doc_b_${DOCTOR_B}@test.local`,
				],
			);

			await client.query(
				`INSERT INTO patients (id, organization_id, full_name, phone, status)
				 VALUES ($1, $3, 'Соколова Мария Ивановна', '+79168889900', 'active'),
				        ($2, $4, 'Пациент Б Изолированный', '+79168889901', 'active')
				 ON CONFLICT (id) DO NOTHING`,
				[PATIENT_A, PATIENT_B, ORG_A, ORG_B],
			);

			await client.query(
				`INSERT INTO imaging_studies (id, organization_id, patient_id, kind, title, captured_at, source_kind, source_name, modality, status)
				 VALUES ($1, $2, $3, 'cbct', 'КЛКТ челюсти', now(), 'dicom_file', 'Vatech Green X', 'CT', 'available')
				 ON CONFLICT (id) DO NOTHING`,
				[STUDY_A, ORG_A, PATIENT_A],
			);

			await client.query(
				`INSERT INTO visits (id, organization_id, patient_id, status, diagnosis, is_training_sandbox)
				 VALUES ($1, $3, $4, 'draft', 'K02.1', false),
				        ($2, $3, $4, 'draft', 'K99.9', true)
				 ON CONFLICT (id) DO NOTHING`,
				[VISIT_A_ACTIVE, VISIT_A_SANDBOX, ORG_A, PATIENT_A],
			);

			await client.query(
				`INSERT INTO service_catalog_items (id, organization_id, code, title, price_kopecks, base_price_kopecks)
				 VALUES ($1, $2, 'THER-01', 'Восстановление композитом Filtek Z550', 750000, 750000)
				 ON CONFLICT (id) DO NOTHING`,
				[SERVICE_A, ORG_A],
			);

			await client.query(
				`INSERT INTO treatment_items (organization_id, patient_id, visit_id, service_id, planned_doctor_user_id, tooth_code, title, price_kopecks, unit_price_kopecks, status)
				 VALUES
				 ($1, $2, $3, $5, $6, '16', 'Восстановление композитом Filtek Z550', 750000, 750000, 'completed'),
				 ($1, $2, $4, $5, $6, '26', 'Песочница не должна попадать в стиль', 990000, 990000, 'completed'),
				 ($1, $2, $3, $5, $6, '36', 'Отменённая позиция не учитывается', 500000, 500000, 'cancelled')`,
				[ORG_A, PATIENT_A, VISIT_A_ACTIVE, VISIT_A_SANDBOX, SERVICE_A, DOCTOR_A],
			);

			await client.query("COMMIT");
		} finally {
			client.release();
		}
	}

	async function cleanupFixtures() {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.superuser_bypass', 'on', true)`);
			for (const orgId of [ORG_A, ORG_B]) {
				await client.query(`DELETE FROM visit_ambient_evidence WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM ai_action_undo_ledger WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM radiology_ai_feedback WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM doctor_clinical_style_profiles WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM radiology_ai_findings WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM ai_usage_ledger WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM tooth_state_history WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM tooth_states WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM treatment_items WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM service_catalog_items WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM visits WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM imaging_studies WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM patients WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM users WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
			}
			await client.query("COMMIT");
		} finally {
			client.release();
		}
	}

	before(async () => {
		await setupFixtures();
		const secret = authTokenSecret();
		const clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		const tokenA = signToken(
			{
				organizationId: ORG_A,
				userId: DOCTOR_A,
				role: "doctor",
				clinicalRole: "doctor",
			},
			secret,
			3600,
		);
		doctorAHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: tokenA,
			authorization: `Bearer ${tokenA}`,
		};

		app = Fastify({ logger: false });
		await app.register(idempotencyPlugin);
		await app.register(registerAgentV2V5BrainRoutes);
		await app.register(registerCbctCriticAndFeedbackRoutes, {
			criticDeps: {
				privacyModeOverride: "anonymized_cloud",
				externalCriticCall: async (input) => {
					capturedCriticPrompts.push(input.prompt);
					if (criticMode === "malformed") {
						return {
							rawJsonText: "THIS IS NOT JSON AT ALL",
							provider: "gemini",
							model: "gemini-3.6-flash",
							promptTokens: 321,
							completionTokens: 45,
							isLocal: false,
						};
					}
					return {
						rawJsonText: JSON.stringify({
							modality: input.modality,
							toothFdi: "46",
							verdict: "caution",
							minDistanceToCanalMm: 2.3,
							buccalPlateThicknessMm: 1.4,
							lingualPlateThicknessMm: 1.8,
							sinusFloorDistanceMm: null,
							estimatedHuMean: 620,
							recommendedSleeveHeightMm: 4,
							recommendedOffsetMm: 9,
							detectedExtraCanalsCount: null,
							periapicalLesionMm: null,
							sinusMembraneThickeningMm: null,
							ghostCorrection: {
								deltaMesioDistalMm: 0.2,
								deltaBuccoLingualMm: -0.3,
								deltaCoronoApicalMm: 0.5,
								deltaTiltDeg: -2,
								recommendedDiameterMm: 4.0,
								recommendedLengthMm: 10.0,
							},
							summaryRu:
								"Зуб 46: вестибулярная стенка утончена до 1.4 мм, рекомендуется визуальная проверка наклона.",
							cautionPointsRu: ["Проверьте вестибулярный край гребня на косом срезе."],
							confidenceScore: 0.87,
							isAdvisoryOnly: true,
							clinicalDisclaimerRu: DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU,
						}),
						provider: "gemini",
						model: "gemini-3.6-flash",
						promptTokens: 410,
						completionTokens: 190,
						isLocal: false,
					};
				},
			},
		});
		await app.ready();
	});

	after(async () => {
		resetModelManifestV2Cache();
		await app.close();
		await cleanupFixtures();
	});

	it("1. Enforces FORCE ROW LEVEL SECURITY across all 4 new 0327 tables under tx-local unprivileged role", async () => {
		const styleId = randomUUID();
		const feedbackId = randomUUID();
		const undoBatchId = randomUUID();
		const undoId = randomUUID();
		const evidenceId = randomUUID();

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(doctorClinicalStyleProfiles).values({
				id: styleId,
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				diaryTone: "concise_clinical",
				diaryBrevity: "terse",
				stylePromptHint: "Краткий стиль врача",
			});

			await tx.insert(radiologyAiFeedback).values({
				id: feedbackId,
				organizationId: ORG_A,
				imagingStudyId: STUDY_A,
				doctorId: DOCTOR_A,
				deviceModel: "Vatech Green X",
				modality: "cbct_implant",
				fdiTooth: "46",
				originalClass: "periapical_radiolucency",
				originalConfidence: "0.780",
				clinicianVerdict: "confirmed",
			});

			await tx.insert(aiActionUndoLedger).values({
				id: undoId,
				organizationId: ORG_A,
				undoBatchId,
				visitId: VISIT_A_ACTIVE,
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				toolName: "update_tooth_status",
				actionSummaryRu: "Зуб 16: кариес",
				entityType: "tooth_states",
				entityId: randomUUID(),
				operationKind: "insert",
				beforeSnapshotJson: null,
				afterSnapshotJson: { toothNumber: 16, state: "caries" },
				expectedAfterHash: "abc123",
			});

			await tx.insert(visitAmbientEvidence).values({
				id: evidenceId,
				organizationId: ORG_A,
				visitId: VISIT_A_ACTIVE,
				diaryField: "complaint",
				transcriptChunkId: "chunk_rls_1",
				speakerRole: "patient",
				quoteText: "Ноет нижний правый зуб при накусывании",
				startMs: 1200,
				endMs: 3600,
				confidence: "0.940",
			});
		});

		const tables = [
			"doctor_clinical_style_profiles",
			"radiology_ai_feedback",
			"ai_action_undo_ledger",
			"visit_ambient_evidence",
		] as const;

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: tables, insertTables: ["visit_ambient_evidence"] },
			async (tx) => {
				const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRes.rows[0], { rolsuper: false, rolbypassrls: false });
				const grantRes = await tx.execute<{ can_select: boolean; can_insert: boolean }>(
					sql`SELECT has_table_privilege(current_user, 'public.visit_ambient_evidence', 'SELECT') AS can_select, has_table_privilege(current_user, 'public.visit_ambient_evidence', 'INSERT') AS can_insert`,
				);
				assert.deepEqual(grantRes.rows[0], { can_select: true, can_insert: true });
				for (const tbl of tables) {
					const res = await tx.execute<{ cnt: number }>(
						sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(tbl)}`,
					);
					assert.ok((res.rows[0]?.cnt ?? 0) >= 1, `FORCE RLS probe must see ORG_A rows in ${tbl}`);
				}
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: tables },
			async (tx) => {
				for (const tbl of tables) {
					const res = await tx.execute<{ cnt: number }>(
						sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(tbl)}`,
					);
					assert.equal(
						res.rows[0]?.cnt,
						0,
						`FORCE RLS must hide ORG_A rows in ${tbl} from ORG_B`,
					);
				}
			},
		);

		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: ["visit_ambient_evidence"],
						insertTables: ["visit_ambient_evidence"],
					},
					async (tx) => {
						await tx.execute(
							sql`INSERT INTO visit_ambient_evidence (organization_id, visit_id, diary_field, transcript_chunk_id, speaker_role, quote_text, start_ms, end_ms)
							 VALUES (${ORG_A}::uuid, ${VISIT_A_ACTIVE}::uuid, 'complaint', 'c_bad', 'doctor', 'cross-tenant write', 0, 100)`,
						);
					},
				),
			(err: unknown) => {
				const pgErr = err as { code?: string; message?: string; cause?: { code?: string; message?: string } };
				const codeOk = pgErr?.code === "42501" || pgErr?.cause?.code === "42501";
				const msg = `${pgErr?.message ?? ""} ${pgErr?.cause?.message ?? ""}`;
				return codeOk && /row-level security policy|политику защиты на уровне строк/i.test(msg);
			},
		);
	});

	it("2. Lazy Doctor auto-applies draft tooth steps without prompt, keeps extraction protected, and executes 1-step Undo + 409 UndoStateDiverged", async () => {
		const undoBatchId = randomUUID();
		const dispatcher = new ToolDispatcher(
			{
				organizationId: ORG_A,
				userId: DOCTOR_A,
				doctorId: DOCTOR_A,
				patientId: PATIENT_A,
				activeVisitId: VISIT_A_ACTIVE,
				runtimeMode: "web_browser",
				undoBatchId,
			},
			false,
			undefined,
			"balanced",
			undefined,
			true,
		);

		// Draft caries update on tooth 16 auto-executes in Lazy Doctor mode
		const cariesDispatch = await dispatcher.dispatchToolCall({
			id: "call_caries_16",
			type: "function",
			function: {
				name: "update_tooth_status",
				arguments: JSON.stringify({
					patientId: PATIENT_A,
					toothNumber: 16,
					state: "caries",
					surfaces: ["M", "O"],
					notes: "Средний кариес",
				}),
			},
		});
		assert.equal(cariesDispatch.isConfirmationRequired, false);
		assert.equal(
			(cariesDispatch.result as { success?: boolean })?.success,
			true,
			JSON.stringify(cariesDispatch.result),
		);

		// Second tooth 26 also updated in same batch
		const fillingDispatch = await dispatcher.dispatchToolCall({
			id: "call_filling_26",
			type: "function",
			function: {
				name: "update_tooth_status",
				arguments: JSON.stringify({
					patientId: PATIENT_A,
					toothNumber: 26,
					state: "filling",
					notes: "Композитная пломба МО",
				}),
			},
		});
		assert.equal(fillingDispatch.isConfirmationRequired, false);
		assert.equal(
			(fillingDispatch.result as { success?: boolean })?.success,
			true,
			JSON.stringify(fillingDispatch.result),
		);

		// Tooth extraction MUST still require confirmation even in Lazy Doctor mode
		const extractionDispatch = await dispatcher.dispatchToolCall({
			id: "call_extract_48",
			type: "function",
			function: {
				name: "update_tooth_status",
				arguments: JSON.stringify({
					patientId: PATIENT_A,
					toothNumber: 48,
					state: "extracted",
				}),
			},
		});
		assert.equal(extractionDispatch.isConfirmationRequired, true);

		// Inspect undo batch via GET
		const listRes = await app.inject({
			method: "GET",
			url: `/api/agent/undo/${undoBatchId}`,
			headers: doctorAHeaders,
		});
		assert.equal(listRes.statusCode, 200);
		const listBody = listRes.json() as {
			undoBatchId: string;
			items: Array<{ id: string; entityId: string; status: string }>;
		};
		assert.equal(listBody.items.length, 2);

		// Doctor manually edits tooth 16 after Copilot action -> causes divergence on tooth 16
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(toothStates)
				.set({ notes: "Исправлено врачом вручную" })
				.where(
					and(
						eq(toothStates.organizationId, ORG_A),
						eq(toothStates.patientId, PATIENT_A),
						eq(toothStates.toothNumber, 16),
					),
				);
		});

		// batch_strict MUST return 409 UndoStateDiverged and leave tooth 26 untouched (atomic rollback!)
		const strictUndoRes = await app.inject({
			method: "POST",
			url: `/api/agent/undo/${undoBatchId}`,
			headers: mutHeaders(),
			payload: { mode: "batch_strict" },
		});
		assert.equal(strictUndoRes.statusCode, 409, strictUndoRes.body);
		const strictBody = strictUndoRes.json() as { error: string };
		assert.equal(strictBody.error, "UndoStateDiverged");

		// batch_safe skips manually edited tooth 16 (skipped_manual_override) and reverts untouched tooth 26!
		const safeUndoRes = await app.inject({
			method: "POST",
			url: `/api/agent/undo/${undoBatchId}`,
			headers: mutHeaders(),
			payload: { mode: "batch_safe" },
		});
		assert.equal(safeUndoRes.statusCode, 200, safeUndoRes.body);
		const safeBody = safeUndoRes.json() as {
			revertedCount: number;
			skippedCount: number;
			items: Array<{ status: string }>;
		};
		assert.equal(safeBody.revertedCount, 1);
		assert.equal(safeBody.skippedCount, 1);
		assert.ok(safeBody.items.some((i) => i.status === "skipped_manual_override"));
		assert.ok(safeBody.items.some((i) => i.status === "reverted"));

		// Verify tooth 16 still exists with doctor's manual note while tooth 26 was reverted (deleted)
		const remainingTeeth = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_A),
						eq(toothStates.patientId, PATIENT_A),
					),
				),
		);
		assert.equal(remainingTeeth.length, 1);
		assert.equal(remainingTeeth[0]?.toothNumber, 16);
		assert.equal(remainingTeeth[0]?.notes, "Исправлено врачом вручную");

		// Signed visit MUST lock undo ledger items with 409 VisitSignedLocked
		const signedBatchId = randomUUID();
		await executeDentalTool(
			"record_treatment",
			{
				patientId: PATIENT_A,
				visitId: VISIT_A_ACTIVE,
				title: "Обработка канала",
				toothCode: "16",
				priceRub: 1500,
				confirmed: true,
			},
			{
				organizationId: ORG_A,
				userId: DOCTOR_A,
				doctorId: DOCTOR_A,
				patientId: PATIENT_A,
				activeVisitId: VISIT_A_ACTIVE,
				undoBatchId: signedBatchId,
			},
		);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(visits)
				.set({ status: "signed", signedAt: new Date() })
				.where(and(eq(visits.organizationId, ORG_A), eq(visits.id, VISIT_A_ACTIVE)));
		});

		const lockedUndoRes = await app.inject({
			method: "POST",
			url: `/api/agent/undo/${signedBatchId}`,
			headers: mutHeaders(),
			payload: { mode: "batch_strict" },
		});
		assert.equal(lockedUndoRes.statusCode, 409, lockedUndoRes.body);
		assert.equal((lockedUndoRes.json() as { error: string }).error, "VisitSignedLocked");

		// Restore visit to draft for subsequent tests
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(visits)
				.set({ status: "draft", signedAt: null })
				.where(and(eq(visits.organizationId, ORG_A), eq(visits.id, VISIT_A_ACTIVE)));
		});
	});

	it("3. CBCT Implant Critic enforces zero-PHI de-identification, persists findings & usage ledger even on VLM parse errors", async () => {
		capturedCriticPrompts = [];
		criticMode = "valid";

		const validRes = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/implant-critic",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_A,
				patientId: PATIENT_A,
				visitId: VISIT_A_ACTIVE,
				toothFdi: "46",
				modality: "cbct_implant",
				implantDiameterMm: 4.0,
				implantLengthMm: 10.0,
				measuredDistanceToCanalMm: 2.3,
				measuredBuccalPlateMm: 1.4,
				clinicalQuestion:
					"Пациент Соколова Анна Петровна (1991-04-12, 12.04.1991, тел. +7 (916) 888-99-00, 888-99-00): зуб 36, K08.1, оценить 4.2 мм x 11.5 мм и отступ 4.0 x 10.0 мм до канала",
			},
		});
		assert.equal(validRes.statusCode, 200, validRes.body);
		const validBody = validRes.json() as {
			findingId: string | null;
			degradedFallback: boolean;
			verdict: {
				verdict: string;
				isAdvisoryOnly: boolean;
				clinicalDisclaimerRu: string;
			};
		};
		assert.ok(validBody.findingId);
		assert.equal(validBody.degradedFallback, false);
		assert.equal(validBody.verdict.verdict, "caution");
		assert.equal(validBody.verdict.isAdvisoryOnly, true);
		assert.equal(validBody.verdict.clinicalDisclaimerRu, DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU);
		assert.ok(capturedCriticPrompts[0], "Critic prompt must be sent to DI model");
		for (const piiFragment of [
			"Соколова",
			"Анна",
			"Петровна",
			"1991-04-12",
			"12.04.1991",
			"+7 (916) 888-99-00",
			"888-99-00",
		]) {
			assert.ok(
				!capturedCriticPrompts[0].includes(piiFragment),
				`Patient PII fragment "${piiFragment}" MUST be scrubbed before outbound AI call`,
			);
		}
		for (const clinicalToken of ["зуб 36", "K08.1", "4.2 мм", "11.5 мм", "4.0 x 10.0 мм", "2.3 мм"]) {
			assert.ok(
				capturedCriticPrompts[0].includes(clinicalToken),
				`Clinical measurement/code "${clinicalToken}" MUST be preserved untouched`,
			);
		}

		// Verify forced de-identification also holds in rf_only without weakening privacy mode
		const capturedRfPrompts: string[] = [];
		const rfCriticRes = await runCbctImplantCritic(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					patientId: PATIENT_A,
					toothFdi: "46",
					modality: "cbct_implant",
					measuredDistanceToCanalMm: 2.3,
					clinicalQuestion: "Соколова (1991-04-12) тел. +79168889900: проверь угол наклона",
				},
			},
			{
				privacyModeOverride: "rf_only",
				externalCriticCall: async (input) => {
					capturedRfPrompts.push(input.prompt);
					assert.equal(input.privacyMode, "rf_only");
					return {
						rawJsonText: "not-json",
						provider: "gigachat",
						model: "GigaChat-Pro",
						promptTokens: 10,
						completionTokens: 5,
						isLocal: false,
					};
				},
			},
		);
		assert.equal(rfCriticRes.privacyMode, "rf_only");
		assert.ok(capturedRfPrompts[0]);
		assert.ok(!capturedRfPrompts[0].includes("Соколова"));
		assert.ok(!capturedRfPrompts[0].includes("1991-04-12"));
		assert.ok(!capturedRfPrompts[0].includes("9168889900"));

		// Malformed VLM response MUST degrade honestly AND still persist token usage in ai_usage_ledger!
		criticMode = "malformed";
		const malformedRes = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/implant-critic",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_A,
				visitId: VISIT_A_ACTIVE,
				toothFdi: "36",
				modality: "cbct_implant",
				measuredDistanceToCanalMm: 1.4,
			},
		});
		assert.equal(malformedRes.statusCode, 200, malformedRes.body);
		const malformedBody = malformedRes.json() as {
			degradedFallback: boolean;
			verdict: { verdict: string; isAdvisoryOnly: boolean };
		};
		assert.equal(malformedBody.degradedFallback, true);
		assert.equal(malformedBody.verdict.verdict, "critical_proximity");
		assert.equal(malformedBody.verdict.isAdvisoryOnly, true);

		const usageRows = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(aiUsageLedger)
				.where(
					and(
						eq(aiUsageLedger.organizationId, ORG_A),
						eq(aiUsageLedger.costBucket, "vision_implant_critic"),
					),
				),
		);
		assert.equal(usageRows.length, 3, "Usage ledger must record ALL valid, malformed, and rf_only VLM calls");
		assert.ok(usageRows.some((r) => r.promptTokens === 321 && r.completionTokens === 45));

		const findingRows = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(
					and(
						eq(radiologyAiFindings.organizationId, ORG_A),
						eq(radiologyAiFindings.source, "cbct_implant_critic"),
					),
				),
		);
		assert.equal(findingRows.length, 3);

		// Empty/all-deprecated manifest slot must degrade cleanly instead of falling back to hardcoded gemini-3.6-flash
		try {
			const deprecatedAll = [...SEED_MODEL_MANIFEST_V2.slots.flagship_vision_critic.models];
			applyModelManifestV2({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 1,
				slots: {
					...SEED_MODEL_MANIFEST_V2.slots,
					flagship_vision_critic: {
						...SEED_MODEL_MANIFEST_V2.slots.flagship_vision_critic,
						deprecatedModels: deprecatedAll,
					},
				},
			});
			const emptySlotRes = await runCbctImplantCritic(
				{
					organizationId: ORG_A,
					doctorId: DOCTOR_A,
					request: {
						studyId: STUDY_A,
						toothFdi: "46",
						modality: "cbct_implant",
						measuredDistanceToCanalMm: 2.5,
					},
				},
				{ privacyModeOverride: "anonymized_cloud" },
			);
			assert.equal(emptySlotRes.degradedFallback, true);
			assert.ok(emptySlotRes.degradedReasonRu?.includes("серверном реестре"));
			assert.ok(emptySlotRes.findingId);
			const [savedEmpty] = await withTenantReadCtx(ORG_A, async (tx) =>
				tx
					.select({ modelVersion: radiologyAiFindings.modelVersion })
					.from(radiologyAiFindings)
					.where(eq(radiologyAiFindings.id, emptySlotRes.findingId!)),
			);
			assert.equal(savedEmpty?.modelVersion, "deterministic_geometric_guard");
		} finally {
			resetModelManifestV2Cache();
		}

		// Regression A1..A4: real AiPrivacySession (no as unknown as casts!)
		const makeUnitGuard = (reservationId: string, onRelease: () => Promise<void>) =>
			async (gInput: Parameters<typeof prepareAiOutboundGuard>[0]) => ({
				organizationId: ORG_A,
				userId: DOCTOR_A,
				feature: gInput.feature ?? "vision_implant_critic",
				provider: gInput.provider ?? "google",
				policy: {
					privacyMode: "anonymized_cloud" as const,
					maskPatientPhi: false,
					routingMode: "server_managed" as const,
					preferredSttProvider: "gemini_live" as const,
				},
				quota: {
					allowed: true,
					isByok: false,
					usedTokens: 0,
					budgetTokens: 1_000_000,
					remainingTokens: 998_800,
					reservationId,
				},
				isByok: false,
				session: new AiPrivacySession("anonymized_cloud", false),
				releaseReservation: onRelease,
			});

		// Regression A1: sliceCollageBase64 via real runCascade MUST recordAiUsage EXACTLY ONCE (not twice!)
		const singleCallUsage: Array<{ feature: string; costBucket?: string | undefined; promptTokens?: number | undefined; completionTokens?: number | undefined; reservationId?: string | undefined }> = [];
		let singleReleaseCount = 0;
		const tinyPngB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
		const singleRes = await runCbctImplantCritic(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					patientId: PATIENT_A,
					visitId: VISIT_A_ACTIVE,
					toothFdi: "46",
					modality: "cbct_implant",
					measuredDistanceToCanalMm: 2.5,
					sliceCollageBase64: tinyPngB64,
					sliceMimeType: "image/png",
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				prepareGuardFn: makeUnitGuard("resv-single-1", async () => {
					singleReleaseCount += 1;
				}),
				recordUsageFn: async (u) => {
					singleCallUsage.push({
						feature: u.feature,
						costBucket: u.costBucket,
						promptTokens: u.promptTokens,
						completionTokens: u.completionTokens,
						reservationId: u.reservationId,
					});
				},
				cascadeRunner: async (slots, prompt, img, extra, minLen) => {
					const diSlots = slots.map((s) => ({
						...s,
						fetchFn: async () =>
							new Response(
								JSON.stringify({
									usage: { prompt_tokens: 111, completion_tokens: 22 },
									choices: [
										{
											message: {
												content: JSON.stringify({
													modality: "cbct_implant",
													toothFdi: "46",
													verdict: "safe_zone",
													minDistanceToCanalMm: 2.5,
													buccalPlateThicknessMm: 1.9,
													lingualPlateThicknessMm: 1.8,
													sinusFloorDistanceMm: null,
													estimatedHuMean: 580,
													recommendedSleeveHeightMm: 4,
													recommendedOffsetMm: 9,
													detectedExtraCanalsCount: null,
													periapicalLesionMm: null,
													sinusMembraneThickeningMm: null,
													ghostCorrection: null,
													summaryRu: "Зуб 46: позиция в безопасной зоне, отступы достаточные.",
													cautionPointsRu: [],
													confidenceScore: 0.91,
													isAdvisoryOnly: true,
													clinicalDisclaimerRu: DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU,
												}),
											},
										},
									],
								}),
								{ status: 200, headers: { "Content-Type": "application/json" } },
							),
					}));
					return runCascade(diSlots, prompt, img, extra, minLen);
				},
			},
		);
		assert.equal(singleRes.degradedFallback, false);
		assert.equal(singleCallUsage.length, 1, "runCascade + cbctImplantCritic MUST call recordAiUsage exactly ONCE");
		assert.equal(singleCallUsage[0]?.feature, "vision_implant_critic");
		assert.equal(singleCallUsage[0]?.costBucket, "vision_implant_critic");
		assert.equal(singleCallUsage[0]?.promptTokens, 111);
		assert.equal(singleCallUsage[0]?.completionTokens, 22);
		assert.equal(singleCallUsage[0]?.reservationId, "resv-single-1");
		assert.equal(singleReleaseCount, 0);

		// Regression A2: multi-slot retry MUST consume reservationId ONLY on first usage row and NOT add a 3rd summary row
		const multiCallUsage: Array<{ promptTokens?: number | undefined; completionTokens?: number | undefined; reservationId?: string | undefined }> = [];
		let attemptIdx = 0;
		const multiRes = await runCbctImplantCritic(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					toothFdi: "46",
					modality: "cbct_implant",
					sliceCollageBase64: tinyPngB64,
					sliceMimeType: "image/png",
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				prepareGuardFn: makeUnitGuard("resv-multi-1", async () => undefined),
				recordUsageFn: async (u) => {
					multiCallUsage.push({
						promptTokens: u.promptTokens,
						completionTokens: u.completionTokens,
						reservationId: u.reservationId,
					});
				},
				cascadeRunner: async (slots, prompt, img, extra, minLen) => {
					const diSlots = slots.map((s) => ({
						...s,
						fetchFn: async () => {
							attemptIdx += 1;
							if (attemptIdx === 1) {
								return new Response(
									JSON.stringify({
										usage: { prompt_tokens: 10, completion_tokens: 2 },
										choices: [{ message: { content: "short" } }],
									}),
									{ status: 200, headers: { "Content-Type": "application/json" } },
								);
							}
							return new Response(
								JSON.stringify({
									usage: { prompt_tokens: 200, completion_tokens: 30 },
									choices: [
										{
											message: {
												content: JSON.stringify({
													modality: "cbct_implant",
													toothFdi: "46",
													verdict: "safe_zone",
													minDistanceToCanalMm: 3.1,
													buccalPlateThicknessMm: 2.0,
													lingualPlateThicknessMm: 2.0,
													sinusFloorDistanceMm: null,
													estimatedHuMean: 600,
													recommendedSleeveHeightMm: 4,
													recommendedOffsetMm: 9,
													detectedExtraCanalsCount: null,
													periapicalLesionMm: null,
													sinusMembraneThickeningMm: null,
													ghostCorrection: null,
													summaryRu: "Зуб 46: отступы в пределах нормы.",
													cautionPointsRu: [],
													confidenceScore: 0.9,
													isAdvisoryOnly: true,
													clinicalDisclaimerRu: DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU,
												}),
											},
										},
									],
								}),
								{ status: 200, headers: { "Content-Type": "application/json" } },
							);
						},
					}));
					return runCascade(diSlots, prompt, img, extra, minLen);
				},
			},
		);
		assert.equal(multiRes.degradedFallback, false);
		assert.equal(multiCallUsage.length, 2, "2 slots attempted -> exactly 2 usage writes (never 3)");
		assert.equal(multiCallUsage[0]?.reservationId, "resv-multi-1");
		assert.equal(multiCallUsage[1]?.reservationId, undefined);

		// Regression A3: HTTP 500 failure releases reservationId once and records 0 phantom 0/0 rows
		let failUsageCount = 0;
		let failReleaseCount = 0;
		const failRes = await runCbctImplantCritic(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					toothFdi: "46",
					modality: "cbct_implant",
					sliceCollageBase64: tinyPngB64,
					sliceMimeType: "image/png",
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				prepareGuardFn: makeUnitGuard("resv-fail-1", async () => {
					failReleaseCount += 1;
				}),
				recordUsageFn: async () => {
					failUsageCount += 1;
				},
				cascadeRunner: async (slots, prompt, img, extra, minLen) => {
					const diSlots = slots.map((s) => ({
						...s,
						fetchFn: async () => new Response("upstream boom", { status: 500 }),
					}));
					return runCascade(diSlots, prompt, img, extra, minLen);
				},
			},
		);
		assert.equal(failRes.degradedFallback, true);
		assert.equal(failUsageCount, 0, "Failed cascade with 0/0 tokens must not insert phantom ledger row");
		assert.equal(failReleaseCount, 1, "Failed cascade must release reservationId exactly once");

		// Regression A4 + B: runCephCollageCritic records usage ONCE (not twice!) via runCascade and degrades cleanly on empty manifest
		const cephUsage: Array<{ feature: string; promptTokens?: number | undefined; completionTokens?: number | undefined; reservationId?: string | undefined }> = [];
		let cephReleaseCount = 0;
		const cephRes = await runCephCollageCritic({
			organizationId: ORG_A,
			patientId: PATIENT_A,
			userId: DOCTOR_A,
			privacyModeOverride: "anonymized_cloud",
			request: {
				method: "steiner",
				landmarksJson: { S: { xRatio: 0.3, yRatio: 0.4 }, N: { xRatio: 0.6, yRatio: 0.35 } },
				measurementsJson: {},
				collageImageBase64: tinyPngB64,
			},
			prepareGuardFn: makeUnitGuard("resv-ceph-1", async () => {
				cephReleaseCount += 1;
			}),
			recordUsageFn: async (u) => {
				cephUsage.push({
					feature: u.feature,
					promptTokens: u.promptTokens,
					completionTokens: u.completionTokens,
					reservationId: u.reservationId,
				});
			},
			cascadeRunner: async (slots, prompt, img, extra, minLen) => {
				const diSlots = slots.map((s) => ({
					...s,
					fetchFn: async () =>
						new Response(
							JSON.stringify({
								usage: { prompt_tokens: 77, completion_tokens: 19 },
								choices: [
									{
										message: {
											content: JSON.stringify({
												landmarkQualityNotes: ["Ориентиры S и N различимы чётко."],
												attentionRegions: [],
												measurementSummaryDraftRu: "Разметка пригодна для проверки врачом.",
											}),
										},
									},
								],
							}),
							{ status: 200, headers: { "Content-Type": "application/json" } },
						),
				}));
				return runCascade(diSlots, prompt, img, extra, minLen);
			},
		});
		assert.ok(cephRes.findingId);
		assert.equal(cephUsage.length, 1, "runCephCollageCritic MUST record usage once (never double-bill)");
		assert.equal(cephUsage[0]?.promptTokens, 77);
		assert.equal(cephUsage[0]?.completionTokens, 19);
		assert.equal(cephUsage[0]?.reservationId, "resv-ceph-1");
		assert.equal(cephReleaseCount, 0);

		// Negative A5: runCephCollageCritic with empty manifest skips external VLM, records 0 usage, releases reservationId once
		let cephEmptyUsageCount = 0;
		let cephEmptyReleaseCount = 0;
		try {
			const deprecatedAll = [...SEED_MODEL_MANIFEST_V2.slots.flagship_vision_critic.models];
			applyModelManifestV2({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 3,
				slots: {
					...SEED_MODEL_MANIFEST_V2.slots,
					flagship_vision_critic: {
						...SEED_MODEL_MANIFEST_V2.slots.flagship_vision_critic,
						deprecatedModels: deprecatedAll,
					},
				},
			});
			const cephEmptyRes = await runCephCollageCritic({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				userId: DOCTOR_A,
				privacyModeOverride: "anonymized_cloud",
				request: {
					method: "steiner",
					landmarksJson: { S: { xRatio: 0.3, yRatio: 0.4 } },
					measurementsJson: {},
					collageImageBase64: tinyPngB64,
				},
				prepareGuardFn: makeUnitGuard("resv-ceph-empty", async () => {
					cephEmptyReleaseCount += 1;
				}),
				recordUsageFn: async () => {
					cephEmptyUsageCount += 1;
				},
			});
			assert.ok(cephEmptyRes.findingId);
			assert.equal(cephEmptyUsageCount, 0);
			assert.equal(cephEmptyReleaseCount, 1);
		} finally {
			resetModelManifestV2Cache();
		}

		// Empty clinical_vision slot: radiology3dCriticService degrades cleanly without falling back to hardcoded gemini-3.6-flash
		try {
			const deprecatedVision = [...SEED_MODEL_MANIFEST_V2.slots.clinical_vision.models];
			applyModelManifestV2({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 2,
				slots: {
					...SEED_MODEL_MANIFEST_V2.slots,
					clinical_vision: {
						...SEED_MODEL_MANIFEST_V2.slots.clinical_vision,
						deprecatedModels: deprecatedVision,
					},
				},
			});
			const endoEmptyRes = await runEndoCbctCritic(
				{
					organizationId: ORG_A,
					doctorId: DOCTOR_A,
					request: {
						imagingStudyId: STUDY_A,
						toothFdi: 46,
						rootLabel: "MB",
						roiSizeMm: 16,
						axialSliceOffsetsMm: [0, 2, 4],
						beamHardeningFlag: false,
						collageImageBase64: tinyPngB64,
						collageMimeType: "image/png",
					},
				},
				{ privacyModeOverride: "anonymized_cloud" },
			);
			assert.equal(endoEmptyRes.degradedFallback, true);
			assert.ok(endoEmptyRes.degradedReasonRu?.includes("серверном реестре"));
		} finally {
			resetModelManifestV2Cache();
		}
	});

	it("4. Doctor style profile SQL extractor excludes sandbox/cancelled rows, supports freeze, and preserves KV Byte-Lock", async () => {
		const recomputeRes = await app.inject({
			method: "POST",
			url: "/api/agent/style-profile/recompute",
			headers: mutHeaders(),
		});
		assert.equal(recomputeRes.statusCode, 200, recomputeRes.body);
		const styleBody = recomputeRes.json() as {
			sampleVisitsCount: number;
			topComboTriples: Array<{ diagnosisCode: string; serviceTitle: string; usageCount: number }>;
			stylePromptHint: string;
		};
		assert.equal(styleBody.sampleVisitsCount, 1, "Training sandbox visit MUST be excluded");
		assert.equal(styleBody.topComboTriples.length, 1, "Cancelled/sandbox items MUST be excluded");
		assert.equal(styleBody.topComboTriples[0]?.diagnosisCode, "K02.1");

		// Freeze profile and update custom preference via PUT
		const putRes = await app.inject({
			method: "PUT",
			url: "/api/agent/style-profile",
			headers: mutHeaders(),
			payload: {
				diaryTone: "detailed_academic",
				diaryBrevity: "extended",
				preferredCompositeBrand: "Filtek Z550",
				isFrozenByDoctor: true,
			},
		});
		assert.equal(putRes.statusCode, 200, putRes.body);
		const putBody = putRes.json() as {
			diaryTone: string;
			isFrozenByDoctor: boolean;
			stylePromptHint: string;
		};
		assert.equal(putBody.diaryTone, "detailed_academic");
		assert.equal(putBody.isFrozenByDoctor, true);
		assert.ok(putBody.stylePromptHint.includes("Filtek Z550"));

		// Verify KV Byte-Lock: staticPrefix sha256 MUST be identical when doctorStylePrompt changes!
		const promptA = buildSplitAgentSystemPrompt(
			"web_browser",
			{ organizationId: ORG_A, userId: DOCTOR_A },
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			16,
			VISIT_A_ACTIVE,
			undefined,
			"balanced",
			"agent",
			"Стиль 1: лаконичный.",
		);
		const promptB = buildSplitAgentSystemPrompt(
			"web_browser",
			{ organizationId: ORG_A, userId: DOCTOR_A },
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			36,
			VISIT_A_ACTIVE,
			undefined,
			"balanced",
			"agent",
			putBody.stylePromptHint,
		);
		const hashA = createHash("sha256").update(promptA.staticPrefix).digest("hex");
		const hashB = createHash("sha256").update(promptB.staticPrefix).digest("hex");
		assert.equal(hashA, hashB, "KV Prefix Byte-Lock MUST keep staticPrefix byte-identical");
		assert.ok(promptB.dynamicContext.includes("Filtek Z550"));
	});

	it("5. Radiology feedback calibrates device confidence threshold & ambient evidence persists timecoded quotes", async () => {
		const fb1 = await app.inject({
			method: "POST",
			url: "/api/imaging/ai-feedback",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_A,
				modality: "cbct_implant",
				fdiTooth: "46",
				originalClass: "buccal_dehiscence",
				originalConfidence: 0.62,
				clinicianVerdict: "rejected_false_positive",
				clinicalNote: "Артефакт от соседней коронки",
			},
		});
		assert.equal(fb1.statusCode, 200, fb1.body);
		const fb1Body = fb1.json() as {
			recommendedConfidenceThreshold: number;
			falsePositiveRate: number;
		};
		assert.ok(fb1Body.recommendedConfidenceThreshold > 0.55);

		const evRes = await app.inject({
			method: "POST",
			url: "/api/agent/ambient-evidence",
			headers: mutHeaders(),
			payload: {
				visitId: VISIT_A_ACTIVE,
				items: [
					{
						diaryField: "complaint",
						transcriptChunkId: "chunk-1",
						speakerRole: "patient",
						quoteText: "Реагирует на холодное справа внизу",
						startMs: 4200,
						endMs: 7100,
						confidence: 0.96,
					},
					{
						diaryField: "treatmentPlan",
						targetEntityType: "tooth_states",
						targetEntityId: "46",
						transcriptChunkId: "chunk-2",
						speakerRole: "doctor",
						quoteText: "Планируем препарирование полости первого класса",
						startMs: 12000,
						endMs: 16500,
						confidence: 0.93,
					},
				],
			},
		});
		assert.equal(evRes.statusCode, 200, evRes.body);

		const evListRes = await app.inject({
			method: "GET",
			url: `/api/agent/ambient-evidence?visitId=${VISIT_A_ACTIVE}`,
			headers: doctorAHeaders,
		});
		assert.equal(evListRes.statusCode, 200);
		const evListBody = evListRes.json() as {
			items: Array<{ diaryField: string; startMs: number; quoteText: string }>;
		};
		assert.ok(evListBody.items.length >= 2);
		const [ev0, ev1] = evListBody.items;
		assert.ok(ev0 && ev1);
		assert.ok(ev0.startMs <= ev1.startMs);
	});

	it("6. ModelManifestV2 enforces Ed25519 signature + anti-rollback & SealedAiGateway forbids rf_only foreign failover and custom_byok platform fallback", () => {
		const { publicKey, privateKey } = generateKeyPairSync("ed25519");
		const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();

		const unsignedV2 = {
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 2,
		};
		const canonicalBytes = Buffer.from(JSON.stringify(unsignedV2), "utf8");
		const signatureBase64 = sign(null, canonicalBytes, privateKey).toString("base64");

		const applied = applyModelManifestV2(
			{ ...unsignedV2, ed25519SignatureBase64: signatureBase64 },
			{ publicKeyPem: pubPem, requireSignature: true },
		);
		assert.equal(applied.manifestSeq, 2);
		assert.equal(getActiveModelManifestV2().manifestSeq, 2);

		// Anti-rollback blocks lower manifestSeq
		assert.throws(() => {
			applyModelManifestV2({ ...SEED_MODEL_MANIFEST_V2, manifestSeq: 1 });
		}, /MANIFEST_ROLLBACK_BLOCKED/);

		// custom_byok with missing key MUST throw AiByokKeyRequiredError (never fall back to platform wallet!)
		assert.throws(() => {
			resolveSealedAiGatewayRoute({
				slot: "clinical_reasoning",
				privacyMode: "anonymized_cloud",
				routingMode: "custom_byok",
				byokProvider: "openai",
				byokApiKey: "",
			});
		}, AiByokKeyRequiredError);

		// rf_only MUST block foreign BYOK provider or foreign failover URL
		assert.throws(() => {
			resolveSealedAiGatewayRoute({
				slot: "clinical_reasoning",
				privacyMode: "rf_only",
				routingMode: "custom_byok",
				byokProvider: "openai",
				byokApiKey: "sk-synthetic-test-key-only",
			});
		}, AiPrivacyBlockedError);

		assert.throws(() => {
			resolveSealedAiGatewayRoute({
				slot: "clinical_reasoning",
				privacyMode: "rf_only",
				routingMode: "server_managed",
				sealedGatewayUrlOverride: "https://generativelanguage.googleapis.com/v1beta",
			});
		}, AiPrivacyBlockedError);

		const rfDecision = resolveSealedAiGatewayRoute({
			slot: "flagship_vision_critic",
			privacyMode: "rf_only",
			routingMode: "server_managed",
		});
		assert.equal(rfDecision.provider, "gigachat");
		assert.equal(rfDecision.usedSealedRelay, true);
		assert.equal(rfDecision.isByok, false);
	});

	it("CBCT critic binds nerve critical threshold to SAFETY_HALO_NERVE_CLEARANCE_MM and keeps conservative sinus 1.5mm warning", () => {
		const baseReq = {
			studyId: STUDY_A,
			modality: "cbct_implant" as const,
			toothFdi: "46",
			implantLengthMm: 10,
		};

		const nerveBelow = buildDeterministicGeometricVerdict({
			...baseReq,
			measuredDistanceToCanalMm: SAFETY_HALO_NERVE_CLEARANCE_MM - 0.01,
		});
		assert.equal(nerveBelow.verdict, "critical_proximity");
		assert.equal(nerveBelow.recommendedSleeveHeightMm, null);
		assert.equal(nerveBelow.recommendedOffsetMm, null);
		assert.equal(nerveBelow.ghostCorrection?.recommendedLengthMm, 8.5);
		assert.ok(
			nerveBelow.cautionPointsRu.some((p) =>
				p.includes(`${SAFETY_HALO_NERVE_CLEARANCE_MM.toFixed(1)} мм`),
			),
		);

		const nerveAtBoundary = buildDeterministicGeometricVerdict({
			...baseReq,
			measuredDistanceToCanalMm: SAFETY_HALO_NERVE_CLEARANCE_MM,
		});
		assert.equal(nerveAtBoundary.verdict, "caution");

		const nerveSafe = buildDeterministicGeometricVerdict({
			...baseReq,
			measuredDistanceToCanalMm: 3.0,
		});
		assert.equal(nerveSafe.verdict, "safe_zone");

		const sinusBelow = buildDeterministicGeometricVerdict({
			...baseReq,
			toothFdi: "16",
			measuredSinusFloorMm: 1.49,
		});
		assert.equal(sinusBelow.verdict, "critical_proximity");

		const sinusAtBoundary = buildDeterministicGeometricVerdict({
			...baseReq,
			toothFdi: "16",
			measuredSinusFloorMm: 1.5,
		});
		assert.equal(sinusAtBoundary.verdict, "safe_zone");
	});
});
