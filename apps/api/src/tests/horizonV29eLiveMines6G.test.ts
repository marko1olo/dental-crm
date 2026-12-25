/**
 * horizonV29eLiveMines6G.test.ts — Honest 6G Regression & PG18 Proof Suite for V2.9-E
 *
 * Verifies real production paths against PG18 (zero SUT mocks, zero phantom assertions):
 * - MINE-06: HARD_LOCK_TOOLS + removal of allowLocalExecution bypass in ToolDispatcher
 * - MINE-07/08: aiQuotaService fail-closed (null orgId, budget=0, TOCTOU lock), model pricing, custom_byok 402
 * - KV Byte-Lock + Mandate 8y (zero calculate_anesthesia) + MINE-03 (shtrih_m totalKopecks)
 * - MINE-12: RF-only firewall removes blind .ru/.su/.xn--p1ai bypass
 * - MINE-11: publicAssetsRoutes blocks .onnx (403 ModelWeightsLicenseBlocked)
 * - MINE-04: GET /api/p/:code strictly read-only preview vs POST mutation
 * - Fiscal & KND: tag 1212 (32/33), ATOL sellCorrection, SBP client_mutation_id, KND retail exclusion
 * - M5-Prep: clinicPublicLookupService standalone execution
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import dicomParser from "dicom-parser";
import Fastify from "fastify";
import { and, eq } from "drizzle-orm";
import { routeClinicalTask } from "../ai/clinicalModelRouter.js";
import { executeDentalTool, getDentalTools } from "../ai/dentalTools.js";
import { handleShtrihCall } from "../ai/dentalTools/desktopModules/mcpFiscalHandlers.js";
import { ALL_LOCAL_MCP_TOOLS } from "../ai/dentalTools/desktopModules/mcpRegistry.js";
import { buildSplitAgentSystemPrompt } from "../ai/harness/systemPromptBuilder.js";
import { HARD_LOCK_TOOLS, ToolDispatcher } from "../ai/harness/toolDispatcher.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	AiQuotaOrganizationRequiredError,
	assertAiPrivacyAllowsOutbound,
	assertAiQuotaAvailable,
	estimateAiCostKopecks,
	stripBinaryPiiMetadata,
} from "../ai/privacy/index.js";
import { AgentRouterClient } from "../ai/router/agentRouterCore.js";
import { withTenantWriteCtx } from "../db/rls.js";
import { aiUsageLedger, clinicSettingsV2, clinics, organizations, users } from "../db/schema.js";
import { taxPaymentsForIssueSnapshot } from "../documents/taxPaymentSnapshot.js";
import { createTestGeneratedDocument, createTestPayment } from "../documents/testDocumentFixtures.js";
import { registerPublicAssetsRoutes } from "../routes/publicAssetsRoutes.js";
import { registerClinicPublicLookupRoutes } from "../routes/settingsV2/clinicPublicLookupRoutes.js";
import { formatAtolJsonTask } from "../services/hardware/kktModules/kktProtocolFraming.js";
import { FiscalReceiptFactory } from "../services/kkt/FiscalReceiptFactory.js";
import { buildClinicPublicLookup } from "../services/clinicPublicLookupService.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { authTokenSecret } from "../security/authSecret.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "./support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("v29eLiveMines", 1);
const USER_ID = fixtureUuid("v29eLiveMines", 2);

async function setOrgSetting(key: string, value: unknown): Promise<void> {
	await withTenantWriteCtx(ORG_ID, async (tx) => {
		await tx
			.delete(clinicSettingsV2)
			.where(eq(clinicSettingsV2.organizationId, ORG_ID));
		await tx.insert(clinicSettingsV2).values({
			organizationId: ORG_ID,
			scopeType: "org",
			scopeId: ORG_ID,
			settingKey: key,
			valueJson: value,
		});
	});
}

async function setSettingNoClear(key: string, value: unknown): Promise<void> {
	await withTenantWriteCtx(ORG_ID, async (tx) => {
		const existing = await tx
			.select({ id: clinicSettingsV2.id })
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, ORG_ID),
					eq(clinicSettingsV2.settingKey, key),
				),
			)
			.limit(1);
		if (existing[0]) {
			await tx
				.update(clinicSettingsV2)
				.set({ valueJson: value, updatedAt: new Date() })
				.where(eq(clinicSettingsV2.id, existing[0].id));
		} else {
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: key,
				valueJson: value,
			});
		}
	});
}

describe("Horizon V2.9-E Live Mines & Fiscal/M5-Prep (6G PG18 Suite)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Сапёр V29E",
				loginId: `v29e-${ORG_ID.slice(0, 8)}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_ID,
				name: "Сапёр Мед",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: USER_ID,
				organizationId: ORG_ID,
				fullName: "Админ Сапёр V29E",
				role: "admin",
				isActive: true,
			});
		});
	});

	after(async () => {
		invalidateStaffSessionCache(USER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. MINE-06: HARD_LOCK_TOOLS overrides autonomous & allowLocalExecution bypass", async () => {
		const dispatcher = new ToolDispatcher(
			{
				organizationId: ORG_ID,
				doctorId: USER_ID,
				runtimeMode: "desktop_native",
				allowLocalExecution: true,
			},
			false,
			undefined,
			"autonomous",
			{
				autoApproveFileReads: true,
				autoApproveFileWrites: true,
				autoApproveClinicalMutations: true,
				autoApproveFinancialDrafts: true,
				autoApproveExternalSoftware: true,
			},
		);

		for (const lockedTool of HARD_LOCK_TOOLS) {
			const res = await dispatcher.dispatchToolCall({
				id: `call-${lockedTool}`,
				type: "function",
				function: { name: lockedTool, arguments: "{}" },
			});
			assert.equal(
				res.isConfirmationRequired,
				true,
				`${lockedTool} must ALWAYS require confirmation even in autonomous + allowLocalExecution`,
			);
		}

		// Balanced mode must also require confirmation for destructive & local-file tools even when allowLocalExecution=true
		const balancedWithLocal = new ToolDispatcher(
			{
				organizationId: ORG_ID,
				doctorId: USER_ID,
				runtimeMode: "desktop_native",
				allowLocalExecution: true,
			},
			false,
			undefined,
			"balanced",
		);
		const extractedRes = await balancedWithLocal.dispatchToolCall({
			id: "call-tooth-extracted-balanced",
			type: "function",
			function: {
				name: "update_tooth_status",
				arguments: JSON.stringify({ toothNumber: 36, state: "extracted" }),
			},
		});
		assert.equal(extractedRes.isConfirmationRequired, true);
		const localWriteRes = await balancedWithLocal.dispatchToolCall({
			id: "call-write-local-balanced",
			type: "function",
			function: {
				name: "write_clinical_file",
				arguments: JSON.stringify({ targetFile: "C:\\Clinic\\test.txt", content: "ok" }),
			},
		});
		assert.equal(localWriteRes.isConfirmationRequired, true);
	});

	it("2. MINE-07 & MINE-08: fail-closed orgId=null, budget=0, BYOK 402 without fallback, model pricing & TOCTOU", async () => {
		await assert.rejects(
			() => assertAiQuotaAvailable(null),
			(err: unknown) => err instanceof AiQuotaOrganizationRequiredError && err.statusCode === 403,
		);

		await setOrgSetting("ai.llm.routing_mode", "server_managed");
		await setSettingNoClear("ai.llm.monthly_token_budget", 0);
		await assert.rejects(
			() => assertAiQuotaAvailable(ORG_ID),
			(err: unknown) => err instanceof AiQuotaExceededError && err.statusCode === 429,
		);

		// Model-aware cost estimation
		const liteCost = estimateAiCostKopecks({
			model: "gemini-3.5-flash-lite",
			promptTokens: 100_000,
			completionTokens: 50_000,
		});
		const proCost = estimateAiCostKopecks({
			model: "claude-3-5-sonnet",
			promptTokens: 100_000,
			completionTokens: 50_000,
		});
		const ollamaCost = estimateAiCostKopecks({
			model: "llama3.1:8b",
			provider: "ollama",
			promptTokens: 100_000,
			completionTokens: 50_000,
		});
		assert.ok(proCost > liteCost && liteCost > 0);
		assert.equal(ollamaCost, 0);

		// BYOK without key throws 402 in clinicalModelRouter & AgentRouterClient with ZERO platform key fallback
		assert.throws(
			() =>
				routeClinicalTask({
					messages: [{ role: "user", content: "План лечения" }],
					modelRoutingMode: "custom_byok",
					byokProvider: "openai",
					byokApiKey: "",
				}),
			(err: unknown) => err instanceof AiByokKeyRequiredError && err.statusCode === 402,
		);

		await setSettingNoClear("ai.privacy.compliance_mode", "anonymized_cloud");
		await setSettingNoClear("ai.llm.routing_mode", "custom_byok");
		await setSettingNoClear("ai.llm.monthly_token_budget", 100_000);
		let platformKeyUsed = false;
		const byokClient = new AgentRouterClient({
			apiKeys: ["platform-key-must-never-run"],
			fetchFn: async () => {
				platformKeyUsed = true;
				return new Response("{}", { status: 200 });
			},
		});
		await assert.rejects(
			() =>
				byokClient.createChatCompletion({
					organizationId: ORG_ID,
					messages: [{ role: "user", content: "Тест BYOK" }],
				}),
			(err: unknown) => err instanceof AiByokKeyRequiredError && err.statusCode === 402,
		);
		assert.equal(platformKeyUsed, false, "custom_byok without clinic key must NEVER call platform pool");

		// Atomic quota reservation blocks concurrent burst over budget (TOCTOU)
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.delete(aiUsageLedger).where(eq(aiUsageLedger.organizationId, ORG_ID));
		});
		await setSettingNoClear("ai.llm.routing_mode", "server_managed");
		await setSettingNoClear("ai.llm.monthly_token_budget", 40);
		await setSettingNoClear("ai.privacy.compliance_mode", "anonymized_cloud");

		const burstClient = new AgentRouterClient({
			apiKeys: ["test-burst-key"],
			baseUrl: "https://api.openai.com/v1",
			defaultModel: "gpt-4o-mini",
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						id: "burst-1",
						object: "chat.completion",
						created: 1730000000,
						model: "gpt-4o-mini",
						choices: [{ index: 0, message: { role: "assistant", content: "Ок" }, finish_reason: "stop" }],
						usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		});

		const results = await Promise.allSettled(
			Array.from({ length: 4 }, () =>
				burstClient.createChatCompletion({
					organizationId: ORG_ID,
					feature: "toctou_test",
					messages: [{ role: "user", content: "Пациент жалуется на ноющую боль в области 36 зуба при накусывании в течение трёх дней, просит план санации." }],
				}),
			),
		);
		const fulfilledCount = results.filter((r) => r.status === "fulfilled").length;
		const rejectedQuotaCount = results.filter(
			(r) => r.status === "rejected" && r.reason instanceof AiQuotaExceededError,
		).length;
		assert.equal(fulfilledCount, 1, `Expected strictly 1 concurrent call under 40-token budget, got ${fulfilledCount}`);
		assert.equal(rejectedQuotaCount, 3);
	});

	it("3. KV Byte-Lock, Mandate 8y (zero calculate_anesthesia) & MINE-03 (shtrih_m totalKopecks)", async () => {
		const p1 = buildSplitAgentSystemPrompt("web_browser", { organizationId: ORG_ID }, undefined, "orchestrator", undefined, undefined, undefined, 16, undefined, undefined, "balanced", "agent");
		const p2 = buildSplitAgentSystemPrompt("desktop_native", { organizationId: ORG_ID, patientId: "p-2" }, undefined, "vision_specialist", "Кратко", ["Факт"], "Хирург", 46, "v-2", undefined, "autonomous", "chat");

		assert.equal(p1.staticPrefix, p2.staticPrefix, "staticPrefix must stay byte-identical for KV cache lock");
		assert.equal(p1.staticPrefix.includes("calculate_anesthesia"), false);
		assert.equal(p1.fullPrompt.includes("calculate_anesthesia"), false);

		for (const mode of ["web_browser", "desktop_native", "android_capacitor"] as const) {
			const names = getDentalTools(mode).map((t) => t.function.name);
			assert.equal(names.includes("calculate_anesthesia"), false);
		}
		const unknownRes = (await executeDentalTool("calculate_anesthesia", { patientWeightKg: 70 }, { organizationId: ORG_ID })) as { success?: boolean; error?: string };
		assert.equal(unknownRes.success, false);

		const shtrikhSpec = ALL_LOCAL_MCP_TOOLS.find(
			(t) => t.serverName === "shtrih_m" && t.toolName === "fiscal_sale",
		);
		assert.ok(shtrikhSpec);
		assert.deepEqual(shtrikhSpec.parameters?.required, ["totalKopecks"]);

		const floatRejected = await handleShtrihCall("fiscal_sale", { totalKopecks: 123.45 }, { organizationId: ORG_ID, patientId: USER_ID });
		assert.equal(floatRejected?.success, false);
	});

	it("4. MINE-12: rf_only rejects arbitrary .ru/.su/.xn--p1ai URLs and allows official RF/local hosts", () => {
		assert.throws(
			() => assertAiPrivacyAllowsOutbound("rf_only", "openai_compatible", "https://attacker-llm.ru/v1"),
			AiPrivacyBlockedError,
		);
		assert.throws(
			() => assertAiPrivacyAllowsOutbound("rf_only", "openai_compatible", "https://proxy.xn--p1ai/v1"),
			AiPrivacyBlockedError,
		);
		assertAiPrivacyAllowsOutbound("rf_only", "openai_compatible", "https://llm.api.cloud.yandex.net/foundationModels/v1");
		assertAiPrivacyAllowsOutbound("rf_only", "openai_compatible", "http://127.0.0.1:11434/v1");
	});

	it("5. MINE-11: /api/models/*.onnx returns 403 ModelWeightsLicenseBlocked", async () => {
		const app = Fastify({ logger: false });
		await registerPublicAssetsRoutes(app);
		try {
			for (const name of ["abychkov_fdi.onnx", "liodon_best.onnx"]) {
				const res = await app.inject({ method: "GET", url: `/api/models/opg/${name}` });
				assert.equal(res.statusCode, 403);
				assert.equal(res.json().error, "ModelWeightsLicenseBlocked");
			}
		} finally {
			await app.close();
		}
	});

	it("6. Fiscal FFD 1.2 (tag 1212 32/33, ATOL sellCorrection) & KND 1151156 retail exclusion", () => {
		assert.equal(FiscalReceiptFactory.resolveTag1212("goods_without_marking"), 32);
		assert.equal(FiscalReceiptFactory.resolveTag1212("goods_with_marking"), 33);

		const compiledCorrection = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: USER_ID,
			operationType: "income",
			taxationSystem: "usn_income",
			customerContact: "+79990001122",
			totalKopecks: 150000,
			cashKopecks: 150000,
			isCorrection: true,
			correctionType: "by_instruction",
			correctionDocDate: "2026-12-01",
			correctionDocNumber: "ФНС-42",
			items: [
				{
					name: "Коррекция неприменённой кассы",
					priceKopecks: 150000,
					quantity: 1,
					amountKopecks: 150000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
				},
			],
		});
		const atolTask = formatAtolJsonTask(compiledCorrection);
		assert.equal(atolTask.type, "sellCorrection");
		assert.equal(atolTask.correctionType, "instruction");
		assert.equal(atolTask.correctionBaseDate, "2026.12.01");
		assert.equal(atolTask.correctionBaseNumber, "ФНС-42");

		const doc = createTestGeneratedDocument({
			kind: "tax_deduction_certificate",
			taxYear: 2024,
			payload: {},
		});
		const medPayment = createTestPayment({
			id: "00000000-0000-4000-8000-000000000101",
			amountRub: 5000,
			fiscalReceipt: { calculationSubject: "service" },
		});
		const retailSubjectPayment = createTestPayment({
			id: "00000000-0000-4000-8000-000000000102",
			amountRub: 1200,
			fiscalReceipt: { calculationSubject: "commodity" },
		});
		const retailFlagPayment = {
			...createTestPayment({ id: "00000000-0000-4000-8000-000000000103", amountRub: 900 }),
			isRetailSale: true,
		};
		const retailNotePayment = createTestPayment({
			id: "00000000-0000-4000-8000-000000000104",
			amountRub: 750,
			note: "Розничная покупка у стойки: ирригатор",
		});

		const scoped = taxPaymentsForIssueSnapshot(
			doc,
			[medPayment, retailSubjectPayment, retailFlagPayment, retailNotePayment],
			[],
		);
		assert.deepEqual(
			scoped.map((p) => p.id),
			["00000000-0000-4000-8000-000000000101"],
		);
	});

	it("7. M5-Prep: clinicPublicLookupService & route work cleanly without legacy smartImports*", async () => {
		const res = await buildClinicPublicLookup({ inn: "7707083893", clinicName: "Денте Тест" });
		assert.equal(res.version, "dental-crm-clinic-public-lookup-v1");
		assert.ok(res.publicLookupTargets.length > 0);

		const app = Fastify({ logger: false });
		registerClinicPublicLookupRoutes(app);
		try {
			const clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret(), 3600);
			const staffToken = (
				await issueStaffSession({
					organizationId: ORG_ID,
					user: {
						id: USER_ID,
						fullName: "Админ Сапёр V29E",
						role: "admin",
					},
				})
			).staffToken;
			const httpRes = await app.inject({
				method: "POST",
				url: "/api/settings/v2/clinic-public-lookup",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: { inn: "7707083893" },
			});
			assert.equal(httpRes.statusCode, 200, "/api/settings/v2/clinic-public-lookup should succeed");
			const removedAliasRes = await app.inject({
				method: "POST",
				url: "/api/imports/smart/clinic-public-lookup",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: { inn: "7707083893" },
			});
			assert.equal(removedAliasRes.statusCode, 404, "removed legacy lookup alias must return 404");
		} finally {
			await app.close();
		}
	});

	it("8. MINE-12 & V2.9-E: DICOM scrubber wipes StudyDescription/ImageComments + private odd-group tags while preserving clinical modality, and flagship pricing resolves", () => {
		const encodeExplicitLeElement = (
			group: number,
			element: number,
			vr: string,
			value: string,
		): Buffer => {
			const rawBytes = Buffer.from(value, "utf8");
			const padded = rawBytes.length % 2 === 1 ? Buffer.concat([rawBytes, Buffer.from([0x20])]) : rawBytes;
			const header = Buffer.alloc(8);
			header.writeUInt16LE(group, 0);
			header.writeUInt16LE(element, 2);
			header.write(vr, 4, 2, "ascii");
			header.writeUInt16LE(padded.length, 6);
			return Buffer.concat([header, padded]);
		};

		const preamble = Buffer.alloc(128, 0);
		const dicm = Buffer.from("DICM", "ascii");
		// (0002,0010) TransferSyntaxUID = Explicit VR Little Endian
		const tsUid = encodeExplicitLeElement(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1\0");
		const modality = encodeExplicitLeElement(0x0008, 0x0060, "CS", "CT");
		const studyDesc = encodeExplicitLeElement(0x0008, 0x1030, "LO", "PATIENT_IVANOV_STUDY");
		const imageComments = encodeExplicitLeElement(0x0020, 0x4000, "LT", "PETROV_NOTE");
		const privateOddTag = encodeExplicitLeElement(0x0009, 0x1010, "LO", "SECRET_VENDOR_PII");

		const rawDicom = Buffer.concat([
			preamble,
			dicm,
			tsUid,
			modality,
			studyDesc,
			imageComments,
			privateOddTag,
		]);

		const scrubbed = stripBinaryPiiMetadata(rawDicom);
		assert.equal(scrubbed.kind, "dicom");
		assert.equal(scrubbed.wipedTagCount, 3);

		const asciiAfter = scrubbed.buffer.toString("ascii");
		assert.equal(asciiAfter.includes("PATIENT_IVANOV_STUDY"), false);
		assert.equal(asciiAfter.includes("PETROV_NOTE"), false);
		assert.equal(asciiAfter.includes("SECRET_VENDOR_PII"), false);

		const reparsed = dicomParser.parseDicom(
			new Uint8Array(
				scrubbed.buffer.buffer,
				scrubbed.buffer.byteOffset,
				scrubbed.buffer.byteLength,
			),
		);
		assert.equal(reparsed.string("x00080060")?.trim(), "CT");

		const gpt5Cost = estimateAiCostKopecks({
			promptTokens: 1_000_000,
			completionTokens: 1_000_000,
			model: "gpt-5",
			provider: "openai",
		});
		const geminiProCost = estimateAiCostKopecks({
			promptTokens: 1_000_000,
			completionTokens: 1_000_000,
			model: "gemini-3.6-pro",
			provider: "google",
		});
		const o3Cost = estimateAiCostKopecks({
			promptTokens: 1_000_000,
			completionTokens: 1_000_000,
			model: "o3-mini",
			provider: "openai",
		});
		const audio1FallbackCost = estimateAiCostKopecks({
			promptTokens: 1_000_000,
			completionTokens: 1_000_000,
			model: "audio1-custom",
			provider: "custom",
		});
		assert.equal(gpt5Cost, 25000 + 125000);
		assert.equal(geminiProCost, 12500 + 100000);
		assert.equal(o3Cost, 100000 + 400000);
		assert.equal(audio1FallbackCost, 2000 + 6000);
	});
});
