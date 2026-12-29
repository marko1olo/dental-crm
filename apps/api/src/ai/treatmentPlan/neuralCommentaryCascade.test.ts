import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { afterEach, beforeEach, describe, it } from "node:test";
import pino from "pino";
import { bindServerLogger } from "../../observability/logger.js";
import { SpeechProviderRequestError } from "../../speech/keyPool.js";
import {
	AI_MODEL_CASCADE,
	callLlmJson,
} from "./neuralCommentaryCascade.js";
import { OutboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { runWithAiPrivacyContext } from "../privacy/index.js";

const TEST_ORG_ID = "dce70000-0000-4000-8000-000000000777";

function withTestOrg<T>(fn: () => Promise<T>): Promise<T> {
	return runWithAiPrivacyContext(
		{
			organizationId: TEST_ORG_ID,
			feature: "treatment_plan_commentary",
			privacyMode: "anonymized_cloud",
		},
		fn,
	);
}

describe("neuralCommentaryCascade callLlmJson", () => {
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		bindServerLogger(null);
	});

	it("surfaces raw plain-text HTTP 502 error body instead of swallowing response.json()", async () => {
		const logLines: string[] = [];
		const sink = new Writable({
			write(chunk, _encoding, callback) {
				logLines.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
				callback();
			},
		});
		bindServerLogger(pino({ level: "debug" }, sink));

		globalThis.fetch = async () =>
			new Response("Upstream neural gateway timeout", {
				status: 502,
				statusText: "Bad Gateway",
			});

		const primary = AI_MODEL_CASCADE[0];
		assert.ok(primary);

		await assert.rejects(
			() =>
				withTestOrg(() =>
					callLlmJson("sys", "usr", primary, "gsk_test_key", undefined, {
						circuitBreaker: new OutboundCircuitBreakerRegistry(),
					}),
				),
			(err: unknown) => {
				assert.ok(err instanceof SpeechProviderRequestError);
				assert.equal(err.statusCode, 502);
				assert.ok(
					err.message.includes("Upstream neural gateway timeout"),
					`Expected raw snippet in error message, got: ${err.message}`,
				);
				return true;
			},
		);

		assert.ok(
			logLines.some((line) => line.includes("Failed to parse HTTP response JSON")),
			`Expected Pino warning on non-JSON HTTP error body, got: ${logLines.join("\n")}`,
		);
	});

	it("rejects with explicit error and Pino warning when HTTP 200 body is malformed JSON", async () => {
		const logLines: string[] = [];
		const sink = new Writable({
			write(chunk, _encoding, callback) {
				logLines.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
				callback();
			},
		});
		bindServerLogger(pino({ level: "debug" }, sink));

		globalThis.fetch = async () =>
			new Response("{corrupted_json", {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		const primary = AI_MODEL_CASCADE[0];
		assert.ok(primary);

		await assert.rejects(
			() =>
				withTestOrg(() =>
					callLlmJson("sys", "usr", primary, "gsk_test_key", undefined, {
						circuitBreaker: new OutboundCircuitBreakerRegistry(),
					}),
				),
			(err: unknown) =>
				err instanceof Error &&
				err.message.includes("ИИ вернул пустой или некорректный ответ."),
		);

		assert.ok(
			logLines.some((line) => line.includes("Failed to parse HTTP response JSON")),
		);
	});

	it("extracts and normalizes markdown-fenced JSON response without type assertions", async () => {
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: [
									"```json",
									JSON.stringify({
										clinicalValidation: {
											criticalWarnings: ["Предупреждение 1"],
											clinicalRecommendations: ["Рекомендация 1"],
										},
										chairsideCommentary: {
											patientFriendlySummary: "Краткое резюме",
											urgencyArgument: "Нужно лечить вовремя",
											hygieneAndCareAdvice: "Ирригатор ежедневно",
											stageByStageExplanation: [
												{
													stageNumber: 1,
													stageTitle: "Санация",
													plainRussianDescription: "Удаление кариеса",
													patientBenefit: "Сохранение зуба",
												},
											],
										},
										copilotSuggestions: {
											budgetOptimizationAdvice: "Пакетное лечение",
											suggestedModifications: [
												{
													type: "alt",
													title: "Вариант",
													description: "Композит",
													estimatedDeltaRub: -2000,
												},
											],
										},
									}),
									"```",
								].join("\n"),
							},
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		const primary = AI_MODEL_CASCADE[0];
		assert.ok(primary);

		const res = await withTestOrg(() =>
			callLlmJson("sys", "usr", primary, "gsk_test_key", undefined, {
				circuitBreaker: new OutboundCircuitBreakerRegistry(),
			}),
		);
		assert.deepEqual(res.clinicalValidation?.criticalWarnings, ["Предупреждение 1"]);
		assert.equal(res.chairsideCommentary?.patientFriendlySummary, "Краткое резюме");
		assert.equal(res.chairsideCommentary?.stageByStageExplanation?.[0]?.stageNumber, 1);
		assert.equal(res.copilotSuggestions?.suggestedModifications?.[0]?.estimatedDeltaRub, -2000);
	});
});
