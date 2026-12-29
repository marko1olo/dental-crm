/**
 * surgeryMaterialBuilder.ts — Layer 1: Assembles surgical material lists for extractions, implants, and sinus-lift.
 */

import type { UnifiedStockItemDefinition } from "../unifiedStockDeductionTypes.js";

const NO_SUTURE_RE = /(?:^|[^а-яёa-z0-9])без\s+(?:швов|ушивания)(?:$|[^а-яёa-z0-9])/iu;
const SUTURE_WORD_RE = /(?:^|[^а-яёa-z0-9])(?:suture|sutures|шов|швы|швов)(?:$|[^а-яёa-z0-9])/iu;
const PROLENE_WORD_RE = /(?:^|[^а-яёa-z0-9])(?:пролен[а-яё]*|prolene|полипропилен[а-яё]*|polypropylene)(?:$|[^а-яёa-z0-9])/iu;
const MICRO_SUTURE_RE = /(?:^|[^0-9a-zа-яё])(?:6-0|7-0)(?:$|[^0-9a-zа-яё])/iu;
const POLYGLACTIN_WORD_RE = /(?:^|[^а-яёa-z0-9])(?:викрил[а-яё]*|vicryl|полиглактин[а-яё]*|polyglactin)(?:$|[^а-яёa-z0-9])/iu;
const CONE_WORD_RE = /(?:^|[^а-яёa-z0-9])(?:cone|конус[а-яё]*|parasorb)(?:$|[^а-яёa-z0-9])/iu;
const SPONGE_WORD_RE = /(?:^|[^а-яёa-z0-9])(?:sponge|губк[а-яё]*|альвостаз[а-яё]*|гемогубк[а-яё]*)(?:$|[^а-яёa-z0-9])/iu;
const TAMPON_WORD_RE = /(?:^|[^а-яёa-z0-9])(?:tampon|tampons|тампон[а-яё]*|шарик[а-яё]*|марлев[а-яё]*)(?:$|[^а-яёa-z0-9])/iu;
const ALVEOLITIS_DRESSING_RE = /(?:^|[^а-яёa-z0-9])(?:альвожил[а-яё]*|alvogyl|паст[аы]|компресс[а-яё]*)(?:$|[^а-яёa-z0-9])/iu;
const NO_GRAFT_RE = /(?:^|[^а-яёa-z0-9])без\s+графта(?:$|[^а-яёa-z0-9])/iu;
const XENOGRAFT_WORD_RE = /(?:^|[^а-яёa-z0-9])(?:ксенографт[а-яё]*|ксеноген[а-яё]*|xenograft|костн[а-яё]*\s+графт[а-яё]*|гранулят[а-яё]*)(?:$|[^а-яёa-z0-9])/iu;
const ALLOGRAFT_WORD_RE = /(?:^|[^а-яёa-z0-9])(?:аллографт[а-яё]*|аллоген[а-яё]*|allograft)(?:$|[^а-яёa-z0-9])/iu;
const AUTOGRAFT_WORD_RE = /(?:^|[^а-яёa-z0-9])(?:аутокост[а-яё]*|аутоген[а-яё]*|autograft|скребок|скребк[а-яё]*)(?:$|[^а-яёa-z0-9])/iu;
const NO_MEMBRANE_RE = /(?:^|[^а-яёa-z0-9])без\s+мембраны(?:$|[^а-яёa-z0-9])/iu;
const PERICARDIAL_MEMBRANE_RE = /(?:^|[^а-яёa-z0-9])(?:перикард[а-яё]*|pericard[a-z]*)(?:$|[^а-яёa-z0-9])/iu;
const PTFE_MEMBRANE_RE = /(?:^|[^а-яёa-z0-9])(?:птфэ|ptfe|нерезорбируем[а-яё]*|non[- ]?resorbable)(?:$|[^а-яёa-z0-9])/iu;

function tokenizeProtocol(protocolId: string | undefined): Set<string> {
	if (!protocolId) return new Set();
	return new Set(
		protocolId
			.toLowerCase()
			.split(/[^a-zа-яё0-9]+/iu)
			.filter(Boolean),
	);
}

function hasAnyToken(tokens: Set<string>, candidates: readonly string[]): boolean {
	return candidates.some((c) => tokens.has(c));
}

export interface BuildSurgeryMaterialsOptions {
	category?: string;
	protocolId?: string;
	sutureMaterial?: string | undefined;
	hemostatics?: string[];
	graft?: string | undefined;
	membrane?: string | undefined;
	hasPins?: boolean;
	implantBrand?: string | undefined;
	materials?: Array<{ name: string; unit?: string; quantity?: number }>;
}

export function buildSurgeryMaterials(opts: BuildSurgeryMaterialsOptions): UnifiedStockItemDefinition[] {
	if (Array.isArray(opts.materials) && opts.materials.length > 0) {
		return opts.materials.map((m) => ({
			patterns: [m.name.toLowerCase()],
			defaultName: m.name,
			category: "Хирургические материалы",
			unit: m.unit || "шт.",
			qty: Number(m.quantity) > 0 ? Number(m.quantity) : 1,
			defaultCost: "250.00",
		}));
	}

	const list: UnifiedStockItemDefinition[] = [];
	const cat = opts.category || "extraction";
	const protocolTokens = tokenizeProtocol(opts.protocolId);
	const isComplex =
		cat === "sinus_gbr" ||
		hasAnyToken(protocolTokens, ["complex", "atypical"]);

	// Anesthetic
	list.push({
		patterns: ["артикаин", "ультракаин", "анестетик"],
		defaultName: "Артикаин 1:100 000 (карпула 1.7 мл)",
		category: "Анестетики",
		unit: "карп.",
		qty: isComplex ? 2 : 1,
		defaultCost: "120.00",
	});

	// Sutures: простое щипцовое удаление не требует наложения швов
	const sutureOption = opts.sutureMaterial?.toLowerCase() || "";
	const isSutureExcluded =
		sutureOption === "none" ||
		NO_SUTURE_RE.test(sutureOption);
	const isPreservation =
		hasAnyToken(protocolTokens, ["preservation"]) ||
		CONE_WORD_RE.test(opts.protocolId || "");
	const shouldDeductSuture =
		!isSutureExcluded &&
		(Boolean(opts.sutureMaterial) ||
			cat === "implant" ||
			cat === "sinus_gbr" ||
			cat === "perio_surgery" ||
			isComplex ||
			isPreservation ||
			opts.hemostatics?.some((h) => SUTURE_WORD_RE.test(h)));

	if (shouldDeductSuture) {
		const suture = (opts.sutureMaterial || (cat === "implant" ? "Полипропилен 4-0" : cat === "sinus_gbr" ? "ПГА 4-0" : cat === "perio_surgery" ? "Полипропилен 6-0" : "Полиглактин 4-0")).toLowerCase();
		if (PROLENE_WORD_RE.test(suture)) {
			const isMicro = MICRO_SUTURE_RE.test(suture);
			const defaultName = isMicro
				? "Шовный материал полипропилен 6-0 с микрохирургической иглой"
				: "Шовный материал полипропилен 4-0 с иглой";
			const defaultCost = isMicro ? "450.00" : "350.00";
			list.push({ patterns: ["полипропилен", "пролен", "prolene"], defaultName, category: "Шовный материал", unit: "шт.", qty: 1, defaultCost });
		} else if (POLYGLACTIN_WORD_RE.test(suture)) {
			list.push({ patterns: ["полиглактин", "викрил", "vicryl"], defaultName: "Шовный материал полиглактин 4-0 с атравматической иглой", category: "Шовный материал", unit: "шт.", qty: 1, defaultCost: "250.00" });
		} else {
			list.push({ patterns: ["пга", "pga"], defaultName: "Шовный материал рассасывающийся ПГА 4-0 с иглой", category: "Шовный материал", unit: "шт.", qty: 1, defaultCost: "220.00" });
		}
	}

	// Hemostatics & Socket Management: дифференцированное списание губки, коллагенового конуса, антисептического компресса и тампонов
	const isAlveolitis = hasAnyToken(protocolTokens, ["alveolit", "alveolitis"]);

	if (opts.hemostatics && opts.hemostatics.length > 0) {
		for (const h of opts.hemostatics) {
			const low = h.toLowerCase();
			if (CONE_WORD_RE.test(low)) {
				list.push({
					patterns: ["коллагеновый конус", "parasorb", "конус"],
					defaultName: "Коллагеновый конус гемостатический",
					category: "Хирургические материалы",
					unit: "шт.",
					qty: 1,
					defaultCost: "1600.00",
				});
			} else if (SPONGE_WORD_RE.test(low)) {
				list.push({
					patterns: ["губка гемостатическая", "альвостаз"],
					defaultName: "Губка гемостатическая коллагеновая",
					category: "Хирургические материалы",
					unit: "доза",
					qty: 1,
					defaultCost: "110.00",
				});
			} else if (TAMPON_WORD_RE.test(low)) {
				list.push({
					patterns: ["марлевые тампоны", "тампон"],
					defaultName: "Марлевые тампоны стерильные для лунки",
					category: "Перевязочные средства",
					unit: "шт.",
					qty: 2,
					defaultCost: "15.00",
				});
			} else if (ALVEOLITIS_DRESSING_RE.test(low)) {
				list.push({
					patterns: ["антисептический компресс для лунки", "альвожил", "alvogyl"],
					defaultName: "Антисептический компресс для лунки (паста/губка)",
					category: "Хирургические материалы",
					unit: "доза",
					qty: 1,
					defaultCost: "280.00",
				});
			}
		}
	} else if (isPreservation) {
		list.push({
			patterns: ["коллагеновый конус", "parasorb", "конус"],
			defaultName: "Коллагеновый конус гемостатический",
			category: "Хирургические материалы",
			unit: "шт.",
			qty: 1,
			defaultCost: "1600.00",
		});
		list.push({
			patterns: ["марлевые тампоны", "тампон"],
			defaultName: "Марлевые тампоны стерильные для лунки",
			category: "Перевязочные средства",
			unit: "шт.",
			qty: 2,
			defaultCost: "15.00",
		});
	} else if (isAlveolitis) {
		list.push({
			patterns: ["антисептический компресс для лунки", "альвожил", "alvogyl"],
			defaultName: "Антисептический компресс для лунки (паста/губка)",
			category: "Хирургические материалы",
			unit: "доза",
			qty: 1,
			defaultCost: "280.00",
		});
		list.push({
			patterns: ["марлевые тампоны", "тампон"],
			defaultName: "Марлевые тампоны стерильные для лунки",
			category: "Перевязочные средства",
			unit: "шт.",
			qty: 2,
			defaultCost: "15.00",
		});
	} else if (cat === "extraction") {
		list.push({
			patterns: ["губка гемостатическая", "альвостаз"],
			defaultName: "Губка гемостатическая коллагеновая",
			category: "Хирургические материалы",
			unit: "доза",
			qty: 1,
			defaultCost: "110.00",
		});
		list.push({
			patterns: ["марлевые тампоны", "тампон"],
			defaultName: "Марлевые тампоны стерильные для лунки",
			category: "Перевязочные средства",
			unit: "шт.",
			qty: 2,
			defaultCost: "15.00",
		});
	}

	// Bone graft (ксенографт гранулы, аллографт, аутокость, базовый остеопластический материал)
	const isClosedSinus = opts.protocolId === "surgery_sinus_lift_closed";
	const graftLower = opts.graft?.toLowerCase() || "";
	const isGraftExcluded =
		graftLower === "none" ||
		NO_GRAFT_RE.test(graftLower);

	if ((cat === "sinus_gbr" || opts.graft) && !isGraftExcluded) {
		// Check allograft & autograft before generic bone graft keywords so "костный аллографт" / "костный скребок" never misroute to xenograft.
		if (ALLOGRAFT_WORD_RE.test(graftLower)) {
			list.push({
				patterns: ["sureoss", "шуросс", "аллографт"],
				defaultName: "Костный аллографт гранулят 0.5 см³",
				category: "Костная пластика",
				unit: "шт.",
				qty: 1,
				defaultCost: "8900.00",
			});
		} else if (AUTOGRAFT_WORD_RE.test(graftLower)) {
			list.push({
				patterns: ["костный скребок", "аутокость", "safescraper", "micross"],
				defaultName: "Одноразовый костный скребок для забора аутокости",
				category: "Хирургические инструменты",
				unit: "шт.",
				qty: 1,
				defaultCost: "3200.00",
			});
		} else if (XENOGRAFT_WORD_RE.test(graftLower)) {
			list.push({
				patterns: ["cerabone", "церабон", "костный графт"],
				defaultName: "Костный графт ксеногенный гранулят 0.5 г",
				category: "Костная пластика",
				unit: "шт.",
				qty: 1,
				defaultCost: "7800.00",
			});
		} else {
			list.push({
				patterns: ["bio-oss", "био-осс", "остеопластический костный материал"],
				defaultName: "Остеопластический костный материал 0.5 г",
				category: "Костная пластика",
				unit: "шт.",
				qty: 1,
				defaultCost: "12500.00",
			});
		}
	}

	// Barrier membranes (если «Без мембраны», 'none' или закрытый синус без мембраны — не списывать мембрану)
	const membraneLower = opts.membrane?.toLowerCase() || "";
	const isMembraneExcluded =
		membraneLower === "none" ||
		NO_MEMBRANE_RE.test(membraneLower) ||
		(isClosedSinus && !opts.membrane);

	const shouldDeductMembrane =
		!isMembraneExcluded && (Boolean(opts.membrane) || (cat === "sinus_gbr" && !isClosedSinus));

	if (shouldDeductMembrane) {
		if (PERICARDIAL_MEMBRANE_RE.test(membraneLower)) {
			list.push({
				patterns: ["jason", "джейсон", "перикардиальная мембрана"],
				defaultName: "Мембрана коллагеновая перикардиальная 15×20 мм",
				category: "Костная пластика",
				unit: "шт.",
				qty: 1,
				defaultCost: "11200.00",
			});
		} else if (PTFE_MEMBRANE_RE.test(membraneLower)) {
			list.push({
				patterns: ["cytoplast", "цитопласт", "ptfe"],
				defaultName: "Мембрана нерезорбируемая PTFE барьерная",
				category: "Костная пластика",
				unit: "шт.",
				qty: 1,
				defaultCost: "9500.00",
			});
		} else {
			list.push({
				patterns: ["bio-gide", "био-гайд", "мембрана коллагеновая резорбируемая"],
				defaultName: "Мембрана коллагеновая резорбируемая 25×25 мм",
				category: "Костная пластика",
				unit: "шт.",
				qty: 1,
				defaultCost: "14500.00",
			});
		}

		if (opts.hasPins) {
			list.push({
				patterns: ["пины"],
				defaultName: "Пины титановые для фиксации мембран (комплект 2 шт)",
				category: "Костная пластика",
				unit: "компл.",
				qty: 1,
				defaultCost: "1200.00",
			});
		}
	}

	// Perio surgery & Mucogingival soft tissue instruments
	if (cat === "perio_surgery") {
		const isSoftTissueGraft = hasAnyToken(protocolTokens, [
			"ctg",
			"fgg",
			"caf",
			"mucogingival",
			"recession",
		]);

		if (isSoftTissueGraft) {
			list.push({
				patterns: ["лезвие 15c", "скальпель 15c"],
				defaultName: "Лезвие скальпеля стерильное микрохирургическое #15C",
				category: "Хирургические инструменты",
				unit: "шт.",
				qty: 1,
				defaultCost: "150.00",
			});
		}
	}

	// Emergency surgery (периостотомия с дренажом)
	if (cat === "emergency") {
		list.push({
			patterns: ["дренаж", "выпускник"],
			defaultName: "Резиновый ленточный выпускник стерильный",
			category: "Хирургические материалы",
			unit: "шт.",
			qty: 1,
			defaultCost: "90.00",
		});
	}

	// Dental implant
	if (cat === "implant") {
		const brandSuffix = opts.implantBrand?.trim();
		list.push({
			patterns: ["имплантат", "implant"],
			defaultName: brandSuffix
				? `Дентальный имплантат титановый ${brandSuffix}`
				: "Дентальный имплантат титановый",
			category: "Имплантология",
			unit: "шт.",
			qty: 1,
			defaultCost: "14000.00",
		});
		list.push({ patterns: ["формировател", "винт-заглушк"], defaultName: "Формирователь десны / винт-заглушка", category: "Имплантология", unit: "шт.", qty: 1, defaultCost: "2500.00" });
	}

	return list;
}
