import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import dicomParser from "dicom-parser";
import { and, eq } from "drizzle-orm";
import { routeClinicalTask } from "../../ai/clinicalModelRouter.js";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	runWithAiPrivacyContext,
	stripBinaryPiiMetadata,
	stripImageDataUrlMetadata,
} from "../../ai/privacy/index.js";
import { AgentRouterClient } from "../../ai/router/agentRouterCore.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	aiUsageLedger,
	clinicSettingsV2,
	clinics,
	organizations,
	patients,
} from "../../db/schema.js";
import { transcribeSpeechChunk } from "../../speech/gateway/transcriptionEngine.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const ORG_A_ID = fixtureUuid("waveB5PrivacyQuota", 1);
const PATIENT_A_ID = fixtureUuid("waveB5PrivacyQuota", 10);

const SYNTHETIC_NAMES = [
	"Иванов Пётр Сергеевич",
	"Петрова Анна Владимировна",
	"Сидоров Алексей Игоревич",
	"Кузнецова Елена Николаевна",
	"Смирнов Дмитрий Павлович",
	"Васильева Мария Андреевна",
	"Морозов Сергей Викторович",
	"Новикова Ольга Дмитриевна",
	"Фёдоров Артём Олегович",
	"Волкова Наталья Евгеньевна",
];

function buildMinimalExplicitVrDicomWithPii(fields: {
	patientName: string;
	patientId: string;
	birthDate: string;
}): Buffer {
	const makeElem = (
		group: number,
		element: number,
		vr: string,
		valStr: string,
	): Buffer => {
		const rawVal = Buffer.from(
			valStr.length % 2 === 1 ? `${valStr} ` : valStr,
			"latin1",
		);
		const header = Buffer.alloc(8);
		header.writeUInt16LE(group, 0);
		header.writeUInt16LE(element, 2);
		header.write(vr, 4, 2, "ascii");
		header.writeUInt16LE(rawVal.length, 6);
		return Buffer.concat([header, rawVal]);
	};

	const preamble = Buffer.alloc(128, 0);
	const magic = Buffer.from("DICM", "ascii");
	const transferSyntax = makeElem(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1");
	const sopClass = makeElem(0x0008, 0x0016, "UI", "1.2.840.10008.5.1.4.1.1.2");
	const patName = makeElem(0x0010, 0x0010, "PN", fields.patientName);
	const patId = makeElem(0x0010, 0x0020, "LO", fields.patientId);
	const patDob = makeElem(0x0010, 0x0030, "DA", fields.birthDate);
	const modTag = makeElem(0x0008, 0x0060, "CS", "IO");

	return Buffer.concat([
		preamble,
		magic,
		transferSyntax,
		sopClass,
		modTag,
		patName,
		patId,
		patDob,
	]);
}

function buildMinimalJpegWithExif(exifText: string): Buffer {
	const soi = Buffer.from([0xff, 0xd8]);
	const exifPayload = Buffer.from(`Exif\0\0${exifText}`, "utf8");
	const app1 = Buffer.alloc(4 + exifPayload.length);
	app1[0] = 0xff;
	app1[1] = 0xe1;
	app1.writeUInt16BE(2 + exifPayload.length, 2);
	exifPayload.copy(app1, 4);
	// DQT + minimal SOS + EOI
	const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22, 0xff, 0xd9]);
	return Buffer.concat([soi, app1, sos]);
}

async function seedTenantOrganization(orgId: string): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({
				id: orgId,
				name: "ООО Тест Приватность ИИ B5",
				loginId: `b5-privacy-${orgId.slice(0, 8)}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			})
			.onConflictDoNothing();

		await tx
			.insert(clinics)
			.values({
				organizationId: orgId,
				name: "Клиника Приватность B5",
				timezone: "Europe/Moscow",
			})
			.onConflictDoNothing();

		await tx
			.insert(patients)
			.values({
				id: PATIENT_A_ID,
				organizationId: orgId,
				fullName: "Тестовый Пациент Б5",
			})
			.onConflictDoNothing();
	});
}

async function setClinicSetting(
	orgId: string,
	key: string,
	value: unknown,
): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		const existing = await tx
			.select({ id: clinicSettingsV2.id })
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, orgId),
					eq(clinicSettingsV2.scopeType, "org"),
					eq(clinicSettingsV2.scopeId, orgId),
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
				organizationId: orgId,
				scopeType: "org",
				scopeId: orgId,
				settingKey: key,
				valueJson: value,
			});
		}
	});
}

describe("Wave B5 — AiPrivacyFirewall (152-FZ / 323-FZ), DICOM Stripping & AI Quota Ledger", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A_ID]);
		await seedTenantOrganization(ORG_A_ID);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A_ID]);
	});

	it("1. Red-Team: 50 synthetic clinical prompts leak ZERO PII bytes to mock LLM and restore doctor-visible names & tool calls", async () => {
		await setClinicSetting(ORG_A_ID, "ai.privacy.compliance_mode", "anonymized_cloud");
		await setClinicSetting(ORG_A_ID, "ai.llm.monthly_token_budget", 10_000_000);

		for (let i = 0; i < 50; i += 1) {
			const name = SYNTHETIC_NAMES[i % SYNTHETIC_NAMES.length] ?? "Иванов Пётр Сергеевич";
			const phone = `+7 (9${String(10 + (i % 89))}) ${String(100 + i).padStart(3, "0")}-45-${String(10 + (i % 89))}`;
			const dob = `${String(10 + (i % 18))}.0${1 + (i % 8)}.19${70 + (i % 25)}`;
			const snils = `${String(111 + i).padStart(3, "0")}-${String(222 + i).padStart(3, "0")}-${String(333 + i).padStart(3, "0")} ${String(10 + (i % 89))}`;
			const passport = `45${String(10 + (i % 89))} ${String(100000 + i * 7).slice(0, 6)}`;
			const oms = `12345678901234${String(10 + (i % 89))}`;
			const address = `ул. Пушкина, д. ${10 + i}, кв. ${1 + i}`;
			const email = `patient${i}@example-clinic.ru`;

			const rawPrompt = [
				`Пациент: ${name}, д.р. ${dob}, тел. ${phone}, email ${email}.`,
				`СНИЛС ${snils}, паспорт ${passport}, полис ОМС ${oms}, адрес: ${address}.`,
				"Диагноз по МКБ-10: K02.1 кариес дентина зуб 36, проведена анестезия Артикаин 4% 1.7 мл.",
			].join(" ");

			let wirePayloadText = "";
			const mockFetch: typeof fetch = async (_url, init) => {
				wirePayloadText = typeof init?.body === "string" ? init.body : "";
				const parsed = JSON.parse(wirePayloadText) as {
					messages: Array<{ content?: string }>;
				};
				const wireUser = parsed.messages[0]?.content ?? "";
				const fioToken = wireUser.match(/\[ФИО_\d+\]/)?.[0] ?? "[ФИО_1]";
				const telToken = wireUser.match(/\[ТЕЛ_\d+\]/)?.[0] ?? "[ТЕЛ_1]";

				return new Response(
					JSON.stringify({
						id: `resp-${i}`,
						object: "chat.completion",
						created: 1730000000,
						model: "gpt-4o-mini",
						choices: [
							{
								index: 0,
								message: {
									role: "assistant",
									content: `Осмотр для ${fioToken} (тел. ${telToken}): K02.1 зуб 36 пролечен.`,
									tool_calls: [
										{
											id: `tc-${i}`,
											type: "function",
											function: {
												name: "saveDiary",
												arguments: JSON.stringify({
													patientLabel: fioToken,
													tooth: "36",
													icd10: "K02.1",
												}),
											},
										},
									],
								},
								finish_reason: "stop",
							},
						],
						usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			const client = new AgentRouterClient({
				apiKeys: ["test-key-privacy"],
				baseUrl: "https://api.openai.com/v1",
				defaultModel: "gpt-4o-mini",
				fetchFn: mockFetch,
			});

			const response = await client.createChatCompletion({
				organizationId: ORG_A_ID,
				feature: "redteam_50_test",
				messages: [{ role: "user", content: rawPrompt }],
			});

			// 0 bytes of PII sent to external LLM
			for (const secretFragment of [
				name,
				name.split(" ")[0] ?? name,
				phone,
				dob,
				snils,
				oms,
				email,
				`д. ${10 + i}`,
			]) {
				assert.ok(
					!wirePayloadText.includes(secretFragment),
					`Prompt #${i} leaked PII fragment "${secretFragment}" to wire payload: ${wirePayloadText}`,
				);
			}
			// Clinical codes stay intact
			assert.ok(wirePayloadText.includes("K02.1"), `Prompt #${i} must keep ICD-10`);
			assert.ok(wirePayloadText.includes("36"), `Prompt #${i} must keep FDI tooth 36`);

			// Restored output contains doctor-visible real patient name & phone
			const assistantText = response.choices[0]?.message.content ?? "";
			assert.ok(
				assistantText.includes(name),
				`Response #${i} must restore patient ФИО "${name}", got "${assistantText}"`,
			);
			assert.ok(
				assistantText.includes(phone),
				`Response #${i} must restore phone "${phone}", got "${assistantText}"`,
			);
			const toolArgs = response.choices[0]?.message.tool_calls?.[0]?.function.arguments ?? "";
			assert.ok(
				toolArgs.includes(name),
				`Tool call arguments #${i} must restore ФИО, got "${toolArgs}"`,
			);
		}
	});

	it("2. Streaming SSE restores split tokens ([ФИО_ + 1]) across chunks", async () => {
		await setClinicSetting(ORG_A_ID, "ai.privacy.compliance_mode", "anonymized_cloud");
		const mockStreamFetch: typeof fetch = async (_url, init) => {
			const bodyStr = typeof init?.body === "string" ? init.body : "";
			assert.ok(!bodyStr.includes("Соколова"));
			const sse = [
				'data: {"id":"1","choices":[{"delta":{"content":"Пациент [ФИО_"}}]}\n\n',
				'data: {"id":"1","choices":[{"delta":{"content":"1] — K04.0 зуб 46."}}]}\n\n',
				"data: [DONE]\n\n",
			].join("");
			return new Response(sse, {
				status: 200,
				headers: { "Content-Type": "text/event-stream" },
			});
		};

		const client = new AgentRouterClient({
			apiKeys: ["test-stream-key"],
			baseUrl: "https://api.openai.com/v1",
			defaultModel: "gpt-4o-mini",
			fetchFn: mockStreamFetch,
		});

		const receivedChunks: string[] = [];
		const res = await client.createStreamingChatCompletion(
			{
				organizationId: ORG_A_ID,
				feature: "stream_restore_test",
				messages: [
					{
						role: "user",
						content: "Пациентка Соколова Елена Николаевна, зуб 46, K04.0",
					},
				],
			},
			{
				onChunk: (chunk) => receivedChunks.push(chunk),
			},
		);

		const joined = receivedChunks.join("");
		assert.ok(
			joined.includes("Соколова Елена Николаевна"),
			`Stream chunks must restore split token, got: "${joined}"`,
		);
		assert.ok(
			res.choices[0]?.message.content?.includes("Соколова Елена Николаевна"),
		);
	});

	it("3. DICOM & EXIF binary stripping wipes PatientName, PatientID, PatientBirthDate and EXIF PII bytes", () => {
		const rawDicom = buildMinimalExplicitVrDicomWithPii({
			patientName: "IVANOV^PETR^SERGEEVICH",
			patientId: "DENTE-CARD-991122",
			birthDate: "19830417",
		});
		const strippedDicom = stripBinaryPiiMetadata(rawDicom);
		assert.equal(strippedDicom.kind, "dicom");
		assert.ok(strippedDicom.wipedTagCount >= 3);

		const dicomAscii = strippedDicom.buffer.toString("latin1");
		assert.ok(!dicomAscii.includes("IVANOV"));
		assert.ok(!dicomAscii.includes("DENTE-CARD-991122"));
		assert.ok(!dicomAscii.includes("19830417"));

		const parsedAfter = dicomParser.parseDicom(new Uint8Array(strippedDicom.buffer));
		assert.equal(parsedAfter.string("x00080016")?.trim(), "1.2.840.10008.5.1.4.1.1.2");
		assert.equal((parsedAfter.string("x00100010") ?? "").trim(), "");

		const secretExif = "Patient: Petrov Ivan +79998887766 DOB 12.01.1990";
		const jpegWithExif = buildMinimalJpegWithExif(secretExif);
		const dataUrl = `data:image/jpeg;base64,${jpegWithExif.toString("base64")}`;
		const cleanDataUrl = stripImageDataUrlMetadata(dataUrl);
		const cleanJpegBuf = Buffer.from(cleanDataUrl.split(",")[1] ?? "", "base64");
		assert.equal(cleanJpegBuf[0], 0xff);
		assert.equal(cleanJpegBuf[1], 0xd8);
		assert.ok(!cleanJpegBuf.toString("utf8").includes("Petrov Ivan"));
		assert.ok(!cleanJpegBuf.toString("utf8").includes("+79998887766"));
	});

	it("4. clinic.aiPrivacyMode enforces 'disabled' and 'rf_only' across LLM, clinicalModelRouter, and RF STT", async () => {
		// A. disabled blocks outbound LLM and router
		await setClinicSetting(ORG_A_ID, "ai.privacy.compliance_mode", "disabled");
		let networkCalled = false;
		const failIfCalledFetch: typeof fetch = async () => {
			networkCalled = true;
			return new Response("{}", { status: 200 });
		};
		const client = new AgentRouterClient({
			apiKeys: ["test-key"],
			baseUrl: "https://api.openai.com/v1",
			defaultModel: "gpt-4o-mini",
			fetchFn: failIfCalledFetch,
		});

		await assert.rejects(
			() =>
				client.createChatCompletion({
					organizationId: ORG_A_ID,
					messages: [{ role: "user", content: "Привет" }],
				}),
			(err: unknown) =>
				err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_DISABLED",
		);
		assert.equal(networkCalled, false);
		assert.throws(
			() =>
				routeClinicalTask({
					privacyMode: "disabled",
					messages: [{ role: "user", content: "План лечения 36 зуба" }],
				}),
			AiPrivacyBlockedError,
		);

		// B. rf_only blocks foreign clouds, routes clinicalModelRouter to RF/local, and routes speech STT to Yandex SpeechKit
		await setClinicSetting(ORG_A_ID, "ai.privacy.compliance_mode", "rf_only");
		await assert.rejects(
			() =>
				client.createChatCompletion({
					organizationId: ORG_A_ID,
					model: "gemini-3.6-flash",
					messages: [{ role: "user", content: "План лечения" }],
				}),
			(err: unknown) =>
				err instanceof AiPrivacyBlockedError &&
				err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
		);
		assert.equal(networkCalled, false);

		const rfDecision = routeClinicalTask({
			privacyMode: "rf_only",
			messages: [{ role: "user", content: "Имплантация 46 зуба" }],
		});
		assert.ok(
			rfDecision.provider === "yandexgpt" ||
				rfDecision.provider === "gigachat" ||
				rfDecision.provider === "ollama",
			`Expected RF/local provider, got ${rfDecision.provider}`,
		);

		// Verify Yandex SpeechKit priority in rf_only STT mode
		const prevSpeechKey = process.env.YANDEX_SPEECHKIT_API_KEY;
		const prevGlobalFetch = globalThis.fetch;
		const prevGroq = process.env.GROQ_API_KEY;
		const calledUrls: string[] = [];
		try {
			process.env.YANDEX_SPEECHKIT_API_KEY = "test-yandex-key";
			process.env.GROQ_API_KEY = "test-groq-key-must-not-be-called";
			globalThis.fetch = (async (url) => {
				const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
				calledUrls.push(urlStr);
				return new Response(
					JSON.stringify({ result: "Жалобы на боль в 36 зубе" }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;

			const sttRes = await runWithAiPrivacyContext(
				{ organizationId: ORG_A_ID },
				() =>
					transcribeSpeechChunk({
						recordingId: crypto.randomUUID(),
						chunkIndex: 0,
						source: "visit",
						patientId: PATIENT_A_ID,
						mimeType: "audio/ogg",
						audioBase64: Buffer.from("fake-ogg-audio").toString("base64"),
						durationMs: 3000,
						language: "ru",
					}),
			);

			assert.equal(sttRes.chunk.status, "transcribed");
			assert.equal(sttRes.chunk.transcript, "Жалобы на боль в 36 зубе");
			assert.ok(
				calledUrls.every((u) => u.includes("stt.api.cloud.yandex.net")),
				`Expected only Yandex SpeechKit calls in rf_only, got: ${calledUrls.join(", ")}`,
			);
		} finally {
			globalThis.fetch = prevGlobalFetch;
			if (prevSpeechKey === undefined) delete process.env.YANDEX_SPEECHKIT_API_KEY;
			else process.env.YANDEX_SPEECHKIT_API_KEY = prevSpeechKey;
			if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
			else process.env.GROQ_API_KEY = prevGroq;
		}
	});

	it("5. ai_usage_ledger enforces monthly token budget on managed quota and allows BYOK bypass", async () => {
		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.delete(aiUsageLedger)
				.where(eq(aiUsageLedger.organizationId, ORG_A_ID));
		});
		await setClinicSetting(ORG_A_ID, "ai.privacy.compliance_mode", "anonymized_cloud");
		await setClinicSetting(ORG_A_ID, "ai.llm.routing_mode", "server_managed");
		await setClinicSetting(ORG_A_ID, "ai.llm.monthly_token_budget", 100);

		const okFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					id: "quota-1",
					object: "chat.completion",
					created: 1730000000,
					model: "gpt-4o-mini",
					choices: [
						{
							index: 0,
							message: { role: "assistant", content: "Готово." },
							finish_reason: "stop",
						},
					],
					usage: { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		const managedClient = new AgentRouterClient({
			apiKeys: ["platform-key"],
			baseUrl: "https://api.openai.com/v1",
			defaultModel: "gpt-4o-mini",
			fetchFn: okFetch,
		});

		// 1st call succeeds & records 120 tokens (> 100 budget)
		await managedClient.createChatCompletion({
			organizationId: ORG_A_ID,
			feature: "quota_test_managed",
			messages: [{ role: "user", content: "Тест лимита" }],
		});

		// 2nd managed call must fail with 429 AiQuotaExceededError
		await assert.rejects(
			() =>
				managedClient.createChatCompletion({
					organizationId: ORG_A_ID,
					feature: "quota_test_managed",
					messages: [{ role: "user", content: "Превышение лимита" }],
				}),
			(err: unknown) =>
				err instanceof AiQuotaExceededError &&
				err.statusCode === 429 &&
				err.usedTokens >= 120,
		);

		// BYOK call with explicit clinic apiKey MUST succeed even when platform quota exhausted
		const byokRes = await managedClient.createChatCompletion({
			organizationId: ORG_A_ID,
			feature: "quota_test_byok",
			apiKey: "clinic-byok-key-123",
			isByok: true,
			messages: [{ role: "user", content: "BYOK должен пройти" }],
		});
		assert.equal(byokRes.choices[0]?.message.content, "Готово.");

		const ledgerRows = await withTenantWriteCtx(ORG_A_ID, async (tx) =>
			tx
				.select()
				.from(aiUsageLedger)
				.where(eq(aiUsageLedger.organizationId, ORG_A_ID)),
		);
		assert.equal(ledgerRows.length, 2);
		assert.ok(ledgerRows.some((r) => r.isByok === false && r.promptTokens === 80));
		assert.ok(ledgerRows.some((r) => r.isByok === true));

		// budget=0 MUST fail-closed (never unlimited)
		await setClinicSetting(ORG_A_ID, "ai.llm.monthly_token_budget", 0);
		await assert.rejects(
			() =>
				managedClient.createChatCompletion({
					organizationId: ORG_A_ID,
					feature: "quota_zero_fail_closed",
					messages: [{ role: "user", content: "Нулевой бюджет" }],
				}),
			(err: unknown) =>
				err instanceof AiQuotaExceededError && err.statusCode === 429,
		);
	});
});
