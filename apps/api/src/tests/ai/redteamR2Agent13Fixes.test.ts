/**
 * redteamR2Agent13Fixes.test.ts — Mutation-killing 6Г regression & contract tests
 * covering API Red-Team Round 2 findings (RT-AG2-01..06, RT-AG2-08, RT-AG2-11..13).
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import {
	clearSessionUntrustedTaint,
	isSessionUntrustedTainted,
	markSessionUntrustedTainted,
} from "../../ai/c1c4/untrustedDataGuard.js";
import {
	handleCrmCall,
	setCrmMetaToolEntryResolver,
	setCrmMetaToolExecutor,
} from "../../ai/dentalTools/crmCoreMetaTools.js";
import {
	checkExecutivePnlPermission,
	checkOwnerOrAdminPermission,
	checkToolPermission,
	effectiveUserRole,
	isSoloDoctorMode,
} from "../../ai/dentalTools/databaseModules/domainToolGuards.js";
import {
	ensureWin32Utf8Command,
	executeCommandWithTimeout,
	killProcessTree,
} from "../../ai/dentalTools/desktopModules/processExecutionHelper.js";
import {
	dentalToolsRegistry,
	executeDentalTool,
	getDentalToolEntry,
} from "../../ai/dentalTools/index.js";
import type { DentalToolContext } from "../../ai/dentalTools/types.js";
import {
	CRM_DOMAIN_ACTIONS,
	buildActionGuidance,
	findCrmActionSpec,
} from "../../ai/harness/discovery/index.js";
import {
	applyObservationMaskingPass,
	classifyToolCallForConcurrency,
} from "../../ai/harness/sessionLifecycle.js";
import { buildSplitAgentSystemPrompt } from "../../ai/harness/systemPromptBuilder.js";
import { ToolDispatcher } from "../../ai/harness/toolDispatcher.js";
import { executeRfOrLocalChatCompletion } from "../../ai/router/rfProviderAdapters.js";
import { readSseStream } from "../../ai/router/streamParser.js";
import type { AgentRouterChatMessage } from "../../ai/router/routerTypes.js";

const VALID_UUID = "01945000-0000-7000-8000-000000000777";
const ORG_UUID = "01945000-0000-7000-8000-000000000111";
const USER_UUID = "01945000-0000-7000-8000-000000000112";

function buildPayloadFromExampleArgs(exampleArgsJson: string): Record<string, unknown> {
	const raw = JSON.parse(exampleArgsJson) as unknown;
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return {};
	}
	const replacePlaceholders = (val: unknown): unknown => {
		if (typeof val === "string") {
			if (val.startsWith("<") && val.endsWith(">")) {
				return VALID_UUID;
			}
			return val;
		}
		if (Array.isArray(val)) {
			return val.map(replacePlaceholders);
		}
		if (val && typeof val === "object") {
			const out: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(val)) {
				out[k] = replacePlaceholders(v);
			}
			return out;
		}
		return val;
	};
	return replacePlaceholders(raw) as Record<string, unknown>;
}

function makeSseStream(chunks: readonly string[]): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	return new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(encoder.encode(chunk));
			}
			controller.close();
		},
	});
}

test("RT-AG2-01: EVERY mapped action in CRM_DOMAIN_ACTIONS validates 100% against its target .strict() Zod schema", () => {
	const mappedSpecs = CRM_DOMAIN_ACTIONS.filter((s) => Boolean(s.existingToolRef));
	assert.ok(mappedSpecs.length >= 95, `Expected >= 95 mapped actions, got ${mappedSpecs.length}`);

	// Verify all 7 newly wired actions have live existingToolRef
	const requiredNewMappings = [
		["schedule", "block_day", "manage_clinic_settings_and_catalog.block_day"],
		["billing", "void_invoice", "manage_billing_and_cashbox.void_invoice"],
		["inventory", "storno", "manage_inventory_and_lab.storno"],
		["lab", "pay_order", "manage_inventory_and_lab.pay_order"],
		["staff_payroll", "accrue", "manage_staff_and_analytics.accrue_payroll"],
		["staff_payroll", "payout", "manage_staff_and_analytics.payout_payroll"],
		["documents", "void", "manage_documents_and_consents.void_document"],
	] as const;
	for (const [domain, action, expectedRef] of requiredNewMappings) {
		const spec = findCrmActionSpec(domain, action);
		assert.ok(spec, `Missing catalog entry for ${domain}.${action}`);
		assert.equal(spec.existingToolRef, expectedRef, `Unexpected ref for ${domain}.${action}`);
		assert.equal(spec.riskLevel, "hard_lock", `${domain}.${action} must be hard_lock`);
		assert.equal(spec.taintLocked, true, `${domain}.${action} must be taintLocked`);
	}

	const failures: string[] = [];
	for (const spec of mappedSpecs) {
		const ref = spec.existingToolRef ?? "";
		const dotIdx = ref.indexOf(".");
		const toolName = dotIdx > 0 ? ref.slice(0, dotIdx) : ref;
		const targetAction = dotIdx > 0 ? ref.slice(dotIdx + 1) : undefined;
		const entry = dentalToolsRegistry.find((t) => t.name === toolName);
		if (!entry) {
			failures.push(`${spec.domain}.${spec.action}: unknown tool ${toolName}`);
			continue;
		}
		const guidance = buildActionGuidance(spec);
		const examplePayload = buildPayloadFromExampleArgs(guidance.exampleArgs);
		const fullPayload: Record<string, unknown> = {
			...examplePayload,
			...(targetAction ? { action: targetAction } : {}),
		};
		const parsed = entry.schema.safeParse(fullPayload);
		if (!parsed.success) {
			failures.push(
				`${spec.domain}.${spec.action} -> ${ref} | example=${JSON.stringify(fullPayload)} | issues=${JSON.stringify(parsed.error.issues)}`,
			);
		}
		assert.equal(
			spec.argsHint.includes("priceRub"),
			false,
			`${spec.domain}.${spec.action} still advertises legacy priceRub in argsHint`,
		);
	}
	assert.deepEqual(failures, [], `Schema drift detected:\n${failures.join("\n")}`);
});

test("RT-AG2-02: TAINT_LOCKED crm_call allows confirmed:true from confirmAction while ToolDispatcher strips LLM self-confirmation", async () => {
	const sessId = "01945000-0000-7000-8000-00000000abcd";
	markSessionUntrustedTainted(sessId, "external_web");
	const captured: Array<{ toolName: string; args: unknown }> = [];
	setCrmMetaToolEntryResolver(getDentalToolEntry);
	setCrmMetaToolExecutor(async (toolName, rawArgs) => {
		captured.push({ toolName, args: rawArgs });
		return { success: true, message: "executed" };
	});

	try {
		assert.equal(isSessionUntrustedTainted(sessId), true);
		const ctx: DentalToolContext = {
			organizationId: ORG_UUID,
			userId: USER_UUID,
			userRole: "owner",
			clinicMode: "small_clinic",
			copilotSessionId: sessId,
			untrustedDataTainted: true,
		};

		// Without confirmed:true -> blocked with TAINT_LOCKED
		const blocked = await handleCrmCall(
			{ domain: "settings_ops", action: "apply_batch", args: { patches: [] } },
			ctx,
		);
		assert.equal(Reflect.get(blocked as object, "code"), "TAINT_LOCKED");
		assert.equal(captured.length, 0);

		// With confirmed:true (from human confirmAction) -> executes!
		const approved = await handleCrmCall(
			{ domain: "settings_ops", action: "apply_batch", args: { patches: [] }, confirmed: true },
			ctx,
		);
		assert.equal(Reflect.get(approved as object, "success"), true);
		assert.equal(captured.length, 1);

		// ToolDispatcher MUST strip LLM-supplied confirmed:true for taintLocked / hard_lock crm_call!
		const dispatcher = new ToolDispatcher(ctx, false, undefined, "autonomous");
		const llmAttempt = await dispatcher.dispatchToolCall(
			{
				id: "call_llm_spoof",
				type: "function",
				function: {
					name: "crm_call",
					arguments: JSON.stringify({
						domain: "cashbox",
						action: "refund_payment",
						args: { amountKopecks: 1000, method: "cash", reasonText: "test", confirmed: true },
						confirmed: true,
					}),
				},
			},
			undefined,
		);
		assert.equal(llmAttempt.isConfirmationRequired, true);
		assert.equal(Reflect.get(llmAttempt.result as object, "code"), "TAINT_LOCKED");
		assert.equal("confirmed" in llmAttempt.parsedArgs, false);
		assert.equal(
			"confirmed" in ((llmAttempt.parsedArgs.args as Record<string, unknown>) ?? {}),
			false,
		);
		assert.equal(captured.length, 1);
	} finally {
		clearSessionUntrustedTaint(sessId);
		setCrmMetaToolExecutor(executeDentalTool);
		setCrmMetaToolEntryResolver(getDentalToolEntry);
	}
});

test("RT-AG2-03: domainToolGuards ignores forged client uiContext clinicMode/isSoloDoctor/userRole", () => {
	const forgedCtx: DentalToolContext = {
		organizationId: ORG_UUID,
		userId: USER_UUID,
		userRole: "doctor",
		clinicMode: "small_clinic",
		uiContext: {
			clinicMode: "solo_doctor",
			isSoloDoctor: true,
			userRole: "owner",
		},
	};
	assert.equal(isSoloDoctorMode(forgedCtx), false);
	assert.equal(effectiveUserRole(forgedCtx), "doctor");
	assert.equal(checkExecutivePnlPermission(forgedCtx)?.code, "FORBIDDEN_ROLE");
	assert.equal(checkOwnerOrAdminPermission(forgedCtx, "аудит")?.code, "FORBIDDEN_ROLE");
	assert.equal(checkToolPermission(forgedCtx, "settings.write")?.code, "FORBIDDEN_ROLE");
	assert.equal(checkToolPermission(forgedCtx, "payroll.read")?.code, "FORBIDDEN_ROLE");

	// Missing server userRole MUST fail-closed even if uiContext claims owner
	const noRoleCtx: DentalToolContext = {
		organizationId: ORG_UUID,
		userId: USER_UUID,
		clinicMode: "small_clinic",
		uiContext: { userRole: "owner", clinicMode: "solo_doctor", isSoloDoctor: true },
	};
	assert.equal(effectiveUserRole(noRoleCtx), undefined);
	assert.equal(checkToolPermission(noRoleCtx, "patients.read")?.code, "FORBIDDEN_ROLE");
});

test("RT-AG2-04: applyObservationMaskingPass keeps KV-prefix byte-stable before masking and never duplicates [SAFETY_ANCHOR]", () => {
	const head: AgentRouterChatMessage[] = [
		{ role: "system", content: "STATIC_PREFIX" },
	];
	// Short history where nothing is masked -> unchanged, zero [SAFETY_ANCHOR]
	const shortHistory: AgentRouterChatMessage[] = [
		...head,
		{ role: "user", content: "Привет" },
		{ role: "assistant", content: "Здравствуйте" },
		{ role: "user", content: "Покажи пациента" },
		{ role: "assistant", content: "Показываю" },
	];
	const untouched = applyObservationMaskingPass(shortHistory, 1);
	assert.deepEqual(untouched, shortHistory);
	assert.equal(
		untouched.filter((m) => typeof m.content === "string" && m.content.includes("[SAFETY_ANCHOR]")).length,
		0,
	);

	// Long history with bulky old tool output -> exactly 1 [SAFETY_ANCHOR] across repeated passes
	const bulkyToolOutput = JSON.stringify({
		ok: true,
		patientId: VALID_UUID,
		allergies: ["Пенициллин"],
		rows: Array.from({ length: 40 }, (_, i) => ({ id: i, note: "длинная запись приёма пациента для теста маскирования" })),
	});
	const longHistory: AgentRouterChatMessage[] = [
		...head,
		{ role: "user", content: "Turn 1" },
		{
			role: "assistant",
			content: null,
			tool_calls: [{ id: "tc_1", type: "function", function: { name: "get_patient_emr_and_odontogram", arguments: "{}" } }],
		},
		{ role: "tool", tool_call_id: "tc_1", content: bulkyToolOutput },
		{ role: "assistant", content: "Done 1" },
		{ role: "user", content: "Turn 2" },
		{ role: "assistant", content: "Done 2" },
		{ role: "user", content: "Turn 3" },
		{ role: "assistant", content: "Done 3" },
		{ role: "user", content: "Turn 4" },
		{ role: "assistant", content: "Done 4" },
	];
	const pass1 = applyObservationMaskingPass(longHistory, 1);
	const pass2 = applyObservationMaskingPass(pass1, 1);
	const pass3 = applyObservationMaskingPass(pass2, 1);
	const countAnchors = (msgs: readonly AgentRouterChatMessage[]) =>
		msgs.filter((m) => typeof m.content === "string" && m.content.includes("[SAFETY_ANCHOR]")).length;
	assert.equal(countAnchors(pass1), 1);
	assert.equal(countAnchors(pass2), 1);
	assert.equal(countAnchors(pass3), 1);
	assert.deepEqual(pass2, pass3, "Repeated masking passes must stay idempotent and byte-stable");
});

test("RT-AG2-05: DeepSeek DSML leak finish_reason=MALFORMED_NATIVE_TOOL_CALL is never overwritten by trailing stop", async () => {
	const sse = makeSseStream([
		'data: {"choices":[{"index":0,"delta":{"content":"<｜DSML｜invoke name=\\"patient_search\\">"},"finish_reason":null}]}\n\n',
		'data: {"choices":[{"index":0,"delta":{"content":""},"finish_reason":"stop"}]}\n\n',
		"data: [DONE]\n\n",
	]);
	const res = await readSseStream(sse, "deepseek-chat", {});
	assert.equal(res.choices[0]?.finish_reason, "MALFORMED_NATIVE_TOOL_CALL");
});

test("RT-AG2-06: classifyToolCallForConcurrency resolves crm_call risk/entityKey and all 5 updated MULTIPLEXER_READ_ACTIONS", () => {
	// crm_call read -> readOnly:true, hardLocked:false, entityKey from nested args.patientId
	const crmRead = classifyToolCallForConcurrency("crm_call", {
		domain: "documents",
		action: "list_patient_documents",
		args: { patientId: VALID_UUID },
	});
	assert.deepEqual(crmRead, {
		readOnly: true,
		hardLocked: false,
		entityKey: `patient:${VALID_UUID}`,
	});

	// crm_call hard_lock -> readOnly:false, hardLocked:true
	const crmHardLock = classifyToolCallForConcurrency("crm_call", {
		domain: "cashbox",
		action: "refund_payment",
		args: { patientId: VALID_UUID, amountKopecks: 50000, method: "cash", reasonText: "test" },
	});
	assert.deepEqual(crmHardLock, {
		readOnly: false,
		hardLocked: true,
		entityKey: `patient:${VALID_UUID}`,
	});

	// All 5 updated MULTIPLEXER_READ_ACTIONS names classify as readOnly:true
	const readPairs: ReadonlyArray<readonly [string, string]> = [
		["manage_documents_and_consents", "list_patient_documents"],
		["manage_inventory_and_lab", "list_inventory"],
		["manage_staff_and_analytics", "list_staff_and_chairs"],
		["manage_clinic_settings_and_catalog", "list_catalog"],
		["manage_clinic_settings_and_catalog", "list_audit_events"],
	];
	for (const [toolName, action] of readPairs) {
		const cls = classifyToolCallForConcurrency(toolName, { action });
		assert.equal(cls.readOnly, true, `${toolName}.${action} must be readOnly`);
		assert.equal(cls.hardLocked, false, `${toolName}.${action} must not be hardLocked`);
	}
});

test("RT-AG2-11: Ollama native tool_calls, YandexGPT OpenAI-compat tools, and GigaChat delta.function_call streaming", async () => {
	// 1. Ollama native /api/chat returns tool_calls -> finish_reason: "tool_calls"
	let capturedOllamaBody: Record<string, unknown> | undefined;
	const ollamaRes = await executeRfOrLocalChatCompletion({
		providerKind: "ollama",
		params: {
			baseUrl: "http://127.0.0.1:11434/api/chat",
			messages: [{ role: "user", content: "найди Иванова" }],
			tools: [
				{
					type: "function",
					function: { name: "patient_search", description: "search", parameters: { type: "object" } },
				},
			],
		},
		defaultModel: "qwen2.5",
		apiKey: "",
		signal: new AbortController().signal,
		fetchFn: async (_url, init) => {
			capturedOllamaBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			return new Response(
				JSON.stringify({
					model: "qwen2.5",
					message: {
						role: "assistant",
						content: "",
						tool_calls: [{ function: { name: "patient_search", arguments: { query: "Иванов" } } }],
					},
					prompt_eval_count: 10,
					eval_count: 5,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		},
	});
	assert.ok(Array.isArray(capturedOllamaBody?.tools), "Ollama /api/chat must forward tools");
	assert.equal(ollamaRes.choices[0]?.finish_reason, "tool_calls");
	assert.equal(ollamaRes.choices[0]?.message.tool_calls?.[0]?.function.name, "patient_search");
	assert.equal(ollamaRes.choices[0]?.message.tool_calls?.[0]?.function.arguments, '{"query":"Иванов"}');

	// 2. YandexGPT OpenAI-compat forwards tools & tool_choice
	let capturedYandexBody: Record<string, unknown> | undefined;
	await executeRfOrLocalChatCompletion({
		providerKind: "yandexgpt",
		params: {
			baseUrl: "https://llm.api.cloud.yandex.net/v1/chat/completions",
			model: "gpt://b1gfolder/yandexgpt/latest",
			messages: [{ role: "user", content: "покажи расписание" }],
			tools: [
				{
					type: "function",
					function: { name: "get_schedule_overview", description: "schedule", parameters: { type: "object" } },
				},
			],
			tool_choice: "auto",
		},
		defaultModel: "yandexgpt/latest",
		apiKey: "test-key",
		signal: new AbortController().signal,
		fetchFn: async (_url, init) => {
			capturedYandexBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			return new Response(
				JSON.stringify({
					id: "ya-1",
					choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		},
	});
	assert.ok(Array.isArray(capturedYandexBody?.tools), "YandexGPT OpenAI-compat must forward tools");
	assert.equal(capturedYandexBody?.tool_choice, "auto");

	// 3. GigaChat SSE delta.function_call streaming
	const gigaSse = makeSseStream([
		'data: {"choices":[{"index":0,"delta":{"function_call":{"name":"patient_search","arguments":"{\\"query\\":\\"Петр"}},"finish_reason":null}]}\n\n',
		'data: {"choices":[{"index":0,"delta":{"function_call":{"arguments":"ов\\"}"}},"finish_reason":"stop"}]}\n\n',
		"data: [DONE]\n\n",
	]);
	const gigaRes = await readSseStream(gigaSse, "GigaChat-Pro", {});
	assert.equal(gigaRes.choices[0]?.finish_reason, "tool_calls");
	assert.equal(gigaRes.choices[0]?.message.tool_calls?.[0]?.function.name, "patient_search");
	assert.equal(gigaRes.choices[0]?.message.tool_calls?.[0]?.function.arguments, '{"query":"Петров"}');
});

test("RT-AG2-12 (API prompt): systemPromptBuilder includes selectedTeeth[] verbatim", () => {
	const prompt = buildSplitAgentSystemPrompt("web_browser", {
		organizationId: ORG_UUID,
		uiContext: {
			view: "Odontogram",
			viewLabel: "Одонтограмма",
			selectedTeeth: [36, 37],
		},
	});
	assert.ok(
		prompt.dynamicContext.includes("Выделенные зубы: 36, 37."),
		`Expected selectedTeeth line in prompt, got:\n${prompt.dynamicContext}`,
	);
});

test("RT-AG2-13: ensureWin32Utf8Command forces chcp 65001 on win32 and executeCommandWithTimeout kills on abort", async () => {
	assert.equal(ensureWin32Utf8Command("echo Привет", "win32"), "chcp 65001 >nul & echo Привет");
	assert.equal(ensureWin32Utf8Command("chcp 65001 >nul & echo Привет", "win32"), "chcp 65001 >nul & echo Привет");
	assert.equal(ensureWin32Utf8Command("echo Привет", "linux"), "echo Привет");

	// Verify abort cleanly terminates a sleeping process
	const ac = new AbortController();
	const runPromise = executeCommandWithTimeout(
		`"${process.execPath}" -e "setTimeout(()=>{}, 10000)"`,
		process.cwd(),
		5000,
		{ signal: ac.signal },
	);
	setTimeout(() => ac.abort(), 80);
	const abortedRes = await runPromise;
	assert.equal(abortedRes.success, false);
	assert.equal(abortedRes.status, "failed");

	// Smoke-test killProcessTree on a disposable child
	const child = spawn(process.execPath, ["-e", "setTimeout(()=>{}, 10000)"], { windowsHide: true });
	await new Promise<void>((resolve) => {
		child.once("close", () => resolve());
		killProcessTree(child);
	});
});
