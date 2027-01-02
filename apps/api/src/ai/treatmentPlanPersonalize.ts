import type { TreatmentPlanPayload } from "@dental/shared";

import {
	getProviderKeyPoolSummary,
	keyRetryLimit,
	numberFromEnv,
	providerHttpError,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	selectProviderKey,
	shouldTryNextProviderKey,
	type SpeechProviderKeyCandidate,
} from "../speech/keyPool.js";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	getActiveAiPrivacyContext,
	resolveCurrentOrganizationId,
} from "./privacy/index.js";
import { agentRouterClient } from "./agentRouterClient.js";
import { SEED_MODEL_MANIFEST_V2 } from "./modelManifestV2.js";
import {
	resolveActivePreferredModelForProvider,
	resolveGeminiGroqManifestCascade,
	resolvePreferredManifestModel,
} from "./router/manifestCascadeHelper.js";
import {
	extractHttpStatusFromError,
	resolveConfiguredRfFallbackTarget,
} from "./router/rfProviderAdapters.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { isPlainRecord, parseJsonStringSafe } from "../lib/safeHttpJson.js";
import {
	isDirectProviderFallbackAllowed,
	resolveSealedGatewayBaseUrl,
} from "./sealedGatewayTransport.js";

const logger = createApiLogger("treatmentPlanPersonalize");

export type SpeechPolishProvider =
	| "none"
	| "openai"
	| "groq"
	| "gemini"
	| "custom"
	| "yandexgpt"
	| "gigachat"
	| "ollama";

export type AIPlanNeuralConfig = {
	neuralEnabled: boolean;
	provider: SpeechPolishProvider;
	baseUrl: string | null;
	explicitApiKey: string | null;
	keyProviderId: "openai_transcribe" | "groq_whisper" | "google_speech" | null;
	modelName: string | null;
};

interface OpenAiErrorResponse {
	error?: {
		message?: string;
	};
}

interface OpenAiCompletionResponse {
	choices?: Array<{
		message?: {
			content?: string;
		};
	}>;
}

export interface ClinicalScenarioPlan {
	readonly title: string;
	readonly description: string;
	readonly materials: string;
	readonly estimatedTotalRub: number;
	readonly warrantyYears: number;
	readonly advantages: readonly string[];
}

export interface PersonalizedPlanResult {
	patientFriendlyExplanation: string;
	patientHygieneAdvice: string;
	alternatives?: string[];
	risksAndLimitations?: string[];
	prognosisAndLimits?: string;
	controlPlan?: string;
	scenarios?: {
		readonly economy: ClinicalScenarioPlan;
		readonly optimum: ClinicalScenarioPlan;
		readonly premium: ClinicalScenarioPlan;
	};
}

export interface PlanContextSummary {
	readonly hasOrtho?: boolean | undefined;
	readonly hasSurgery?: boolean | undefined;
	readonly hasTherapy?: boolean | undefined;
	readonly hasHygiene?: boolean | undefined;
}

export function extractPlanContextSummary(payload: TreatmentPlanPayload): PlanContextSummary {
	const text = `${payload.clinicalReason ?? ""} ${payload.diagnosisSummary ?? ""}`.toLowerCase();
	const hasOrtho = /коронк|протез|винир|циркон|мост|ортопед/i.test(text);
	const hasSurgery = /имплант|удален|синус|костн|хирург/i.test(text);
	const hasTherapy = /кариес|пульпит|периодонтит|пломб|реставрац|терапи/i.test(text);
	const hasHygiene = /гигиен|чистк|налет|камень/i.test(text);
	return { hasOrtho, hasSurgery, hasTherapy, hasHygiene };
}

export function buildDeterministicClinicalScenarios(
	baseTotalRub: number | undefined,
	context?: PlanContextSummary | undefined,
): {
	readonly economy: ClinicalScenarioPlan;
	readonly optimum: ClinicalScenarioPlan;
	readonly premium: ClinicalScenarioPlan;
} {
	const validBase = Math.max(0, Math.round(baseTotalRub ?? 0));
	const economyTotal = Math.round(validBase * 0.7);
	const optimumTotal = validBase;
	const premiumTotal = Math.round(validBase * 1.5);

	const hasOrtho = context?.hasOrtho ?? false;
	const hasSurgery = context?.hasSurgery ?? false;

	if (!hasOrtho && !hasSurgery) {
		return {
			economy: {
				title: "Эконом: Базовая терапевтическая санация",
				description:
					"Ликвидация кариозных поражений и воспалений: проверенные светоотверждаемые композиты, стандартная эндодонтия.",
				materials: "Светоотверждаемый микрогибридный композит, стандартный эндодонтический силер",
				estimatedTotalRub: economyTotal,
				warrantyYears: 1,
				advantages: [
					"Доступная стоимость при 100% санации полости рта",
					"Проверенные временем надежные пломбировочные материалы",
					"Полное устранение очагов инфекции, кариеса и боли",
				],
			},
			optimum: {
				title: "Оптимум: Золотой стандарт эстетической терапии",
				description:
					"Высокоточная анатомическая реставрация зубов по современным протоколам: наногибридный композит с подбором прозрачности эмали.",
				materials: "Наногибридный композит с подбором прозрачности эмали, машинные никель-титановые файлы",
				estimatedTotalRub: optimumTotal,
				warrantyYears: 3,
				advantages: [
					"Естественная анатомическая форма бугров и фиссур зуба",
					"Высокая цветостабильность и незаметная граница пломба-зуб",
					"Оптимальный баланс прочности, долговечности и эстетики",
				],
			},
			premium: {
				title: "Премиум: Художественная микрореставрация под увеличением",
				description:
					"Премиальная художественная реставрация под дентальным микроскопом: послойное моделирование мамелонов, индивидуальные красители.",
				materials: "Нанокомпозит с послойной оптической имитацией эмали и дентина, дентальный микроскоп, коффердам",
				estimatedTotalRub: premiumTotal,
				warrantyYears: 5,
				advantages: [
					"Максимальная оптическая глубина цвета, неотличимая от живой эмали",
					"Идеальная микроструктура поверхности с зеркальной полировкой",
					"Безупречная герметичность и максимальный срок службы реставрации",
				],
			},
		};
	}

	return {
		economy: {
			title: "Эконом: Базовая функциональная реабилитация",
			description:
				"Функциональное восстановление жевания: надежная металлокерамика, стандартные светоотверждаемые композиты, проверенная базовая имплантация.",
			materials: "Кобальто-хромовый сплав с керамической облицовкой, микрогибридный композит, титан Grade 4",
			estimatedTotalRub: economyTotal,
			warrantyYears: 1,
			advantages: [
				"Доступная стоимость при 100% санации полости рта",
				"Проверенные временем надежные материалы",
				"Полное устранение очагов инфекции и боли",
			],
		},
		optimum: {
			title: "Оптимум: Золотой стандарт доказательной стоматологии",
			description:
				"Высокоточное лечение по современным протоколам: цельный диоксид циркония (CAD/CAM), эндодонтия под микроскопом, гидрофильные имплантаты с пескоструйно-травленой поверхностью.",
			materials: "Многослойный диоксид циркония (CAD/CAM), наногибридный композит, титановый имплантат с микрошероховатой поверхностью",
			estimatedTotalRub: optimumTotal,
			warrantyYears: 3,
			advantages: [
				"Идеальное краевое прилегание коронок на фрезерном станке (до 15 мкм)",
				"Биоинертность и отсутствие аллергических реакций десны",
				"Оптимальный баланс прочности, долговечности и эстетики",
			],
		},
		premium: {
			title: "Премиум: Бескомпромиссная эстетика и цифровая навигация",
			description:
				"Премиальная цифровая реабилитация: виниры и коронки из прессованной стеклокерамики с индивидуальной послойной облицовкой, навигационные 3D шаблоны, имплантаты премиальной линейки с ускоренной остеоинтеграцией.",
			materials: "Прессованная стеклокерамика, индивидуальный циркониевый абатмент, титан-циркониевый сплав с гидрофильной поверхностью",
			estimatedTotalRub: premiumTotal,
			warrantyYears: 5,
			advantages: [
				"Максимальная оптическая глубина цвета, неотличимая от живой эмали",
				"3D навигационный хирургический шаблон для точности имплантации 0.1 мм",
				"Ускоренная гидрофильная остеоинтеграция за 3-4 недели",
			],
		},
	};
}

// ============================================================
// DEFAULT_HYGIENE_GUIDELINES — клиника DENTE
// ============================================================
const DEFAULT_HYGIENE_GUIDELINES = `
- Здоровые зубы — это 90% вашей работы дома и 10% работы врача.
- УТРО: Сначала ЗАВТРАК (до еды можно прополоскать рот водой). Чистим зубы щёткой (3-4 мин) выметающими движениями "от десны к краю зуба" (от красного к белому). Пасты — с горошину (избыток пены мешает чистке механически). В конце чистим язык скребком. Контроль: проводим языком — зубы должны быть гладкими, как стекло.
- ДНЁМ: После еды жевательная резинка без сахара (с ксилитом) на 10-15 минут для нормализации кислотности. Ополаскиватель с фтором — сразу после чистки; без фтора (для свежести) — после перекусов.
- ВЕЧЕР (важнейший этап): Сначала зубная нить (флосс) и межзубные ершики — щётка не чистит контактные зоны, а именно там начинается 90% кариеса! Затем ирригатор (вымывает остатки, массирует дёсны; обязателен при коронках, мостах и имплантах — без него шов коронка-зуб собирает налёт). Финальная чистка щёткой (3-4 мин): пасту сплюнуть, рот водой НЕ полоскать — оставить фтор на зубах на всю ночь. По желанию: нанести реминерализующий гель с кальцием и фосфатами на 30 мин перед сном.
- СРЕДСТВА: Звуковая или мануальная щётка, жёсткость строго средняя или мягкая (жёсткие щётки стирают эмаль!), менять каждые 3-4 мес. Пасты от кариеса — с фтором 1450 ppm; при чувствительности — с кальцием и гидроксиапатитом; при кровоточивости — противовоспалительные пасты с растительными экстрактами курсами. Абразивные и угольные отбеливающие пасты — только изредка, не каждый день.
- ГЛАВНЫЕ ОШИБКИ: Горизонтальные движения "пилой" — стирают шейки зубов (клиновидный дефект). Щётка "лохматится" через 2 недели — давите слишком сильно. Пропуск "мёртвых зон": внутренняя поверхность нижних резцов и дальняя сторона последних зубов — там всегда камень или кариес!
- ЗАПРЕЩЕНО: Чистить зубы сразу после кислого (соки, вино, яблоки) — ждать 30 мин. Деревянные зубочистки — травмируют сосочек, только нить/ирригатор/ершик. Грызть орехи, семечки, лёд зубами — микротрещины → сколы.
- ПИТАНИЕ: Вредно не количество сладкого, а частота. Чистые перерывы между едой 3-4 часа. После кислых напитков — прополоскать рот водой, чистить щёткой только через 30 мин. Грубая клетчатка (морковь, яблоки, сельдерей) — природная щётка.
- МАТЕМАТИКА ЗДОРОВЬЯ: Гигиена ~10 000 руб/год (щётка + паста + ершики + профгигиена). Лечение одного запущенного зуба: кариес 6 000 + каналы 10 000 + коронка 25 000 = ~41 000 руб. Имплант — от 60 000 руб. Профилактика в 4-10 раз дешевле!
- ТРЕВОЖНЫЕ СИГНАЛЫ — К ВРАЧУ: Кровоточивость при чистке (воспаление, не бросать чистить — вычищать тщательнее; по назначению врача — стоматологические противовоспалительные гели с холина салицилатом или метронидазолом с хлоргексидином). Застревание еды всегда в одном месте — кариес или карман. Боль на холодное/горячее/сладкое — повод проверить кариес или трещину. Утренняя боль в висках, щёлкание сустава — возможный бруксизм, нужна консультация по ночной каппе и мягкому самомассажу жевательных мышц. Неприятный привкус после чистки — процесс в десневом кармане или под коронкой. Любая язвочка во рту, не заживающая более 14 дней — немедленно к врачу. Хлоргексидин 0,1% при обострении пародонтита — строго не более 7 дней подряд!
`;

function booleanFromEnv(value: string | undefined): boolean {
	return ["1", "true", "yes", "on"].includes(
		(value ?? "").trim().toLowerCase(),
	);
}

function selectedPolishProvider(): SpeechPolishProvider {
	const rawProvider = (process.env.DENTAL_SPEECH_POLISH_PROVIDER ?? "")
		.trim()
		.toLowerCase();
	if (
		rawProvider === "openai" ||
		rawProvider === "groq" ||
		rawProvider === "gemini" ||
		rawProvider === "custom"
	)
		return rawProvider;
	if (process.env.DENTAL_SPEECH_POLISH_BASE_URL?.trim()) return "custom";
	return "none";
}

export function baseUrlForProvider(
	provider: SpeechPolishProvider,
): string | null {
	const explicitBaseUrl =
		process.env.DENTAL_SPEECH_POLISH_BASE_URL?.trim().replace(/\/+$/, "");
	if (explicitBaseUrl) return explicitBaseUrl;
	const privacyMode = getActiveAiPrivacyContext()?.privacyMode;
	if (!isDirectProviderFallbackAllowed() && privacyMode !== "disabled") {
		if (provider === "yandexgpt" || provider === "gigachat") {
			return resolveSealedGatewayBaseUrl({ privacyMode: "rf_only" });
		}
		if (provider === "openai" || provider === "groq" || provider === "gemini") {
			return resolveSealedGatewayBaseUrl({
				privacyMode: privacyMode === "rf_only" ? "rf_only" : undefined,
			});
		}
	}
	if (provider === "openai") return "https://api.openai.com/v1";
	if (provider === "groq") return "https://api.groq.com/openai/v1";
	if (provider === "gemini")
		return "https://generativelanguage.googleapis.com/v1beta/openai";
	return null;
}

function apiKeyForProvider(_provider: SpeechPolishProvider): string | null {
	return process.env.DENTAL_SPEECH_POLISH_API_KEY?.trim() || null;
}

export function keyProviderForPolishProvider(
	provider: SpeechPolishProvider,
): "openai_transcribe" | "groq_whisper" | "google_speech" | null {
	if (provider === "openai") return "openai_transcribe";
	if (provider === "groq") return "groq_whisper";
	if (provider === "gemini") return "google_speech";
	return null;
}

function modelForProvider(provider: SpeechPolishProvider): string | null {
	if (provider === "gemini") {
		return (
			process.env.DENTAL_SPEECH_POLISH_GEMINI_MODEL?.trim() ||
			process.env.DENTAL_SPEECH_POLISH_MODEL?.trim() ||
			resolvePreferredManifestModel(
				["chairside_fast", "clinical_reasoning", "clinical_vision"],
				"gemini",
			) ||
			resolveActivePreferredModelForProvider("gemini") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.gemini ||
			null
		);
	}
	if (provider === "groq") {
		return (
			process.env.DENTAL_SPEECH_POLISH_GROQ_MODEL?.trim() ||
			resolveActivePreferredModelForProvider("groq") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.groq ||
			null
		);
	}
	if (provider === "openai") {
		return (
			process.env.DENTAL_SPEECH_POLISH_OPENAI_MODEL?.trim() ||
			resolveActivePreferredModelForProvider("openai") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.openai ||
			null
		);
	}
	const explicitModel = process.env.DENTAL_SPEECH_POLISH_MODEL?.trim();
	if (explicitModel) return explicitModel;
	return null;
}

export function createAIPlanNeuralConfig(): AIPlanNeuralConfig {
	const requested = booleanFromEnv(
		process.env.DENTAL_AI_NEURAL_DRAFT ??
			process.env.DENTAL_SPEECH_NEURAL_POLISH ??
			"true",
	);
	const provider = selectedPolishProvider();
	const baseUrl = baseUrlForProvider(provider);
	const explicitApiKey = apiKeyForProvider(provider);
	const keyProviderId = keyProviderForPolishProvider(provider);
	const modelName = modelForProvider(provider);
	const keyPool = keyProviderId
		? getProviderKeyPoolSummary(keyProviderId)
		: null;
	const useSealedDefault = !explicitApiKey && !isDirectProviderFallbackAllowed();
	const hasKey = Boolean(
		useSealedDefault || explicitApiKey || (keyPool && keyPool.availableKeyCount > 0),
	);

	return {
		neuralEnabled:
			requested &&
			provider !== "none" &&
			Boolean(baseUrl && modelName && hasKey),
		provider,
		baseUrl,
		explicitApiKey,
		keyProviderId,
		modelName,
	};
}

// ============================================================
// SYSTEM PROMPT — нейросетевая персонализация плана DENTE
// ============================================================
function buildSystemPrompt(): string {
	return `Вы — ведущий стоматолог-эксперт клиники DENTE.
Ваша задача — проанализировать клинический план лечения пациента и составить:
1. Понятный, заботливый, убедительный и коммерчески эффективный перевод на человеческий язык для презентации пациенту.
2. Индивидуальные гигиенические советы с учётом конкретного плана лечения.

Верните ответ СТРОГО в формате JSON с двумя строковыми ключами:

"patientFriendlyExplanation" — Доступный перевод плана для пациента:
  1. Яркое вводное объяснение диагноза через понятные метафоры. Например:
     - Кариес дентина = "скрытая полость под прочной эмалью, как подгнившая балка в стене";
     - Пульпит = "воспаление нерва — как пожар внутри зуба, нужно срочно тушить";
     - Пародонтит = "ослабление костного фундамента зуба — зуб расшатывается, как свая в рыхлой почве";
     - Кариес на контакте = "скрытое гниение между зубами — снаружи не видно, внутри уже разрушение".
  2. "Математика здоровья" — экономический аргумент: объясните, почему лечить сейчас выгоднее, чем потом:
     - кариес сейчас ~6 000 руб. VS каналы + коронка ~35 000 руб. VS имплант ~60 000+ руб.
     - Конкретные цифры из этапов плана делают аргумент убедительным.
  3. Каждый этап — человеческим языком: "депульпирование" → "бережное очищение и герметизация внутренних каналов зуба под микроскопом"; "остеопластика" → "укрепление костной ткани — создаём надёжный фундамент для импланта"; "гингивэктомия" → "коррекция десны — убираем воспалённую ткань, открываем красивый контур".
  4. Акцент на безопасность и комфорт: современная анестезия, использование микроскопа, цифровые снимки — всё для точности и безболезненности.
  5. Структура: используйте маркированные списки, абзацы, эмодзи для лёгкого чтения.

"patientHygieneAdvice" — Персонализированные гигиенические советы:
  1. Если планируется имплантация, коронки или мосты: подчеркните, что ирригатор ОБЯЗАТЕЛЕН — без него шов коронка-зуб собирает налёт → воспаление → вторичный кариес под коронкой. Назовите конкретную технику чистки зоны стыка.
  2. Если пародонтит или воспаление дёсен: по назначению врача курс противовоспалительных стоматологических гелей (с холина салицилатом или метронидазолом с хлоргексидином), хлоргексидин 0,1% строго не более 7 дней, тщательная чистка межзубных промежутков, ирригатор обязателен.
  3. Если лечение каналов или глубокий кариес: временная гиперчувствительность после лечения — использовать реминерализующий гель с кальцием и фосфатами и пасты с гидроксиапатитом. Не есть твёрдое 2-3 часа после лечения.
  4. Если бруксизм или повышенная стираемость: ночная защитная каппа обязательна, самомассаж жевательных мышц лица, избегать жевательных резинок дольше 10 мин.
  5. Если имплант или большой промежуток без зуба: использовать специальные суперфлоссы или ершики для чистки под мостом/под имплантом.

Базовые правила гигиены DENTE для интеграции в ответ:
${DEFAULT_HYGIENE_GUIDELINES}`;
}

interface RawPersonalizedPlanPayload {
	patientFriendlyExplanation?: unknown;
	patientHygieneAdvice?: unknown;
	scenarios?: unknown;
}

function isClinicalScenario(value: unknown): value is ClinicalScenarioPlan {
	if (!isPlainRecord(value)) return false;
	return (
		typeof value.title === "string" &&
		typeof value.description === "string" &&
		typeof value.materials === "string" &&
		typeof value.estimatedTotalRub === "number" &&
		typeof value.warrantyYears === "number" &&
		Array.isArray(value.advantages)
	);
}

function isClinicalScenariosGroup(value: unknown): value is {
	readonly economy: ClinicalScenarioPlan;
	readonly optimum: ClinicalScenarioPlan;
	readonly premium: ClinicalScenarioPlan;
} {
	if (!isPlainRecord(value)) return false;
	return (
		isClinicalScenario(value.economy) &&
		isClinicalScenario(value.optimum) &&
		isClinicalScenario(value.premium)
	);
}

async function callOpenAiCompatiblePlanPersonalize(input: {
	config: AIPlanNeuralConfig;
	payload: TreatmentPlanPayload;
	apiKey: string;
}): Promise<PersonalizedPlanResult> {
	if (!input.config.baseUrl || !input.config.modelName) {
		throw new Error("ИИ-сервер персонализации планов не настроен.");
	}

	const rawUserContent = `Клинический план лечения:
- Повод обращения: ${input.payload.clinicalReason}
- Диагноз: ${input.payload.diagnosisSummary}
- Область лечения (зубы): ${input.payload.teethOrArea}
- Этапы лечения:
${input.payload.plannedStages.map((s) => `  * ${s.stageName}: ${s.plannedServices} (${s.plannedTiming}), ориентировочная стоимость: ${s.estimatedAmountRub ? `${s.estimatedAmountRub} руб.` : "не указана"} [Заметки: ${s.clinicalNotes ?? "нет"}]`).join("\n")}
- Альтернативы: ${input.payload.alternatives.join("; ")}
- Риски: ${input.payload.risksAndLimitations.join("; ")}
- Прогноз: ${input.payload.prognosisAndLimits}
- Ориентировочная общая стоимость: ${input.payload.estimatedTotalRub ? `${input.payload.estimatedTotalRub} руб.` : "не указана"}`;

	let content = "";
	try {
		const completion = await agentRouterClient.createChatCompletion({
			model: input.config.modelName,
			provider: input.config.provider,
			baseUrl: input.config.baseUrl ?? undefined,
			...(input.apiKey ? { apiKey: input.apiKey } : {}),
			temperature: 0.25,
			response_format: { type: "json_object" },
			feature: "treatment_plan_personalize",
			isByok: Boolean(input.config.explicitApiKey),
			timeoutMs: numberFromEnv("DENTAL_SPEECH_POLISH_TIMEOUT_MS", 45_000),
			messages: [
				{
					role: "system",
					content: buildSystemPrompt(),
				},
				{
					role: "user",
					content: rawUserContent,
				},
			],
		});
		content = completion.choices[0]?.message?.content ?? "";
	} catch (err: unknown) {
		if (
			err instanceof AiPrivacyBlockedError ||
			err instanceof AiQuotaExceededError
		) {
			throw err;
		}
		const httpStatus = extractHttpStatusFromError(err);
		if (httpStatus !== undefined) {
			throw providerHttpError(
				httpStatus,
				"Provider Error",
				err instanceof Error ? err.message : String(err),
			);
		}
		throw err;
	}

	if (typeof content !== "string" || !content.trim()) {
		throw new Error("ИИ-модель вернула неожиданный ответ.");
	}

	let parsedUnknown: unknown;
	const direct = parseJsonStringSafe(content.trim(), {
		logger,
		provider: input.config.provider,
		model: input.config.modelName,
		operation: "personalizeTreatmentPlan:directContent",
	});
	if (direct.ok) {
		parsedUnknown = direct.data;
	} else {
		const match = content.match(/\{[\s\S]*\}/);
		if (!match?.[0]) {
			throw new Error("ИИ-модель вернула ответ не в формате JSON.");
		}
		const extracted = parseJsonStringSafe(match[0], {
			logger,
			provider: input.config.provider,
			model: input.config.modelName,
			operation: "personalizeTreatmentPlan:extractedContent",
		});
		if (!extracted.ok) {
			throw new Error("ИИ-модель вернула ответ не в формате JSON.");
		}
		parsedUnknown = extracted.data;
	}

	const parsed = isPlainRecord(parsedUnknown) ? parsedUnknown : {};

	const explanation =
		typeof parsed.patientFriendlyExplanation === "string"
			? parsed.patientFriendlyExplanation.trim()
			: "";
	const hygieneAdvice =
		typeof parsed.patientHygieneAdvice === "string"
			? parsed.patientHygieneAdvice.trim()
			: "";

	const scenarios = isClinicalScenariosGroup(parsed.scenarios)
		? parsed.scenarios
		: buildDeterministicClinicalScenarios(
				input.payload.estimatedTotalRub,
				extractPlanContextSummary(input.payload),
			);

	return {
		patientFriendlyExplanation: explanation,
		patientHygieneAdvice: hygieneAdvice,
		scenarios,
	};
}

function getPlanCascadeModels(): Array<{
	provider: SpeechPolishProvider;
	model: string;
}> {
	return resolveGeminiGroqManifestCascade([
		"clinical_reasoning",
		"chairside_fast",
		"clinical_vision",
	]);
}

export async function personalizeTreatmentPlan(
	payload: TreatmentPlanPayload,
): Promise<PersonalizedPlanResult> {
	const config = createAIPlanNeuralConfig();
	if (!config.neuralEnabled) {
		return {
			patientFriendlyExplanation: `**Почему важно провести лечение:**\nВаш диагноз (${payload.clinicalReason}) требует лечения (${payload.diagnosisSummary}). Откладывание ведёт к осложнениям и значительно большим затратам. Обратитесь к врачу за разъяснениями.`,
			patientHygieneAdvice: `**Базовые правила домашней гигиены от DENTE:**\n\n${DEFAULT_HYGIENE_GUIDELINES}`,
			scenarios: buildDeterministicClinicalScenarios(
				payload.estimatedTotalRub,
				extractPlanContextSummary(payload),
			),
		};
	}

	if (getActiveAiPrivacyContext()?.privacyMode === "rf_only") {
		const rfTarget = resolveConfiguredRfFallbackTarget();
		if (rfTarget) {
			try {
				return await callOpenAiCompatiblePlanPersonalize({
					config: {
						neuralEnabled: true,
						provider: rfTarget.provider,
						baseUrl: rfTarget.baseUrl,
						explicitApiKey: rfTarget.apiKey,
						keyProviderId: null,
						modelName: rfTarget.model,
					},
					payload,
					apiKey: rfTarget.apiKey,
				});
			} catch (rfErr) {
				if (
					rfErr instanceof AiPrivacyBlockedError ||
					rfErr instanceof AiQuotaExceededError
				) {
					throw rfErr;
				}
				logger.warn(
					{ err: safeLogError(rfErr), provider: rfTarget.provider, model: rfTarget.model },
					"AI Plan Personalize RF/Local Failed",
				);
			}
		}
		// Never fall through to foreign Gemini/Groq cascade under 152-FZ rf_only
		return {
			patientFriendlyExplanation: `**Ваш план лечения:**\n${payload.plannedStages.map((s, i) => `${i + 1}. **${s.stageName}** — ${s.plannedServices} (${s.plannedTiming})`).join("\n")}\n\nОбратитесь к врачу для подробного разъяснения плана.`,
			patientHygieneAdvice: `**Базовые правила домашней гигиены от DENTE:**\n\n${DEFAULT_HYGIENE_GUIDELINES}`,
			scenarios: buildDeterministicClinicalScenarios(
				payload.estimatedTotalRub,
				extractPlanContextSummary(payload),
			),
		};
	}
	if (getActiveAiPrivacyContext()?.privacyMode === "disabled") {
		return {
			patientFriendlyExplanation: `**Ваш план лечения:**\n${payload.plannedStages.map((s, i) => `${i + 1}. **${s.stageName}** — ${s.plannedServices} (${s.plannedTiming})`).join("\n")}\n\nОбратитесь к врачу для подробного разъяснения плана.`,
			patientHygieneAdvice: `**Базовые правила домашней гигиены от DENTE:**\n\n${DEFAULT_HYGIENE_GUIDELINES}`,
			scenarios: buildDeterministicClinicalScenarios(
				payload.estimatedTotalRub,
				extractPlanContextSummary(payload),
			),
		};
	}

	// Primary provider attempt
	const orgScope = resolveCurrentOrganizationId();
	const primaryScope = {
		model: config.modelName,
		orgScope,
	};
	const useSealedDefault = !config.explicitApiKey && !isDirectProviderFallbackAllowed();
	try {
		if (useSealedDefault) {
			return await callOpenAiCompatiblePlanPersonalize({
				config,
				payload,
				apiKey: "",
			});
		}
		if (config.explicitApiKey) {
			return await callOpenAiCompatiblePlanPersonalize({
				config,
				payload,
				apiKey: config.explicitApiKey,
			});
		}
		const keyProviderId = config.keyProviderId;
		if (keyProviderId) {
			const triedFingerprints = new Set<string>();
			const maxAttempts = keyRetryLimit(keyProviderId);
			for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
				const keyCandidate = selectProviderKey(
					keyProviderId,
					triedFingerprints,
					"round_robin",
					primaryScope,
				);
				if (!keyCandidate) break;
				triedFingerprints.add(keyCandidate.fingerprint);
				try {
					const result = await callOpenAiCompatiblePlanPersonalize({
						config,
						payload,
						apiKey: keyCandidate.value,
					});
					recordProviderKeySuccess(keyProviderId, keyCandidate, primaryScope);
					return result;
				} catch (error) {
					if (
						error instanceof AiPrivacyBlockedError ||
						error instanceof AiQuotaExceededError
					) {
						throw error;
					}
					recordProviderKeyFailure(keyProviderId, keyCandidate, error, primaryScope);
					if (!shouldTryNextProviderKey(error)) break;
				}
			}
		}
	} catch (error) {
		if (
			error instanceof AiPrivacyBlockedError ||
			error instanceof AiQuotaExceededError ||
			(useSealedDefault && extractHttpStatusFromError(error) === 429)
		) {
			throw error;
		}
		logger.warn(
			{ err: safeLogError(error), provider: config.provider, model: config.modelName },
			"AI Plan Personalize Primary Failed",
		);
	}

	// Cascade fallback across providers
	const directAllowed = isDirectProviderFallbackAllowed();
	for (const fallback of getPlanCascadeModels()) {
		if (
			fallback.provider === config.provider &&
			fallback.model === config.modelName
		)
			continue;
		let fallbackKeyProviderId: "openai_transcribe" | "groq_whisper" | "google_speech" | null = null;
		let fallbackKeyCandidate: SpeechProviderKeyCandidate | null = null;
		const fallbackScope = {
			model: fallback.model,
			orgScope,
		};
		try {
			const fallbackBaseUrl = baseUrlForProvider(fallback.provider);
			fallbackKeyProviderId = keyProviderForPolishProvider(
				fallback.provider,
			);
			if (!fallbackBaseUrl) continue;

			if (!directAllowed) {
				const fallbackConfig: AIPlanNeuralConfig = {
					neuralEnabled: true,
					provider: fallback.provider,
					baseUrl: fallbackBaseUrl,
					explicitApiKey: null,
					keyProviderId: fallbackKeyProviderId,
					modelName: fallback.model,
				};
				return await callOpenAiCompatiblePlanPersonalize({
					config: fallbackConfig,
					payload,
					apiKey: "",
				});
			}

			if (!fallbackKeyProviderId) continue;
			const triedFingerprints = new Set<string>();
			fallbackKeyCandidate = selectProviderKey(
				fallbackKeyProviderId,
				triedFingerprints,
				"round_robin",
				fallbackScope,
			);
			if (!fallbackKeyCandidate) continue;

			const fallbackConfig: AIPlanNeuralConfig = {
				neuralEnabled: true,
				provider: fallback.provider,
				baseUrl: fallbackBaseUrl,
				explicitApiKey: null,
				keyProviderId: fallbackKeyProviderId,
				modelName: fallback.model,
			};

			const result = await callOpenAiCompatiblePlanPersonalize({
				config: fallbackConfig,
				payload,
				apiKey: fallbackKeyCandidate.value,
			});
			recordProviderKeySuccess(fallbackKeyProviderId, fallbackKeyCandidate, fallbackScope);
			return result;
		} catch (fallbackError) {
			if (
				fallbackError instanceof AiPrivacyBlockedError ||
				fallbackError instanceof AiQuotaExceededError
			) {
				throw fallbackError;
			}
			if (fallbackKeyProviderId && fallbackKeyCandidate) {
				recordProviderKeyFailure(
					fallbackKeyProviderId,
					fallbackKeyCandidate,
					fallbackError,
					fallbackScope,
				);
			}
			logger.warn(
				{ err: safeLogError(fallbackError), provider: fallback.provider, model: fallback.model },
				"AI Plan Personalize Cascade Failed",
			);
		}
	}

	// Final fallback — rule-based text
	logger.error(
		"AI Plan Personalize: All providers failed, returning rule-based fallback",
	);
	return {
		patientFriendlyExplanation: `**Ваш план лечения:**\n${payload.plannedStages.map((s, i) => `${i + 1}. **${s.stageName}** — ${s.plannedServices} (${s.plannedTiming})`).join("\n")}\n\nОбратитесь к врачу для подробного разъяснения плана.`,
		patientHygieneAdvice: `**Базовые правила домашней гигиены от DENTE:**\n\n${DEFAULT_HYGIENE_GUIDELINES}`,
		scenarios: buildDeterministicClinicalScenarios(
			payload.estimatedTotalRub,
			extractPlanContextSummary(payload),
		),
	};
}
