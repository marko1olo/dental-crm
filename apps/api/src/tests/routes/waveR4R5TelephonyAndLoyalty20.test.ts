import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { calculateDoctorPeriodPayroll } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	appointments,
	autopilotSequences,
	callAiAnalyses,
	cashBoxes,
	clinics,
	communicationEvents,
	communicationOutbox,
	interBranchClearingEntries,
	internalClinicalHandoffs,
	labOrders,
	offlineConversionExports,
	organizations,
	patientAbonements,
	patientAbonementUsages,
	patientBonusBalances,
	patientCommunicationConsents,
	patientImplantInstallations,
	patients,
	payments,
	revenueAttributionEvents,
	serviceCatalogItems,
	treatmentPlans,
	users,
	visits,
	waitlistSlotOfferClaims,
	waitlistSlotOffers,
} from "../../db/schema.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerBigIntPreSerializationHook } from "../../serverModules/bigIntSerializationHook.js";
import { registerLoyaltyRoutes } from "../../routes/loyalty.js";
import { registerRevenueAutopilotRoutes } from "../../routes/revenueAutopilotRoutes.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { MessageTemplateEngine } from "../../services/communications/MessageTemplateEngine.js";
import {
	createPatientAbonement,
	redeemPatientAbonementUnit,
	reverseAbonementUsageOnVisitCancel,
} from "../../services/loyalty/abonementService.js";
import {
	attributePaymentInTx,
	syncRefundToAttributionInTx,
} from "../../services/revenue/attribution/revenueAttributionEngine.js";
import { enrollClinicalLoopsInTx } from "../../services/revenue/clinicalLoopsService.js";
import { generateCuratorPreCallBrief } from "../../services/revenue/curator/curatorCopilotService.js";
import {
	buildPlanHunterMessage,
	enrollAutopilotSequenceInTx,
} from "../../services/revenue/planHunter/planHunterEngine.js";
import { analyzeAndPersistCallIntelligence } from "../../services/telephony/callIntelligenceAnalyzer.js";
import { processMissedCallRescue } from "../../services/telephony/missedCallRescueEngine.js";
import { normalizeTelephonyProviderEvent } from "../../services/telephony/telephonyProviderAdapter.js";
import { signToken } from "../../utils/cryptoHelper.js";

describe("Wave R4+R5 Telephony Intelligence, Loyalty 2.0, Attribution & Clinical Loops (PG18)", () => {
	const ORG_A = randomUUID();
	const ORG_B = randomUUID();
	const CLINIC_A1 = randomUUID(); // INN 7701234567
	const CLINIC_A2 = randomUUID(); // INN 7701234567 (different branch, same INN)
	const CLINIC_A3 = randomUUID(); // INN 7799999999 (different INN -> 409 CrossInnFiscalShield)
	const CLINIC_B1 = randomUUID();
	const DOCTOR_A = randomUUID();
	const ADMIN_A = randomUUID();
	const PATIENT_A = randomUUID();
	const PATIENT_ZTL = randomUUID();
	const PATIENT_IMP = randomUUID();
	const PATIENT_B = randomUUID();
	const PLAN_A = randomUUID();
	const SERVICE_IMP_A = randomUUID();
	const CASHBOX_MAIN_A = randomUUID();
	const CASHBOX_CASHLESS_A = randomUUID();
	const LAB_ORDER_ZTL_A = randomUUID();
	const IMPLANT_A = randomUUID();

	let app: FastifyInstance;
	let adminAuthHeaders: Record<string, string>;

	async function setupFixtures() {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [ORG_A]);

			await client.query(
				`INSERT INTO organizations (id, name, inn, clinic_mode)
				 VALUES ($1, $2, $3, 'network_clinic')
				 ON CONFLICT (id) DO NOTHING`,
				[ORG_A, "R4R5 Клиника А", "7701234567"],
			);
			await client.query(
				`INSERT INTO clinics (id, organization_id, name, legal_inn, timezone)
				 VALUES
				 ($1, $4, 'Филиал Главный', '7701234567', 'Europe/Moscow'),
				 ($2, $4, 'Филиал Северный (тот же ИНН)', '7701234567', 'Europe/Moscow'),
				 ($3, $4, 'Филиал Южный (другой ИНН)', '7799999999', 'Europe/Moscow')
				 ON CONFLICT (id) DO NOTHING`,
				[CLINIC_A1, CLINIC_A2, CLINIC_A3, ORG_A],
			);

			await client.query(
				`INSERT INTO users (id, organization_id, email, full_name, role, phone, password_hash, is_active)
				 VALUES
				 ($1, $3, $4, 'Др. Орлов Пётр', 'doctor', '+79160001122', 'hash_unused', true),
				 ($2, $3, $5, 'Админ Смирнова', 'owner', '+79160001133', 'hash_unused', true)
				 ON CONFLICT (id) DO NOTHING`,
				[
					DOCTOR_A,
					ADMIN_A,
					ORG_A,
					`doc_${DOCTOR_A}@test.local`,
					`owner_${ADMIN_A}@test.local`,
				],
			);

			await client.query(
				`INSERT INTO patients (id, organization_id, full_name, phone, status, administrative_profile)
				 VALUES
				 ($1, $4, 'Иванова Анна Петровна', '+79165554433', 'active', '{"yclid":"ya_test_9911"}'::jsonb),
				 ($2, $4, 'Петров Сергей Иванович', '+79165554434', 'active', '{}'::jsonb),
				 ($3, $4, 'Сидоров Олег Николаевич', '+79165554435', 'active', '{}'::jsonb)
				 ON CONFLICT (id) DO NOTHING`,
				[PATIENT_A, PATIENT_ZTL, PATIENT_IMP, ORG_A],
			);

			await client.query(
				`INSERT INTO patient_communication_consents (organization_id, patient_id, channel, scope, state, source)
				 VALUES
				 ($1, $2, 'whatsapp', 'service', 'granted', 'portal'),
				 ($1, $2, 'sms', 'service', 'granted', 'portal'),
				 ($1, $2, 'whatsapp', 'marketing', 'granted', 'portal'),
				 ($1, $3, 'whatsapp', 'service', 'granted', 'portal'),
				 ($1, $3, 'whatsapp', 'marketing', 'granted', 'portal'),
				 ($1, $4, 'whatsapp', 'service', 'granted', 'portal'),
				 ($1, $4, 'whatsapp', 'marketing', 'granted', 'portal')
				 ON CONFLICT DO NOTHING`,
				[ORG_A, PATIENT_A, PATIENT_ZTL, PATIENT_IMP],
			);

			await client.query(
				`INSERT INTO service_catalog_items (id, organization_id, code, title, category, price_kopecks, duration_minutes)
				 VALUES ($1, $2, 'IMP-OSSTEM', 'Установка имплантата', 'surgery', 4500000, 60)
				 ON CONFLICT (id) DO NOTHING`,
				[SERVICE_IMP_A, ORG_A],
			);

			await client.query(
				`INSERT INTO cash_boxes (id, organization_id, branch_id, name, type, is_cashless, is_main, balance_kopecks)
				 VALUES
				 ($1, $3, $4, 'Касса наличные', 'main', false, true, 5000000),
				 ($2, $3, $4, 'Расчетный счет / Терминал', 'cashless', true, false, 8000000)
				 ON CONFLICT (id) DO NOTHING`,
				[CASHBOX_MAIN_A, CASHBOX_CASHLESS_A, ORG_A, CLINIC_A1],
			);

			await client.query(
				`INSERT INTO treatment_plans (id, organization_id, patient_id, doctor_id, name, status, total_price_kopecks)
				 VALUES ($1, $2, $3, $4, 'Комплексное восстановление', 'Approved', 12000000)
				 ON CONFLICT (id) DO NOTHING`,
				[PLAN_A, ORG_A, PATIENT_A, DOCTOR_A],
			);

			await client.query(
				`INSERT INTO lab_orders (id, organization_id, patient_id, doctor_id, order_number, secure_token, status, stage, is_locked_installed, price_kopecks, lab_cost_kopecks)
				 VALUES ($1, $2, $3, $4, 'ZTL-R5-001', $5, 'received', 'in_clinic', false, 3500000, 900000)
				 ON CONFLICT (id) DO NOTHING`,
				[LAB_ORDER_ZTL_A, ORG_A, PATIENT_ZTL, DOCTOR_A, `tok_${LAB_ORDER_ZTL_A}`],
			);

			// Implant installed 95 days ago on mandible tooth 36 (within 90-120d mandible window)
			const installed95DaysAgo = new Date(Date.now() - 95 * 24 * 3600_000);
			await client.query(
				`INSERT INTO patient_implant_installations (id, organization_id, patient_id, surgeon_doctor_id, tooth_number_fdi, installed_at, implant_brand, implant_diameter_mm, implant_length_mm, final_insertion_torque_ncm, initial_protocol)
				 VALUES ($1, $2, $3, $4, 36, $5, 'generic_titanium', 4.0, 10.0, 35.0, 'delayed_loading')
				 ON CONFLICT DO NOTHING`,
				[IMPLANT_A, ORG_A, PATIENT_IMP, DOCTOR_A, installed95DaysAgo],
			);

			await client.query("COMMIT");

			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [ORG_B]);
			await client.query(
				`INSERT INTO organizations (id, name, inn, clinic_mode)
				 VALUES ($1, 'R4R5 Клиника Б', '7709998887', 'network_clinic')
				 ON CONFLICT (id) DO NOTHING`,
				[ORG_B],
			);
			await client.query(
				`INSERT INTO clinics (id, organization_id, name, legal_inn, timezone)
				 VALUES ($1, $2, 'Филиал Б', '7709998887', 'Europe/Moscow')
				 ON CONFLICT (id) DO NOTHING`,
				[CLINIC_B1, ORG_B],
			);
			await client.query(
				`INSERT INTO patients (id, organization_id, full_name, phone, status)
				 VALUES ($1, $2, 'Пациент Б', '+79169990000', 'active')
				 ON CONFLICT (id) DO NOTHING`,
				[PATIENT_B, ORG_B],
			);
			await client.query("COMMIT");
		} finally {
			client.release();
		}
	}

	async function buildTestServer(): Promise<FastifyInstance> {
		const srv = Fastify({ logger: false });
		registerBigIntPreSerializationHook(srv);
		await srv.register(idempotencyPlugin);
		await registerLoyaltyRoutes(srv);
		await registerRevenueAutopilotRoutes(srv, {
			curatorDeps: {
				llmComplete: async () => "Краткий бриф для звонка [ФИО_1]: акцентируйте 13% вычет.",
			},
		});
		await srv.ready();
		return srv;
	}

	before(async () => {
		await setupFixtures();
		app = await buildTestServer();

		const secret = authTokenSecret();
		const clinicToken = signToken(
			{ organizationId: ORG_A, role: "clinic", issuedAt: Date.now() },
			secret,
		);
		const staffToken = signToken(
			{
				organizationId: ORG_A,
				userId: ADMIN_A,
				role: "owner",
				fullName: "Админ Смирнова",
				issuedAt: Date.now(),
			},
			secret,
		);
		adminAuthHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			authorization: `Bearer ${staffToken}`,
		};
	});

	after(async () => {
		await app.close();
		for (const orgId of [ORG_A, ORG_B]) {
			const client = await pool.connect();
			try {
				await client.query("BEGIN");
				await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [orgId]);
				await client.query(`DELETE FROM offline_conversion_exports WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM revenue_attribution_events WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM waitlist_slot_offer_claims WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM waitlist_slot_offers WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM proactive_clinical_alerts WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM ai_usage_ledger WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM internal_clinical_handoffs WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM patient_abonement_usages WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM patient_abonements WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM call_ai_analyses WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM autopilot_sequences WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM inter_branch_clearing_entries WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM communication_outbox WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM communication_events WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM communication_tasks WHERE organization_id = $1`, [orgId]);
				await client.query("COMMIT");
			} finally {
				client.release();
			}
		}
	});

	it("1. Enforces FORCE ROW LEVEL SECURITY across all 6 new 0326 tables under tx-local unprivileged role", async () => {
		const commId = randomUUID();
		const payId = randomUUID();
		const abId = randomUUID();

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(communicationEvents).values({
				id: commId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				callerPhone: "+79165554433",
				channel: "phone",
				direction: "inbound",
				status: "delivered",
				message: "Входящий звонок",
				providerCallId: `rls_${commId}`,
			});
			await tx.insert(callAiAnalyses).values({
				organizationId: ORG_A,
				communicationEventId: commId,
				patientId: PATIENT_A,
				phoneE164: "+79165554433",
				durationSeconds: 30,
				sttStatus: "transcribed_native",
			});
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				patientId: PATIENT_A,
				amountKopecks: 150_000n,
				method: "card",
				status: "paid",
			});
			await tx.insert(revenueAttributionEvents).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				paymentId: payId,
				sourceChannel: "plan_hunter",
				attributionKind: "autopilot_sequence",
				grossAmountKopecks: 150_000n,
			});
			await tx.insert(patientAbonements).values({
				id: abId,
				organizationId: ORG_A,
				sellingClinicId: CLINIC_A1,
				sellingLegalInn: "7701234567",
				patientId: PATIENT_A,
				title: "RLS Абонемент",
				totalUnits: 2,
				remainingUnits: 1,
				purchasePriceKopecks: 200_000n,
				unitAllocatedKopecks: 100_000n,
				lastUnitAllocatedKopecks: 100_000n,
				listPricePerUnitKopecks: 120_000n,
			});
			await tx.insert(patientAbonementUsages).values({
				organizationId: ORG_A,
				abonementId: abId,
				patientId: PATIENT_A,
				redeemingClinicId: CLINIC_A1,
				sellingLegalInn: "7701234567",
				redeemingLegalInn: "7701234567",
				unitsDeducted: 1,
				allocatedRevenueKopecks: 100_000n,
			});
			await tx.insert(internalClinicalHandoffs).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				fromDoctorId: DOCTOR_A,
				targetSpecialty: "orthopedics",
				reason: "Направление на вкладку",
			});
			await tx.insert(offlineConversionExports).values({
				organizationId: ORG_A,
				paymentId: payId,
				platform: "yandex_metrika",
				externalClientId: "ya_rls_123",
				amountKopecks: 150_000n,
				eventTimestamp: new Date(),
			});
		});

		const tables = [
			"call_ai_analyses",
			"revenue_attribution_events",
			"patient_abonements",
			"patient_abonement_usages",
			"internal_clinical_handoffs",
			"offline_conversion_exports",
		] as const;

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: tables },
			async (tx) => {
				for (const tbl of tables) {
					const resB = await tx.execute<{ cnt: number }>(
						sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(tbl)}`,
					);
					assert.equal(resB.rows[0]?.cnt, 0, `ORG_B must see 0 rows in ${tbl}`);
				}
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: tables, insertTables: ["call_ai_analyses"] },
			async (tx) => {
				const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRes.rows[0], { rolsuper: false, rolbypassrls: false });
				const grantRes = await tx.execute<{ can_select: boolean; can_insert: boolean }>(
					sql`SELECT has_table_privilege(current_user, 'public.call_ai_analyses', 'SELECT') AS can_select, has_table_privilege(current_user, 'public.call_ai_analyses', 'INSERT') AS can_insert`,
				);
				assert.deepEqual(grantRes.rows[0], { can_select: true, can_insert: true });
				for (const tbl of tables) {
					const resA = await tx.execute<{ cnt: number }>(
						sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(tbl)}`,
					);
					assert.ok((resA.rows[0]?.cnt ?? 0) >= 1, `ORG_A must see >= 1 row in ${tbl}`);
				}
			},
		);

		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: ["call_ai_analyses"],
						insertTables: ["call_ai_analyses"],
					},
					async (tx) => {
						await tx.insert(callAiAnalyses).values({
							organizationId: ORG_A,
							communicationEventId: commId,
							patientId: PATIENT_A,
							phoneE164: "+79165554433",
							durationSeconds: 30,
							sttStatus: "transcribed_native",
						});
					},
				),
			(err: unknown) => {
				const cause =
					err !== null && typeof err === "object" ? Reflect.get(err, "cause") : undefined;
				const code =
					(err !== null && typeof err === "object" ? Reflect.get(err, "code") : undefined) ??
					(cause !== null && typeof cause === "object" ? Reflect.get(cause, "code") : undefined);
				const msg = `${err instanceof Error ? err.message : ""} ${
					cause instanceof Error ? cause.message : ""
				}`;
				return code === "42501" && /row-level security|политику защиты на уровне строк/i.test(msg);
			},
		);
	});

	it("2. R4 Pre-STT 4-step filter executes 0 LLM/STT calls on staff/short/spam/silence & aborts >25MB stream", async () => {
		let sttCalls = 0;
		let llmCalls = 0;

		const insertCallEvent = async (phone: string, durationSeconds: number) => {
			const id = randomUUID();
			await withTenantWriteCtx(ORG_A, async (tx) => {
				await tx.insert(communicationEvents).values({
					id,
					organizationId: ORG_A,
					patientId: null,
					callerPhone: phone,
					channel: "phone",
					direction: "inbound",
					status: "delivered",
					durationSeconds,
					message: "Звонок",
					providerCallId: `pre_stt_${id}`,
				});
			});
			return id;
		};

		// Adapter normalization across Mango & UIS
		const normalizedMango = normalizeTelephonyProviderEvent("mango", {
			entry_id: "mango-1",
			from: { number: "8 (916) 000-11-22" },
			to: { extension: "101" },
			duration: 45,
		});
		assert.equal(normalizedMango.provider, "mango");
		assert.equal(normalizedMango.durationSeconds, 45);

		// 2a. Staff phone -> 0 STT/LLM
		const staffCallId = await insertCallEvent("+79160001122", 65);
		const staffOutcome = await analyzeAndPersistCallIntelligence(
			{
				organizationId: ORG_A,
				communicationEventId: staffCallId,
				callId: `c_${staffCallId}`,
				phoneE164: "+79160001122",
				durationSeconds: 65,
				recordingUrl: "https://example.invalid/staff.mp3",
			},
			{
				skipSsrfValidation: true,
				sttTranscribe: async () => {
					sttCalls += 1;
					return { text: "never" };
				},
				llmComplete: async () => {
					llmCalls += 1;
					return "{}";
				},
			},
		);
		assert.equal(staffOutcome.sttStatus, "skipped_staff");
		assert.equal(staffOutcome.sttCalled, false);
		assert.equal(staffOutcome.llmCalled, false);

		// 2b. Short drop (< 12s) -> 0 STT/LLM
		const shortCallId = await insertCallEvent("+79161112233", 8);
		const shortOutcome = await analyzeAndPersistCallIntelligence(
			{
				organizationId: ORG_A,
				communicationEventId: shortCallId,
				callId: `c_${shortCallId}`,
				phoneE164: "+79161112233",
				durationSeconds: 8,
				recordingUrl: "https://example.invalid/short.mp3",
			},
			{
				skipSsrfValidation: true,
				sttTranscribe: async () => {
					sttCalls += 1;
					return { text: "never" };
				},
			},
		);
		assert.equal(shortOutcome.sttStatus, "skipped_short");

		// 2c. Spam/auto-responder -> 0 STT/LLM
		const spamCallId = await insertCallEvent("+79161112234", 40);
		const spamOutcome = await analyzeAndPersistCallIntelligence(
			{
				organizationId: ORG_A,
				communicationEventId: spamCallId,
				callId: `c_${spamCallId}`,
				phoneE164: "+79161112234",
				durationSeconds: 40,
				isSpam: true,
			},
		);
		assert.equal(spamOutcome.sttStatus, "skipped_spam");

		// 2d. VAD silence -> 0 STT/LLM
		const silenceCallId = await insertCallEvent("+79161112235", 18);
		const silenceOutcome = await analyzeAndPersistCallIntelligence({
			organizationId: ORG_A,
			communicationEventId: silenceCallId,
			callId: `c_${silenceCallId}`,
			phoneE164: "+79161112235",
			durationSeconds: 18,
			audioMetrics: { voicedSeconds: 1.5, speechEnergyRatio: 0.02 },
		});
		assert.equal(silenceOutcome.sttStatus, "skipped_silence");

		assert.equal(sttCalls, 0);
		assert.equal(llmCalls, 0);

		// 2e. Streaming download exceeding limit aborts cleanly without OOM -> skipped_too_large
		const oversizedCallId = await insertCallEvent("+79161112236", 120);
		const stream3Chunks = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array(40 * 1024));
				controller.enqueue(new Uint8Array(40 * 1024));
				controller.close();
			},
		});
		const oversizedOutcome = await analyzeAndPersistCallIntelligence(
			{
				organizationId: ORG_A,
				communicationEventId: oversizedCallId,
				callId: `c_${oversizedCallId}`,
				phoneE164: "+79161112236",
				durationSeconds: 120,
				recordingUrl: "https://example.invalid/huge.mp3",
			},
			{
				skipSsrfValidation: true,
				maxRecordingBytes: 64 * 1024,
				fetchFn: async () =>
					new Response(stream3Chunks, {
						status: 200,
						headers: { "content-type": "audio/mpeg" },
					}),
				sttTranscribe: async () => {
					sttCalls += 1;
					return { text: "never" };
				},
			},
		);
		assert.equal(oversizedOutcome.sttStatus, "skipped_too_large");
		assert.equal(sttCalls, 0);
	});

	it("3. R4 CallIntelligence masks PHI via AiPrivacySession, estimates lost revenue, & rescues via API", async () => {
		const commId = randomUUID();
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(communicationEvents).values({
				id: commId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				callerPhone: "+79165554433",
				channel: "phone",
				direction: "inbound",
				status: "delivered",
				durationSeconds: 95,
				message: "Входящий звонок",
				providerCallId: `ai_${commId}`,
			});
		});

		let sentPromptToLlm = "";
		const analysis = await analyzeAndPersistCallIntelligence(
			{
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				communicationEventId: commId,
				callId: `ai_${commId}`,
				phoneE164: "+79165554433",
				patientId: PATIENT_A,
				durationSeconds: 95,
				nativeTranscript:
					"Оператор: Клиника Денте, здравствуйте. Пациент: Здравствуйте, меня зовут Иванова Анна Петровна, перезвоните на +79165554433. Сколько стоит имплант? Дорого, подумаю.",
			},
			{
				llmComplete: async ({ maskedTranscript }) => {
					sentPromptToLlm = maskedTranscript;
					return JSON.stringify({
						callIntent: "price_inquiry",
						outcome: "lost_price",
						requestedServiceCategory: "implantology",
						requestedServiceLabel: "Консультация",
						lossReasonSummary: "Сомнение по стоимости имплантации",
						rescueDraftText: "Здравствуйте! Подберём удобное время для очного осмотра у хирурга.",
						coachingChecklist: {
							greeting: true,
							identifiedNeed: true,
							presentedDoctorOrValue: false,
							offeredConcreteSlots: false,
							handledObjection: false,
							attemptedBooking: false,
						},
					});
				},
			},
		);

		assert.equal(analysis.sttStatus, "transcribed_native");
		assert.equal(analysis.aiPrivacyMaskedUsed, true);
		assert.equal(sentPromptToLlm.includes("Иванова"), false, "Patient surname MUST NOT reach external LLM");
		assert.equal(sentPromptToLlm.includes("5554433"), false, "Phone MUST NOT reach external LLM");
		assert.ok(sentPromptToLlm.includes("[ФИО_"), "Masked name token must be present");
		assert.ok(sentPromptToLlm.includes("[ТЕЛ_"), "Masked phone token must be present");
		assert.equal(analysis.estimatedLostKopecks, 4_500_000, "Must use median catalog price");
		assert.equal(analysis.coachingScoreTotal, 2);
		assert.equal(analysis.rescueStatus, "suggested");

		// API rescue endpoint with strict Idempotency-Key
		const rescueRes = await app.inject({
			method: "POST",
			url: `/api/revenue/calls/${analysis.analysisId}/rescue`,
			headers: {
				...adminAuthHeaders,
				"idempotency-key": randomUUID(),
				"content-type": "application/json",
			},
			payload: {
				channel: "auto",
				messageText: "Здравствуйте! На этой неделе есть окна завтра в 11:00 и 16:00. Какое время удобно?",
			},
		});
		assert.equal(rescueRes.statusCode, 200);
		const body = rescueRes.json<{ ok: boolean; analysis?: { rescueStatus: string } }>();
		assert.equal(body.analysis?.rescueStatus, "sent");

		// Missed Call Rescue checks outbound callback suppression + after-hours dispatch
		const missedAt = new Date("2026-12-06T19:30:00Z"); // 22:30 Europe/Moscow (after hours)
		const afterHoursRes = await processMissedCallRescue({
			organizationId: ORG_A,
			clinicId: CLINIC_A1,
			missedCallId: `mc_${randomUUID()}`,
			phone: "+79167778899",
			missedAt,
			now: new Date(missedAt.getTime() + 65_000),
			onlineBookingUrl: "https://clinic.test/book",
		});
		assert.equal(afterHoursRes.isAfterHours, true);
		assert.equal(afterHoursRes.status, "enqueued");

		// Now record an outbound callback -> next rescue skips
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(communicationEvents).values({
				organizationId: ORG_A,
				callerPhone: "+79167778800",
				channel: "phone",
				direction: "outbound",
				status: "delivered",
				message: "Перезвон",
				providerCallId: `cb_${randomUUID()}`,
				createdAt: new Date(missedAt.getTime() + 20_000),
			});
		});
		const skippedCallbackRes = await processMissedCallRescue({
			organizationId: ORG_A,
			clinicId: CLINIC_A1,
			missedCallId: `mc_${randomUUID()}`,
			phone: "+79167778800",
			missedAt,
			now: new Date(missedAt.getTime() + 65_000),
		});
		assert.equal(skippedCallbackRes.status, "skipped");
		assert.equal(skippedCallbackRes.reason, "outbound_callback_completed");
	});

	it("4. Loyalty 2.0: 0 RUB salary on sale, cross-branch same-INN clearing, 409 CrossInnFiscalShield, ZoZpp ст.32 refund & IDENT salary", async () => {
		// 4a. Sell abonement (5 units, 1 000 000 kopecks = 10 000 RUB, 500 pending bonus points)
		const createRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/abonements",
			headers: {
				...adminAuthHeaders,
				"idempotency-key": randomUUID(),
				"content-type": "application/json",
			},
			payload: {
				patientId: PATIENT_A,
				sellingClinicId: CLINIC_A1,
				serviceCatalogItemId: SERVICE_IMP_A,
				title: "Пакет 5 приёмов",
				totalUnits: 5,
				purchasePriceKopecks: 1_000_000,
				listPricePerUnitKopecks: 250_000,
				paymentMethod: "card",
				cashBoxId: CASHBOX_CASHLESS_A,
				earnedBonusPoints: 500,
			},
		});
		assert.equal(createRes.statusCode, 201);
		const created = createRes.json<{ ok: boolean; abonement: { id: string; unitAllocatedKopecks: number; lastUnitAllocatedKopecks: number } }>();
		const abonementId = created.abonement.id;
		assert.equal(created.abonement.unitAllocatedKopecks, 200_000);
		assert.equal(created.abonement.lastUnitAllocatedKopecks, 200_000);

		// Verify 0 RUB doctor salary accrued on abonement purchase & bonus locked as pendingPoints
		const [balAfterBuy] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(patientBonusBalances)
				.where(
					and(
						eq(patientBonusBalances.organizationId, ORG_A),
						eq(patientBonusBalances.patientId, PATIENT_A),
					),
				)
				.limit(1),
		);
		assert.equal(Number(balAfterBuy?.pendingPoints ?? 0), 500);
		assert.equal(Number(balAfterBuy?.activePoints ?? 0), 0);

		const payrollBeforeRedeem = await fetchDoctorPayrollDataset({
			orgId: ORG_A,
			resolvedDocId: DOCTOR_A,
			fromStr: "2026-12-01",
			toStr: "2026-12-31",
			fromDate: new Date("2026-12-01T00:00:00Z"),
			toDate: new Date("2026-12-31T23:59:59Z"),
		});
		assert.equal(
			payrollBeforeRedeem.completedServices.some((s) => s.id.startsWith("abonement_usage:")),
			false,
		);

		// 4b. Cross-INN redeem MUST return 409 CrossInnFiscalShield
		const crossInnRes = await app.inject({
			method: "POST",
			url: `/api/loyalty/abonements/${abonementId}/redeem`,
			headers: {
				...adminAuthHeaders,
				"idempotency-key": randomUUID(),
				"content-type": "application/json",
			},
			payload: {
				redeemingClinicId: CLINIC_A3, // Different INN 7799999999!
				doctorUserId: DOCTOR_A,
				unitsToDeduct: 1,
			},
		});
		assert.equal(crossInnRes.statusCode, 409);
		assert.equal(crossInnRes.json<{ error: string }>().error, "CrossInnFiscalShield");

		// 4c. Cross-branch same-INN redeem at CLINIC_A2 -> 200 OK + advance_transfer clearing + 100 unlocked bonus + IDENT doctor salary
		const visitId = randomUUID();
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
			});
		});

		const redeemRes = await app.inject({
			method: "POST",
			url: `/api/loyalty/abonements/${abonementId}/redeem`,
			headers: {
				...adminAuthHeaders,
				"idempotency-key": randomUUID(),
				"content-type": "application/json",
			},
			payload: {
				redeemingClinicId: CLINIC_A2,
				doctorUserId: DOCTOR_A,
				visitId,
				unitsToDeduct: 1,
			},
		});
		assert.equal(redeemRes.statusCode, 200);
		const redeemBody = redeemRes.json<{
			ok: boolean;
			remainingUnits: number;
			allocatedRevenueKopecks: number;
			clearingEntryId: string | null;
		}>();
		assert.equal(redeemBody.remainingUnits, 4);
		assert.equal(redeemBody.allocatedRevenueKopecks, 200_000);
		assert.ok(redeemBody.clearingEntryId);

		// Verify clearing entry posted
		const [clearingRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(interBranchClearingEntries)
				.where(eq(interBranchClearingEntries.id, redeemBody.clearingEntryId!))
				.limit(1),
		);
		assert.equal(clearingRow?.kind, "advance_transfer");
		assert.equal(clearingRow?.amountKopecks, 200_000n);

		// Verify IDENT doctor salary now includes this redeemed unit
		const payrollAfterRedeem = await fetchDoctorPayrollDataset({
			orgId: ORG_A,
			resolvedDocId: DOCTOR_A,
			fromStr: "2026-12-01",
			toStr: "2026-12-31",
			fromDate: new Date("2026-12-01T00:00:00Z"),
			toDate: new Date("2026-12-31T23:59:59Z"),
		});
		const abonementServices = payrollAfterRedeem.completedServices.filter((s) =>
			s.id.startsWith("abonement_usage:"),
		);
		assert.equal(abonementServices.length, 1);
		assert.equal(abonementServices[0]?.grossRevenueKop, 200_000);

		const payrollResult = calculateDoctorPeriodPayroll({
			doctorId: DOCTOR_A,
			doctorName: "Др. Орлов",
			specialtyId: "therapy",
			periodStartIso: "2026-12-01",
			periodEndIso: "2026-12-31",
			services: payrollAfterRedeem.completedServices,
			customBasePercentage: 30,
			identSalaryModel: "net_proportional_discount",
		});
		assert.ok(payrollResult.netPayoutToDoctorKop > 0);

		// 4d. Partial ст. 32 ЗоЗПП refund rejects main cashbox for non-cash & routes to cashless with bonus clawback
		const badCashboxRefund = await app.inject({
			method: "POST",
			url: `/api/loyalty/abonements/${abonementId}/refund`,
			headers: {
				...adminAuthHeaders,
				"idempotency-key": randomUUID(),
				"content-type": "application/json",
			},
			payload: {
				calculationMode: "pro_rata_package_price",
				bonusClawbackPolicy: "bonus_debt_only",
				cashBoxId: CASHBOX_MAIN_A, // Non-cash abonement CANNOT refund from cash "main" box!
			},
		});
		assert.equal(badCashboxRefund.statusCode, 400);

		const refundRes = await app.inject({
			method: "POST",
			url: `/api/loyalty/abonements/${abonementId}/refund`,
			headers: {
				...adminAuthHeaders,
				"idempotency-key": randomUUID(),
				"content-type": "application/json",
			},
			payload: {
				calculationMode: "pro_rata_package_price",
				bonusClawbackPolicy: "bonus_debt_only",
			},
		});
		assert.equal(refundRes.statusCode, 200);
		const refundBody = refundRes.json<{
			status: string;
			cashBoxType: string;
			grossRefundKopecks: number;
			netCashRefundKopecks: number;
			bonusPointsToClawback: number;
		}>();
		assert.equal(refundBody.status, "refunded");
		assert.notEqual(refundBody.cashBoxType, "main");
		assert.equal(refundBody.grossRefundKopecks, 800_000);
		assert.equal(refundBody.netCashRefundKopecks, 800_000);
		assert.equal(refundBody.bonusPointsToClawback, 400);

		// 4e. Visit cancel reversal test on a fresh abonement
		const apptCancelId = randomUUID();
		const ab2 = await createPatientAbonement(ORG_A, {
			patientId: PATIENT_A,
			sellingClinicId: CLINIC_A1,
			title: "Абонемент отмены",
			totalUnits: 2,
			purchasePriceKopecks: 400_000,
			listPricePerUnitKopecks: 200_000,
			paymentMethod: "card",
			allowFamilyMembers: false,
			earnedBonusPoints: 0,
		});
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(appointments).values({
				id: apptCancelId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorUserId: DOCTOR_A,
				startsAt: new Date(Date.now() + 3600_000),
				endsAt: new Date(Date.now() + 7200_000),
				status: "planned",
			});
		});
		await redeemPatientAbonementUnit(ORG_A, ab2!.id, {
			redeemingClinicId: CLINIC_A1,
			doctorUserId: DOCTOR_A,
			appointmentId: apptCancelId,
			unitsToDeduct: 1,
		});
		const reversedCount = await withTenantWriteCtx(ORG_A, (tx) =>
			reverseAbonementUsageOnVisitCancel(tx, ORG_A, {
				appointmentId: apptCancelId,
				reason: "patient_cancelled",
			}),
		);
		assert.equal(reversedCount, 1);
	});

	it("5. Attribution Zero Double-Counting + Refund Zeroing, ZTL/Osseointegration 0-PHI Loops & Curator Brief TX-Split", async () => {
		// 5a. Attribution Zero Double-Counting + offline_conversion_exports (0 PHI) + Refund Sync
		const attrPaymentId = randomUUID();
		const claimApptId = randomUUID();
		const offerId = randomUUID();

		await withTenantWriteCtx(ORG_A, async (tx) => {
			const pastEnd = new Date(Date.now() - 3600_000);
			const pastStart = new Date(pastEnd.getTime() - 3600_000);
			await tx.insert(appointments).values({
				id: claimApptId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorUserId: DOCTOR_A,
				startsAt: pastStart,
				endsAt: pastEnd,
				status: "completed",
			});
			await tx.insert(waitlistSlotOffers).values({
				id: offerId,
				organizationId: ORG_A,
				sourceAppointmentId: claimApptId,
				doctorUserId: DOCTOR_A,
				slotStartsAt: new Date(),
				slotEndsAt: new Date(Date.now() + 3600_000),
				sourceTrigger: "crm_mutation",
				status: "claimed",
				expiresAt: new Date(Date.now() + 86400_000),
				bookedAppointmentId: claimApptId,
			});
			await tx.insert(waitlistSlotOfferClaims).values({
				organizationId: ORG_A,
				offerId,
				patientId: PATIENT_A,
				candidatePool: "waitlist",
				priorityScore: 100,
				waveNumber: 1,
				shortCode: `TST${offerId.slice(0, 5)}`,
				channel: "telegram",
				status: "won",
			});
			await tx.insert(payments).values({
				id: attrPaymentId,
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				patientId: PATIENT_A,
				amountKopecks: 500_000n,
				method: "card",
				status: "paid",
			});
		});

		const firstAttr = await withTenantWriteCtx(ORG_A, (tx) =>
			attributePaymentInTx(tx, ORG_A, {
				paymentId: attrPaymentId,
				patientId: PATIENT_A,
				clinicId: CLINIC_A1,
				amountKopecks: 500_000,
			}),
		);
		assert.equal(firstAttr.attributed, true);
		assert.equal(firstAttr.sourceChannel, "gap_filler");

		// Second attempt on same paymentId MUST NOT double-count!
		const secondAttr = await withTenantWriteCtx(ORG_A, (tx) =>
			attributePaymentInTx(tx, ORG_A, {
				paymentId: attrPaymentId,
				patientId: PATIENT_A,
				clinicId: CLINIC_A1,
				amountKopecks: 500_000,
			}),
		);
		assert.equal(secondAttr.attributed, false);
		assert.equal(secondAttr.duplicate, true);

		// Refund zeroes attribution net & cancels queued offline export
		const refundSync = await withTenantWriteCtx(ORG_A, (tx) =>
			syncRefundToAttributionInTx(tx, ORG_A, {
				originalPaymentId: attrPaymentId,
				refundAmountKopecks: 500_000,
			}),
		);
		assert.equal(refundSync.updated, true);
		assert.equal(refundSync.newRefundedKopecks, 500_000);

		const [attrReport] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(revenueAttributionEvents)
				.where(eq(revenueAttributionEvents.paymentId, attrPaymentId)),
		);
		assert.equal(attrReport?.refundedKopecks, 500_000n);

		// 5b. ZTL Ready Fixation + Implant Osseointegration Loops + strict 0-PHI check
		const clinicalRes = await withTenantWriteCtx(ORG_A, (tx) =>
			enrollClinicalLoopsInTx(tx, ORG_A, new Date(), enrollAutopilotSequenceInTx),
		);
		assert.equal(clinicalRes.ztlEnrolled, 1);
		assert.equal(clinicalRes.osseointegrationEnrolled, 1);

		const ztlMsg = buildPlanHunterMessage({
			kind: "ztl_ready_fixation",
			patientFirstName: "Сергей",
			step: 1,
			installmentEnabled: false,
			installmentMaxMonths: 6,
		});
		const impMsg = buildPlanHunterMessage({
			kind: "implant_osseointegration",
			patientFirstName: "Олег",
			step: 1,
			installmentEnabled: false,
			installmentMaxMonths: 6,
		});
		assert.equal(
			MessageTemplateEngine.detectMedicalSecrecyLeaks(ztlMsg.body, { scope: "open_messenger" }).hasLeak,
			false,
		);
		assert.equal(
			MessageTemplateEngine.detectMedicalSecrecyLeaks(impMsg.body, { scope: "open_messenger" }).hasLeak,
			false,
		);
		for (const forbidden of ["коронк", "имплант", "зуб", "диагноз", "конструкц", "фиксац"]) {
			assert.equal(ztlMsg.body.toLowerCase().includes(forbidden), false);
			assert.equal(impMsg.body.toLowerCase().includes(forbidden), false);
		}

		// 5c. Curator Pre-Call Brief TX-Split + AiPrivacySession + Route endpoints
		let maskedBriefPrompt = "";
		const brief = await generateCuratorPreCallBrief(
			{ organizationId: ORG_A, planId: PLAN_A },
			{
				runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
				runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			},
			{
				llmComplete: async ({ maskedContext }) => {
					maskedBriefPrompt = maskedContext;
					return "Краткий бриф для звонка [ФИО_1]: акцентируйте 13% вычет.";
				},
			},
		);
		assert.ok(brief);
		assert.equal(brief.aiPrivacyMaskedUsed, true);
		assert.equal(maskedBriefPrompt.includes("Иванова"), false);
		assert.equal(brief.ndfl13DeductionEstimateKopecks, 1_560_000);

		const briefHttp = await app.inject({
			method: "POST",
			url: `/api/revenue/curator/brief/${PLAN_A}`,
			headers: {
				...adminAuthHeaders,
				"idempotency-key": randomUUID(),
				"content-type": "application/json",
			},
			payload: {},
		});
		assert.equal(briefHttp.statusCode, 200);
		assert.equal(briefHttp.json<{ ok: boolean }>().ok, true);

		const attrHttp = await app.inject({
			method: "GET",
			url: "/api/revenue/autopilot/attributed-payments",
			headers: adminAuthHeaders,
		});
		assert.equal(attrHttp.statusCode, 200);
		assert.equal(attrHttp.json<{ ok: boolean }>().ok, true);
	});
});
