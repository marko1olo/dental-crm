/**
 * apps/api/src/migration/fkGraphInference.ts
 *
 * Stage 2: Zero-LLM Foreign Key Graph Inference & Topological Ordering (D-05 / M2).
 * Recovers relational edges for unfamiliar custom/legacy DBs (CSV/JSON/SQLite/DBF) via:
 *   1) Primary Key candidate scoring (distinctRatio >= 0.98, nullRatio <= 0.01, key naming)
 *   2) Bounded Inclusion Dependency overlap (|V(child) ∩ V(parent)| / |V(child)| >= 0.80)
 *   3) Lexical column-to-table correlation + Kahn's topological sort with deterministic cycle breaking
 */

import type {
	FkGraphEdge,
	FkGraphSnapshot,
	MigrationBundleEntityKind,
} from "@dental/shared";
import { inferEntityKindFromTableAndColumns } from "./bundleDependencyGraph.js";

export interface TableSampleInput {
	tableName: string;
	columns: readonly string[];
	rows: readonly (readonly string[])[];
	inferredRole?: MigrationBundleEntityKind | undefined;
}

export interface InferredPrimaryKey {
	tableName: string;
	columnName: string;
	distinctRatio: number;
	nullRatio: number;
	lexicalBonus: number;
	score: number;
}

export interface InferredFkEdge {
	childTable: string;
	childColumn: string;
	parentTable: string;
	parentColumn: string;
	parentEntityKind: MigrationBundleEntityKind;
	inclusionRatio: number;
	lexicalScore: number;
	confidence: number;
	matchedSamples: number;
}

export interface FkGraphInferenceResult {
	primaryKeys: Record<string, InferredPrimaryKey[]>;
	edges: InferredFkEdge[];
	loadOrder: string[];
	brokenCycles: InferredFkEdge[];
	tierByTable: Record<string, number>;
	roleByTable: Record<string, MigrationBundleEntityKind>;
	snapshot: FkGraphSnapshot;
}

const DEFAULT_MAX_SAMPLE_ROWS = 2000;
const DEFAULT_MIN_INCLUSION_RATIO = 0.8;

const ROLE_CANONICAL_TIER: Readonly<Record<MigrationBundleEntityKind, number>> = {
	clinics: 10,
	branches: 15,
	doctors: 20,
	services: 30,
	family_groups: 35,
	patients: 40,
	appointments: 50,
	visits: 60,
	tooth_states: 70,
	treatment_plans: 80,
	invoices: 90,
	payments: 100,
	inventory_items: 110,
	patient_documents: 110,
	dicom_studies: 110,
	unknown: 65,
};

const PK_NAME_RE = /^(?:id|uid|guid|uuid|code|ref_key|pcode|dcode|treatcode|schet_id)$/i;
const ID_SUFFIX_RE = /(?:^|_)(?:id|code|key|ref|num|uid)$/i;
const NON_KEY_VALUE_RE = /(?:\s{2,}|^\d{4}-\d{2}-\d{2}[T\s]|\d{2}\.\d{2}\.\d{4}|@|^\+?[78]\d{9,10}$)/;
const MONEY_LIKE_NAME_RE = /(?:amount|sum|price|total|cost|paid|debt|advance|discount|salary|rub|kopeck)/i;
const DATE_LIKE_NAME_RE = /(?:date|birth|created|updated|paid_at|start|end|time)/i;

function normalizeKeyToken(raw: string | null | undefined): string {
	const text = (raw ?? "").trim();
	if (!text) return "";
	if (text === "00000000-0000-0000-0000-000000000000") return "";
	return text;
}

function normalizeIdentifierWords(name: string): string[] {
	return name
		.replace(/([a-z0-9])([A-Z])/g, "$1_$2")
		.toLowerCase()
		.split(/[^a-z0-9а-яё]+/i)
		.filter((w) => w.length > 0);
}

const TABLE_SYNONYM_STEMS: Readonly<Record<string, readonly string[]>> = {
	patients: ["patient", "client", "clients", "person", "persons", "pacient", "pcode"],
	clinics: ["clinic", "filial", "branch", "org", "organization"],
	doctors: ["doctor", "doc", "staff", "medecin", "employee", "master", "dcode", "vrach"],
	services: ["service", "price", "jprice", "manipulation", "item", "nomenklatura", "scode"],
	appointments: ["appointment", "schedule", "booking", "reception", "talon", "planning", "record"],
	visits: ["visit", "treat", "treatment", "priem", "clhist", "acte", "history"],
	invoices: ["invoice", "bill", "schet", "order", "facture"],
	payments: ["payment", "pay", "kassa", "receipt", "transaction", "reglement"],
};

function stemTableTokens(tableName: string): string[] {
	const words = normalizeIdentifierWords(tableName);
	const stems = new Set<string>();
	for (const w of words) {
		stems.add(w);
		if (w.endsWith("s") && w.length > 3) stems.add(w.slice(0, -1));
		if (w in TABLE_SYNONYM_STEMS) {
			for (const syn of TABLE_SYNONYM_STEMS[w] ?? []) stems.add(syn);
		}
		for (const [canon, syns] of Object.entries(TABLE_SYNONYM_STEMS)) {
			if (syns.includes(w)) {
				stems.add(canon);
				for (const s of syns) stems.add(s);
			}
		}
	}
	return [...stems];
}

function computeLexicalFkScore(
	childColumn: string,
	parentTable: string,
	parentColumn: string,
): number {
	const childWords = normalizeIdentifierWords(childColumn);
	const parentWords = normalizeIdentifierWords(parentColumn);
	const parentTableStems = stemTableTokens(parentTable);
	const childJoined = childColumn.toLowerCase();
	const parentJoined = parentColumn.toLowerCase();

	let score = 0;
	if (childJoined === parentJoined && PK_NAME_RE.test(childJoined) && childJoined !== "id") {
		score += 0.95;
	}

	const stemMatches = parentTableStems.some((stem) =>
		childWords.some((cw) => cw === stem || cw.startsWith(stem)),
	);
	if (stemMatches) {
		score = Math.max(score, ID_SUFFIX_RE.test(childColumn) ? 0.92 : 0.72);
	}

	const firstParentWord = parentWords[0];
	if (firstParentWord && childWords.includes(firstParentWord) && firstParentWord !== "id") {
		score = Math.max(score, 0.78);
	}

	if (ID_SUFFIX_RE.test(childColumn) && score === 0) {
		score = 0.25;
	}

	return Number(Math.min(1, score).toFixed(3));
}

function isEligibleKeyColumn(colName: string, values: readonly string[]): boolean {
	if (MONEY_LIKE_NAME_RE.test(colName) || DATE_LIKE_NAME_RE.test(colName)) return false;
	let checked = 0;
	let piiOrTextHits = 0;
	for (const val of values) {
		if (!val) continue;
		checked++;
		if (val.length > 64 || NON_KEY_VALUE_RE.test(val)) {
			piiOrTextHits++;
		}
		if (checked >= 40) break;
	}
	if (checked === 0) return false;
	return piiOrTextHits / checked <= 0.1;
}

function resolveTableRole(table: TableSampleInput): MigrationBundleEntityKind {
	if (table.inferredRole && table.inferredRole !== "unknown") {
		return table.inferredRole;
	}
	return inferEntityKindFromTableAndColumns(table.tableName, [...table.columns]);
}

/**
 * Infers Primary Keys, Foreign Key Inclusion Dependencies, and safe topological load order.
 */
export function inferFkGraphFromTables(
	tables: readonly TableSampleInput[],
	options?: {
		maxSampleRows?: number | undefined;
		minInclusionRatio?: number | undefined;
	},
): FkGraphInferenceResult {
	const maxSampleRows = Math.min(
		Math.max(options?.maxSampleRows ?? DEFAULT_MAX_SAMPLE_ROWS, 10),
		DEFAULT_MAX_SAMPLE_ROWS,
	);
	const minInclusionRatio = options?.minInclusionRatio ?? DEFAULT_MIN_INCLUSION_RATIO;

	const primaryKeys: Record<string, InferredPrimaryKey[]> = {};
	const pkValueSets = new Map<string, Set<string>>();
	const colValueLists = new Map<string, string[]>();
	const tierByTable: Record<string, number> = {};
	const roleByTable: Record<string, MigrationBundleEntityKind> = {};

	for (const table of tables) {
		const role = resolveTableRole(table);
		roleByTable[table.tableName] = role;
		tierByTable[table.tableName] = ROLE_CANONICAL_TIER[role] ?? 65;

		const sampledRows = table.rows.slice(0, maxSampleRows);
		const totalRows = sampledRows.length;
		const pkCandidates: InferredPrimaryKey[] = [];

		for (let colIdx = 0; colIdx < table.columns.length; colIdx++) {
			const colName = table.columns[colIdx];
			if (!colName) continue;
			const nonNullValues: string[] = [];
			for (const row of sampledRows) {
				const token = normalizeKeyToken(row[colIdx]);
				if (token.length > 0) nonNullValues.push(token);
			}
			const colKey = `${table.tableName}::${colName}`;
			colValueLists.set(colKey, nonNullValues);

			if (nonNullValues.length === 0 || totalRows === 0) continue;
			if (!isEligibleKeyColumn(colName, nonNullValues)) continue;

			const uniqueSet = new Set(nonNullValues);
			const distinctRatio = uniqueSet.size / nonNullValues.length;
			const nullRatio = (totalRows - nonNullValues.length) / totalRows;

			const isStrictPk = distinctRatio >= 0.98 && nullRatio <= 0.01;
			const isNamedPk =
				PK_NAME_RE.test(colName) && distinctRatio >= 0.9 && nullRatio <= 0.05;

			if (!isStrictPk && !isNamedPk) continue;

			let lexicalBonus = 0;
			if (/^id$/i.test(colName)) lexicalBonus = 0.45;
			else if (PK_NAME_RE.test(colName)) lexicalBonus = 0.42;
			else if (ID_SUFFIX_RE.test(colName)) lexicalBonus = 0.25;

			const ownTableStems = stemTableTokens(table.tableName);
			const colWords = normalizeIdentifierWords(colName);
			const matchesOwnTable = ownTableStems.some((stem) =>
				colWords.some((cw) => cw === stem || cw.startsWith(stem)),
			);
			if (matchesOwnTable) {
				lexicalBonus += 0.35;
			} else if (colName !== "id") {
				// Penalize FK-like columns that name a DIFFERENT table (e.g. visit_ref inside payments_tbl)
				const matchesOtherTable = tables.some(
					(other) =>
						other.tableName !== table.tableName &&
						stemTableTokens(other.tableName).some((stem) =>
							colWords.some((cw) => cw === stem || cw.startsWith(stem)),
						),
				);
				if (matchesOtherTable) {
					lexicalBonus -= 0.55;
				}
			}

			const score = Number(
				(distinctRatio * 0.55 + (1 - nullRatio) * 0.15 + lexicalBonus).toFixed(4),
			);

			pkCandidates.push({
				tableName: table.tableName,
				columnName: colName,
				distinctRatio: Number(distinctRatio.toFixed(4)),
				nullRatio: Number(nullRatio.toFixed(4)),
				lexicalBonus,
				score,
			});
			pkValueSets.set(colKey, uniqueSet);
		}

		pkCandidates.sort(
			(a, b) => b.score - a.score || a.columnName.localeCompare(b.columnName),
		);
		primaryKeys[table.tableName] = pkCandidates;
	}

	const rawEdges: InferredFkEdge[] = [];
	for (const childTable of tables) {
		const childPkNames = new Set(
			(primaryKeys[childTable.tableName] ?? []).slice(0, 1).map((p) => p.columnName),
		);

		for (const childCol of childTable.columns) {
			if (/^id$/i.test(childCol) && childPkNames.has(childCol)) continue;
			const childValues = colValueLists.get(`${childTable.tableName}::${childCol}`) ?? [];
			if (childValues.length === 0) continue;
			if (!isEligibleKeyColumn(childCol, childValues)) continue;

			const childUnique = new Set(childValues);
			if (childUnique.size === 0) continue;

			let bestEdge: InferredFkEdge | null = null;
			for (const parentTable of tables) {
				if (parentTable.tableName === childTable.tableName) continue;
				const parentPks = primaryKeys[parentTable.tableName] ?? [];
				for (const parentPk of parentPks.slice(0, 1)) {
					const parentSet = pkValueSets.get(
						`${parentTable.tableName}::${parentPk.columnName}`,
					);
					if (!parentSet || parentSet.size === 0) continue;

					let overlapCount = 0;
					for (const val of childValues) {
						if (parentSet.has(val)) overlapCount++;
					}
					const inclusionRatio = overlapCount / childValues.length;
					const lexicalScore = computeLexicalFkScore(
						childCol,
						parentTable.tableName,
						parentPk.columnName,
					);

					// Never infer reverse upstream edge from a known parent tier to a downstream child tier
					// unless the column lexically points directly to the parent table.
					const childTier = tierByTable[childTable.tableName] ?? 65;
					const parentTier = tierByTable[parentTable.tableName] ?? 65;
					if (parentTier > childTier && lexicalScore < 0.7) {
						continue;
					}

					const passesStrictInclusion =
						inclusionRatio >= minInclusionRatio &&
						(lexicalScore >= 0.25 || childUnique.size >= 2);
					const passesLexicalAssisted =
						inclusionRatio >= 0.65 && lexicalScore >= 0.7 && overlapCount >= 2;

					if (!passesStrictInclusion && !passesLexicalAssisted) continue;

					const tierPenalty =
						(tierByTable[parentTable.tableName] ?? 65) >
						(tierByTable[childTable.tableName] ?? 65)
							? 0.15
							: 0;
					const confidence = Number(
						Math.max(
							0.1,
							Math.min(
								0.99,
								inclusionRatio * 0.68 + lexicalScore * 0.32 - tierPenalty,
							),
						).toFixed(4),
					);

					if (confidence < 0.62) continue;

					if (
						!bestEdge ||
						confidence > bestEdge.confidence ||
						(confidence === bestEdge.confidence &&
							lexicalScore > bestEdge.lexicalScore)
					) {
						bestEdge = {
							childTable: childTable.tableName,
							childColumn: childCol,
							parentTable: parentTable.tableName,
							parentColumn: parentPk.columnName,
							parentEntityKind: roleByTable[parentTable.tableName] ?? "unknown",
							inclusionRatio: Number(inclusionRatio.toFixed(4)),
							lexicalScore,
							confidence,
							matchedSamples: overlapCount,
						};
					}
				}
			}

			if (bestEdge) {
				rawEdges.push(bestEdge);
			}
		}
	}

	const activeEdges = [...rawEdges].sort(
		(a, b) =>
			b.confidence - a.confidence ||
			a.childTable.localeCompare(b.childTable) ||
			a.childColumn.localeCompare(b.childColumn),
	);
	const brokenCycles: InferredFkEdge[] = [];
	const tableNames = tables.map((t) => t.tableName);

	const runKahn = (edgesToUse: readonly InferredFkEdge[]): string[] | null => {
		const inDegree = new Map<string, number>();
		const dependents = new Map<string, Set<string>>();
		for (const name of tableNames) {
			inDegree.set(name, 0);
			dependents.set(name, new Set());
		}

		for (const edge of edgesToUse) {
			const children = dependents.get(edge.parentTable);
			if (children && !children.has(edge.childTable)) {
				children.add(edge.childTable);
				inDegree.set(edge.childTable, (inDegree.get(edge.childTable) ?? 0) + 1);
			}
		}

		const queue = tableNames
			.filter((name) => (inDegree.get(name) ?? 0) === 0)
			.sort(
				(a, b) =>
					(tierByTable[a] ?? 65) - (tierByTable[b] ?? 65) ||
					a.localeCompare(b),
			);

		const ordered: string[] = [];
		while (queue.length > 0) {
			const current = queue.shift();
			if (!current) continue;
			ordered.push(current);
			for (const child of dependents.get(current) ?? []) {
				const nextDeg = (inDegree.get(child) ?? 0) - 1;
				inDegree.set(child, nextDeg);
				if (nextDeg === 0) {
					queue.push(child);
					queue.sort(
						(a, b) =>
							(tierByTable[a] ?? 65) - (tierByTable[b] ?? 65) ||
							a.localeCompare(b),
					);
				}
			}
		}

		return ordered.length === tableNames.length ? ordered : null;
	};

	let loadOrder = runKahn(activeEdges);
	while (!loadOrder && activeEdges.length > 0) {
		const weakest = activeEdges.pop();
		if (!weakest) break;
		brokenCycles.push(weakest);
		loadOrder = runKahn(activeEdges);
	}
	if (!loadOrder) {
		loadOrder = [...tableNames].sort(
			(a, b) =>
				(tierByTable[a] ?? 65) - (tierByTable[b] ?? 65) || a.localeCompare(b),
		);
	}

	const contractEdges: FkGraphEdge[] = activeEdges.map((e) => ({
		fromSourceKey: e.childTable,
		fromColumn: e.childColumn,
		toSourceKey: e.parentTable,
		toColumn: e.parentColumn,
		toEntityKind: e.parentEntityKind,
		confidence: e.confidence,
		evidence: e.lexicalScore >= 0.7 ? "column_naming" : "value_overlap",
	}));

	const snapshot: FkGraphSnapshot = {
		edges: contractEdges,
		topologicalOrder: loadOrder,
		unresolvedCycles: brokenCycles.map((e) => [
			`${e.childTable}.${e.childColumn}->${e.parentTable}.${e.parentColumn}`,
		]),
	};

	return {
		primaryKeys,
		edges: activeEdges,
		loadOrder,
		brokenCycles,
		tierByTable,
		roleByTable,
		snapshot,
	};
}
