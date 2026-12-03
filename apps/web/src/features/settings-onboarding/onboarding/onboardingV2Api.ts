import {
	clinicPublicLookupResponseSchema,
	generateUuidV7,
	onboardingV2AiPreviewBodySchema,
	onboardingV2ChecklistResponseSchema,
	onboardingV2CompleteBodySchema,
	onboardingV2MyProgressPatchSchema,
	onboardingV2MyProgressSchema,
	onboardingV2TrainingSandboxResponseSchema,
	type ClinicPublicLookupResponse,
	type OnboardingV2AiPreviewBody,
	type OnboardingV2ChecklistResponse,
	type OnboardingV2CompleteBody,
	type OnboardingV2MyProgress,
	type OnboardingV2MyProgressPatch,
	type OnboardingV2TrainingSandboxResponse,
} from "@dental/shared";
import { z } from "zod";
import { readApiErrorMessage, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import {
	onboardingV2AiPreviewResponseSchema,
	onboardingV2CompleteResponseSchema,
	onboardingV2SandboxPurgeResponseSchema,
	type OnboardingV2AiPreviewResponse,
	type OnboardingV2CompleteResponse,
	type OnboardingV2SandboxPurgeResponse,
} from "./onboardingV2Types";

const REGION_INN_TO_TIMEZONE: Readonly<Record<string, string>> = {
	"39": "Europe/Kaliningrad",
	"63": "Europe/Samara",
	"16": "Europe/Samara",
	"02": "Asia/Yekaterinburg",
	"59": "Asia/Yekaterinburg",
	"66": "Asia/Yekaterinburg",
	"72": "Asia/Yekaterinburg",
	"74": "Asia/Yekaterinburg",
	"86": "Asia/Yekaterinburg",
	"89": "Asia/Yekaterinburg",
	"55": "Asia/Omsk",
	"24": "Asia/Krasnoyarsk",
	"42": "Asia/Krasnoyarsk",
	"54": "Asia/Krasnoyarsk",
	"70": "Asia/Krasnoyarsk",
	"38": "Asia/Irkutsk",
	"03": "Asia/Irkutsk",
	"14": "Asia/Yakutsk",
	"25": "Asia/Vladivostok",
	"27": "Asia/Vladivostok",
	"49": "Asia/Magadan",
	"65": "Asia/Magadan",
	"41": "Asia/Kamchatka",
};

const ADDRESS_TIMEZONE_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
	[/калининград/i, "Europe/Kaliningrad"],
	[/самар|тольятти|казан|ижевск|ульяновск|саратов/i, "Europe/Samara"],
	[/екатеринбург|тюмен|челябинск|перм|уфа|сургут|нижневартовск/i, "Asia/Yekaterinburg"],
	[/омск/i, "Asia/Omsk"],
	[/новосибирск|красноярск|томск|кемеров|барнаул|новокузнецк/i, "Asia/Krasnoyarsk"],
	[/иркутск|улан-удэ/i, "Asia/Irkutsk"],
	[/якутск|благовещенск|чита/i, "Asia/Yakutsk"],
	[/владивосток|хабаровск/i, "Asia/Vladivostok"],
	[/магадан|южно-сахалинск/i, "Asia/Magadan"],
	[/петропавловск-камчатск|камчат/i, "Asia/Kamchatka"],
];

export function inferRussianTimezoneFromClinicRequisites(
	inn?: string | null,
	address?: string | null,
	fallback = "Europe/Moscow",
): string {
	const normalizedAddress = typeof address === "string" ? address.trim() : "";
	for (const [pattern, tz] of ADDRESS_TIMEZONE_HINTS) {
		if (pattern.test(normalizedAddress)) {
			return tz;
		}
	}
	const digits = typeof inn === "string" ? inn.replace(/\D/g, "") : "";
	if (digits.length >= 2) {
		const prefix = digits.slice(0, 2);
		const matched = REGION_INN_TO_TIMEZONE[prefix];
		if (matched) return matched;
	}
	return fallback;
}

async function parseValidatedJson<TSchema extends z.ZodTypeAny>(
	response: Response,
	schema: TSchema,
	fallbackError: string,
): Promise<z.infer<TSchema>> {
	if (!response.ok) {
		const message = await readApiErrorMessage(response, fallbackError);
		throw new Error(`${message} (HTTP ${response.status})`);
	}
	let rawBody: unknown;
	try {
		rawBody = await response.json();
	} catch (err: unknown) {
		throw new Error(
			`Сервер вернул некорректный JSON: ${err instanceof Error ? err.message : "ошибка разбора"}`,
		);
	}
	const unwrapped = unwrapApiEnvelope(rawBody);
	const parsed = schema.safeParse(unwrapped);
	if (!parsed.success) {
		throw new Error(`${fallbackError}: ответ сервера не соответствует контракту данных.`);
	}
	return parsed.data;
}

export async function fetchOnboardingChecklistV2(
	signal?: AbortSignal,
): Promise<OnboardingV2ChecklistResponse> {
	const response = await fetch("/api/onboarding/v2/checklist", {
		method: "GET",
		headers: denteClinicalReadHeaders(),
		...(signal ? { signal } : {}),
	});
	return parseValidatedJson(
		response,
		onboardingV2ChecklistResponseSchema,
		"Не удалось загрузить чеклист запуска клиники",
	);
}

export async function fetchOnboardingMyProgressV2(
	signal?: AbortSignal,
): Promise<OnboardingV2MyProgress> {
	const response = await fetch("/api/onboarding/v2/my-progress", {
		method: "GET",
		headers: denteClinicalReadHeaders(),
		...(signal ? { signal } : {}),
	});
	return parseValidatedJson(
		response,
		onboardingV2MyProgressSchema,
		"Не удалось загрузить персональный прогресс обучения",
	);
}

export async function patchOnboardingMyProgressV2(
	patch: OnboardingV2MyProgressPatch,
): Promise<OnboardingV2MyProgress> {
	const validatedBody = onboardingV2MyProgressPatchSchema.parse(patch);
	const response = await fetch("/api/onboarding/v2/my-progress", {
		method: "PATCH",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(validatedBody),
	});
	return parseValidatedJson(
		response,
		onboardingV2MyProgressSchema,
		"Не удалось сохранить прогресс обучения",
	);
}

export async function previewOnboardingAiSetupV2(
	body: OnboardingV2AiPreviewBody,
): Promise<OnboardingV2AiPreviewResponse> {
	const validatedBody = onboardingV2AiPreviewBodySchema.parse(body);
	const response = await fetch("/api/onboarding/v2/ai-preview", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(validatedBody),
	});
	return parseValidatedJson(
		response,
		onboardingV2AiPreviewResponseSchema,
		"Не удалось подготовить предпросмотр настройки клиники",
	);
}

export async function completeOnboardingV2(
	body: OnboardingV2CompleteBody,
): Promise<OnboardingV2CompleteResponse> {
	const validatedBody = onboardingV2CompleteBodySchema.parse(body);
	const response = await fetch("/api/onboarding/v2/complete", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(validatedBody),
	});
	return parseValidatedJson(
		response,
		onboardingV2CompleteResponseSchema,
		"Не удалось сохранить настройки запуска клиники",
	);
}

export async function createTrainingSandboxV2(): Promise<OnboardingV2TrainingSandboxResponse> {
	const response = await fetch("/api/onboarding/v2/training-sandbox", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({}),
	});
	return parseValidatedJson(
		response,
		onboardingV2TrainingSandboxResponseSchema,
		"Не удалось открыть учебную карточку пациента",
	);
}

export async function deleteTrainingSandboxV2(): Promise<OnboardingV2SandboxPurgeResponse> {
	const response = await fetch("/api/onboarding/v2/training-sandbox", {
		method: "DELETE",
		headers: denteClinicalMutationHeaders({
			"Idempotency-Key": generateUuidV7(),
		}),
	});
	return parseValidatedJson(
		response,
		onboardingV2SandboxPurgeResponseSchema,
		"Не удалось удалить учебную карточку",
	);
}

export async function lookupClinicByInnOrQueryV2(params: {
	readonly inn?: string | undefined;
	readonly clinicName?: string | undefined;
}): Promise<ClinicPublicLookupResponse> {
	const digits = params.inn ? params.inn.replace(/\D/g, "") : "";
	const trimmedName = params.clinicName?.trim() || "";
	const response = await fetch("/api/imports/smart/clinic-public-lookup", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
		}),
		body: JSON.stringify({
			...(digits ? { inn: digits } : {}),
			...(trimmedName ? { clinicName: trimmedName } : {}),
		}),
	});
	return parseValidatedJson(
		response,
		clinicPublicLookupResponseSchema,
		"Не удалось выполнить поиск реквизитов по ИНН",
	);
}
