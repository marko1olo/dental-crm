import assert from "node:assert";
import { describe, it } from "node:test";
import {
	buildDenteTelegramMessagePreviewData,
	renderDenteTelegramMessagePreview,
	inMemoryDomainState,
	type TelegramMessageContext,
} from "../routes/telegram/telegramCanonicalStore.js";
import { telegramSplitPhotoCaption } from "../routes/telegram/telegramOutboxDelivery.js";
import { TriageWizard } from "../routes/telegram/wizards/triageWizard.js";
import { freeTextReplyFor } from "../routes/telegram/wizards/freeTextRouter.js";
import { denteTelegramBotSettings } from "../routes/telegram/canonicalStore/telegramRuntimeDefaults.js";

describe("buildDenteTelegramMessagePreviewData", () => {
	const baseWarning = "base warning";

	it("should render appointment_reminder correctly", () => {
		const context: TelegramMessageContext = {
			clinicName: "MyClinic",
			appointmentTime: "tomorrow 10 AM",
			hasAppointment: true,
			portalUrl: "http://portal",
			reviewUrl: null,
			mapsUrl: null,
		};

		const preview = buildDenteTelegramMessagePreviewData(
			"appointment_reminder",
			context,
			baseWarning,
		);

		assert.strictEqual(preview.templateKind, "appointment_reminder");
		assert.ok(preview.text.includes("MyClinic tomorrow 10 AM"));
		assert.deepStrictEqual(preview.variablesUsed, [
			"clinicName",
			"appointmentTime",
		]);
	});

	it("should render appointment_confirmation correctly", () => {
		const context: TelegramMessageContext = {
			clinicName: "MyClinic",
			appointmentTime: "",
			hasAppointment: false,
			portalUrl: null,
			reviewUrl: null,
			mapsUrl: null,
		};

		const preview = buildDenteTelegramMessagePreviewData(
			"appointment_confirmation",
			context,
			baseWarning,
		);

		assert.strictEqual(preview.templateKind, "appointment_confirmation");
		assert.ok(preview.text.includes("Напоминание о записи от MyClinic"));
		assert.deepStrictEqual(preview.variablesUsed, ["clinicName"]);
	});

	it("should render staff_daily_digest correctly", () => {
		const context: TelegramMessageContext = {
			clinicName: "MyClinic",
			appointmentTime: "",
			hasAppointment: false,
			portalUrl: null,
			reviewUrl: null,
			mapsUrl: null,
			staffRoleLabel: "администратор",
			appointmentCount: 5,
			openTaskCount: 3,
			urgentTaskCount: 1,
		};

		const preview = buildDenteTelegramMessagePreviewData(
			"staff_daily_digest",
			context,
			baseWarning,
		);

		assert.strictEqual(preview.templateKind, "staff_daily_digest");
		assert.ok(preview.text.includes('роли "администратор"'));
		assert.ok(preview.text.includes("приемов 5"));
		assert.ok(preview.text.includes("задач 3"));
		assert.ok(preview.text.includes("срочных 1"));
		assert.deepStrictEqual(preview.variablesUsed, [
			"staffRole",
			"appointmentCount",
			"openTaskCount",
			"urgentTaskCount",
		]);
	});

	it("should format missing portal gracefully for payment_reminder_notice", () => {
		const context: TelegramMessageContext = {
			clinicName: "MyClinic",
			appointmentTime: "",
			hasAppointment: false,
			portalUrl: null,
			reviewUrl: null,
			mapsUrl: null,
		};

		const preview = buildDenteTelegramMessagePreviewData(
			"payment_reminder_notice",
			context,
			baseWarning,
		);
		assert.strictEqual(
			preview.text,
			"У клиники есть вопрос по оплате. Свяжитесь с MyClinic.",
		);
		assert.deepStrictEqual(preview.variablesUsed, ["clinicName"]);
	});

	it("should omit DENTE branding across all templates, preview, split caption, and handle blank clinicName", () => {
		const emptyContext: TelegramMessageContext = {
			clinicName: "   ",
			appointmentTime: "завтра в 10:00",
			hasAppointment: true,
			portalUrl: null,
			reviewUrl: null,
			mapsUrl: null,
			staffRoleLabel: "администратор",
			appointmentCount: 2,
			openTaskCount: 1,
			urgentTaskCount: 0,
		};

		const kinds = [
			"appointment_reminder",
			"appointment_confirmation",
			"payment_reminder_notice",
			"staff_daily_digest",
			"recall_notice",
		] as const;

		for (const kind of kinds) {
			const res = buildDenteTelegramMessagePreviewData(kind, emptyContext, baseWarning);
			assert.doesNotMatch(res.text, /\bDENTE\b/i, `${kind} must not leak DENTE brand`);
			assert.strictEqual(res.text.includes("  "), false, `${kind} must not produce double spaces for blank clinicName`);
		}

		const rendered = renderDenteTelegramMessagePreview(
			{ templateKind: "recall_notice" },
			denteTelegramBotSettings,
			{
				...inMemoryDomainState,
				clinicProfile: { ...inMemoryDomainState.clinicProfile, clinicName: "Белая Улыбка" },
			},
		);
		assert.strictEqual(rendered.text, "Оповещение клиники Белая Улыбка.");
		assert.doesNotMatch(rendered.text, /\bDENTE\b/i);

		assert.strictEqual(telegramSplitPhotoCaption, "Сообщение клиники. Полный текст ниже.");
		assert.doesNotMatch(telegramSplitPhotoCaption, /\bDENTE\b/i);
	});

	it("should propagate escaped clinicName through TriageWizard and freeTextReplyFor without DENTE leak", async () => {
		const settings = { ...denteTelegramBotSettings, enabledFeatures: [] };
		const root = TriageWizard.getRootTriageReply(settings, "Улыбка <Плюс>");
		const calc = TriageWizard.getCalculatorReply(settings, "Улыбка <Плюс>");
		const aesthetic = TriageWizard.getAestheticReply(settings, "Улыбка <Плюс>");
		const kids = TriageWizard.getKidsReply(settings, "Улыбка <Плюс>");

		for (const pkg of [root, calc, aesthetic, kids]) {
			assert.ok(pkg.text?.includes("клиники «Улыбка &lt;Плюс&gt;»"));
			assert.strictEqual(pkg.text?.includes("<Плюс>"), false);
			assert.strictEqual(pkg.text?.includes("&amp;lt;"), false);
			assert.doesNotMatch(pkg.text ?? "", /\bDENTE\b/i);
		}

		const routedCalc = await freeTextReplyFor(settings, null, "сколько стоит", {
			clinicName: "Денталь",
		});
		assert.ok(routedCalc.text?.includes("клиники «Денталь»"));
		assert.doesNotMatch(routedCalc.text ?? "", /\bDENTE\b/i);

		const routedFallback = await freeTextReplyFor(settings, null, "непонятное сообщение", {
			clinicName: "Денталь",
		});
		assert.doesNotMatch(routedFallback.text ?? "", /\bDENTE\b/i);
		assert.ok(routedFallback.text?.includes("Сообщение получено."));
	});
});
