/**
 * apps/web/src/lib/query/clinicQueryKeys.ts
 *
 * Иерархическая фабрика ключей React Query для DENTE CRM (Пакет F1-A).
 * Строгая структура ["clinic", orgId, domain, ...] исключает кросс-клиническую
 * утечку кэша и обеспечивает гранулярную инвалидацию без вызова loadDashboard().
 */

import {
	UNSCOPED_OFFLINE_ORG_SCOPE,
	resolveActiveOfflineOrgScope,
} from "../orgScope.js";

export interface PatientsListQueryFilters {
	readonly q?: string | undefined;
	readonly segment?: string | undefined;
	readonly cursor?: string | undefined;
}

export const clinicQueryKeys = {
	all: ["clinic"] as const,
	orgScope: (orgId: string) => ["clinic", orgId] as const,
	bootstrap: (orgId: string, clinicId?: string | null) =>
		clinicId ? (["clinic", orgId, "bootstrap", clinicId] as const) : (["clinic", orgId, "bootstrap"] as const),
	schedule: {
		all: (orgId: string) => ["clinic", orgId, "schedule"] as const,
		range: (
			orgId: string,
			fromIso: string,
			toIso: string,
			doctorId?: string,
			clinicId?: string | null,
		) =>
			[
				"clinic",
				orgId,
				"schedule",
				"range",
				{
					fromIso,
					toIso,
					doctorId: doctorId ?? "all",
					...(clinicId ? { clinicId } : {}),
				},
			] as const,
	},
	patients: {
		all: (orgId: string) => ["clinic", orgId, "patients"] as const,
		list: (orgId: string, filters: PatientsListQueryFilters = {}) =>
			[
				"clinic",
				orgId,
				"patients",
				"list",
				{
					...(filters.q !== undefined ? { q: filters.q } : {}),
					...(filters.segment !== undefined ? { segment: filters.segment } : {}),
					...(filters.cursor !== undefined ? { cursor: filters.cursor } : {}),
				},
			] as const,
		detail: (orgId: string, patientId: string) =>
			["clinic", orgId, "patients", "detail", patientId] as const,
		timeline: (orgId: string, patientId: string) =>
			["clinic", orgId, "patients", "timeline", patientId] as const,
	},
	visit: {
		all: (orgId: string) => ["clinic", orgId, "visit"] as const,
		detail: (orgId: string, visitId: string) =>
			["clinic", orgId, "visit", visitId] as const,
		odontogram: (orgId: string, patientId: string) =>
			["clinic", orgId, "odontogram", patientId] as const,
	},
	billing: {
		all: (orgId: string) => ["clinic", orgId, "billing"] as const,
		patientLedger: (orgId: string, patientId: string) =>
			["clinic", orgId, "billing", "ledger", patientId] as const,
		cashShift: (orgId: string, branchId: string) =>
			["clinic", orgId, "billing", "shift", branchId] as const,
	},
	catalogs: {
		all: (orgId: string) => ["clinic", orgId, "catalog"] as const,
		services: (orgId: string) => ["clinic", orgId, "catalog", "services"] as const,
		icd10: () => ["clinic", "static", "icd10"] as const,
		kind: (catalogKind: string) => ["clinic", "static", "catalog", catalogKind] as const,
		templates: (orgId: string) => ["clinic", orgId, "catalog", "templates"] as const,
	},
	dashboard: (orgId: string, clinicId?: string | null) =>
		clinicId ? (["clinic", orgId, "dashboard", clinicId] as const) : (["clinic", orgId, "dashboard"] as const),
	invoices: {
		all: (orgId: string) => ["clinic", orgId, "invoices"] as const,
		list: (orgId: string, filters?: Record<string, unknown>) =>
			["clinic", orgId, "invoices", "list", filters ?? {}] as const,
		pending: (orgId: string) => ["clinic", orgId, "invoices", "pending"] as const,
	},
	treatmentPlans: {
		all: (orgId: string) => ["clinic", orgId, "treatmentPlans"] as const,
		pipeline: (orgId: string) => ["clinic", orgId, "treatmentPlans", "pipeline"] as const,
	},
	documents: {
		all: (orgId: string) => ["clinic", orgId, "documents"] as const,
	},
	imaging: {
		all: (orgId: string) => ["clinic", orgId, "imaging"] as const,
	},
	staffSettings: {
		all: (orgId: string) => ["clinic", orgId, "staffSettings"] as const,
	},
	settings: {
		all: (orgId: string) => ["clinic", orgId, "settings"] as const,
		resolved: (
			orgId: string,
			params: {
				readonly branchId?: string | null | undefined;
				readonly workstationId?: string | null | undefined;
				readonly section?: string | null | undefined;
			} = {},
		) =>
			[
				"clinic",
				orgId,
				"settings",
				"resolved",
				{
					...(params.branchId ? { branchId: params.branchId } : {}),
					...(params.workstationId ? { workstationId: params.workstationId } : {}),
					...(params.section ? { section: params.section } : {}),
				},
			] as const,
		branches: (orgId: string) => ["clinic", orgId, "settings", "branches"] as const,
		workstations: (orgId: string) => ["clinic", orgId, "settings", "workstations"] as const,
		audit: (orgId: string, settingKey?: string | undefined) =>
			[
				"clinic",
				orgId,
				"settings",
				"audit",
				...(settingKey ? [settingKey] : []),
			] as const,
	},
	network: {
		all: (orgId: string) => ["clinic", orgId, "network"] as const,
		branches: (orgId: string) => ["clinic", orgId, "network", "branches"] as const,
		pnlConsolidated: (
			orgId: string,
			params: {
				readonly clinicId?: string | null | undefined;
				readonly from?: string | undefined;
				readonly to?: string | undefined;
			} = {},
		) => ["clinic", orgId, "network", "pnl-consolidated", params] as const,
		pricelistOverrides: (orgId: string, clinicId: string) =>
			["clinic", orgId, "network", "pricelist-overrides", clinicId] as const,
		clearing: (
			orgId: string,
			params: {
				readonly clinicId?: string | null | undefined;
				readonly patientId?: string | undefined;
			} = {},
		) => ["clinic", orgId, "network", "clearing", params] as const,
		stockTransfers: (
			orgId: string,
			params: {
				readonly clinicId?: string | null | undefined;
				readonly status?: string | undefined;
			} = {},
		) => ["clinic", orgId, "network", "stock-transfers", params] as const,
		stockTransferDetail: (orgId: string, transferId: string) =>
			["clinic", orgId, "network", "stock-transfers", "detail", transferId] as const,
		availableSlots: (
			orgId: string,
			params: {
				readonly specialty?: string | undefined;
				readonly clinicIds?: string | undefined;
				readonly from?: string | undefined;
				readonly to?: string | undefined;
			} = {},
		) => ["clinic", orgId, "network", "available-slots", params] as const,
		franchiseLinks: (orgId: string) =>
			["clinic", orgId, "network", "franchise", "links"] as const,
		emrConsents: (orgId: string, patientId?: string | undefined) =>
			["clinic", orgId, "network", "franchise", "emr-consents", patientId ?? "all"] as const,
	},
	labExchange: {
		all: (orgId: string) => ["clinic", orgId, "lab-exchange"] as const,
		partners: (orgId: string, status?: string | undefined) =>
			["clinic", orgId, "lab-exchange", "partners", status ?? "all"] as const,
		partnerTokens: (orgId: string, partnerId: string) =>
			["clinic", orgId, "lab-exchange", "tokens", partnerId] as const,
		revisions: (orgId: string, orderId: string) =>
			["clinic", orgId, "lab-exchange", "revisions", orderId] as const,
		slaAlerts: (orgId: string, windowHours = 24) =>
			["clinic", orgId, "lab-exchange", "sla-alerts", windowHours] as const,
		acts: (
			orgId: string,
			params: {
				readonly labPartnerId?: string | undefined;
				readonly periodYm?: string | undefined;
				readonly status?: string | undefined;
			} = {},
		) => ["clinic", orgId, "lab-exchange", "acts", params] as const,
	},
} as const;

/**
 * Разрешает активный идентификатор клиники для ключа кэша.
 * Никогда не подставляет общий небезопасный "default" идентификатор.
 */
export function resolveActiveClinicQueryOrgId(explicitOrgId?: string | null): string {
	return resolveActiveOfflineOrgScope(explicitOrgId);
}

/**
 * Извлекает orgId из иерархического ключа формата ["clinic", orgId, ...].
 * Для общих статических справочников ["clinic", "static", ...] возвращает "static".
 */
export function extractOrgIdFromClinicQueryKey(queryKey: readonly unknown[]): string | null {
	if (queryKey.length < 2) return null;
	if (queryKey[0] !== "clinic") return null;
	const candidate = queryKey[1];
	return typeof candidate === "string" && candidate.trim() !== "" ? candidate : null;
}

/**
 * Проверяет, подлежит ли ключ кэша сохранению в локальное IDB-хранилище между сессиями
 * (допустимы только schedule.range, catalogs.* и bootstrap).
 */
export function isPersistableClinicQueryKey(queryKey: readonly unknown[]): boolean {
	if (queryKey[0] !== "clinic") return false;
	const scope = queryKey[1];
	const domain = queryKey[2];

	if (scope === "static" && (domain === "icd10" || domain === "catalog")) {
		return true;
	}
	if (typeof scope !== "string" || scope === "" || scope === UNSCOPED_OFFLINE_ORG_SCOPE) {
		return false;
	}
	if (domain === "bootstrap") {
		return true;
	}
	if (domain === "catalog") {
		return true;
	}
	if (domain === "schedule" && queryKey[3] === "range") {
		return true;
	}
	return false;
}

const DOMAIN_LEGACY_KEY_ALIASES: Readonly<Record<string, readonly string[]>> = {
	schedule: ["appointments", "schedule"],
	appointments: ["appointments", "schedule"],
	patients: ["patients", "patient"],
	patient: ["patients", "patient"],
	visit: ["visits", "visit", "clinicalNotes"],
	visits: ["visits", "visit", "clinicalNotes"],
	odontogram: ["odontogram", "visit"],
	treatmentPlans: ["treatment-plans", "treatmentPlans"],
	"treatment-plans": ["treatment-plans", "treatmentPlans"],
	billing: ["billing", "invoices", "cashbox"],
	invoices: ["invoices", "billing", "cashbox"],
	cashbox: ["cashbox", "billing", "invoices"],
	documents: ["documents", "documents-studio-patient"],
	imaging: ["imaging"],
	inventory: ["inventory", "warehouse"],
	warehouse: ["inventory", "warehouse"],
	sanpin: ["sanpin"],
	communications: ["communications"],
	leads: ["leads"],
	catalog: ["catalog", "services"],
	services: ["catalog", "services"],
	pricelist: ["pricelist", "catalog", "services"],
	settings: ["settings", "clinicSettings"],
	clinicSettings: ["settings", "clinicSettings"],
	staffSettings: ["staffSettings", "staff"],
	staff: ["staffSettings", "staff"],
	payroll: ["payroll", "staffSettings", "staff"],
	tasks: ["tasks", "clinicalTasks", "dashboard"],
	clinicalTasks: ["tasks", "clinicalTasks", "dashboard"],
	analytics: ["analytics"],
	dashboard: ["dashboard"],
	"lab-exchange": ["lab-exchange", "lab"],
	lab: ["lab-exchange", "lab"],
	labOrders: ["labOrders", "lab-exchange", "lab"],
};

const DOMAIN_CANONICAL_CLINIC_KEYS: Readonly<Record<string, readonly string[]>> = {
	appointments: ["schedule"],
	schedule: ["schedule"],
	patients: ["patients"],
	patient: ["patients"],
	visits: ["visit"],
	visit: ["visit"],
	clinicalNotes: ["visit"],
	odontogram: ["odontogram", "visit"],
	"treatment-plans": ["treatmentPlans"],
	treatmentPlans: ["treatmentPlans"],
	billing: ["billing", "invoices"],
	invoices: ["invoices", "billing"],
	cashbox: ["billing", "invoices"],
	documents: ["documents"],
	"documents-studio-patient": ["documents"],
	imaging: ["imaging"],
	inventory: ["inventory"],
	warehouse: ["inventory"],
	sanpin: ["sanpin"],
	communications: ["communications"],
	leads: ["leads"],
	catalog: ["catalog"],
	services: ["catalog"],
	pricelist: ["catalog"],
	settings: ["settings"],
	clinicSettings: ["settings"],
	staffSettings: ["staffSettings"],
	staff: ["staffSettings"],
	payroll: ["payroll", "staffSettings"],
	tasks: ["tasks", "dashboard"],
	clinicalTasks: ["tasks", "dashboard"],
	analytics: ["analytics"],
	dashboard: ["dashboard"],
	"lab-exchange": ["lab-exchange"],
	lab: ["lab-exchange"],
	labOrders: ["lab-exchange"],
};

export interface QueryInvalidationClientLike {
	invalidateQueries: (filters: {
		queryKey?: readonly unknown[];
		predicate?: (query: { queryKey: readonly unknown[] }) => boolean;
	}) => unknown;
}

/**
 * Инвалидирует как иерархические ключи `["clinic", orgId, domain, ...]`,
 * так и legacy-плоские ключи + `["documents-studio-patient"]`.
 */
export function invalidateClinicDomainQueries(
	queryClient: QueryInvalidationClientLike,
	domains: readonly string[],
	patientId?: string | null,
): void {
	const canonicalSet = new Set<string>();
	const legacySet = new Set<string>();
	for (const rawDomain of domains) {
		const trimmed = rawDomain.trim();
		if (!trimmed) continue;
		const mappedCanonical = DOMAIN_CANONICAL_CLINIC_KEYS[trimmed] ?? [trimmed];
		for (const c of mappedCanonical) canonicalSet.add(c);
		const mappedLegacy = DOMAIN_LEGACY_KEY_ALIASES[trimmed] ?? [trimmed];
		for (const l of mappedLegacy) legacySet.add(l);
	}
	if (canonicalSet.size > 0) {
		void queryClient.invalidateQueries({
			predicate: (query) => {
				const qk = query.queryKey;
				return qk[0] === "clinic" && typeof qk[2] === "string" && canonicalSet.has(qk[2]);
			},
		});
	}
	for (const legacyKey of legacySet) {
		void queryClient.invalidateQueries({ queryKey: [legacyKey] });
		if (
			patientId &&
			(legacyKey === "patient" ||
				legacyKey === "odontogram" ||
				legacyKey === "treatment-plans" ||
				legacyKey === "clinicalNotes" ||
				legacyKey === "documents-studio-patient")
		) {
			void queryClient.invalidateQueries({ queryKey: [legacyKey, patientId] });
		}
	}
	if (canonicalSet.has("documents") || legacySet.has("documents-studio-patient")) {
		void queryClient.invalidateQueries({
			queryKey: patientId ? ["documents-studio-patient", patientId] : ["documents-studio-patient"],
		});
	}
}
