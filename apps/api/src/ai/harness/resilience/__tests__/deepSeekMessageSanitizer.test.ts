import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentRouterChatMessage } from "../../../router/routerTypes.js";
import {
	StreamingDsmlLeakGuard,
	detectDsmlOrMarkupToolLeak,
	ensureToolCallPairing,
	normalizeSchemaForStrictToolMode,
	sanitizeMessagesForProvider,
} from "../deepSeekMessageSanitizer.js";

describe("sanitizeMessagesForProvider (DeepSeek reasoning_content lifecycle)", () => {
	it("strips reasoning_content from prior user turns, keeps it in current turn, and fills empty string if missing", () => {
		const input: AgentRouterChatMessage[] = [
			{ role: "system", content: "Системная инструкция." },
			{ role: "user", content: "Найди пациента" },
			{
				role: "assistant",
				content: null,
				reasoning_content: "Старое длинное рассуждение прошлого хода...",
				tool_calls: [{ id: "tc-old", type: "function", function: { name: "patient_search", arguments: '{"q":"А"}' } }],
			},
			{ role: "tool", tool_call_id: "tc-old", content: '{"ok":true}' },
			{ role: "assistant", content: "Нашёл.", reasoning_content: "Завершил первый ход." },
			{ role: "user", content: "Обнови зуб 36" },
			{
				role: "assistant",
				content: null,
				reasoning_content: "Активное рассуждение текущего хода",
				tool_calls: [{ id: "tc-1", type: "function", function: { name: "update_tooth_status", arguments: "{}" } }],
			},
			{ role: "tool", tool_call_id: "tc-1", content: '{"ok":true}' },
			{
				role: "assistant",
				content: null,
				// Lost reasoning_content from upstream proxy inside active turn
				tool_calls: [{ id: "tc-2", type: "function", function: { name: "get_schedule_overview", arguments: "{}" } }],
			},
			{ role: "tool", tool_call_id: "tc-2", content: '{"ok":true}' },
		];

		const res = sanitizeMessagesForProvider(input, { provider: "deepseek", model: "deepseek-v4.1-flash" });
		assert.equal(res.reasoningStrippedCount, 2);
		assert.equal(res.reasoningFilledCount, 1);

		// Original input must remain immutable
		assert.equal(input[2]?.reasoning_content, "Старое длинное рассуждение прошлого хода...");
		assert.equal(input[8]?.reasoning_content, undefined);

		// Prior turn reasoning stripped
		assert.equal("reasoning_content" in (res.messages[2] ?? {}), false);
		assert.equal("reasoning_content" in (res.messages[4] ?? {}), false);

		// Current turn reasoning kept / filled with ""
		assert.equal(res.messages[6]?.reasoning_content, "Активное рассуждение текущего хода");
		assert.equal(res.messages[8]?.reasoning_content, "");
	});

	it("strips reasoning_content on active turn when provider does not require round-trip or reasoningField is null", () => {
		const res = sanitizeMessagesForProvider(
			[
				{ role: "user", content: "Привет" },
				{ role: "assistant", content: "Готов", reasoning_content: "hidden thought" },
			],
			{ provider: "openai", requiresReasoningRoundTrip: false },
		);
		assert.equal(res.reasoningStrippedCount, 1);
		assert.equal("reasoning_content" in (res.messages[1] ?? {}), false);

		const resNullField = sanitizeMessagesForProvider(
			[
				{ role: "user", content: "Привет" },
				{
					role: "assistant",
					content: null,
					tool_calls: [{ id: "tc-n", type: "function", function: { name: "patient_search", arguments: "{}" } }],
				},
				{ role: "tool", tool_call_id: "tc-n", content: '{"ok":true}' },
			],
			{ provider: "deepseek", reasoningField: null },
		);
		assert.equal(resNullField.reasoningFilledCount, 0);
		assert.equal("reasoning_content" in (resNullField.messages[1] ?? {}), false);
	});
});

describe("ensureToolCallPairing", () => {
	it("reorders shuffled tool responses, synthesizes missing ABORTED, drops orphans and duplicates", () => {
		const messages: AgentRouterChatMessage[] = [
			{ role: "tool", tool_call_id: "orphan-0", content: '{"ok":true}' },
			{ role: "user", content: "Сделай 3 чтения" },
			{
				role: "assistant",
				content: null,
				tool_calls: [
					{ id: "a", type: "function", function: { name: "t1", arguments: "{}" } },
					{ id: "b", type: "function", function: { name: "t2", arguments: "{}" } },
					{ id: "c", type: "function", function: { name: "t3", arguments: "{}" } },
				],
			},
			{ role: "tool", tool_call_id: "c", content: '{"from":"c"}' },
			{ role: "tool", tool_call_id: "a", content: '{"from":"a"}' },
			{ role: "tool", tool_call_id: "a", content: '{"dup":true}' },
			{ role: "tool", tool_call_id: "stray", content: '{"orphan":true}' },
			{ role: "assistant", content: "Итог." },
		];

		const res = ensureToolCallPairing(messages);
		assert.equal(res.stats.synthesizedMissing, 1);
		assert.equal(res.stats.droppedOrphans, 2);
		assert.equal(res.stats.droppedDuplicates, 1);
		assert.equal(res.stats.reordered, 2);

		const toolResponses = res.messages.filter((m) => m.role === "tool");
		assert.deepEqual(
			toolResponses.map((m) => m.tool_call_id),
			["a", "b", "c"],
		);
		const missingB = JSON.parse(toolResponses[1]?.content ?? "{}") as Record<string, unknown>;
		assert.equal(missingB.ok, false);
		assert.equal(missingB.code, "ABORTED");
	});
});

describe("DSML & markup leakage guard (MINE-4)", () => {
	it("detects fullwidth DSML, ASCII DSML, function_calls, tool_call, and invoke tags", () => {
		const samples = [
			"Ответ <｜DSML｜invoke name=\"patient_search\">",
			"Текст <｜｜DSML｜｜tool_calls>",
			"Текст <|DSML|call>",
			"<function_calls><invoke name=\"x\">",
			"<tool_call>{\"name\":\"x\"}</tool_call>",
			"</invoke>",
		];
		for (const sample of samples) {
			const result = detectDsmlOrMarkupToolLeak(sample);
			assert.equal(result.leaked, true, `expected leak for: ${sample}`);
		}
	});

	it("does NOT false-positive on clinical comparisons or benign HTML", () => {
		const benign = [
			"pH < 5.5, глубина > 4 мм, 2 < 3",
			"HTML <b>жирный</b> текст и <br> перенос",
			"Значение <invoked> упоминается как слово без тега вызова",
		];
		for (const text of benign) {
			const res = detectDsmlOrMarkupToolLeak(text);
			assert.equal(res.leaked, false, `unexpected false positive for: ${text}`);
		}
	});

	it("catches <｜DSML｜ split across 3 SSE chunks while streaming benign text cleanly", () => {
		let emitted = "";
		let leakedMarker: string | undefined;
		const guard = new StreamingDsmlLeakGuard({
			onCleanDelta: (delta) => {
				emitted += delta;
			},
			onLeakDetected: (det) => {
				leakedMarker = det.marker;
			},
		});

		guard.feed("pH < 5.5 и 2 < 3. Начинаю: ");
		guard.feed("<｜DS");
		guard.feed("ML｜invoke name=\"crm_call\">");
		guard.feed("хвост мусора");
		guard.flush();

		assert.equal(guard.hasLeaked(), true);
		assert.equal(leakedMarker, "<\uff5cdsml\uff5c");
		assert.equal(emitted, "pH < 5.5 и 2 < 3. Начинаю: ");
	});

	it("streams benign comparisons split across chunk boundary without losing '<'", () => {
		let emitted = "";
		const guard = new StreamingDsmlLeakGuard({
			onCleanDelta: (delta) => {
				emitted += delta;
			},
		});
		guard.feed("Показатель <");
		guard.feed(" 4 мм, <b>норма</b>");
		guard.flush();

		assert.equal(guard.hasLeaked(), false);
		assert.equal(emitted, "Показатель < 4 мм, <b>норма</b>");
	});
});

describe("normalizeSchemaForStrictToolMode", () => {
	it("recursively strips unsupported keywords into description and sets additionalProperties=false", () => {
		const schema: Record<string, unknown> = {
			type: "object",
			properties: {
				patientId: { type: "string", minLength: 5, maxLength: 64, format: "uuid", description: "ID пациента" },
				tooth: { type: "integer", minimum: 11, maximum: 85, exclusiveMinimum: 10, exclusiveMaximum: 86 },
				tags: { type: "array", minItems: 1, maxItems: 5, items: { type: "string", pattern: "^[a-z]+$" } },
				meta: { type: "object", patternProperties: { "^x_": { type: "string" } } },
				choice: {
					anyOf: [
						{ type: "object", properties: { count: { type: "number", minimum: 0 } } },
						{ type: "null" },
					],
				},
			},
			required: ["patientId"],
		};

		const normalized = normalizeSchemaForStrictToolMode(schema);
		assert.equal(normalized.additionalProperties, false);

		const props = normalized.properties as Record<string, Record<string, unknown>>;
		assert.equal("minLength" in (props.patientId ?? {}), false);
		assert.equal("format" in (props.patientId ?? {}), false);
		assert.ok(String(props.patientId?.description).includes("format=uuid"));
		assert.equal("minimum" in (props.tooth ?? {}), false);
		assert.equal("exclusiveMaximum" in (props.tooth ?? {}), false);
		assert.equal("minItems" in (props.tags ?? {}), false);
		const tagItems = props.tags?.items as Record<string, unknown>;
		assert.equal("pattern" in tagItems, false);
		assert.equal("patternProperties" in (props.meta ?? {}), false);
		assert.equal(props.meta?.additionalProperties, false);

		const branches = props.choice?.anyOf as Array<Record<string, unknown>>;
		assert.equal(branches[0]?.additionalProperties, false);
		assert.equal(branches[1]?.type, "null");

		// forceAllRequired converts optional fields to nullable and lists every property in required
		const forced = normalizeSchemaForStrictToolMode(schema, { forceAllRequired: true });
		const forcedReq = forced.required as string[];
		assert.deepEqual(forcedReq.sort(), ["choice", "meta", "patientId", "tags", "tooth"]);
		const forcedProps = forced.properties as Record<string, Record<string, unknown>>;
		assert.deepEqual(forcedProps.tooth?.type, ["integer", "null"]);
		assert.deepEqual(forcedProps.patientId?.type, "string");
	});
});
