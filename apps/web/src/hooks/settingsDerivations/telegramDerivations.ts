import {
	denteTelegramBotStatusSchema,
	denteTelegramChatLinkPublicSchema,
	denteTelegramFeatureSchema,
	denteTelegramLinkCodePublicSchema,
	denteTelegramMessagePreviewSchema,
	denteTelegramOutboxItemSchema,
	denteTelegramOutboxResponseSchema,
	denteTelegramVisualCardKeySchema,
	type DenteTelegramFeature,
} from "@dental/shared";
import { z } from "zod";
import { isPlainRecord } from "../../utils/typeGuards";
import type {
	TelegramFeaturePlan,
	TelegramInlineButtonRow,
	TelegramPostVisitCheckupDelayField,
	TelegramPostVisitCheckupDelayKey,
	TelegramVisualCardField,
} from "./types";

const telegramFeaturePlanSchema = z.object({
	enabledFeatures: z.array(denteTelegramFeatureSchema),
	patientSafeActions: z.array(z.string()),
	blockedByDefault: z.array(z.string()),
});

const telegramPostVisitDelayKeySchema = z.enum([
	"extraction",
	"implantation",
	"surgery_aftercare",
	"fixation_aftercare",
	"filling_restoration",
	"endo",
	"surgery",
	"local_anesthesia",
	"hygiene",
	"prosthetics",
	"orthodontics",
	"periodontology",
	"other",
]);

const telegramPostVisitDelayFieldSchema = z.object({
	key: telegramPostVisitDelayKeySchema,
	label: z.string(),
	help: z.string(),
});

const telegramVisualCardFieldSchema = z.object({
	key: denteTelegramVisualCardKeySchema,
	label: z.string(),
	placeholder: z.string(),
	help: z.string(),
});

const telegramInlineButtonRowSchema = z.array(
	z.object({
		text: z.string(),
		target: z.string(),
		kind: z.string(),
	}),
);

function parseArrayItems<T>(schema: z.ZodType<T>, raw: unknown): T[] {
	if (!Array.isArray(raw)) return [];
	const out: T[] = [];
	for (const item of raw) {
		const parsed = schema.safeParse(item);
		if (parsed.success) out.push(parsed.data);
	}
	return out;
}

function parseNullableSchema<T>(schema: z.ZodType<T>, raw: unknown): T | null {
	if (raw === null || raw === undefined) return null;
	const parsed = schema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

function readStringMap(raw: unknown): Record<string, string> {
	if (!isPlainRecord(raw)) return {};
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(raw)) {
		if (typeof value === "string") out[key] = value;
	}
	return out;
}

function buildTelegramFeatureHelpMap(raw: unknown): Record<DenteTelegramFeature, string> {
	const source = readStringMap(raw);
	return {
		appointment_reminders: source.appointment_reminders ?? "",
		appointment_confirmation: source.appointment_confirmation ?? "",
		patient_linking: source.patient_linking ?? "",
		pre_visit_intake: source.pre_visit_intake ?? "",
		document_ready_notice: source.document_ready_notice ?? "",
		tax_document_request: source.tax_document_request ?? "",
		payment_reminders: source.payment_reminders ?? "",
		post_visit_instructions: source.post_visit_instructions ?? "",
		recalls: source.recalls ?? "",
		review_requests: source.review_requests ?? "",
		staff_daily_digest: source.staff_daily_digest ?? "",
		staff_task_alerts: source.staff_task_alerts ?? "",
		callback_requests: source.callback_requests ?? "",
		voice_note_intake: source.voice_note_intake ?? "",
		secure_portal_links: source.secure_portal_links ?? "",
	};
}

function buildPostVisitDelayDrafts(
	raw: unknown,
): Record<TelegramPostVisitCheckupDelayKey, string> {
	const source = readStringMap(raw);
	return {
		extraction: source.extraction ?? "",
		implantation: source.implantation ?? "",
		surgery_aftercare: source.surgery_aftercare ?? "",
		fixation_aftercare: source.fixation_aftercare ?? "",
		filling_restoration: source.filling_restoration ?? "",
		endo: source.endo ?? "",
		surgery: source.surgery ?? "",
		local_anesthesia: source.local_anesthesia ?? "",
		hygiene: source.hygiene ?? "",
		prosthetics: source.prosthetics ?? "",
		orthodontics: source.orthodontics ?? "",
		periodontology: source.periodontology ?? "",
		other: source.other ?? "",
	};
}

export interface TelegramDerivationsParams {
	isTelegramLoading?: boolean;
	isTelegramSendingDue?: boolean;
	telegramSendingItemId?: string | null;
	telegramChatLinks?: unknown;
	telegramLinkCodes?: unknown;
	telegramPreview?: unknown;
	telegramOutbox?: unknown;
	visibleTelegramOutboxItems?: unknown;
	hiddenTelegramOutboxItemCount: number;
	telegramStatus?: unknown;
	telegramOutboxStatusFilterOptions?: string[];
	telegramOutboxTemplateFilterOptions?: string[];
	telegramInlineButtonKindLabels?: unknown;
	telegramFeaturePlan?: unknown;
	telegramEnabledFeaturesDraft?: unknown;
	telegramFeatureOptions?: unknown;
	telegramFeatureHelp?: unknown;
	telegramPostVisitCheckupDelayFields?: unknown;
	telegramPostVisitCheckupDelayDrafts?: unknown;
	telegramVisualCardFields?: unknown;
	telegramInlineButtonRowsFromReplyMarkup: (
		replyMarkup: Record<string, unknown> | null,
	) => unknown;
}

export function deriveTelegramSettings(params: TelegramDerivationsParams) {
	const {
		isTelegramLoading,
		isTelegramSendingDue,
		telegramSendingItemId,
		telegramChatLinks,
		telegramLinkCodes,
		telegramPreview,
		telegramOutbox,
		visibleTelegramOutboxItems,
		hiddenTelegramOutboxItemCount,
		telegramStatus,
		telegramOutboxStatusFilterOptions,
		telegramOutboxTemplateFilterOptions,
		telegramInlineButtonKindLabels,
		telegramFeaturePlan,
		telegramEnabledFeaturesDraft,
		telegramFeatureOptions,
		telegramFeatureHelp,
		telegramPostVisitCheckupDelayFields,
		telegramPostVisitCheckupDelayDrafts,
		telegramVisualCardFields,
		telegramInlineButtonRowsFromReplyMarkup,
	} = params;

	const _typedTelegramChatLinks = parseArrayItems(
		denteTelegramChatLinkPublicSchema,
		telegramChatLinks,
	);
	const _typedTelegramLinkCodes = parseArrayItems(
		denteTelegramLinkCodePublicSchema,
		telegramLinkCodes,
	);
	const _typedTelegramPreview =
		parseNullableSchema(denteTelegramMessagePreviewSchema, telegramPreview);
	const typedTelegramOutbox =
		parseNullableSchema(denteTelegramOutboxResponseSchema, telegramOutbox);
	const typedVisibleTelegramOutboxItems =
		parseArrayItems(denteTelegramOutboxItemSchema, visibleTelegramOutboxItems);
	const _telegramOutboxRemainingCount = typedTelegramOutbox
		? Math.max(
				0,
				typedTelegramOutbox.filteredCount -
					typedVisibleTelegramOutboxItems.length,
			)
		: hiddenTelegramOutboxItemCount;
	const _typedTelegramStatus = parseNullableSchema(
		denteTelegramBotStatusSchema,
		telegramStatus,
	);
	const _typedTelegramOutboxStatusFilterOptions =
		telegramOutboxStatusFilterOptions ?? [];
	const _typedTelegramOutboxTemplateFilterOptions =
		telegramOutboxTemplateFilterOptions ?? [];
	const _typedTelegramInlineButtonKindLabels: Record<string, string> =
		readStringMap(telegramInlineButtonKindLabels);
	const _typedTelegramFeaturePlan: TelegramFeaturePlan | null =
		parseNullableSchema(telegramFeaturePlanSchema, telegramFeaturePlan);
	const _typedTelegramEnabledFeaturesDraft: DenteTelegramFeature[] =
		parseArrayItems(denteTelegramFeatureSchema, telegramEnabledFeaturesDraft);
	const _typedTelegramFeatureOptions: DenteTelegramFeature[] = parseArrayItems(
		denteTelegramFeatureSchema,
		telegramFeatureOptions,
	);
	const _typedTelegramFeatureHelp: Record<DenteTelegramFeature, string> =
		buildTelegramFeatureHelpMap(telegramFeatureHelp);
	const _typedTelegramPostVisitCheckupDelayFields: TelegramPostVisitCheckupDelayField[] =
		parseArrayItems(
			telegramPostVisitDelayFieldSchema,
			telegramPostVisitCheckupDelayFields,
		);
	const _typedTelegramPostVisitCheckupDelayDrafts: Record<
		TelegramPostVisitCheckupDelayKey,
		string
	> = buildPostVisitDelayDrafts(telegramPostVisitCheckupDelayDrafts);
	const _typedTelegramVisualCardFields: TelegramVisualCardField[] =
		parseArrayItems(telegramVisualCardFieldSchema, telegramVisualCardFields);
	const _getTypedTelegramInlineButtonRows = (
		replyMarkup: Record<string, unknown> | null,
	): TelegramInlineButtonRow[] =>
		parseArrayItems(
			telegramInlineButtonRowSchema,
			telegramInlineButtonRowsFromReplyMarkup(replyMarkup),
		);

	const _telegramPreviewPatientGuidanceId = "telegram-preview-patient-guidance";
	const _telegramPreviewStaffGuidanceId = "telegram-preview-staff-guidance";
	const _telegramPreviewLoadingGuidanceId = "telegram-preview-loading-guidance";
	const _telegramOutboxSendGuidanceId = "telegram-outbox-send-guidance";

	const telegramOutboxBulkSendGuidance = isTelegramLoading
		? "Дождитесь загрузки очереди Telegram."
		: isTelegramSendingDue || telegramSendingItemId
			? "Дождитесь завершения текущей отправки Telegram."
			: !typedTelegramOutbox?.dueCount
				? "Сейчас нет сообщений, готовых к отправке."
				: "";

	return {
		_typedTelegramChatLinks,
		_typedTelegramLinkCodes,
		_typedTelegramPreview,
		typedTelegramOutbox,
		typedVisibleTelegramOutboxItems,
		_telegramOutboxRemainingCount,
		_typedTelegramStatus,
		_typedTelegramOutboxStatusFilterOptions,
		_typedTelegramOutboxTemplateFilterOptions,
		_typedTelegramInlineButtonKindLabels,
		_typedTelegramFeaturePlan,
		_typedTelegramEnabledFeaturesDraft,
		_typedTelegramFeatureOptions,
		_typedTelegramFeatureHelp,
		_typedTelegramPostVisitCheckupDelayFields,
		_typedTelegramPostVisitCheckupDelayDrafts,
		_typedTelegramVisualCardFields,
		_getTypedTelegramInlineButtonRows,
		_telegramPreviewPatientGuidanceId,
		_telegramPreviewStaffGuidanceId,
		_telegramPreviewLoadingGuidanceId,
		_telegramOutboxSendGuidanceId,
		telegramOutboxBulkSendGuidance,
	};
}
