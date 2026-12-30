import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildFnsQrString,
	processOfflineFiscalBatch,
	type OfflineQueueFiscalItem,
} from "../fiscal/offlineFiscalBatchReconciler.js";
import { OperatorHandoverService } from "../messaging/omnichannel/operatorHandoverService.js";
import type { BotDialogContext, OmnichannelChannel } from "../messaging/omnichannel/types.js";
import {
	DYNAMIC_MESSAGE_MACROS,
	getDefaultMacroPreviewValues,
} from "../communications/messageTemplates.js";
import { REPRESENTATIVE_DOCUMENT_TEMPLATE_VARIABLES } from "../documents/templateVariables/representativeVariables.js";

const EMOJI_RE = /\p{Extended_Pictographic}/u;
const HANDOVER_ID_RE = /^ho_\d+_[0-9a-z]{6}$/;

function createSampleContext(channel: OmnichannelChannel = "telegram"): BotDialogContext {
	const now = Date.now();
	return {
		dialogId: "dlg-batch113-test",
		organizationId: "org-batch113-test",
		patientPhone: "+79990001122",
		patientName: "Петрова Анна",
		channel,
		currentState: "idle",
		history: [
			{ role: "patient", text: "Здравствуйте", timestamp: now - 10_000 },
		],
		handoverActive: false,
		createdAt: now - 10_000,
		updatedAt: now - 10_000,
		sessionExpiresAt: now + 60_000,
	};
}

function createSampleFiscalItems(): readonly OfflineQueueFiscalItem[] {
	return [
		{
			id: "batch113-income-1",
			paymentId: "pay-batch113-1",
			patientId: "pat-batch113-1",
			timestampIso: "2026-12-30T10:15:00.000Z",
			operationType: "income",
			items: [{ name: "Осмотр", priceRub: 1500, quantity: 1 }],
			tenders: { cashRub: 1500 },
		},
		{
			id: "batch113-return-1",
			paymentId: "pay-batch113-2",
			patientId: "pat-batch113-2",
			timestampIso: "2026-12-30T11:30:00.000Z",
			operationType: "income_return",
			items: [{ name: "Возврат", priceRub: 500, quantity: 1 }],
			tenders: { cardRub: 500 },
		},
	];
}

describe("Batch113 6G: Offline Batch fnSerial, Handover Copy/CSPRNG & Template Examples", () => {
	it("1. processOfflineFiscalBatch omits fake fnSerial and empty fn=& when unset or blank", () => {
		const items = createSampleFiscalItems();

		for (const badFn of [undefined, "", "   "]) {
			const res = processOfflineFiscalBatch(
				items,
				badFn === undefined ? {} : { fnSerial: badFn },
			);
			assert.equal(res.processedCount, 2);
			for (const receipt of res.processedReceipts) {
				assert.equal(receipt.fnsQrString, "");
				assert.equal(receipt.fnsQrString.includes("9960440301849210"), false);
				assert.equal(receipt.fnsQrString.includes("fn=&"), false);
			}
			for (const shift of res.shifts) {
				assert.equal(shift.zReport.zReportTapeText58mm.includes("9960440301849210"), false);
				assert.equal(shift.zReport.zReportTapeText80mm.includes("9960440301849210"), false);
				assert.equal(shift.zReport.zReportTapeText58mm.includes("ФН:"), false);
			}
		}

		// Direct buildFnsQrString rejects blank fnSerial
		assert.equal(
			buildFnsQrString({
				issuedAtIso: "2026-12-30T10:15:00.000Z",
				totalRubFormatted: "1500.00",
				fnSerial: "",
				fiscalDocNumber: 1001,
				fiscalSign: "1234567890",
				operationType: "income",
			}),
			"",
		);
		assert.equal(
			buildFnsQrString({
				issuedAtIso: "2026-12-30T10:15:00.000Z",
				totalRubFormatted: "1500.00",
				fnSerial: "   ",
				fiscalDocNumber: 1001,
				fiscalSign: "1234567890",
				operationType: "income",
			}),
			"",
		);
	});

	it("2. processOfflineFiscalBatch preserves explicit fnSerial 1:1 (including trimmed whitespace)", () => {
		const items = createSampleFiscalItems();
		const res = processOfflineFiscalBatch(items, {
			fnSerial: "  7380440700123456  ",
			startingFiscalDocNumber: 2001,
		});

		assert.equal(res.processedCount, 2);
		const [income, ret] = res.processedReceipts;
		assert.ok(income && ret);
		assert.match(
			income.fnsQrString,
			/^t=\d{8}T\d{4}&s=1500\.00&fn=7380440700123456&i=2001&fp=\d{10}&n=1$/,
		);
		assert.match(
			ret.fnsQrString,
			/^t=\d{8}T\d{4}&s=500\.00&fn=7380440700123456&i=2002&fp=\d{10}&n=2$/,
		);
		assert.equal(income.fnsQrString.includes("9960440301849210"), false);
		assert.ok(res.shifts[0]?.zReport.zReportTapeText58mm.includes("7380440700123456"));
	});

	it("3. OperatorHandoverService generates unique CSPRNG IDs, clean sentence case, zero emoji, and proper urgency", () => {
		const cases: ReadonlyArray<{
			readonly channel: OmnichannelChannel;
			readonly reason: "pain_emergency" | "explicit_request" | "complex_medical_question" | "unrecognized_intent";
			readonly expectedUrgency: "critical" | "high" | "normal";
			readonly expectedTitle: string;
			readonly message: string;
		}> = [
			{
				channel: "telegram",
				reason: "pain_emergency",
				expectedUrgency: "critical",
				expectedTitle: "Экстренно: острая боль — обращение в Telegram",
				message: "Резко заболел зуб",
			},
			{
				channel: "whatsapp",
				reason: "explicit_request",
				expectedUrgency: "high",
				expectedTitle: "Высокий приоритет — обращение в WhatsApp",
				message: "Соедините с администратором",
			},
			{
				channel: "maxibot",
				reason: "complex_medical_question",
				expectedUrgency: "high",
				expectedTitle: "Высокий приоритет — обращение в MAX",
				message: "Уточнить по плану протезирования",
			},
			{
				channel: "vk",
				reason: "unrecognized_intent",
				expectedUrgency: "normal",
				expectedTitle: "Обычное обращение — обращение в ВКонтакте",
				message: "Нужна помощь",
			},
			{
				channel: "sms",
				reason: "unrecognized_intent",
				expectedUrgency: "normal",
				expectedTitle: "Обычное обращение — обращение в SMS",
				message: "Перезвоните",
			},
		];

		const seenIds = new Set<string>();
		for (const c of cases) {
			const ctx = createSampleContext(c.channel);
			const res = OperatorHandoverService.createHandoverRequest(ctx, c.reason, c.message);

			assert.equal(res.status, "escalated");
			assert.equal(res.dialogId, ctx.dialogId);
			assert.equal(res.notificationPayload.urgency, c.expectedUrgency);
			assert.equal(res.notificationPayload.channel, c.channel);
			assert.equal(res.notificationPayload.title, c.expectedTitle);
			assert.equal(ctx.handoverActive, true);
			assert.equal(ctx.currentState, "handover_operator");

			assert.match(res.handoverId, HANDOVER_ID_RE);
			assert.equal(seenIds.has(res.handoverId), false, `Duplicate handoverId: ${res.handoverId}`);
			seenIds.add(res.handoverId);

			for (const text of [res.notificationPayload.title, res.notificationPayload.body, res.botAutoReply]) {
				assert.equal(EMOJI_RE.test(text), false, `Emoji leaked in: ${text}`);
			}
			for (const bannedShout of ["ЭКСТРЕННО", "ОСТРАЯ БОЛЬ", "ВЫСОКИЙ ПРИОРИТЕТ", "CITO", "TELEGRAM", "WHATSAPP", "MAXIBOT"]) {
				assert.equal(res.notificationPayload.title.includes(bannedShout), false, `ALL-CAPS leak: ${bannedShout}`);
			}
		}

		// Explicit consecutive uniqueness check on identical context shape
		const first = OperatorHandoverService.createHandoverRequest(
			createSampleContext("telegram"),
			"pain_emergency",
			"Боль",
		);
		const second = OperatorHandoverService.createHandoverRequest(
			createSampleContext("telegram"),
			"pain_emergency",
			"Боль",
		);
		assert.notEqual(first.handoverId, second.handoverId);
		assert.equal(first.botAutoReply.includes("немедленно"), false);
		assert.ok(first.botAutoReply.includes("дежурному администратору"));
	});

	it("4. OperatorHandoverService lifecycle messages use correct Russian ё orthography", () => {
		const ctx = createSampleContext("whatsapp");
		const taken = OperatorHandoverService.takeoverByOperator(ctx, "op-1", "Мария");
		assert.equal(taken.success, true);
		assert.equal(ctx.handoverActive, true);
		assert.equal(ctx.operatorId, "op-1");
		assert.ok(taken.message.includes("отключён"));
		assert.equal(taken.message.includes("отключен"), false);

		const released = OperatorHandoverService.releaseToBot(ctx);
		assert.equal(released.success, true);
		assert.equal(ctx.handoverActive, false);
		assert.equal(ctx.operatorId, undefined);
		assert.equal(ctx.currentState, "idle");
		assert.ok(released.message.includes("переведён"));
		assert.equal(released.message.includes("переведен"), false);
		assert.equal(released.message.includes("авто-бота"), false);

		const lastEntry = ctx.history[ctx.history.length - 1];
		assert.ok(lastEntry?.text.includes("возвращён"));
		assert.equal(lastEntry?.text.includes("возвращен"), false);
	});

	it("5. Message template macros and representative variable examples contain zero Arbat or fake fnSerial", () => {
		const previewDefaults = getDefaultMacroPreviewValues();
		assert.ok(previewDefaults["clinic_address"] && previewDefaults["clinic_address"].length > 0);
		assert.equal(previewDefaults["clinic_address"].includes("Арбат"), false);
		assert.equal(previewDefaults["address"]?.includes("Арбат"), false);

		for (const macro of DYNAMIC_MESSAGE_MACROS) {
			assert.equal(macro.example.includes("Арбат"), false, `Macro ${macro.key} leaked Арбат`);
			assert.equal(macro.example.includes("9960440301849210"), false, `Macro ${macro.key} leaked fake fnSerial`);
		}

		const repRegAddress = REPRESENTATIVE_DOCUMENT_TEMPLATE_VARIABLES.find(
			(v) => v.token === "Представитель.АдресРегистрации",
		);
		assert.ok(repRegAddress);
		assert.ok(repRegAddress.exampleValue.length > 0);
		assert.equal(repRegAddress.exampleValue.includes("Арбат"), false);

		for (const v of REPRESENTATIVE_DOCUMENT_TEMPLATE_VARIABLES) {
			assert.equal(v.exampleValue.includes("Арбат"), false, `Variable ${v.token} leaked Арбат`);
			assert.equal(v.exampleValue.includes("9960440301849210"), false, `Variable ${v.token} leaked fake fnSerial`);
		}
	});
});
