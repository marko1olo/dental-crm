import { PROCEDURE_SAFETY_INPUT_TRIGGERS } from "@dental/shared";
import type { ClinicalSafetySeverity, PatientClinicalSafetyProfile } from "../safetyMath";

const PACEMAKER_US_RE = /(?<![\p{L}\p{N}_])уз[-–\s]/iu;
const CT_XRAY_RE = /(?<![\p{L}\p{N}_])(?:кт|клкт|оптг|панорам\p{L}*)(?![\p{L}\p{N}_])/iu;
const IODINE_RE = /(?<![\p{L}\p{N}_])йод\p{L}*/iu;
const ADRENALINE_RE = /(?<![\p{L}\p{N}_])(?:адреналин\p{L}*|эпинефрин\p{L}*)/iu;
const RETRACTION_RE = /(?<![\p{L}\p{N}_])ретракцион\p{L}*/iu;
const ADRENALINE_FREE_RE = /(?<![\p{L}\p{N}_])(?:безадреналин\p{L}*|без\s+(?:адреналин|эпинефрин|вазоконстриктор)\p{L}*)/iu;
const AMIDE_TOPICAL_RE = /(?<![\p{L}\p{N}_])(?:лидокаин\p{L}*|ксилокаин\p{L}*|артикаин\p{L}*|мепивакаин\p{L}*)/iu;
const ESTER_TOPICAL_RE = /(?<![\p{L}\p{N}_])(?:бензокаин\p{L}*|анестезин\p{L}*|новокаин\p{L}*|прокаин\p{L}*|дикаин\p{L}*|тетракаин\p{L}*|hurricaine|dispodent)/iu;
const ENDO_CLEANING_ONLY_RE = /(?<![\p{L}\p{N}_])(?:очистк\p{L}*\s+канал|чистк\p{L}*\s+(?:канал|пломб))/iu;

export function checkProcedureSafety(
	procedureName: string,
	profile?: Partial<PatientClinicalSafetyProfile> | null | undefined,
): {
	readonly isAllowed: boolean;
	readonly severity: ClinicalSafetySeverity;
	readonly warnings: readonly string[];
	readonly alternatives: readonly string[];
} {
	if (!profile) return { isAllowed: true, severity: "none", warnings: [], alternatives: [] };

	const pLower = procedureName.toLowerCase();
	const warnings: string[] = [];
	const alternatives: string[] = [];
	let isAllowed = true;
	let severity: ClinicalSafetySeverity = "none";

	const check = (cond: boolean, warn: string, alt: string, notAllowed = true) => {
		if (cond) {
			if (notAllowed) isAllowed = false;
			severity = "critical";
			warnings.push(warn);
			alternatives.push(alt);
		}
	};

	const hasAdrenalineFreeQualifier = ADRENALINE_FREE_RE.test(pLower);
	const hasPacemakerUnsafeUltrasound =
		!ENDO_CLEANING_ONLY_RE.test(pLower) &&
		(PACEMAKER_US_RE.test(pLower) ||
			PROCEDURE_SAFETY_INPUT_TRIGGERS.pacemakerUltrasonicKeywords.some((kw) => pLower.includes(kw)));

	// Пневматический Air-Flow (воздух + вода + порошок) не создаёт ЭМИ и не запрещён при ЭКС.
	check(
		Boolean(profile.hasPacemakerExs && hasPacemakerUnsafeUltrasound),
		"Ультразвуковой скейлинг противопоказан при наличии электрокардиостимулятора (ЭКС) из-за риска электромагнитных помех.",
		"Провести профессиональную гигиену ручными кюретами Грейси (Gracey), пневматической полировкой и полировочными пастами.",
	);
	check(
		Boolean(profile.hasPacemakerExs && (pLower.includes("электрокоагуляц") || pLower.includes("коагуляц") || pLower.includes("электронож"))),
		"Монополярная электрокоагуляция категорически запрещена пациентам с кардиостимулятором!",
		"Использовать лазерный скальпель или механический гемостаз швами и компрессией.",
	);
	check(
		Boolean(profile.takesBisphosphonates && (pLower.includes("удален") || pLower.includes("экстракц") || pLower.includes("имплант") || pLower.includes("синус-лифтинг"))),
		"Инвазивная хирургия и дентальная имплантация несут экстремальный риск остеонекроза челюсти (MRONJ/БОНЧ)!",
		"Органосохраняющая эндодонтия без резекции верхушки. При неизбежном удалении — онкоконсилиум и курс антибиотиков.",
	);
	check(
		Boolean(profile.takesAnticoagulants && (pLower.includes("удален") || pLower.includes("имплант") || pLower.includes("кюретаж") || pLower.includes("синус-лифтинг"))),
		"Прием антикоагулянтов: высокий риск профузного кровотечения. Требуется свежий анализ МНО (INR < 2.5) и местный гемостаз!",
		"Использовать гемостатическую губку с тромбином, транексамовую кислоту 5% и герметичное ушивание раны.",
		false,
	);
	check(
		Boolean(profile.pregnancyTrimester === "trimester_1" && CT_XRAY_RE.test(pLower)),
		"Компьютерная томография (КТ/ОПТГ) в 1-м триместре беременности несет тератогенный риск и запрещена!",
		"Отложить до 2-го триместра либо при острой боли выполнить прицельный снимок на визиографе с двойным свинцовым фартуком.",
	);
	check(
		Boolean(
			profile.hasEsterAnestheticsAllergy &&
				(ESTER_TOPICAL_RE.test(pLower) ||
					(pLower.includes("аппликацион") &&
						(pLower.includes("гель") || pLower.includes("спрей")) &&
						!AMIDE_TOPICAL_RE.test(pLower))),
		),
		"Аппликационные гели на основе бензокаина и эфирные анестетики противопоказаны при аллергии на сложные эфиры ПАБК.",
		"Использовать аппликационный лидокаин-гель 2–5% (при отсутствии аллергии на лидокаин) либо контактное охлаждение.",
	);
	check(
		Boolean(profile.hasIodineAllergy && (IODINE_RE.test(pLower) || pLower.includes("бетадин") || pLower.includes("метапекс") || pLower.includes("альвожил"))),
		"Препараты йода, йодоформные пасты и антисептические альвеолярные повязки противопоказаны при аллергии на йод.",
		"Использовать Хлоргексидин 0.05–0.2%, Мирамистин 0.01%, чистый гидроксид кальция без йодоформа.",
	);
	check(
		Boolean(
			profile.hasPheochromocytoma &&
				!hasAdrenalineFreeQualifier &&
				(ADRENALINE_RE.test(pLower) ||
					pLower.includes("1:100") ||
					pLower.includes("1:200") ||
					pLower.includes(PROCEDURE_SAFETY_INPUT_TRIGGERS.epinephrineBrandKeywords[0]) ||
					RETRACTION_RE.test(pLower)),
		),
		"Анестетики и ретракционные нити с адреналином/эпинефрином противопоказаны при феохромоцитоме.",
		"Использовать мепивакаин 3% без вазоконстриктора и безадреналиновые ретракционные нити.",
	);
	check(
		Boolean(
			(profile.hasSevereHypertensionStage3 || profile.hasThyrotoxicosis || profile.takesBetaBlockers) &&
				!hasAdrenalineFreeQualifier &&
				(ADRENALINE_RE.test(pLower) ||
					pLower.includes("1:100") ||
					pLower.includes("1:200") ||
					PROCEDURE_SAFETY_INPUT_TRIGGERS.epinephrineBrandKeywords.some((kw) => pLower.includes(kw)) ||
					(RETRACTION_RE.test(pLower) && pLower.includes("нить"))),
		),
		"Препараты и ретракционные нити с адреналином противопоказаны при кризовом АД, тиреотоксикозе или терапии бета-блокаторами.",
		"Препарат выбора: мепивакаин 3% без вазоконстриктора. Безадреналиновые ретракционные нити.",
	);
	check(
		Boolean(profile.hasArticaineAllergy && (pLower.includes("артикаин") || pLower.includes("ультракаин") || pLower.includes("убистезин") || pLower.includes("септанест"))),
		"Артикаин категорически противопоказан из-за подтвержденной аллергии!",
		"Препарат выбора: мепивакаин 3% без вазоконстриктора под контролем аллерголога.",
	);
	check(
		Boolean(profile.hasMepivacaineAllergy && (pLower.includes("мепивакаин") || pLower.includes("скандонест") || pLower.includes("мепивастезин"))),
		"Мепивакаин категорически противопоказан из-за подтвержденной аллергии!",
		"Использовать артикаин при отсутствии аллергии на артикаин и сульфиты.",
	);
	check(
		Boolean(
			(profile.hasSulfiteAllergy || profile.hasSulfitesAllergy) &&
				(PROCEDURE_SAFETY_INPUT_TRIGGERS.articaineSulfiteKeywords.some((kw) => pLower.includes(kw)) ||
					ADRENALINE_RE.test(pLower)),
		),
		"Анестетики с адреналином содержат сульфиты (метабисульфит) в качестве антиоксиданта и противопоказаны при аллергии на сульфиты!",
		"Препарат выбора: мепивакаин 3% без вазоконстриктора и сульфитов.",
	);

	return { isAllowed, severity, warnings, alternatives };
}
