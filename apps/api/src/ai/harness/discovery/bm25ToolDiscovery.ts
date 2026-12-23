/**
 * bm25ToolDiscovery.ts — Лёгкий zero-dep Okapi BM25 поиск по 18 доменам CRM.
 *
 * Архитектурные эталоны (Reuse-First):
 * - Okapi BM25 (`k1 = 1.2`, `b = 0.75`) — классическая формула Robertson & Zaragoza (2009).
 * - `RAG-MCP` (arXiv:2505.03275) и `lazy-mcp` / `mcp-toolsearch-proxy` (MIT) — лексический отбор
 *   инструментов без отдельной векторной БД (экономия памяти под ПК с 4 ГБ ОЗУ, поиск < 1 мс).
 *
 * Безопасность: фильтры `soloDoctor` и `grantedPermissions` применяются ДО ранжирования —
 * скрытые модули (`leads`, `staff_payroll`, `analytics.pnl`) никогда не утекают в выдачу.
 */

import type { Permission } from "../../../security/permissions.js";
import {
	CRM_DOMAIN_ACTIONS,
	CRM_DOMAIN_META_BY_ID,
	type CrmDomainId,
	type DomainActionRiskLevel,
	type DomainActionSpec,
} from "./domainCatalog.js";

const BM25_K1 = 1.2;
const BM25_B = 0.75;
const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 12;

const RU_SUFFIXES: readonly string[] = [
	"оваться",
	"еваться",
	"иями",
	"ями",
	"ами",
	"ого",
	"его",
	"ому",
	"ему",
	"ыми",
	"ими",
	"иях",
	"иям",
	"ать",
	"ять",
	"ить",
	"еть",
	"уть",
	"ивать",
	"ывать",
	"овать",
	"евать",
	"ий",
	"ый",
	"ой",
	"ая",
	"яя",
	"ое",
	"ее",
	"ые",
	"ие",
	"ов",
	"ев",
	"ей",
	"ам",
	"ям",
	"ах",
	"ях",
	"ом",
	"ем",
	"ью",
	"ию",
	"ия",
	"ии",
	"а",
	"я",
	"у",
	"ю",
	"ы",
	"и",
	"е",
	"о",
	"ь",
];

const EN_SUFFIXES: readonly string[] = ["tion", "ment", "ing", "ies", "ed", "es", "s"];

const STOP_WORDS = new Set([
	"и",
	"в",
	"во",
	"на",
	"по",
	"для",
	"с",
	"со",
	"из",
	"от",
	"к",
	"ко",
	"у",
	"за",
	"об",
	"о",
	"не",
	"или",
	"а",
	"но",
	"как",
	"что",
	"это",
	"все",
	"всё",
	"мне",
	"нужно",
	"надо",
	"пожалуйста",
	"сделай",
	"the",
	"and",
	"for",
	"to",
	"of",
	"in",
	"on",
]);

const QUERY_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
	"p&l": ["pnl", "прибыль", "убытки"],
	"п&л": ["pnl", "прибыль", "убытки"],
	"кт": ["клкт", "3d", "cbct", "снимок"],
	"оптг": ["панорама", "снимок", "рентген"],
	"трг": ["рентген", "снимок", "клкт"],
	"3д": ["3d", "клкт", "cbct"],
	"зп": ["зарплата", "выплата", "payroll"],
	"ндфл": ["налоговая", "вычет", "справка"],
	"цсо": ["автоклав", "стерилизация"],
	"окошко": ["свободные", "окна", "слот"],
	"перенос": ["перенести", "сдвинуть", "reschedule"],
	"нал": ["наличные", "cash"],
	"налом": ["наличные", "cash"],
	"тг": ["telegram", "телеграм"],
	"ватсап": ["whatsapp"],
	"воцап": ["whatsapp"],
	"смс": ["sms"],
	"зтл": ["лаборатория", "наряд"],
	"восьмерка": ["удаление", "зуб", "extract"],
	"восьмерку": ["удаление", "зуб", "extract"],
	"48": ["удаление", "зуб", "восьмерку"],
	"вычет": ["налоговая", "справка", "документ"],
};

const GENERIC_ACTOR_TOKENS = new Set([
	"врач",
	"доктор",
	"пациент",
	"клиник",
	"сотрудник",
	"покаж",
	"найт",
	"найд",
	"сдела",
	"откр",
	"получ",
]);

const FIELD_WEIGHTS = {
	action: 3.0,
	keywords: 3.0,
	summaryRu: 2.0,
	domain: 0.8,
	routes: 1.0,
} as const;

export interface DiscoveryQueryOptions {
	readonly query: string;
	readonly domain?: CrmDomainId | undefined;
	readonly soloDoctor?: boolean | undefined;
	readonly grantedPermissions?: ReadonlySet<Permission> | readonly Permission[] | undefined;
	readonly riskLevel?: DomainActionRiskLevel | undefined;
	readonly limit?: number | undefined;
	readonly includeUnmapped?: boolean | undefined;
}

export interface DiscoveryHit {
	readonly spec: DomainActionSpec;
	readonly score: number;
}

interface IndexedActionDoc {
	readonly spec: DomainActionSpec;
	readonly termFreqs: Map<string, number>;
	readonly termList: readonly [string, number][];
	readonly docLengthFactor: number;
	readonly normalizedHaystack: string;
	readonly normalizedKeywords: readonly string[];
}

interface Posting {
	readonly docIdx: number;
	readonly scoreBoost: number;
}

interface Bm25Index {
	readonly docs: readonly IndexedActionDoc[];
	readonly exactPostings: Map<string, readonly Posting[]>;
	readonly prefix4Postings: Map<string, readonly Posting[]>;
}

/**
 * Нормализует RU/EN строку: нижний регистр, `ё -> е`, мягкое усечение частых окончаний.
 */
export function normalizeRuEnToken(rawToken: string): string {
	const cleaned = rawToken.toLowerCase().replace(/ё/g, "е").trim();
	if (cleaned.length <= 2) return cleaned;

	const isCyrillic = /[\u0400-\u04ff]/.test(cleaned);
	if (isCyrillic) {
		for (const suffix of RU_SUFFIXES) {
			if (cleaned.length - suffix.length >= 3 && cleaned.endsWith(suffix)) {
				return cleaned.slice(0, cleaned.length - suffix.length);
			}
		}
		return cleaned;
	}

	if (/^[a-z]+$/.test(cleaned)) {
		for (const suffix of EN_SUFFIXES) {
			if (cleaned.length - suffix.length >= 3 && cleaned.endsWith(suffix)) {
				return cleaned.slice(0, cleaned.length - suffix.length);
			}
		}
	}
	return cleaned;
}

export function tokenizeForBm25(text: string, expandSynonyms = false): string[] {
	const lower = text.toLowerCase().replace(/ё/g, "е");
	const rawTokens = lower
		.replace(/p\s*&\s*l/g, " pnl p&l ")
		.split(/[^\p{L}\p{N}&]+/u)
		.map((part) => part.trim())
		.filter((part) => part.length >= 2 && !STOP_WORDS.has(part));

	const result: string[] = [];
	for (const raw of rawTokens) {
		const norm = normalizeRuEnToken(raw);
		if (norm.length >= 2) {
			result.push(norm);
		}
		if (expandSynonyms) {
			const syns = QUERY_SYNONYMS[raw] ?? QUERY_SYNONYMS[norm];
			if (syns) {
				for (const syn of syns) {
					const normSyn = normalizeRuEnToken(syn);
					if (normSyn.length >= 2) {
						result.push(normSyn);
					}
				}
			}
		}
	}
	return result;
}

function addWeightedTerms(
	freqs: Map<string, number>,
	text: string,
	weight: number,
): number {
	const tokens = tokenizeForBm25(text, false);
	let added = 0;
	for (const tok of tokens) {
		freqs.set(tok, (freqs.get(tok) ?? 0) + weight);
		added += weight;
	}
	return added;
}

function buildBm25Index(actions: readonly DomainActionSpec[]): Bm25Index {
	const rawDocs: Array<{
		spec: DomainActionSpec;
		termFreqs: Map<string, number>;
		docLength: number;
		normalizedHaystack: string;
		normalizedKeywords: readonly string[];
	}> = [];
	const docFreq = new Map<string, number>();
	let totalLen = 0;

	for (const spec of actions) {
		const termFreqs = new Map<string, number>();
		let docLength = 0;
		const domainMeta = CRM_DOMAIN_META_BY_ID[spec.domain];

		docLength += addWeightedTerms(
			termFreqs,
			spec.action.replace(/_/g, " "),
			FIELD_WEIGHTS.action,
		);
		docLength += addWeightedTerms(
			termFreqs,
			spec.keywords.join(" "),
			FIELD_WEIGHTS.keywords,
		);
		docLength += addWeightedTerms(
			termFreqs,
			spec.summaryRu,
			FIELD_WEIGHTS.summaryRu,
		);
		docLength += addWeightedTerms(
			termFreqs,
			`${spec.domain.replace(/_/g, " ")} ${domainMeta.titleRu}`,
			FIELD_WEIGHTS.domain,
		);
		docLength += addWeightedTerms(
			termFreqs,
			spec.routePrefixes.join(" ").replace(/[/{}-]/g, " "),
			FIELD_WEIGHTS.routes,
		);

		for (const term of termFreqs.keys()) {
			docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
		}

		const normalizedKeywords = spec.keywords
			.map((kw) => kw.toLowerCase().replace(/ё/g, "е"))
			.filter((kw) => kw.length >= 4);

		const normalizedHaystack = [
			spec.domain,
			spec.action,
			spec.summaryRu,
			...spec.keywords,
			domainMeta.titleRu,
		]
			.join(" ")
			.toLowerCase()
			.replace(/ё/g, "е");

		rawDocs.push({ spec, termFreqs, docLength, normalizedHaystack, normalizedKeywords });
		totalLen += docLength;
	}

	const corpusSize = rawDocs.length;
	const avgDocLength = corpusSize > 0 ? totalLen / corpusSize : 1;
	const idfByTerm = new Map<string, number>();
	for (const [term, df] of docFreq) {
		idfByTerm.set(term, Math.log(1 + (corpusSize - df + 0.5) / (df + 0.5)));
	}

	const docs: IndexedActionDoc[] = rawDocs.map((d) => ({
		spec: d.spec,
		termFreqs: d.termFreqs,
		termList: [...d.termFreqs.entries()].filter(([term]) => term.length >= 4),
		docLengthFactor: BM25_K1 * (1 - BM25_B + BM25_B * (d.docLength / avgDocLength)),
		normalizedHaystack: d.normalizedHaystack,
		normalizedKeywords: d.normalizedKeywords,
	}));

	const exactPostings = new Map<string, Posting[]>();
	const prefix4Postings = new Map<string, Posting[]>();
	for (let docIdx = 0; docIdx < docs.length; docIdx += 1) {
		const doc = docs[docIdx];
		if (!doc) continue;
		for (const [term, tf] of doc.termFreqs) {
			const idf = idfByTerm.get(term) ?? 0;
			const boost = idf * ((tf * (BM25_K1 + 1)) / (tf + doc.docLengthFactor));
			if (boost <= 0) continue;
			let list = exactPostings.get(term);
			if (!list) {
				list = [];
				exactPostings.set(term, list);
			}
			list.push({ docIdx, scoreBoost: boost });

			if (term.length >= 4) {
				const p4 = term.slice(0, 4);
				let pList = prefix4Postings.get(p4);
				if (!pList) {
					pList = [];
					prefix4Postings.set(p4, pList);
				}
				pList.push({ docIdx, scoreBoost: 0.45 * boost });
			}
		}
	}

	return { docs, exactPostings, prefix4Postings };
}

const DEFAULT_INDEX: Bm25Index = buildBm25Index(CRM_DOMAIN_ACTIONS);

function isActionAllowedForCaller(
	spec: DomainActionSpec,
	options: DiscoveryQueryOptions,
	permissionSet: ReadonlySet<Permission> | null,
): boolean {
	if (!options.includeUnmapped && !spec.existingToolRef) {
		return false;
	}
	if (options.domain && spec.domain !== options.domain) {
		return false;
	}
	if (options.riskLevel && spec.riskLevel !== options.riskLevel) {
		return false;
	}
	if (options.soloDoctor) {
		const domainMeta = CRM_DOMAIN_META_BY_ID[spec.domain];
		if (!domainMeta.soloDoctorVisible || !spec.soloDoctorVisible) {
			return false;
		}
	}
	if (permissionSet !== null && spec.permission !== null) {
		if (!permissionSet.has(spec.permission)) {
			return false;
		}
	}
	return true;
}

function toPermissionSet(
	granted?: ReadonlySet<Permission> | readonly Permission[] | undefined,
): ReadonlySet<Permission> | null {
	if (granted === undefined) return null;
	if (granted instanceof Set) return granted;
	return new Set<Permission>(granted);
}

/**
 * Выполняет быстрый BM25-поиск действий CRM с жёсткой пред-фильтрацией по `soloDoctor` и RBAC.
 */
export function discoverCrmActions(
	options: DiscoveryQueryOptions,
): readonly DiscoveryHit[] {
	const limit = Math.max(1, Math.min(MAX_LIMIT, options.limit ?? DEFAULT_LIMIT));
	const permissionSet = toPermissionSet(options.grantedPermissions);
	const rawQuery = options.query.toLowerCase().replace(/ё/g, "е").trim();
	const queryTokens = tokenizeForBm25(rawQuery, true);
	const uniqueQueryTerms = [...new Set(queryTokens)];
	const hasDiscriminatingTerms = uniqueQueryTerms.some(
		(term) => !GENERIC_ACTOR_TOKENS.has(term),
	);

	const hits: DiscoveryHit[] = [];

	if (uniqueQueryTerms.length === 0) {
		if (options.domain) {
			for (const doc of DEFAULT_INDEX.docs) {
				if (isActionAllowedForCaller(doc.spec, options, permissionSet)) {
					hits.push({ spec: doc.spec, score: 1 });
				}
			}
		}
		return hits.slice(0, limit);
	}

	const scores = new Map<number, number>();
	const discMatched = new Set<number>();

	for (const term of uniqueQueryTerms) {
		const isGeneric = GENERIC_ACTOR_TOKENS.has(term);
		const exact = DEFAULT_INDEX.exactPostings.get(term);
		if (exact) {
			for (const p of exact) {
				scores.set(p.docIdx, (scores.get(p.docIdx) ?? 0) + p.scoreBoost);
				if (!isGeneric) discMatched.add(p.docIdx);
			}
			continue;
		}
		if (term.length >= 4) {
			const bucket = DEFAULT_INDEX.prefix4Postings.get(term.slice(0, 4));
			if (bucket) {
				const seenInTerm = new Set<number>();
				for (const p of bucket) {
					if (seenInTerm.has(p.docIdx)) continue;
					const doc = DEFAULT_INDEX.docs[p.docIdx];
					if (!doc) continue;
					const matchesPrefix = doc.termList.some(
						([docTerm]) => docTerm.startsWith(term) || term.startsWith(docTerm),
					);
					if (!matchesPrefix) continue;
					seenInTerm.add(p.docIdx);
					scores.set(p.docIdx, (scores.get(p.docIdx) ?? 0) + p.scoreBoost);
					if (!isGeneric) discMatched.add(p.docIdx);
				}
			}
		}
	}

	for (let docIdx = 0; docIdx < DEFAULT_INDEX.docs.length; docIdx += 1) {
		const doc = DEFAULT_INDEX.docs[docIdx];
		if (!doc || !isActionAllowedForCaller(doc.spec, options, permissionSet)) {
			continue;
		}

		let score = scores.get(docIdx) ?? 0;
		let matchedDiscriminatingTerm = discMatched.has(docIdx);

		if (rawQuery.length >= 3 && doc.normalizedHaystack.includes(rawQuery)) {
			score += 2.2;
			matchedDiscriminatingTerm = true;
		}

		for (const kwNorm of doc.normalizedKeywords) {
			if (rawQuery.includes(kwNorm)) {
				score += 1.8;
				matchedDiscriminatingTerm = true;
			}
		}

		if (hasDiscriminatingTerms && !matchedDiscriminatingTerm) {
			continue;
		}

		if (score > 0) {
			hits.push({ spec: doc.spec, score: Math.round(score * 1000) / 1000 });
		}
	}

	hits.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return `${a.spec.domain}.${a.spec.action}`.localeCompare(
			`${b.spec.domain}.${b.spec.action}`,
		);
	});

	return hits.slice(0, limit);
}

function levenshteinDistance(a: string, b: string): number {
	const m = a.length;
	const n = b.length;
	if (m === 0) return n;
	if (n === 0) return m;

	let prev: number[] = Array.from({ length: n + 1 }, (_, i) => i);
	let curr: number[] = new Array<number>(n + 1).fill(0);

	for (let i = 1; i <= m; i += 1) {
		curr[0] = i;
		const charA = a[i - 1];
		for (let j = 1; j <= n; j += 1) {
			const cost = charA === b[j - 1] ? 0 : 1;
			const del = (prev[j] ?? 0) + 1;
			const ins = (curr[j - 1] ?? 0) + 1;
			const sub = (prev[j - 1] ?? 0) + cost;
			curr[j] = Math.min(del, ins, sub);
		}
		const swap = prev;
		prev = curr;
		curr = swap;
	}
	return prev[n] ?? Math.max(m, n);
}

/**
 * Подбирает до `limit` ближайших допустимых имён инструментов при `UNKNOWN_TOOL`.
 */
export function didYouMeanToolNames(
	requestedName: string,
	allowedNames: readonly string[],
	limit = 3,
): string[] {
	const req = requestedName.trim().toLowerCase();
	if (!req || allowedNames.length === 0) return [];
	const reqTokens = new Set(req.split(/[_\-.\s]+/).filter((t) => t.length >= 2));

	const scored = allowedNames.map((name) => {
		const cand = name.toLowerCase();
		const dist = levenshteinDistance(req, cand);
		const maxLen = Math.max(req.length, cand.length, 1);
		const editSim = 1 - dist / maxLen;
		const candTokens = cand.split(/[_\-.\s]+/).filter((t) => t.length >= 2);
		let overlap = 0;
		for (const tok of candTokens) {
			if (reqTokens.has(tok) || req.includes(tok)) {
				overlap += 1;
			}
		}
		const tokenBonus = overlap > 0 ? Math.min(0.6, overlap * 0.28) : 0;
		const prefixBonus = cand.includes(req) || req.includes(cand) ? 0.25 : 0;
		return { name, score: editSim + tokenBonus + prefixBonus };
	});

	return scored
		.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
		.slice(0, Math.max(1, limit))
		.map((entry) => entry.name);
}

export interface DiscoveryGuidance {
	readonly whenToUse: string;
	readonly whenNotToUse?: string | undefined;
	readonly argsHint: string;
	readonly exampleArgs: string;
}

const DEFAULT_EXAMPLE_BY_FIELD: Readonly<Record<string, string>> = {
	patientId: '"<patient_id>"',
	visitId: '"<visit_id>"',
	appointmentId: '"<appointment_id>"',
	planId: '"<plan_id>"',
	stageId: '"<stage_id>"',
	invoiceId: '"<invoice_id>"',
	paymentId: '"<payment_id>"',
	shiftId: '"<shift_id>"',
	cashBoxId: '"<cashbox_id>"',
	documentId: '"<document_id>"',
	diaryId: '"<diary_id>"',
	orderId: '"<order_id>"',
	snapshotId: '"<snapshot_id>"',
	inboxItemId: '"<inbox_id>"',
	studyId: '"<study_id>"',
	serviceId: '"<service_id>"',
	staffId: '"<staff_id>"',
	doctorId: '"<doctor_id>"',
	leadId: '"<lead_id>"',
	supplierId: '"<supplier_id>"',
	bundleId: '"<bundle_id>"',
	batchId: '"<batch_id>"',
	recordId: '"<record_id>"',
	operationId: '"<operation_id>"',
	reasonId: '"<reason_id>"',
	actId: '"<act_id>"',
	channelId: '"<channel_id>"',
	templateId: '"<template_id>"',
	sourcePatientId: '"<source_id>"',
	targetPatientId: '"<target_id>"',
	primaryPatientId: '"<primary_patient_id>"',
	duplicatePatientId: '"<duplicate_patient_id>"',
	relatedPatientId: '"<related_id>"',
	relationshipType: '"parent"',
	inventoryItemId: '"<inventory_item_id>"',
	transactionId: '"<transaction_id>"',
	labOrderId: '"<lab_order_id>"',
	bankStatementTxId: '"<bank_tx_id>"',
	batchNumber: '"LOT-2026-01"',
	expirationDate: '"2027-12-31"',
	dateKey: '"2026-12-25"',
	dueDate: '"2026-12-26"',
	laboratoryName: '"ЗТЛ Премиум"',
	material: '"Диоксид циркония"',
	name: '"План лечения"',
	stageName: '"Терапевтический этап"',
	patientName: '"Мария Петрова"',
	reasonText: '"Корректировка операции"',
	countedCashKopecks: "1200000",
	documentType: '"emr_card"',
	cycles: '[{"targetTemperatureC":134,"targetPressureBar":2.1,"exposureTimeMinutes":5,"packagedItemsCount":10}]',
	batches: '[{"testType":"both","batchItemCount":10,"testedSampleCount":3}]',
	body: '"Напоминаем о визите завтра в 10:00"',
	chairName: '"Все кресла"',
	reservationType: '"other"',
	note: '"Плановая пауза"',
	toothNumber: "36",
	toothId: "36",
	targetTeeth: "[48]",
	amountKopecks: "500000",
	priceKopecks: "350000",
	unitPriceKopecks: "350000",
	actualCashKopecks: "1200000",
	quantity: "1",
	batchCount: "1",
	temperatureC: "134",
	durationMin: "18",
	durationMinutes: "30",
	termsMonths: "12",
	rateBasisPoints: "3000",
	period: '"month"',
	date: '"2026-12-25"',
	shiftDate: '"2026-12-25"',
	periodFrom: '"2026-12-01"',
	periodTo: '"2026-12-31"',
	startsAt: '"2026-12-25T10:00:00+03:00"',
	dueAt: '"2026-12-26T12:00:00+03:00"',
	confirmed: "true",
	status: '"active"',
	method: '"card"',
	channel: '"telegram"',
	kind: '"contract"',
	state: '"caries"',
	siteCode: '"MV"',
	pocketMm: "4",
	courseType: '"aligners"',
	relationType: '"parent"',
	wasteClass: '"B"',
	testType: '"azopyram"',
	result: '"negative"',
	scope: '"clinic"',
	mode: '"create"',
	clinicMode: '"solo_doctor"',
	discountAllocationModel: '"shared_proportional"',
	entityType: '"pricelist"',
	code: '"A16.07.002"',
	serviceCode: '"A16.07.002"',
	title: '"План лечения"',
	fullName: '"Иванов Иван Иванович"',
	contactName: '"Мария Петрова"',
	phone: '"+79991234567"',
	text: '"Напоминаем о визите завтра в 10:00"',
	reason: '"Уточнение расписания"',
	description: '"Закупка расходников"',
	complaints: '"Боль от холодного"',
	objectiveStatus: '"Полость на 36 зубе"',
	diagnosis: '"K02.1"',
	treatment: '"Пломбирование"',
	workType: '"Коронка диоксид циркония"',
	brand: '"Straumann"',
	slug: '"clinic_protocol"',
	bodyMd: '"# Правило"',
	instructionMd: '"# Инструкция навыка\\nПорядок действий клиники."',
	layer: '"org"',
	ruleMarkdown: '"Всегда уточняй способ оплаты."',
	auditId: '"<audit_id>"',
	patches: '[{"key":"clinic.name","value":"DENTE"}]',
	secretName: '"TG_BOT_TOKEN"',
	secretKey: '"telegram_bot_token"',
	providerGroup: '"telegram"',
	allowedEgressHosts: '["api.telegram.org"]',
	labelRu: '"Токен Telegram"',
	filePath: '"references/guide.md"',
	scriptPath: '"scripts/run.mjs"',
	targetUrl: '"https://api.telegram.org"',
	topic: '"Сводка по протоколу"',
	rawContext: '"Исходный текст документа..."',
	role: '"doctor"',
	cashbackPercent: "5",
	enabled: "true",
	discountPercent: "10",
	discountKopecks: "50000",
	query: '"Иванов"',
	category: '"therapy"',
	items: "[]",
	patchSet: "[]",
	leadIds: '["<lead_id>"]',
	chairs: "[]",
	doctors: "[]",
	visitIds: '["<visit_id>"]',
};

function synthesizeExampleArgs(spec: DomainActionSpec): string {
	if (spec.exampleArgs) return spec.exampleArgs;
	const inner = spec.argsHint.trim().replace(/^\{|\}$/g, "").trim();
	if (!inner) return "{}";
	const pairs: string[] = [];
	for (const rawPart of inner.split(",")) {
		const token = rawPart.trim();
		if (!token) continue;
		const colonIdx = token.indexOf(":");
		const keyPart = (colonIdx >= 0 ? token.slice(0, colonIdx) : token).trim();
		const isOptional = keyPart.endsWith("?");
		const cleanKey = keyPart.replace(/\?$/, "").replace(/\[\]$/, "").trim();
		if (!cleanKey || cleanKey.includes("|")) continue;
		if (isOptional && pairs.length >= 2) continue;
		if (isOptional && cleanKey !== "patientId" && cleanKey !== "query") continue;

		if (colonIdx >= 0) {
			const literalMatch = /'([^']+)'/.exec(token.slice(colonIdx + 1));
			if (literalMatch && literalMatch[1]) {
				pairs.push(`"${cleanKey}":"${literalMatch[1]}"`);
				continue;
			}
		}
		const val = DEFAULT_EXAMPLE_BY_FIELD[cleanKey];
		if (val !== undefined) {
			pairs.push(`"${cleanKey}":${val}`);
		}
		if (pairs.length >= 4) break;
	}
	if (spec.riskLevel === "hard_lock" && !pairs.some((p) => p.startsWith('"confirmed":'))) {
		const shouldAppendConfirmed = !spec.existingToolRef || /\bconfirmed\b/.test(spec.argsHint);
		if (shouldAppendConfirmed) {
			pairs.push('"confirmed":true');
		}
	}
	return `{${pairs.join(",")}}`;
}

/**
 * Возвращает полную компактную карточку вызова для `crm_discover`
 * (чтобы любая модель — крупная или экономичная — точно знала когда и как вызывать действие).
 */
export function buildActionGuidance(spec: DomainActionSpec): DiscoveryGuidance {
	const whenToUse =
		spec.whenToUseRu ??
		(spec.riskLevel === "read"
			? `${spec.summaryRu}`
			: `${spec.summaryRu} (с явными параметрами${spec.riskLevel === "hard_lock" ? " и согласием врача" : ""})`);
	return {
		whenToUse,
		...(spec.whenNotToUseRu ? { whenNotToUse: spec.whenNotToUseRu } : {}),
		argsHint: spec.argsHint,
		exampleArgs: synthesizeExampleArgs(spec),
	};
}

/**
 * Компактная сериализация выдачи `crm_discover` для сообщения `role: "tool"`
 * (жёстко укладывается в ~600 токенов на 6 записей с `когда`, `args` и `пример`).
 */
export function formatDiscoveryResultForToolMessage(
	hits: readonly DiscoveryHit[],
): string {
	if (hits.length === 0) {
		return "Ничего не найдено (с учётом прав роли и режима клиники). Уточните домен или формулировку.";
	}
	const lines = hits.map((hit, idx) => {
		const s = hit.spec;
		const g = buildActionGuidance(s);
		const riskTag = s.riskLevel === "hard_lock" ? "подтв." : s.riskLevel === "write" ? "запись" : "чтение";
		const notLine = g.whenNotToUse ? ` | не для: ${g.whenNotToUse}` : "";
		return `${idx + 1}. ${s.domain}.${s.action} [${riskTag}]\n   когда: ${g.whenToUse}${notLine}\n   args: ${g.argsHint} | пример: ${g.exampleArgs}`;
	});
	return `Найдено: ${hits.length}\n${lines.join("\n")}\nВызов: crm_call({ domain, action, args }).`;
}
