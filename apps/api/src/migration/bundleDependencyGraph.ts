import type {
	AnonymizedColumnProfile,
	AnonymizedTableProfile,
	BundleSourceForeignKeyHint,
	FkGraphEdge,
	FkGraphSnapshot,
	MigrationBundleEntityKind,
	MigrationEntityKind,
} from "@dental/shared";
import { profileTable } from "./columnProfile.js";
import { normalizeMoneyValue } from "./valueNormalize.js";

/**
 * Канонический топологический порядок загрузки (10..110) для 14+ таблиц переезда.
 */
export const BUNDLE_ENTITY_LOAD_ORDER: Readonly<
	Record<MigrationBundleEntityKind, number>
> = {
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
	unknown: 120,
};

export function toRunEntityKind(
	kind: MigrationBundleEntityKind,
): MigrationEntityKind {
	switch (kind) {
		case "doctors":
			return "doctor";
		case "services":
			return "service";
		case "patients":
			return "patient";
		case "appointments":
			return "appointment";
		case "visits":
			return "visit";
		case "tooth_states":
			return "tooth_state";
		case "treatment_plans":
			return "treatment_plan";
		case "payments":
			return "payment";
		case "patient_documents":
			return "document";
		default:
			return "unknown";
	}
}

export function fromRunEntityKind(
	kind: MigrationEntityKind,
): MigrationBundleEntityKind {
	switch (kind) {
		case "doctor":
			return "doctors";
		case "service":
			return "services";
		case "patient":
			return "patients";
		case "appointment":
			return "appointments";
		case "visit":
			return "visits";
		case "tooth_state":
			return "tooth_states";
		case "treatment_plan":
			return "treatment_plans";
		case "payment":
			return "payments";
		case "document":
			return "patient_documents";
		default:
			return "unknown";
	}
}

export function inferEntityKindFromTableAndColumns(
	sourceKey: string,
	columns: readonly string[],
): MigrationBundleEntityKind {
	const name = sourceKey.toLowerCase();
	const joinedCols = columns.map((c) => c.toLowerCase()).join(" ");

	if (/(payment|pay|oplat|cash|receipt|платеж|оплат|чек|касс)/.test(name)) {
		return "payments";
	}
	if (/(invoice|bill|schet|счет|акт)/.test(name)) {
		return "invoices";
	}
	if (/(visit|priem|emk| осмотр|прием|визит)/.test(name)) {
		return "visits";
	}
	if (/(appoint|sched|record|zapis|распис|запис)/.test(name)) {
		return "appointments";
	}
	if (/(tooth|odonto|formula|зуб|одонто)/.test(name)) {
		return "tooth_states";
	}
	if (/(plan|treatment|лечен|план)/.test(name)) {
		return "treatment_plans";
	}
	if (/(patient|client|pacient|карточ|пациент)/.test(name)) {
		return "patients";
	}
	if (/(doctor|staff|spec|vrach|сотруд|врач)/.test(name)) {
		return "doctors";
	}
	if (/(service|price|pricelist|uslug|прайс|услуг)/.test(name)) {
		return "services";
	}
	if (/(branch|filial|филиал)/.test(name)) {
		return "branches";
	}
	if (/(clinic|org|клиник)/.test(name)) {
		return "clinics";
	}
	if (/(family|семья)/.test(name)) {
		return "family_groups";
	}
	if (/(inventory|sklad|склад|товар|материал)/.test(name)) {
		return "inventory_items";
	}
	if (/(dicom|xray|rentgen|снимок|рентген)/.test(name)) {
		return "dicom_studies";
	}
	if (/(doc|file|consent|документ|соглас)/.test(name)) {
		return "patient_documents";
	}

	if (/(amount|sum|сумма|оплат)/.test(joinedCols) && /(patient|pat)/.test(joinedCols)) {
		return "payments";
	}
	if (/(birth|phone|фио|телефон)/.test(joinedCols)) {
		return "patients";
	}
	if (/(start|duration|время|начал)/.test(joinedCols) && /(patient|pat)/.test(joinedCols)) {
		return "appointments";
	}

	return "unknown";
}

interface DependencyNodeInput {
	readonly sourceKey: string;
	readonly detectedEntityKind: MigrationBundleEntityKind;
	readonly columns: readonly string[];
	readonly foreignKeyHints?: readonly BundleSourceForeignKeyHint[] | undefined;
}

const COLUMN_FK_ENTITY_PATTERNS: ReadonlyArray<{
	readonly regex: RegExp;
	readonly targetEntity: MigrationBundleEntityKind;
	readonly targetColumn: string;
}> = [
	{ regex: /(patient|pacient|client|pat_?id|patient_?ref|пациент)/i, targetEntity: "patients", targetColumn: "id" },
	{ regex: /(doctor|vrach|staff|doc_?id|doctor_?ref|врач)/i, targetEntity: "doctors", targetColumn: "id" },
	{ regex: /(service|uslug|srv_?id|price_?id|услуг)/i, targetEntity: "services", targetColumn: "id" },
	{ regex: /(visit|priem|visit_?id|визит|прием)/i, targetEntity: "visits", targetColumn: "id" },
	{ regex: /(appoint|appt_?id|запис)/i, targetEntity: "appointments", targetColumn: "id" },
	{ regex: /(invoice|bill|schet|счет)/i, targetEntity: "invoices", targetColumn: "id" },
	{ regex: /(plan_?id|treatment_?plan|план)/i, targetEntity: "treatment_plans", targetColumn: "id" },
	{ regex: /(branch|filial|филиал)/i, targetEntity: "branches", targetColumn: "id" },
	{ regex: /(clinic|клиник)/i, targetEntity: "clinics", targetColumn: "id" },
	{ regex: /(family|семья)/i, targetEntity: "family_groups", targetColumn: "id" },
];

const IMPLICIT_ENTITY_DEPENDENCIES: Readonly<
	Partial<Record<MigrationBundleEntityKind, readonly MigrationBundleEntityKind[]>>
> = {
	branches: ["clinics"],
	doctors: ["clinics", "branches"],
	services: ["clinics"],
	family_groups: ["clinics"],
	patients: ["clinics", "branches", "family_groups"],
	appointments: ["patients", "doctors", "services", "branches"],
	visits: ["patients", "doctors", "appointments"],
	tooth_states: ["patients", "visits", "doctors"],
	treatment_plans: ["patients", "doctors", "services"],
	invoices: ["patients", "visits", "treatment_plans"],
	payments: ["patients", "invoices", "visits"],
	patient_documents: ["patients", "visits"],
	dicom_studies: ["patients", "visits"],
};

export interface BundleDependencyPlan {
	readonly fkGraph: FkGraphSnapshot;
	readonly loadOrderBySourceKey: ReadonlyMap<string, number>;
}

/**
 * Строит ориентированный граф зависимостей (FK + доменные связи) и вычисляет
 * детерминированный топологический порядок загрузки `load_order` для всех источников.
 */
export function inferBundleFkGraph(
	sources: readonly DependencyNodeInput[],
): BundleDependencyPlan {
	const byKey = new Map<string, DependencyNodeInput>();
	const byEntity = new Map<MigrationBundleEntityKind, DependencyNodeInput[]>();

	for (const source of sources) {
		byKey.set(source.sourceKey, source);
		const list = byEntity.get(source.detectedEntityKind) ?? [];
		list.push(source);
		byEntity.set(source.detectedEntityKind, list);
	}

	const edges: FkGraphEdge[] = [];
	const edgeDedupe = new Set<string>();
	// Ребро parent -> child означает parent загружается ДО child.
	const dependents = new Map<string, Set<string>>();
	const inDegree = new Map<string, number>();

	for (const source of sources) {
		dependents.set(source.sourceKey, new Set());
		inDegree.set(source.sourceKey, 0);
	}

	const addEdge = (edge: FkGraphEdge) => {
		if (edge.fromSourceKey === edge.toSourceKey) return;
		if (!byKey.has(edge.fromSourceKey) || !byKey.has(edge.toSourceKey)) return;
		const dedupeKey = `${edge.fromSourceKey}::${edge.fromColumn}->${edge.toSourceKey}::${edge.toColumn}`;
		if (edgeDedupe.has(dedupeKey)) return;
		edgeDedupe.add(dedupeKey);
		edges.push(edge);

		const childSet = dependents.get(edge.toSourceKey);
		if (childSet && !childSet.has(edge.fromSourceKey)) {
			childSet.add(edge.fromSourceKey);
			inDegree.set(
				edge.fromSourceKey,
				(inDegree.get(edge.fromSourceKey) ?? 0) + 1,
			);
		}
	};

	for (const source of sources) {
		// 1. Явные FK-подсказки от инспектора БД или ручного квиза.
		for (const hint of source.foreignKeyHints ?? []) {
			const target = byKey.get(hint.toSourceKey);
			if (!target) continue;
			addEdge({
				fromSourceKey: source.sourceKey,
				fromColumn: hint.fromColumn,
				toSourceKey: target.sourceKey,
				toColumn: hint.toColumn,
				toEntityKind: target.detectedEntityKind,
				confidence: hint.confidence ?? 0.98,
				evidence: "explicit_fk",
			});
		}

		// 2. Эвристика по именам колонок.
		for (const col of source.columns) {
			for (const pattern of COLUMN_FK_ENTITY_PATTERNS) {
				if (!pattern.regex.test(col)) continue;
				if (source.detectedEntityKind === pattern.targetEntity) continue;
				const targets = byEntity.get(pattern.targetEntity) ?? [];
				for (const target of targets) {
					addEdge({
						fromSourceKey: source.sourceKey,
						fromColumn: col,
						toSourceKey: target.sourceKey,
						toColumn: pattern.targetColumn,
						toEntityKind: target.detectedEntityKind,
						confidence: 0.85,
						evidence: "column_naming",
					});
				}
			}
		}

		// 3. Канонические доменные зависимости между сущностями пакета.
		const requiredParents =
			IMPLICIT_ENTITY_DEPENDENCIES[source.detectedEntityKind] ?? [];
		for (const parentKind of requiredParents) {
			const targets = byEntity.get(parentKind) ?? [];
			for (const target of targets) {
				addEdge({
					fromSourceKey: source.sourceKey,
					fromColumn: `${parentKind}_ref`,
					toSourceKey: target.sourceKey,
					toColumn: "id",
					toEntityKind: target.detectedEntityKind,
					confidence: 0.9,
					evidence: "vendor_profile",
				});
			}
		}
	}

	const comparePriority = (aKey: string, bKey: string): number => {
		const aNode = byKey.get(aKey);
		const bNode = byKey.get(bKey);
		const aTier = aNode
			? BUNDLE_ENTITY_LOAD_ORDER[aNode.detectedEntityKind]
			: 120;
		const bTier = bNode
			? BUNDLE_ENTITY_LOAD_ORDER[bNode.detectedEntityKind]
			: 120;
		if (aTier !== bTier) return aTier - bTier;
		return aKey.localeCompare(bKey);
	};

	const queue = sources
		.map((s) => s.sourceKey)
		.filter((k) => (inDegree.get(k) ?? 0) === 0)
		.sort(comparePriority);

	const topologicalOrder: string[] = [];
	const visited = new Set<string>();

	while (queue.length > 0) {
		const current = queue.shift();
		if (!current || visited.has(current)) continue;
		visited.add(current);
		topologicalOrder.push(current);

		const children = [...(dependents.get(current) ?? [])].sort(comparePriority);
		for (const child of children) {
			const nextDegree = (inDegree.get(child) ?? 0) - 1;
			inDegree.set(child, nextDegree);
			if (nextDegree <= 0 && !visited.has(child)) {
				queue.push(child);
				queue.sort(comparePriority);
			}
		}
	}

	const remaining = sources
		.map((s) => s.sourceKey)
		.filter((k) => !visited.has(k))
		.sort(comparePriority);

	const unresolvedCycles = remaining.length > 0 ? [remaining] : [];
	for (const item of remaining) {
		topologicalOrder.push(item);
	}

	const loadOrderBySourceKey = new Map<string, number>();
	topologicalOrder.forEach((sourceKey, index) => {
		const node = byKey.get(sourceKey);
		const tierBase = node
			? BUNDLE_ENTITY_LOAD_ORDER[node.detectedEntityKind]
			: 120;
		// Топологическая позиция гарантирует строгий порядок родителей перед детьми,
		// при этом канонические тиры остаются читаемыми (10..120 + шаг позиции).
		loadOrderBySourceKey.set(sourceKey, tierBase + index);
	});

	return {
		fkGraph: {
			edges,
			topologicalOrder,
			unresolvedCycles,
		},
		loadOrderBySourceKey,
	};
}

/**
 * Строит Zero-PII профиль таблицы по шапке и сэмплу (152-ФЗ: без сырых значений ФИО/телефонов).
 */
export function buildAnonymizedSourceProfile(input: {
	sourceKey: string;
	rowCount: number;
	columns: readonly string[];
	sampleRows: readonly (readonly string[])[];
	entityKind: MigrationBundleEntityKind;
	loadOrder: number;
}): AnonymizedTableProfile {
	const rawProfiles = profileTable([...input.columns], input.sampleRows.map((r) => [...r]));
	const moneyColumnsDetected: string[] = [];

	const columns: AnonymizedColumnProfile[] = rawProfiles.map((col, idx) => {
		const colValues = input.sampleRows.map((r) => (r[idx] ?? "").trim()).filter(Boolean);
		const uniqueCount = new Set(colValues).size;
		let minLength: number | null = null;
		let maxLength: number | null = null;
		for (const v of colValues) {
			if (minLength === null || v.length < minLength) minLength = v.length;
			if (maxLength === null || v.length > maxLength) maxLength = v.length;
		}

		let dataType: AnonymizedColumnProfile["dataType"] = "unknown";
		let piiRedacted = false;
		let detectedRoleHint: string | null = null;

		const moneyHits = colValues.filter((v) => normalizeMoneyValue(v).value !== null).length;
		const isMoneyColName = /(amount|sum|price|total|debt|advance|oplat|сумм|долг|аванс|цен)/i.test(
			col.name,
		);
		if (
			(col.parseRates.money >= 0.7 && isMoneyColName) ||
			(isMoneyColName && colValues.length > 0 && moneyHits / colValues.length >= 0.7)
		) {
			dataType = "money";
			detectedRoleHint = "money_kopecks";
			moneyColumnsDetected.push(col.name);
		} else if (
			col.parseRates.phone >= 0.5 ||
			/(phone|tel|мобил|тел)/i.test(col.name)
		) {
			dataType = "phone";
			piiRedacted = true;
			detectedRoleHint = "patient_phone";
		} else if (
			col.parseRates.personName >= 0.5 ||
			/(fio|full_?name|last_?name|пациент|фио)/i.test(col.name)
		) {
			dataType = "string";
			piiRedacted = true;
			detectedRoleHint = "person_name";
		} else if (col.parseRates.date >= 0.6) {
			dataType = "date";
			piiRedacted = /(birth|рож)/i.test(col.name);
		} else if (col.parseRates.integer >= 0.8) {
			dataType = "integer";
		} else if (col.nonEmptyCount > 0) {
			dataType = "string";
		}

		return {
			columnName: col.name,
			dataType,
			nonNullCount: col.nonEmptyCount,
			uniqueCount,
			minLength,
			maxLength,
			piiRedacted,
			detectedRoleHint,
		};
	});

	return {
		sourceKey: input.sourceKey,
		rowCount: input.rowCount,
		columns,
		moneyColumnsDetected,
		inferredEntityKind: input.entityKind,
		inferredLoadOrder: input.loadOrder,
	};
}
