import {
	clinicPublicLookupResponseSchema,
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
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { z } from "zod";
import { settingsGetJson, settingsMutateJson } from "../../../services/settingsApi";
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
	"16": "Europe/Moscow",
	"63": "Europe/Samara",
	"73": "Europe/Samara",
	"18": "Europe/Samara",
	"64": "Europe/Samara",
	"30": "Europe/Samara",
	"02": "Asia/Yekaterinburg",
	"45": "Asia/Yekaterinburg",
	"56": "Asia/Yekaterinburg",
	"59": "Asia/Yekaterinburg",
	"66": "Asia/Yekaterinburg",
	"72": "Asia/Yekaterinburg",
	"74": "Asia/Yekaterinburg",
	"86": "Asia/Yekaterinburg",
	"89": "Asia/Yekaterinburg",
	"55": "Asia/Omsk",
	"54": "Asia/Novosibirsk",
	"70": "Asia/Tomsk",
	"24": "Asia/Krasnoyarsk",
	"42": "Asia/Krasnoyarsk",
	"22": "Asia/Krasnoyarsk",
	"38": "Asia/Irkutsk",
	"03": "Asia/Irkutsk",
	"14": "Asia/Yakutsk",
	"28": "Asia/Yakutsk",
	"75": "Asia/Yakutsk",
	"25": "Asia/Vladivostok",
	"27": "Asia/Vladivostok",
	"49": "Asia/Magadan",
	"65": "Asia/Magadan",
	"41": "Asia/Kamchatka",
};

const ADDRESS_TIMEZONE_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
	[/калининград/i, "Europe/Kaliningrad"],
	[/самар|тольятти|ижевск|ульяновск|саратов|астрахан/i, "Europe/Samara"],
	[/екатеринбург|тюмен|челябинск|перм|(?<![а-яё])уф(?:а|е|ы|у)(?![а-яё])|сургут|нижневартовск|магнитогорск|курган|оренбург/i, "Asia/Yekaterinburg"],
	[/(?<![а-яё])омск/i, "Asia/Omsk"],
	[/новосибирск/i, "Asia/Novosibirsk"],
	[/томск/i, "Asia/Tomsk"],
	[/красноярск|кемеров|барнаул|новокузнецк/i, "Asia/Krasnoyarsk"],
	[/иркутск|улан-удэ/i, "Asia/Irkutsk"],
	[/якутск|благовещенск|чита/i, "Asia/Yakutsk"],
	[/владивосток|хабаровск/i, "Asia/Vladivostok"],
	[/магадан|южно-сахалинск/i, "Asia/Magadan"],
	[/петропавловск-камчатск|камчат/i, "Asia/Kamchatka"],
	[/казан|татарстан|набережные челны|чебоксар|йошкар-ол|москв|петербург|спб|питер|сочи|краснодар|ростов|воронеж|нижний новгород|ярославл|тула|рязан|калуга|твер|смоленск|брянск|курск|белгород|орел|орёл|липецк|тамбов|архангельск|мурманск|петрозаводск|великий новгород|псков|вологда|кострома|иванов|владимир|ставропол|махачкал|грозн|владикавказ|нальчик|симферопол|севастопол/i, "Europe/Moscow"],
];

const NON_RU_ADDRESS_HINT_RE =
	/(?<![а-яёa-z])(казахстан|алматы|астана|шымкент|караганд|актобе|узбекистан|ташкент|самарканд|бухара|германи|берлин|мюнхен|франкфурт|гамбург|дубай|абу-даби|оаэ|беларусь|минск|грузи|тбилиси|армени|ереван|кыргызстан|бишкек|турци|стамбул|анталия|kazakhstan|almaty|astana|shymkent|uzbekistan|tashkent|germany|berlin|munich|dubai|uae|belarus|minsk|georgia|tbilisi|armenia|yerevan|kyrgyzstan|bishkek|turkey|istanbul)(?![а-яёa-z])/i;

export function inferRussianTimezoneFromClinicRequisites(
	inn?: string | null,
	address?: string | null,
	fallback: string = DEFAULT_CLINIC_TIMEZONE,
	countryCode?: string | null,
): string {
	const normalizedCountry =
		typeof countryCode === "string" && countryCode.trim().length > 0
			? countryCode.trim().toUpperCase()
			: null;
	if (normalizedCountry && normalizedCountry !== "RU") {
		return fallback;
	}
	const normalizedAddress = typeof address === "string" ? address.trim() : "";
	if (!normalizedCountry && NON_RU_ADDRESS_HINT_RE.test(normalizedAddress)) {
		return fallback;
	}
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

function zodValidator<TSchema extends z.ZodTypeAny>(schema: TSchema) {
	return (data: unknown): { readonly success: true; readonly data: z.infer<TSchema> } | { readonly success: false } =>
		schema.safeParse(data);
}

export async function fetchOnboardingChecklistV2(
	signal?: AbortSignal,
): Promise<OnboardingV2ChecklistResponse> {
	return settingsGetJson(
		"/api/onboarding/v2/checklist",
		zodValidator(onboardingV2ChecklistResponseSchema),
		{ ...(signal ? { signal } : {}) },
		"Не удалось загрузить чеклист запуска клиники",
	);
}

export async function fetchOnboardingMyProgressV2(
	signal?: AbortSignal,
): Promise<OnboardingV2MyProgress> {
	return settingsGetJson(
		"/api/onboarding/v2/my-progress",
		zodValidator(onboardingV2MyProgressSchema),
		{ ...(signal ? { signal } : {}) },
		"Не удалось загрузить персональный прогресс обучения",
	);
}

export async function patchOnboardingMyProgressV2(
	patch: OnboardingV2MyProgressPatch,
): Promise<OnboardingV2MyProgress> {
	const validatedBody = onboardingV2MyProgressPatchSchema.parse(patch);
	return settingsMutateJson(
		"PATCH",
		"/api/onboarding/v2/my-progress",
		validatedBody,
		zodValidator(onboardingV2MyProgressSchema),
		undefined,
		"Не удалось сохранить прогресс обучения",
	);
}

export async function previewOnboardingAiSetupV2(
	body: OnboardingV2AiPreviewBody,
): Promise<OnboardingV2AiPreviewResponse> {
	const validatedBody = onboardingV2AiPreviewBodySchema.parse(body);
	return settingsMutateJson(
		"POST",
		"/api/onboarding/v2/ai-preview",
		validatedBody,
		zodValidator(onboardingV2AiPreviewResponseSchema),
		undefined,
		"Не удалось подготовить предпросмотр настройки клиники",
	);
}

export async function completeOnboardingV2(
	body: OnboardingV2CompleteBody,
): Promise<OnboardingV2CompleteResponse> {
	const validatedBody = onboardingV2CompleteBodySchema.parse(body);
	return settingsMutateJson(
		"POST",
		"/api/onboarding/v2/complete",
		validatedBody,
		zodValidator(onboardingV2CompleteResponseSchema),
		undefined,
		"Не удалось сохранить настройки запуска клиники",
	);
}

export async function createTrainingSandboxV2(): Promise<OnboardingV2TrainingSandboxResponse> {
	return settingsMutateJson(
		"POST",
		"/api/onboarding/v2/training-sandbox",
		{},
		zodValidator(onboardingV2TrainingSandboxResponseSchema),
		undefined,
		"Не удалось открыть учебную карточку пациента",
	);
}

export async function deleteTrainingSandboxV2(): Promise<OnboardingV2SandboxPurgeResponse> {
	return settingsMutateJson(
		"DELETE",
		"/api/onboarding/v2/training-sandbox",
		undefined,
		zodValidator(onboardingV2SandboxPurgeResponseSchema),
		undefined,
		"Не удалось удалить учебную карточку",
	);
}

export async function lookupClinicByInnOrQueryV2(params: {
	readonly inn?: string | undefined;
	readonly clinicName?: string | undefined;
}): Promise<ClinicPublicLookupResponse> {
	const digits = params.inn ? params.inn.replace(/\D/g, "") : "";
	const trimmedName = params.clinicName?.trim() || "";
	return settingsMutateJson(
		"POST",
		"/api/settings/v2/clinic-public-lookup",
		{
			...(digits ? { inn: digits } : {}),
			...(trimmedName ? { clinicName: trimmedName } : {}),
		},
		zodValidator(clinicPublicLookupResponseSchema),
		undefined,
		"Не удалось выполнить поиск реквизитов по ИНН",
	);
}
