import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import { profileTable } from "../columnProfile.js";
import type { GatewayChatMessage, MigrationLlmGatewayAdapter } from "../llmClient.js";
import { requestLlmJson } from "../llmClient.js";
import { mapColumnsWithLlm, mapDomainDictionariesWithLlm } from "../llmMapper.js";
import { buildClarificationSession } from "../humanClarificationEngine.js";
import { resolveDeterministicMapping } from "../mapping.js";

const RAW_PII_FIXTURE = {
	fio1: "Константинопольский Александр Евгеньевич",
	fio2: "Смирнова Виктория Олеговна",
	phone1: "+79271112233",
	phone2: "8 (916) 555-44-33",
	email1: "alex.konstantin@yandex.ru",
	birth1: "1987-04-12",
	snils1: "112-233-445 95",
	passport1: "4508 123456",
	address1: "ул. Большая Садовая, д. 12, кв. 4",
};

const PII_WATCHLIST: string[] = [
	"Константинопольский",
	"Александр",
	"Евгеньевич",
	"Смирнова",
	"Виктория",
	"Олеговна",
	"9271112233",
	"555-44-33",
	"alex.konstantin@yandex.ru",
	"1987-04-12",
	"112-233-445",
	"4508 123456",
	"Большая Садовая",
];

describe("Wave M2 — 152-FZ Zero-PII Barrier & 3-Level Built-in LLM (D-19)", () => {
	it("intercepts outgoing JSON across Levels 1, 2, and 3 and proves ZERO PII leakage", async () => {
		const capturedPayloads: string[] = [];

		const mockGateway: MigrationLlmGatewayAdapter = {
			async generateStructuredJson<T>(
				schema: z.ZodType<T>,
				messages: GatewayChatMessage[],
			): Promise<{ data: T; rawText: string }> {
				capturedPayloads.push(JSON.stringify(messages));
				const userContent = messages.find((m) => m.role === "user")?.content ?? "{}";

				if (userContent.includes("allowedTargets")) {
					// Level 1 response with high model confidence (must be capped <= 0.80) and one hallucinated column
					const data = schema.parse({
						mappings: [
							{
								sourceColumn: "COL_UNKNOWN_TEL",
								targetField: "patient.phone",
								confidence: 0.99,
								reason: "Маски российского мобильного номера",
							},
							{
								sourceColumn: "COL_FAKE_HALLUCINATED",
								targetField: "patient.email",
								confidence: 0.95,
							},
						],
					});
					return {
						data,
						rawText: "<think>Internal reasoning</think>{\"mappings\":[]}",
					};
				}

				if (userContent.includes("dictionaryKind")) {
					const data = schema.parse({
						entries: [
							{
								sourceToken: "первичная консультация",
								canonicalCode: "consultation",
								confidence: 0.96,
							},
							{
								sourceToken: "hallucinated_token",
								canonicalCode: "therapy",
								confidence: 0.9,
							},
						],
					});
					return { data, rawText: "{\"entries\":[]}" };
				}

				// Level 3 template response preserving {{placeholders}}
				const data = schema.parse({
					cards: [
						{
							questionId: "q_birth",
							titleTemplateRu:
								"Проверьте поле {{columnName}} в таблице {{tableName}}",
							explanationRu:
								"Встретились записи вроде {{sample1}} и {{sample2}}. Подтвердите перенос.",
						},
					],
				});
				return { data, rawText: "{\"cards\":[]}" };
			},
		};

		const columns = [
			"COL_ID",
			"COL_NAME",
			"COL_UNKNOWN_TEL",
			"COL_EMAIL",
			"COL_BIRTH",
			"COL_SNILS",
			"COL_PASSPORT",
			"COL_ADDR",
			"COL_DEPT",
		];
		const rows = [
			[
				"1",
				RAW_PII_FIXTURE.fio1,
				RAW_PII_FIXTURE.phone1,
				RAW_PII_FIXTURE.email1,
				RAW_PII_FIXTURE.birth1,
				RAW_PII_FIXTURE.snils1,
				RAW_PII_FIXTURE.passport1,
				RAW_PII_FIXTURE.address1,
				"первичная консультация",
			],
			[
				"2",
				RAW_PII_FIXTURE.fio2,
				RAW_PII_FIXTURE.phone2,
				"victoria@clinic.ru",
				"1991-09-23",
				"112-233-445 95",
				"4508 654321",
				"ул. Ленина, д. 5",
				"хирургия",
			],
		];

		const profiles = profileTable(columns, rows);
		const alreadyMappedColumns = new Set<string>(["COL_ID", "COL_NAME", "COL_EMAIL"]);
		const alreadyMappedTargets = new Set<"patient.externalId" | "patient.fullName" | "patient.email">([
			"patient.externalId",
			"patient.fullName",
			"patient.email",
		]);

		// Level 1 call
		const level1 = await mapColumnsWithLlm({
			entityKind: "patient",
			profiles,
			alreadyMappedColumns,
			alreadyMappedTargets,
			allowLlm: true,
			knownPiiWatchlist: PII_WATCHLIST,
			gateway: mockGateway,
		});
		assert.equal(level1.used, true);
		assert.equal(level1.calls, 1);
		assert.equal(level1.rejected, 1); // hallucinated column rejected by Barrier 2
		assert.equal(level1.accepted.length, 1);
		assert.equal(level1.accepted[0]?.sourceColumn, "COL_UNKNOWN_TEL");
		assert.equal(level1.accepted[0]?.targetField, "patient.phone");
		assert.ok((level1.accepted[0]?.confidence ?? 1) <= 0.8); // Barrier 6 ceiling

		// Level 2 call on non-PII domain dictionary
		const level2 = await mapDomainDictionariesWithLlm({
			columnName: "COL_DEPT",
			inferredKind: "text",
			uniqueTokens: ["первичная консультация", "хирургия", RAW_PII_FIXTURE.phone1],
			targetDictionaryKind: "service_category",
			allowedCanonicalCodes: ["consultation", "therapy", "surgery"],
			allowLlm: true,
			knownPiiWatchlist: PII_WATCHLIST,
			gateway: mockGateway,
		});
		assert.equal(level2.used, true);
		assert.equal(level2.mappings.length, 1);
		assert.equal(level2.mappings[0]?.canonicalCode, "consultation");
		assert.ok(level2.rejected >= 2); // phone1 redacted + hallucinated token rejected

		// Attempting Level 2 directly on a PII column (FIO/phone) must be blocked completely
		const blockedPiiDict = await mapDomainDictionariesWithLlm({
			columnName: "patient_fio",
			inferredKind: "full_name_ru",
			uniqueTokens: [RAW_PII_FIXTURE.fio1],
			targetDictionaryKind: "service_category",
			allowedCanonicalCodes: ["consultation"],
			allowLlm: true,
			knownPiiWatchlist: PII_WATCHLIST,
			gateway: mockGateway,
		});
		assert.equal(blockedPiiDict.used, false);
		assert.equal(blockedPiiDict.calls, 0);

		// Level 3 clarification template generation + local placeholder rendering
		const level3 = await buildClarificationSession({
			allowLlm: true,
			knownPiiWatchlist: PII_WATCHLIST,
			gateway: mockGateway,
			signals: [
				{
					id: "q_birth",
					kind: "column_mapping",
					sourceTable: "legacy_clients",
					sourceColumn: "COL_BIRTH",
					confidence: 0.72,
					impactRowsCount: 120,
					localSamples: [RAW_PII_FIXTURE.birth1, "1991-09-23"],
					suggestedOptions: [
						{
							optionId: "map_birth",
							labelRu: "Дата рождения пациента",
							isRecommended: true,
							isSafeDontKnow: false,
							effect: { targetField: "patient.birthDate" },
						},
						{
							optionId: "dont_know_safe_archive",
							labelRu: "Не знаю — в архив",
							isRecommended: false,
							isSafeDontKnow: true,
							effect: { unmappedHandling: "archive_to_legacy_metadata" },
						},
					],
				},
			],
		});

		assert.equal(level3.state.pendingQuestions.length, 1);
		const card = level3.state.pendingQuestions[0];
		assert.ok(card);
		assert.equal(card.llmFormatted, true);
		assert.ok(card.explanationRu.includes(RAW_PII_FIXTURE.birth1));

		// Verify 100% ZERO PII leaked across ALL captured outgoing LLM payloads
		assert.equal(capturedPayloads.length, 3);
		const joinedPayloads = capturedPayloads.join("\n").toLowerCase();
		for (const piiToken of PII_WATCHLIST) {
			assert.equal(
				joinedPayloads.includes(piiToken.toLowerCase()),
				false,
				`PII leaked into outgoing LLM JSON: ${piiToken}`,
			);
		}
	});

	it("fails closed BEFORE gateway invocation if a caller tries to smuggle PII into prompt", async () => {
		let gatewayInvoked = false;
		const spyGateway: MigrationLlmGatewayAdapter = {
			async generateStructuredJson() {
				gatewayInvoked = true;
				throw new Error("Should never reach gateway");
			},
		};

		const result = await requestLlmJson({
			systemPrompt: "Test",
			userPrompt: `Patient phone is ${RAW_PII_FIXTURE.phone1}`,
			schema: (await import("zod")).z.object({ ok: (await import("zod")).z.boolean() }),
			level: "level1_schema",
			knownPiiWatchlist: PII_WATCHLIST,
			gateway: spyGateway,
		});

		assert.equal(result.ok, false);
		assert.equal(gatewayInvoked, false);
		assert.ok((result.error ?? "").includes("152-ФЗ"));
	});

	it("works cleanly offline with allowLlm: false", async () => {
		const cols = ["ID", "FIO", "Phone", "BirthDate"];
		const rows = [["1", "Петров Пётр", "+79990001122", "1990-01-02"]];
		const profiles = profileTable(cols, rows);
		const mapping = resolveDeterministicMapping({
			tableName: "patients.csv",
			columns: cols,
			rows,
			profiles,
		});
		const llmOutcome = await mapColumnsWithLlm({
			entityKind: mapping.entityKind,
			profiles,
			takenFields: new Set(),
			allowLlm: false,
		});
		assert.equal(llmOutcome.used, false);
		assert.equal(llmOutcome.calls, 0);
	});
});
