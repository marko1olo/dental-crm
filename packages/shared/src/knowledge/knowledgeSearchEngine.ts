import { CRM_COMPONENT_REGISTRY } from "./crmComponentRegistry.js";
import type {
	CrmComponentKnowledge,
	KnowledgeSearchOptions,
	KnowledgeSearchResult,
} from "./schemas.js";

/**
 * Knowledge Search Engine & LLM Context Retrieval
 * DENTE Dental CRM — Mandates 8l (Knowledge Inquisitor), 8e (Doctor Autonomy), 8n (Solo Doctor Sovereignty), 8b (Anti-Monolith <800 lines)
 */

function normalizeText(text: string): string {
	return text
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[^\p{L}\p{N}\s_-]/gu, " ")
		.trim();
}

const STOP_WORDS = new Set([
	"по", "как", "где", "что", "это", "на", "при", "из", "под", "или", "для", "до", "от",
	"за", "со", "ко", "же", "ли", "мы", "вы", "он", "она", "оно", "они", "был", "быть",
	"есть", "а", "но", "да", "не", "нет", "то", "так", "все", "всех", "всей", "чем",
	"data", "tour", "testid", "btn", "action", "модуль", "компонент", "система",
	"the", "a", "an", "in", "on", "at", "to", "for", "of", "with", "by", "how", "where", "what",
]);

export function stemWord(word: string): string {
	if (word.length <= 3) return word;
	return word.replace(
		/(иями|ями|ами|ого|его|ому|ему|ыми|ими|ую|юю|ей|ой|ий|ый|ое|ее|ая|яя|ов|ев|ей|ам|ям|ах|ях|ом|ем|а|я|о|е|у|ю|ы|и|ь)$/iu,
		"",
	);
}

function tokenize(text: string, filterStopWords = true): string[] {
	const normalized = normalizeText(text);
	const rawTokens = normalized.split(/\s+/).filter((t) => t.length > 1);
	const subTokens = normalized.split(/[\s_-]+/).filter((t) => t.length > 1);
	const combined = Array.from(new Set([...rawTokens, ...subTokens]));
	if (!filterStopWords) return combined;
	const filtered = combined.filter((t) => !STOP_WORDS.has(t));
	return filtered.length > 0 ? filtered : combined;
}

interface IndexedHotkeyEntry {
	readonly hk: string;
	readonly hkLower: string;
	readonly normHk: string;
	readonly normDesc: string;
}

interface IndexedSelectorEntry {
	readonly selKey: string;
	readonly selValLower: string;
}

interface IndexedKeywordEntry {
	readonly kw: string;
	readonly normKw: string;
	readonly stemmedKw: string;
}

interface IndexedActionEntry {
	readonly label: string;
	readonly normLabel: string;
	readonly normEffect: string;
	readonly hotkey: string | undefined;
	readonly normHotkey: string;
	readonly selector: string;
	readonly selectorLower: string;
}

interface IndexedTroubleshootingEntry {
	readonly order: number;
	readonly componentId: string;
	readonly componentName: string;
	readonly symptom: string;
	readonly cause: string;
	readonly solution: string;
	readonly normSymptom: string;
	readonly normSolution: string;
	readonly normCause: string;
	readonly recoverySelector: string | undefined;
	readonly recoverySelectorLower: string;
}

interface IndexedFaqEntry {
	readonly question: string;
	readonly normQuestion: string;
	readonly normAnswer: string;
}

interface IndexedComponentEntry {
	readonly order: number;
	readonly component: CrmComponentKnowledge;
	readonly roleSet: ReadonlySet<string>;
	readonly compIdLower: string;
	readonly compIdClean: string;
	readonly normName: string;
	readonly normShortName: string;
	readonly normDescription: string;
	readonly hotkeys: readonly IndexedHotkeyEntry[];
	readonly selectors: readonly IndexedSelectorEntry[];
	readonly keywords: readonly IndexedKeywordEntry[];
	readonly actions: readonly IndexedActionEntry[];
	readonly troubleshooting: readonly IndexedTroubleshootingEntry[];
	readonly faq: readonly IndexedFaqEntry[];
}

function buildIndexedComponent(
	component: CrmComponentKnowledge,
	componentOrder: number,
	trOrderRef: { value: number },
): IndexedComponentEntry {
	const compIdLower = component.id.toLowerCase();
	const hotkeys: IndexedHotkeyEntry[] = component.hotkeys
		? Object.entries(component.hotkeys).map(([hk, desc]) => ({
				hk,
				hkLower: hk.toLowerCase(),
				normHk: normalizeText(hk),
				normDesc: normalizeText(desc),
			}))
		: [];
	const selectors: IndexedSelectorEntry[] = Object.entries(component.selectors).map(
		([selKey, selVal]) => ({
			selKey,
			selValLower: selVal.toLowerCase(),
		}),
	);
	const keywords: IndexedKeywordEntry[] = component.keywords.map((kw) => {
		const normKw = normalizeText(kw);
		return {
			kw,
			normKw,
			stemmedKw: stemWord(normKw),
		};
	});
	const actions: IndexedActionEntry[] = component.primaryActions.map((act) => ({
		label: act.label,
		normLabel: normalizeText(act.label),
		normEffect: normalizeText(act.effect),
		hotkey: act.hotkey,
		normHotkey: act.hotkey ? normalizeText(act.hotkey) : "",
		selector: act.selector,
		selectorLower: act.selector.toLowerCase(),
	}));
	const troubleshooting: IndexedTroubleshootingEntry[] = component.troubleshooting.map((tr) => ({
		order: trOrderRef.value++,
		componentId: component.id,
		componentName: component.name,
		symptom: tr.symptom,
		cause: tr.cause,
		solution: tr.solution,
		normSymptom: normalizeText(tr.symptom),
		normSolution: normalizeText(tr.solution),
		normCause: normalizeText(tr.cause),
		recoverySelector: tr.recoverySelector,
		recoverySelectorLower: tr.recoverySelector ? tr.recoverySelector.toLowerCase() : "",
	}));
	const faq: IndexedFaqEntry[] = component.faq.map((item) => ({
		question: item.question,
		normQuestion: normalizeText(item.question),
		normAnswer: normalizeText(item.answer),
	}));

	return {
		order: componentOrder,
		component,
		roleSet: new Set<string>(component.primaryRole),
		compIdLower,
		compIdClean: compIdLower.replace(/[_-]/g, " "),
		normName: normalizeText(component.name),
		normShortName: normalizeText(component.shortName),
		normDescription: normalizeText(component.description),
		hotkeys,
		selectors,
		keywords,
		actions,
		troubleshooting,
		faq,
	};
}

// Статический предвычисленный индекс фиксированного реестра CRM_COMPONENT_REGISTRY (0 утечек RAM).
interface KnowledgeIndex {
	readonly entries: readonly IndexedComponentEntry[];
	readonly troubleshootingRows: readonly IndexedTroubleshootingEntry[];
	readonly byId: ReadonlyMap<string, CrmComponentKnowledge>;
	readonly canUseBitmask: boolean;
	readonly allEntriesMask: number;
	readonly componentNgramMask: ReadonlyMap<string, number>;
	readonly exactIdMask: ReadonlyMap<string, number>;
	readonly exactNameMask: ReadonlyMap<string, number>;
	readonly exactHotkeyMask: ReadonlyMap<string, number>;
	readonly exactSelectorMask: ReadonlyMap<string, number>;
	readonly exactKeywordMask: ReadonlyMap<string, number>;
	readonly reverseHotkeyEntries: readonly { readonly entryBit: number; readonly normHk: string }[];
	readonly reverseKeywordEntries: readonly { readonly entryBit: number; readonly normKw: string }[];
	readonly reverseSelectorEntries: readonly { readonly entryBit: number; readonly selValLower: string }[];
	readonly tokenToComponents: ReadonlyMap<string, ReadonlySet<IndexedComponentEntry>>;
	readonly troubleshootingByToken: ReadonlyMap<string, readonly IndexedTroubleshootingEntry[]>;
}

const MAX_BITMASK_ENTRIES = 30;
const INDEX_NGRAM_SIZE = 2;

function addBitToMap(map: Map<string, number>, key: string, bit: number): void {
	if (!key) return;
	map.set(key, (map.get(key) ?? 0) | bit);
}

function addToSetMap<K, V>(map: Map<K, Set<V>>, key: K, value: V): void {
	if (!key) return;
	let bucket = map.get(key);
	if (!bucket) {
		bucket = new Set<V>();
		map.set(key, bucket);
	}
	bucket.add(value);
}

function indexStringNgramsForComponent(
	maskMap: Map<string, number>,
	setMap: Map<string, Set<IndexedComponentEntry>>,
	raw: string,
	entry: IndexedComponentEntry,
	bit: number,
	useBitmask: boolean,
): void {
	if (raw.length < INDEX_NGRAM_SIZE) return;
	for (let i = 0; i <= raw.length - INDEX_NGRAM_SIZE; i += 1) {
		const bg = raw.slice(i, i + INDEX_NGRAM_SIZE);
		if (useBitmask) {
			maskMap.set(bg, (maskMap.get(bg) ?? 0) | bit);
		} else {
			addToSetMap(setMap, bg, entry);
		}
	}
}

function indexStringNgramsForTr(
	map: Map<string, Set<IndexedTroubleshootingEntry>>,
	raw: string,
	value: IndexedTroubleshootingEntry,
): void {
	if (raw.length < INDEX_NGRAM_SIZE) return;
	for (let i = 0; i <= raw.length - INDEX_NGRAM_SIZE; i += 1) {
		addToSetMap(map, raw.slice(i, i + INDEX_NGRAM_SIZE), value);
	}
}

function tokenBigramMask(
	maskMap: ReadonlyMap<string, number>,
	allMask: number,
	key: string,
): number {
	if (key.length < INDEX_NGRAM_SIZE) return allMask;
	let mask = maskMap.get(key.slice(0, INDEX_NGRAM_SIZE)) ?? 0;
	if (mask === 0) return 0;
	if (key.length >= 4) {
		mask &= maskMap.get(key.slice(key.length - INDEX_NGRAM_SIZE)) ?? 0;
		if (mask === 0) return 0;
	}
	if (key.length >= 6) {
		const mid = key.length >> 1;
		mask &= maskMap.get(key.slice(mid - 1, mid - 1 + INDEX_NGRAM_SIZE)) ?? 0;
	}
	return mask;
}

function collectTrCandidates(
	index: KnowledgeIndex,
	queryKeys: readonly string[],
): readonly IndexedTroubleshootingEntry[] {
	const seen = new Set<IndexedTroubleshootingEntry>();
	for (const key of queryKeys) {
		if (key.length < INDEX_NGRAM_SIZE) {
			return index.troubleshootingRows;
		}
		const head = index.troubleshootingByToken.get(key.slice(0, INDEX_NGRAM_SIZE));
		if (!head || head.length === 0) continue;
		const tail =
			key.length >= 4
				? index.troubleshootingByToken.get(key.slice(key.length - INDEX_NGRAM_SIZE))
				: undefined;
		if (key.length >= 4 && (!tail || tail.length === 0)) continue;
		for (const item of head) {
			if (!seen.has(item)) {
				seen.add(item);
			}
		}
	}
	return seen.size > 0 ? Array.from(seen) : [];
}

let cachedRegistryRef: readonly CrmComponentKnowledge[] | null = null;
let cachedIndex: KnowledgeIndex | null = null;

function getKnowledgeIndex(): KnowledgeIndex {
	if (
		cachedIndex !== null &&
		cachedRegistryRef === CRM_COMPONENT_REGISTRY &&
		cachedIndex.entries.length === CRM_COMPONENT_REGISTRY.length
	) {
		return cachedIndex;
	}
	const trOrderRef = { value: 0 };
	const entries = CRM_COMPONENT_REGISTRY.map((component, idx) =>
		buildIndexedComponent(component, idx, trOrderRef),
	);
	const canUseBitmask = entries.length <= MAX_BITMASK_ENTRIES;
	const allEntriesMask = canUseBitmask ? (1 << entries.length) - 1 : 0;
	const troubleshootingRows: IndexedTroubleshootingEntry[] = [];
	const byId = new Map<string, CrmComponentKnowledge>();
	const componentNgramMask = new Map<string, number>();
	const exactIdMask = new Map<string, number>();
	const exactNameMask = new Map<string, number>();
	const exactHotkeyMask = new Map<string, number>();
	const exactSelectorMask = new Map<string, number>();
	const exactKeywordMask = new Map<string, number>();
	const reverseHotkeyEntries: Array<{ readonly entryBit: number; readonly normHk: string }> = [];
	const reverseKeywordEntries: Array<{ readonly entryBit: number; readonly normKw: string }> = [];
	const reverseSelectorEntries: Array<{ readonly entryBit: number; readonly selValLower: string }> = [];
	const tokenToComponents = new Map<string, Set<IndexedComponentEntry>>();
	const trNgramSets = new Map<string, Set<IndexedTroubleshootingEntry>>();

	for (const entry of entries) {
		const bit = canUseBitmask ? 1 << entry.order : 0;
		byId.set(entry.component.id, entry.component);
		if (canUseBitmask) {
			addBitToMap(exactIdMask, entry.compIdLower, bit);
			addBitToMap(exactIdMask, entry.compIdClean, bit);
			addBitToMap(exactNameMask, entry.normName, bit);
			addBitToMap(exactNameMask, entry.normShortName, bit);
		}

		indexStringNgramsForComponent(componentNgramMask, tokenToComponents, entry.compIdLower, entry, bit, canUseBitmask);
		indexStringNgramsForComponent(componentNgramMask, tokenToComponents, entry.compIdClean, entry, bit, canUseBitmask);
		indexStringNgramsForComponent(componentNgramMask, tokenToComponents, entry.normName, entry, bit, canUseBitmask);
		indexStringNgramsForComponent(componentNgramMask, tokenToComponents, entry.normShortName, entry, bit, canUseBitmask);
		indexStringNgramsForComponent(componentNgramMask, tokenToComponents, entry.normDescription, entry, bit, canUseBitmask);

		for (const hkEntry of entry.hotkeys) {
			if (canUseBitmask) {
				addBitToMap(exactHotkeyMask, hkEntry.normHk, bit);
				addBitToMap(exactHotkeyMask, hkEntry.hkLower, bit);
				if (hkEntry.normHk.length > 2) {
					reverseHotkeyEntries.push({ entryBit: bit, normHk: hkEntry.normHk });
				}
			}
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, hkEntry.normHk, entry, bit, canUseBitmask);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, hkEntry.hkLower, entry, bit, canUseBitmask);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, hkEntry.normDesc, entry, bit, canUseBitmask);
		}
		for (const sel of entry.selectors) {
			if (canUseBitmask) {
				addBitToMap(exactSelectorMask, sel.selValLower, bit);
				reverseSelectorEntries.push({ entryBit: bit, selValLower: sel.selValLower });
			}
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, sel.selValLower, entry, bit, canUseBitmask);
		}
		for (const kwEntry of entry.keywords) {
			if (canUseBitmask) {
				addBitToMap(exactKeywordMask, kwEntry.normKw, bit);
				if (kwEntry.normKw.length > 2) {
					reverseKeywordEntries.push({ entryBit: bit, normKw: kwEntry.normKw });
				}
			}
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, kwEntry.normKw, entry, bit, canUseBitmask);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, kwEntry.stemmedKw, entry, bit, canUseBitmask);
		}
		for (const act of entry.actions) {
			if (canUseBitmask) {
				addBitToMap(exactSelectorMask, act.selectorLower, bit);
			}
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, act.normLabel, entry, bit, canUseBitmask);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, act.normEffect, entry, bit, canUseBitmask);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, act.normHotkey, entry, bit, canUseBitmask);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, act.selectorLower, entry, bit, canUseBitmask);
		}
		for (const tr of entry.troubleshooting) {
			troubleshootingRows.push(tr);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, tr.normSymptom, entry, bit, canUseBitmask);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, tr.normSolution, entry, bit, canUseBitmask);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, tr.recoverySelectorLower, entry, bit, canUseBitmask);
			indexStringNgramsForTr(trNgramSets, tr.normSymptom, tr);
			indexStringNgramsForTr(trNgramSets, tr.normSolution, tr);
			indexStringNgramsForTr(trNgramSets, tr.normCause, tr);
			indexStringNgramsForTr(trNgramSets, tr.recoverySelectorLower, tr);
		}
		for (const item of entry.faq) {
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, item.normQuestion, entry, bit, canUseBitmask);
			indexStringNgramsForComponent(componentNgramMask, tokenToComponents, item.normAnswer, entry, bit, canUseBitmask);
		}
	}

	const troubleshootingByToken = new Map<string, readonly IndexedTroubleshootingEntry[]>();
	for (const [bg, set] of trNgramSets) {
		troubleshootingByToken.set(bg, Array.from(set).sort((a, b) => a.order - b.order));
	}

	cachedRegistryRef = CRM_COMPONENT_REGISTRY;
	cachedIndex = {
		entries,
		troubleshootingRows,
		byId,
		canUseBitmask,
		allEntriesMask,
		componentNgramMask,
		exactIdMask,
		exactNameMask,
		exactHotkeyMask,
		exactSelectorMask,
		exactKeywordMask,
		reverseHotkeyEntries,
		reverseKeywordEntries,
		reverseSelectorEntries,
		tokenToComponents,
		troubleshootingByToken,
	};
	return cachedIndex;
}

/**
 * Retrieves a component by exact ID
 */
export function getComponentKnowledgeById(
	id: string,
): CrmComponentKnowledge | undefined {
	return getKnowledgeIndex().byId.get(id);
}

/**
 * Returns all registered components
 */
export function listAllComponents(): readonly CrmComponentKnowledge[] {
	return CRM_COMPONENT_REGISTRY;
}

/**
 * Returns the default guided tour track ID for a CRM component
 */
export function getTourTrackForComponentId(componentId: string): string {
	switch (componentId) {
		case "cbct_mpr_studio":
			return "imaging_diagnostics";
		case "schedule_grid":
		case "patient_card_record":
		case "analytics_dashboard":
		case "leads_telephony":
			return "reception_admin";
		default:
			return "solo_doctor";
	}
}


/**
 * Searches components by natural language query, role, category, hotkey, or selector
 */
export function findComponentKnowledge(
	query: string,
	options: KnowledgeSearchOptions = {},
): KnowledgeSearchResult[] {
	const { role, category, limit = 5, minRelevance = 10 } = options;
	const normalizedQuery = normalizeText(query);
	const rawQueryLower = query.toLowerCase().trim();
	if (!normalizedQuery && !rawQueryLower) {
		return [];
	}
	const queryTokens = tokenize(query);
	const queryTokenSet = new Set(queryTokens);
	const tokenEntries = queryTokens.map((token) => {
		const stemToken = stemWord(token);
		return {
			token,
			stemToken,
			hasStem: stemToken.length >= 3,
		};
	});
	const queryClean = normalizedQuery.replace(/[_-]/g, " ");
	const hasNormalizedQuery = normalizedQuery.length > 0;
	const hasRawQuery = rawQueryLower.length > 0;
	if (!hasNormalizedQuery && !rawQueryLower.includes("[") && !rawQueryLower.includes(".") && !rawQueryLower.includes("#") && !rawQueryLower.includes("+")) {
		return [];
	}
	const index = getKnowledgeIndex();
	const { entries } = index;
	const tokenMasks: number[] = [];
	let activeMask = index.allEntriesMask;
	let tokenUnionMask = 0;

	if (index.canUseBitmask) {
		activeMask = 0;
		if (hasNormalizedQuery) {
			activeMask |= tokenBigramMask(index.componentNgramMask, index.allEntriesMask, normalizedQuery);
			activeMask |= tokenBigramMask(index.componentNgramMask, index.allEntriesMask, queryClean);
			activeMask |= index.exactIdMask.get(normalizedQuery) ?? 0;
			activeMask |= index.exactIdMask.get(queryClean) ?? 0;
			activeMask |= index.exactNameMask.get(normalizedQuery) ?? 0;
			activeMask |= index.exactHotkeyMask.get(normalizedQuery) ?? 0;
			activeMask |= index.exactKeywordMask.get(normalizedQuery) ?? 0;
			if (normalizedQuery.length > 2) {
				for (const item of index.reverseHotkeyEntries) {
					if (normalizedQuery.includes(item.normHk)) activeMask |= item.entryBit;
				}
				for (const item of index.reverseKeywordEntries) {
					if (normalizedQuery.includes(item.normKw)) activeMask |= item.entryBit;
				}
			}
		}
		if (hasRawQuery) {
			activeMask |= tokenBigramMask(index.componentNgramMask, index.allEntriesMask, rawQueryLower);
			activeMask |= index.exactHotkeyMask.get(rawQueryLower) ?? 0;
			activeMask |= index.exactSelectorMask.get(rawQueryLower) ?? 0;
			if (rawQueryLower.length > 5) {
				for (const item of index.reverseSelectorEntries) {
					if (rawQueryLower.includes(item.selValLower)) activeMask |= item.entryBit;
				}
			}
		}
		for (const te of tokenEntries) {
			let tm = tokenBigramMask(index.componentNgramMask, index.allEntriesMask, te.token);
			if (te.hasStem) {
				tm |= tokenBigramMask(index.componentNgramMask, index.allEntriesMask, te.stemToken);
			}
			tm |= index.exactHotkeyMask.get(te.token) ?? 0;
			tm |= index.exactKeywordMask.get(te.token) ?? 0;
			tokenMasks.push(tm);
			tokenUnionMask |= tm;
		}
		activeMask |= tokenUnionMask;
		if (activeMask === 0) return [];
	}

	const scoredWithOrder: Array<{ result: KnowledgeSearchResult; order: number }> = [];

	for (const entry of entries) {
		const entryBit = index.canUseBitmask ? 1 << entry.order : 0;
		if (index.canUseBitmask && (activeMask & entryBit) === 0) {
			continue;
		}
		const { component } = entry;
		// Filter by role if specified
		if (
			role &&
			role !== "all" &&
			!entry.roleSet.has(role) &&
			!entry.roleSet.has("all")
		) {
			continue;
		}

		// Filter by category if specified
		if (category && component.category !== category) {
			continue;
		}

		let score = 0;
		const matchedTerms: string[] = [];

		// Exact ID match: highest priority
		if (hasNormalizedQuery && (entry.compIdLower === normalizedQuery || entry.compIdClean === queryClean)) {
			score += 100;
			matchedTerms.push(component.id);
		} else if (
			hasNormalizedQuery &&
			(entry.compIdLower.includes(normalizedQuery) ||
				entry.compIdClean.includes(queryClean))
		) {
			score += 50;
			matchedTerms.push(component.id);
		}

		// Exact name match
		if (hasNormalizedQuery && (entry.normName === normalizedQuery || entry.normShortName === normalizedQuery)) {
			score += 80;
			matchedTerms.push(component.name);
		} else if (
			hasNormalizedQuery &&
			(entry.normName.includes(normalizedQuery) ||
				entry.normShortName.includes(normalizedQuery))
		) {
			score += 40;
			matchedTerms.push(component.shortName);
		}

		// Check exact hotkeys in component.hotkeys
		for (const hkEntry of entry.hotkeys) {
			const isExact =
				(hasNormalizedQuery && hkEntry.normHk === normalizedQuery) ||
				(hasRawQuery && hkEntry.hkLower === rawQueryLower);
			const isToken =
				queryTokenSet.has(hkEntry.normHk) ||
				queryTokenSet.has(hkEntry.hkLower);
			const isSubstr =
				hasNormalizedQuery &&
				hkEntry.normHk.length > 2 &&
				(hkEntry.normHk.includes(normalizedQuery) ||
					(normalizedQuery.length > 2 &&
						normalizedQuery.includes(hkEntry.normHk)));
			if (isExact || isToken || isSubstr) {
				score += 55;
				matchedTerms.push(hkEntry.hk);
			}
		}

		// Check selectors
		if (hasRawQuery) {
			for (const sel of entry.selectors) {
				if (sel.selValLower === rawQueryLower) {
					score += 200;
					matchedTerms.push(sel.selKey);
				} else if (sel.selValLower.includes(rawQueryLower)) {
					score += 150;
					matchedTerms.push(sel.selKey);
				} else if (rawQueryLower.length > 5 && rawQueryLower.includes(sel.selValLower)) {
					score += 60;
					matchedTerms.push(sel.selKey);
				}
			}

			// Check primaryActions selectors directly
			for (const act of entry.actions) {
				if (act.selectorLower === rawQueryLower) {
					score += 200;
					matchedTerms.push(act.selector);
				} else if (act.selectorLower.includes(rawQueryLower)) {
					score += 150;
					matchedTerms.push(act.selector);
				}
			}
		}

		// Keywords matching
		for (const kwEntry of entry.keywords) {
			if (hasNormalizedQuery && kwEntry.normKw === normalizedQuery) {
				score += 60;
				matchedTerms.push(kwEntry.kw);
			} else if (
				(hasNormalizedQuery &&
					(kwEntry.normKw.includes(normalizedQuery) ||
						(kwEntry.normKw.length > 2 && normalizedQuery.includes(kwEntry.normKw)))) ||
				queryTokenSet.has(kwEntry.normKw)
			) {
				score += 25;
				matchedTerms.push(kwEntry.kw);
			}
		}

		// Token-based matching against pre-normalized index fields (skip tokens excluded by bitmask)
		for (let tIdx = 0; tIdx < tokenEntries.length; tIdx += 1) {
			if (index.canUseBitmask && ((tokenMasks[tIdx] ?? 0) & entryBit) === 0) {
				continue;
			}
			const tokenEntry = tokenEntries[tIdx];
			if (!tokenEntry) continue;
			const { token, stemToken, hasStem } = tokenEntry;
			if (
				entry.compIdLower.includes(token) ||
				(hasStem && entry.compIdLower.includes(stemToken))
			) {
				score += 25;
				matchedTerms.push(token);
			}
			if (
				entry.normName.includes(token) ||
				(hasStem && entry.normName.includes(stemToken))
			) {
				score += 25;
				matchedTerms.push(token);
			}
			for (const kwEntry of entry.keywords) {
				if (
					kwEntry.normKw.includes(token) ||
					(hasStem &&
						(kwEntry.normKw.includes(stemToken) ||
							kwEntry.stemmedKw.includes(stemToken)))
				) {
					score += 25;
					matchedTerms.push(kwEntry.kw);
				}
			}
			if (
				entry.normDescription.includes(token) ||
				(hasStem && entry.normDescription.includes(stemToken))
			) {
				score += 10;
				matchedTerms.push(token);
			}
			for (const hkEntry of entry.hotkeys) {
				if (
					hkEntry.normHk.includes(token) ||
					hkEntry.normDesc.includes(token)
				) {
					score += 18;
					matchedTerms.push(hkEntry.hk);
				}
			}
			for (const act of entry.actions) {
				if (
					act.normLabel.includes(token) ||
					act.normEffect.includes(token) ||
					(hasStem &&
						(act.normLabel.includes(stemToken) ||
							act.normEffect.includes(stemToken)))
				) {
					score += 20;
					matchedTerms.push(act.label);
				}
				if (act.hotkey && act.normHotkey.includes(token)) {
					score += 18;
					matchedTerms.push(act.hotkey);
				}
				if (act.selectorLower.includes(token)) {
					score += 15;
					matchedTerms.push(act.selector);
				}
			}
			for (const tr of entry.troubleshooting) {
				if (
					tr.normSymptom.includes(token) ||
					tr.normSolution.includes(token) ||
					(hasStem &&
						(tr.normSymptom.includes(stemToken) ||
							tr.normSolution.includes(stemToken)))
				) {
					score += 20;
					matchedTerms.push(tr.symptom);
				}
				if (
					tr.recoverySelector &&
					tr.recoverySelectorLower.includes(token)
				) {
					score += 15;
					matchedTerms.push(tr.recoverySelector);
				}
			}
			for (const item of entry.faq) {
				if (
					item.normQuestion.includes(token) ||
					item.normAnswer.includes(token)
				) {
					score += 10;
					matchedTerms.push(item.question);
				}
			}
		}

		if (score >= minRelevance) {
			scoredWithOrder.push({
				order: entry.order,
				result: {
					component,
					score,
					matchedTerms: Array.from(new Set(matchedTerms)),
					highlightSnippet: component.description,
				},
			});
		}
	}

	// Sort descending by score, preserving deterministic registry order on ties
	scoredWithOrder.sort((a, b) => b.result.score - a.result.score || a.order - b.order);
	return scoredWithOrder.slice(0, limit).map((item) => item.result);
}

export interface TroubleshootingSearchResult {
	componentId: string;
	componentName: string;
	symptom: string;
	cause: string;
	solution: string;
	recoverySelector?: string;
	score: number;
}

/**
 * Rapid troubleshooting lookup by clinical symptom or error message
 */
export function findTroubleshooting(
	query: string,
	limit = 5,
): TroubleshootingSearchResult[] {
	const normalizedQuery = normalizeText(query);
	if (!normalizedQuery || limit <= 0) {
		return [];
	}
	const tokenEntries = tokenize(query).map((token) => {
		const stemToken = stemWord(token);
		return {
			token,
			stemToken,
			hasStem: stemToken.length >= 3,
		};
	});
	const index = getKnowledgeIndex();
	const trKeys: string[] = [normalizedQuery];
	for (const { token, stemToken, hasStem } of tokenEntries) {
		trKeys.push(token);
		if (hasStem) trKeys.push(stemToken);
	}
	const trCandidates = collectTrCandidates(index, trKeys);
	const results: Array<{ row: TroubleshootingSearchResult; order: number }> = [];

	for (const tr of trCandidates) {
		let score = 0;

		if (
			tr.normSymptom.includes(normalizedQuery) ||
			tr.normSolution.includes(normalizedQuery)
		) {
			score += 50;
		}

		for (const { token, stemToken, hasStem } of tokenEntries) {
			if (tr.normSymptom.includes(token) || (hasStem && tr.normSymptom.includes(stemToken))) score += 25;
			if (tr.normSolution.includes(token) || (hasStem && tr.normSolution.includes(stemToken))) score += 20;
			if (tr.normCause.includes(token) || (hasStem && tr.normCause.includes(stemToken))) score += 12;
			if (
				tr.recoverySelector &&
				(tr.recoverySelectorLower.includes(token) || (hasStem && tr.recoverySelectorLower.includes(stemToken)))
			) {
				score += 20;
			}
		}

		if (score >= 10) {
			results.push({
				order: tr.order,
				row: {
					componentId: tr.componentId,
					componentName: tr.componentName,
					symptom: tr.symptom,
					cause: tr.cause,
					solution: tr.solution,
					...(tr.recoverySelector ? { recoverySelector: tr.recoverySelector } : {}),
					score,
				},
			});
		}
	}

	results.sort((a, b) => b.row.score - a.row.score || a.order - b.order);
	return results.slice(0, limit).map((item) => item.row);
}

/**
 * Formats a component's operational knowledge into a clean Markdown block
 * specifically tailored for AI Agent prompts (Chairside Copilot, external LLMs)
 */
export function formatComponentForLLMContext(
	componentIdOrQuery: string,
	maxBudgetChars = 6000,
): string {
	let comp = getComponentKnowledgeById(componentIdOrQuery);
	if (!comp) {
		const search = findComponentKnowledge(componentIdOrQuery, {
			limit: 1,
			minRelevance: 30,
		});
		if (search.length > 0 && search[0]) {
			comp = search[0].component;
		}
	}

	if (!comp) {
		return `[Знания CRM]: Компонент "${componentIdOrQuery}" не найден в реестре.`;
	}

	const lines: string[] = [
		`### [КОМПОНЕНТ CRM: ${comp.name} (id: ${comp.id})]`,
		`- **Категория:** ${comp.categoryRu} (роут: \`${comp.route}\`, Tier: ${comp.tier})`,
		`- **Навигация:** ${comp.navigationHint || `Вкладка #${comp.route}`}`,
		`- **Роль:** ${comp.primaryRole.join(", ")}`,
		`- **Назначение:** ${comp.description}`,
		`- **Клинический сценарий (Workflow):** ${comp.clinicalWorkflow}`,
	];

	if (comp.quickTips && comp.quickTips.length > 0) {
		lines.push("", "#### Быстрые советы и клинические инварианты:");
		for (const tip of comp.quickTips) {
			lines.push(`  * ${tip}`);
		}
	}

	if (comp.hotkeys && Object.keys(comp.hotkeys).length > 0) {
		lines.push("", "#### Горячие клавиши экрана (Hotkeys):");
		for (const [key, desc] of Object.entries(comp.hotkeys)) {
			lines.push(`  * **${key}**: ${desc}`);
		}
	}

	lines.push("", "#### Доступные действия и проверенные селекторы для UI-автоматизации:");

	for (const action of comp.primaryActions) {
		const hotkeyStr = action.hotkey ? ` [Хоткей: ${action.hotkey}]` : "";
		const confirmStr = action.requiresConfirmation ? " *(требует подтверждения)*" : "";
		lines.push(
			`  * **${action.label}**${hotkeyStr}: селектор \`${action.selector}\` — ${action.effect}${confirmStr}`,
		);
	}

	if (Object.keys(comp.selectors).length > 0) {
		lines.push("", "#### Ключевые селекторы экрана:");
		for (const [key, sel] of Object.entries(comp.selectors)) {
			lines.push(`  * \`${key}\`: \`${sel}\``);
		}
	}

	if (comp.troubleshooting.length > 0) {
		lines.push("", "#### Диагностика и устранение проблем (Troubleshooting):");
		for (const tr of comp.troubleshooting) {
			lines.push(`  * **Симптом:** ${tr.symptom}`);
			lines.push(`    - *Причина:* ${tr.cause}`);
			lines.push(`    - *Решение:* ${tr.solution}`);
			if (tr.recoverySelector) {
				lines.push(`    - *Селектор восстановления:* \`${tr.recoverySelector}\``);
			}
		}
	}

	if (comp.faq.length > 0) {
		lines.push("", "#### Частые вопросы (FAQ):");
		for (const q of comp.faq) {
			lines.push(`  * **В:** ${q.question}`);
			lines.push(`    **О:** ${q.answer}`);
		}
	}

	lines.push(
		"",
		`- **Суверенитет масштаба (Мандат 8n):** ${comp.scaleAdaptability}`,
	);

	if (comp.complianceNotes) {
		lines.push(`- **Регламенты РФ:** ${comp.complianceNotes}`);
	}

	const tourTrack = getTourTrackForComponentId(comp.id);
	lines.push(
		"",
		"#### Интерактивное обучение и тур:",
		`  * **Режим обучения:** \`${tourTrack}\``,
		`  * [Запустить обучение по этому разделу](action:launch-tour:${tourTrack}:${comp.id})`,
	);

	const result = lines.join("\n");
	return result.length > maxBudgetChars
		? `${result.slice(0, maxBudgetChars)}...\n[Усечено по бюджету контекста]`
		: result;
}

/**
 * Returns an ultra-compact summary of all CRM modules for inclusion in LLM system prompt.
 * Enables AI agents to know every capability, route, hotkey and primary action in the CRM.
 */
export function formatKnowledgeBaseOverviewForLLM(): string {
	const lines: string[] = [
		"# КАРТА ЗНАНИЙ И КОМПОНЕНТОВ CRM DENTE (FOR AI AGENTS & COPILOT)",
		"В системе заложены следующие канонические компоненты с проверенными селекторами и хоткеями:",
	];

	for (const c of CRM_COMPONENT_REGISTRY) {
		const acts = c.primaryActions
			.map((a) => {
				const hk = a.hotkey ? ` [${a.hotkey}]` : "";
				return `[${a.label}${hk}: ${a.selector}]`;
			})
			.join(", ");
		const nav = c.navigationHint ? ` | Навигация: ${c.navigationHint}` : "";
		lines.push(
			`- **${c.name}** (\`${c.id}\`, роут: \`${c.route}\`, Tier ${c.tier}${nav}): ${c.shortName}. Действия: ${acts || "—"}. Ключи: ${c.keywords.slice(0, 5).join(", ")}.`,
		);
	}

	return lines.join("\n");
}

/**
 * Exports registry as plain JSON string for external telemetry or offline cache
 */
export function exportKnowledgeRegistryAsJson(): string {
	return JSON.stringify(CRM_COMPONENT_REGISTRY, null, 2);
}
