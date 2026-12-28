import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import {
	computeDeterministicNdfl13Kopecks,
	synthesize3TierPlanResponseSchema,
} from "@dental/shared";
import { pool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerThreeTierPlanRoutes } from "../../routes/ai/threeTierPlanRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { synthesizeThreeTierPlan } from "../../services/ai/threeTierPlanSynthesizer.js";
import { signToken } from "../../utils/cryptoHelper.js";

describe("V6 30s 3-Tier Treatment Plan Synthesizer & Route (PG18)", () => {
	const ORG_A = randomUUID();
	const ORG_B = randomUUID();
	const DOCTOR_A = randomUUID();
	const PATIENT_A = randomUUID();
	const PATIENT_B = randomUUID();
	const STUDY_A = randomUUID();

	// Реальный прейскурант клиники (строго в копейках BIGINT)
	const SVC_HYGIENE = randomUUID();
	const SVC_CARIES_ECO = randomUUID();
	const SVC_CARIES_PREM = randomUUID();
	const SVC_ENDO = randomUUID();
	const SVC_IMPLANT_ECO = randomUUID();
	const SVC_IMPLANT_OPT = randomUUID();
	const SVC_IMPLANT_PREM = randomUUID();
	const SVC_CROWN_ECO = randomUUID();
	const SVC_CROWN_PREM = randomUUID();

	let app: FastifyInstance;
	let doctorAHeaders: Record<string, string>;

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
				 VALUES ($1, 'Клиника V6 А', '7707000333', 'solo_doctor'),
				        ($2, 'Клиника V6 Б', '7707000444', 'solo_doctor')
				 ON CONFLICT (id) DO NOTHING`,
				[ORG_A, ORG_B],
			);

			await client.query(
				`INSERT INTO users (id, organization_id, email, full_name, role, phone, password_hash, is_active)
				 VALUES ($1, $2, $3, 'Др. Романов Артем', 'doctor', '+79161112200', 'hash_unused', true)
				 ON CONFLICT (id) DO NOTHING`,
				[DOCTOR_A, ORG_A, `doc_v6_${DOCTOR_A}@test.local`],
			);

			await client.query(
				`INSERT INTO patients (id, organization_id, full_name, phone, status)
				 VALUES ($1, $3, 'Воронцов Сергей Андреевич', '+79167778899', 'active'),
				        ($2, $4, 'Чужой Пациент Б', '+79167778800', 'active')
				 ON CONFLICT (id) DO NOTHING`,
				[PATIENT_A, PATIENT_B, ORG_A, ORG_B],
			);

			await client.query(
				`INSERT INTO imaging_studies (id, organization_id, patient_id, kind, title, captured_at, source_kind, source_name, modality, status)
				 VALUES ($1, $2, $3, 'opg', 'ОПТГ первичный', now(), 'dicom_file', 'Vatech', 'PX', 'available')
				 ON CONFLICT (id) DO NOTHING`,
				[STUDY_A, ORG_A, PATIENT_A],
			);

			await client.query(
				`INSERT INTO radiology_ai_findings (organization_id, imaging_study_id, patient_id, findings_json, confidence_score, source)
				 VALUES ($1, $2, $3, $4::jsonb, '0.910', 'local_onnx')`,
				[
					ORG_A,
					STUDY_A,
					PATIENT_A,
					JSON.stringify({
						summary: "По данным снимка требуется эндодонтическое лечение 36 и восстановление 25.",
						toothUpdates: [
							{ code: "36", state: "periodontitis", visualRegionNote: "Периапикальное разрежение у зуба 36" },
							{ code: "25", state: "missing", diagnosisOrFinding: "Отсутствует зуб 25 — показана имплантация" },
						],
					}),
				],
			);

			await client.query(
				`INSERT INTO doctor_clinical_style_profiles (organization_id, doctor_id, preferred_implant_system, preferred_composite_brand, default_materials_json)
				 VALUES ($1, $2, 'Osstem', 'Estelite', '{"crown":"Диоксид циркония"}'::jsonb)
				 ON CONFLICT (organization_id, doctor_id) DO NOTHING`,
				[ORG_A, DOCTOR_A],
			);

			await client.query(
				`INSERT INTO service_catalog_items
				 (id, organization_id, code, title, category, specialty, price_kopecks, base_price_kopecks, duration_minutes, tax_deductible, tax_deduction_code, is_decree_458_expensive, is_active)
				 VALUES
				 ($1, $10, 'HYG-01', 'Профессиональная гигиена ультразвук и AirFlow', 'hygiene', 'hygienist', 550000, 550000, 45, true, '01', false, true),
				 ($2, $10, 'CAR-01', 'Лечение кариеса световым композитом стандарт', 'therapy', 'therapist', 650000, 650000, 45, true, '01', false, true),
				 ($3, $10, 'CAR-02', 'Эстетическая реставрация композитом премиум', 'therapy', 'therapist', 1150000, 1150000, 60, true, '01', false, true),
				 ($4, $10, 'END-01', 'Эндодонтическое лечение 3 каналов под контролем', 'therapy', 'therapist', 2400000, 2400000, 90, true, '01', false, true),
				 ($5, $10, 'IMP-01', 'Установка имплантата Dentium', 'surgery', 'implantologist', 3500000, 3500000, 60, true, '02', true, true),
				 ($6, $10, 'IMP-02', 'Установка имплантата Osstem TS III', 'surgery', 'implantologist', 4500000, 4500000, 60, true, '02', true, true),
				 ($7, $10, 'IMP-03', 'Установка имплантата Straumann BLX Премиум', 'surgery', 'implantologist', 8500000, 8500000, 60, true, '02', true, true),
				 ($8, $10, 'CRN-01', 'Металлокерамическая коронка стандарт', 'prosthetics', 'orthopedist', 2200000, 2200000, 45, true, '01', false, true),
				 ($9, $10, 'CRN-02', 'Коронка из диоксида циркония E-max Премиум', 'prosthetics', 'orthopedist', 4800000, 4800000, 45, true, '01', false, true)
				 ON CONFLICT (id) DO NOTHING`,
				[
					SVC_HYGIENE,
					SVC_CARIES_ECO,
					SVC_CARIES_PREM,
					SVC_ENDO,
					SVC_IMPLANT_ECO,
					SVC_IMPLANT_OPT,
					SVC_IMPLANT_PREM,
					SVC_CROWN_ECO,
					SVC_CROWN_PREM,
					ORG_A,
				],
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
				await client.query(`DELETE FROM ai_usage_ledger WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM doctor_clinical_style_profiles WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM radiology_ai_findings WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM service_catalog_items WHERE organization_id = $1`, [orgId]);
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
		await app.register(registerThreeTierPlanRoutes);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await cleanupFixtures();
	});

	it("synthesizes 3 tiers strictly from real PG18 catalog items, honors doctor style & NDFL cap, and isolates cross-tenant patient", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/ai/treatment-plan/synthesize-3tier",
			headers: {
				...mutHeaders(),
				"content-type": "application/json",
			},
			payload: {
				patientId: PATIENT_A,
				studyId: STUDY_A,
				doctorId: DOCTOR_A,
				voiceSummary:
					"Провести профессиональную гигиену, лечение кариеса зуба 16, эндодонтию 36, имплантацию и коронку на 25.",
				installmentMonths: 12,
				includeAiCommentary: false,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const parsed = synthesize3TierPlanResponseSchema.safeParse(res.json());
		assert.equal(parsed.success, true, parsed.success ? "" : JSON.stringify(parsed.error.issues));
		if (!parsed.success) return;

		const data = parsed.data;
		assert.equal(data.doctorStyleApplied, true);
		assert.ok(data.styleNoteRu?.includes("Osstem"));
		assert.ok(data.visionReferences.length >= 2);
		assert.deepEqual(data.extractedTeeth, [16, 25, 36]);

		const [economy, optimum, premium] = data.tiers;
		assert.equal(economy.labelRu, "Эконом");
		assert.equal(optimum.labelRu, "★ Оптимум");
		assert.equal(optimum.isRecommended, true);
		assert.equal(premium.labelRu, "Премиум");

		// Цены растут от эконома к премиуму и все позиции строго из каталога
		assert.ok(economy.totalKopecks > 0);
		assert.ok(optimum.totalKopecks >= economy.totalKopecks);
		assert.ok(premium.totalKopecks >= optimum.totalKopecks);

		const optimumItems = optimum.stages.flatMap((s) => s.items);
		assert.ok(optimumItems.some((it) => it.serviceCatalogItemId === SVC_IMPLANT_OPT));
		assert.ok(optimumItems.every((it) => Number.isInteger(it.totalKopecks)));

		// Проверяем детерминированный расчёт НДФЛ 13% на всех трёх вариантах
		for (const tier of data.tiers) {
			const expectedNdfl = computeDeterministicNdfl13Kopecks(
				tier.stages.flatMap((s) => s.items),
			);
			assert.equal(tier.ndfl13DeductionKopecks, expectedNdfl.ndfl13DeductionKopecks);
			assert.equal(tier.netAfterNdflKopecks, expectedNdfl.netAfterNdflKopecks);
		}

		// Кросс-тенант пациент Б из ORG_B недоступен в ORG_A -> 404
		const crossTenantRes = await app.inject({
			method: "POST",
			url: "/api/ai/treatment-plan/synthesize-3tier",
			headers: {
				...mutHeaders(),
				"content-type": "application/json",
			},
			payload: {
				patientId: PATIENT_B,
				voiceSummary: "Гигиена",
			},
		});
		assert.equal(crossTenantRes.statusCode, 404);
	});

	it("rejects hallucinated LLM serviceIds and reports missing procedures in unmatchedRecommendations without inventing prices", async () => {
		const fakeCatalogId = randomUUID();
		const res = await synthesizeThreeTierPlan({
			organizationId: ORG_A,
			userId: DOCTOR_A,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			request: {
				patientId: PATIENT_A,
				voiceSummary: "Требуется синус-лифтинг и костная пластика зуба 26, а также кариес зуба 16.",
				includeAiCommentary: true,
			},
			llmCaller: async () =>
				JSON.stringify({
					tierNoteRu: "Сформирован план (Gemini <50мс через RAG API)",
					preferredServiceIds: {
						optimum: [fakeCatalogId, SVC_CARIES_ECO],
					},
				}),
		});

		// Галлюцинированный ID отклонён, а отсутствующая костная пластика не получила выдуманную цену
		const allIds = res.tiers.flatMap((t) =>
			t.stages.flatMap((s) => s.items.map((i) => i.serviceCatalogItemId)),
		);
		assert.equal(allIds.includes(fakeCatalogId), false);
		assert.ok(
			res.unmatchedRecommendations.some((u) => u.intentKey === "bone_graft"),
			"Missing bone_graft procedure must be surfaced in unmatchedRecommendations",
		);
		// 8zg zero dev-jargon: LLM note cleaned or overridden cleanly without Gemini/RAG/API/<50мс
		if (res.styleNoteRu) {
			assert.equal(/Gemini|RAG|API|<50мс/i.test(res.styleNoteRu), false);
		}
	});

	it("matches Cyrillic inflected intent phrases ('зубного камня' -> hygiene, 'разрушенный корень' -> extraction)", async () => {
		const res = await synthesizeThreeTierPlan({
			organizationId: ORG_A,
			userId: DOCTOR_A,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			request: {
				patientId: PATIENT_A,
				voiceSummary: "Снятие зубного камня, а также разрушенный корень зуба 48.",
				includeAiCommentary: false,
			},
		});
		const optimumItems = res.tiers[1].stages.flatMap((s) => s.items);
		assert.ok(optimumItems.some((it) => it.serviceCatalogItemId === SVC_HYGIENE));
		assert.ok(
			res.unmatchedRecommendations.some((u) => u.intentKey === "extraction" && u.toothNumber === 48),
		);
	});

	it("enforces price(premium) >= price(optimum) for LLM preferredServiceIds (including overridden optimum)", async () => {
		// 1. LLM suggests ECO (35k) for premium while optimum is OPT (45k) -> rejected, falls back to PREM (85k)
		const resCheapPrem = await synthesizeThreeTierPlan({
			organizationId: ORG_A,
			userId: DOCTOR_A,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			request: {
				patientId: PATIENT_A,
				voiceSummary: "Имплантация зуба 25",
				includeAiCommentary: true,
			},
			llmCaller: async () =>
				JSON.stringify({
					preferredServiceIds: {
						premium: [SVC_IMPLANT_ECO],
					},
				}),
		});
		const premItem1 = resCheapPrem.tiers[2].stages.flatMap((s) => s.items).find((i) => i.toothNumber === 25);
		const optItem1 = resCheapPrem.tiers[1].stages.flatMap((s) => s.items).find((i) => i.toothNumber === 25);
		assert.equal(optItem1?.serviceCatalogItemId, SVC_IMPLANT_OPT);
		assert.equal(premItem1?.serviceCatalogItemId, SVC_IMPLANT_PREM);
		assert.ok((premItem1?.unitPriceKopecks ?? 0) >= (optItem1?.unitPriceKopecks ?? 0));

		// 2. LLM raises optimum to PREM (85k) and tries to downgrade premium to OPT (45k) -> rejected against actual optimum
		const resDowngradeVsOpt = await synthesizeThreeTierPlan({
			organizationId: ORG_A,
			userId: DOCTOR_A,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			request: {
				patientId: PATIENT_A,
				voiceSummary: "Имплантация зуба 25",
				includeAiCommentary: true,
			},
			llmCaller: async () =>
				JSON.stringify({
					preferredServiceIds: {
						optimum: [SVC_IMPLANT_PREM],
						premium: [SVC_IMPLANT_OPT],
					},
				}),
		});
		const optItem2 = resDowngradeVsOpt.tiers[1].stages.flatMap((s) => s.items).find((i) => i.toothNumber === 25);
		const premItem2 = resDowngradeVsOpt.tiers[2].stages.flatMap((s) => s.items).find((i) => i.toothNumber === 25);
		assert.equal(optItem2?.serviceCatalogItemId, SVC_IMPLANT_PREM);
		assert.equal(premItem2?.serviceCatalogItemId, SVC_IMPLANT_PREM);
		assert.ok((premItem2?.unitPriceKopecks ?? 0) >= (optItem2?.unitPriceKopecks ?? 0));

		// 3. LLM lists [ECO (35k), PREM (85k)] for premium -> skips cheap ECO and accepts valid PREM
		const resSkipsCheapFirst = await synthesizeThreeTierPlan({
			organizationId: ORG_A,
			userId: DOCTOR_A,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			request: {
				patientId: PATIENT_A,
				voiceSummary: "Имплантация зуба 25",
				includeAiCommentary: true,
			},
			llmCaller: async () =>
				JSON.stringify({
					preferredServiceIds: {
						premium: [SVC_IMPLANT_ECO, SVC_IMPLANT_PREM],
					},
				}),
		});
		const premItem3 = resSkipsCheapFirst.tiers[2].stages.flatMap((s) => s.items).find((i) => i.toothNumber === 25);
		assert.equal(premItem3?.serviceCatalogItemId, SVC_IMPLANT_PREM);

		// 4. LLM lists OPT (45k) == optimum (45k) -> allowed (>= check, not strict >)
		const resEqualAllowed = await synthesizeThreeTierPlan({
			organizationId: ORG_A,
			userId: DOCTOR_A,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			request: {
				patientId: PATIENT_A,
				voiceSummary: "Имплантация зуба 25",
				includeAiCommentary: true,
			},
			llmCaller: async () =>
				JSON.stringify({
					preferredServiceIds: {
						optimum: [SVC_IMPLANT_OPT],
						premium: [SVC_IMPLANT_OPT],
					},
				}),
		});
		const premItem4 = resEqualAllowed.tiers[2].stages.flatMap((s) => s.items).find((i) => i.toothNumber === 25);
		assert.equal(premItem4?.serviceCatalogItemId, SVC_IMPLANT_OPT);
	});
});
