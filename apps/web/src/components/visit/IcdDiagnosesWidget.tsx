import { AlertCircle, RefreshCw, Stethoscope } from "lucide-react";
import { useMemo } from "react";
import { z } from "zod";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import {
	clinicQueryKeys,
	extractCatalogItems,
	resolveActiveClinicQueryOrgId,
	useCatalogQuery,
	useClinicQuery,
} from "../../lib/query/index";
import { DenteButton } from "../ui";

const icdDiagnosesListSchema = z.array(
	z
		.object({
			id: z.string(),
			patientId: z.string(),
			icdCode: z.string(),
			icdName: z.string(),
			diagnosisType: z.enum(["main", "accompanying", "complication"]),
			createdAt: z.string(),
		})
		.passthrough(),
);

export interface IcdDiagnosisItem {
	id: string;
	patientId: string;
	icdCode: string;
	icdName: string;
	diagnosisType: "main" | "accompanying" | "complication";
	createdAt: string;
}

export type EgiszMultipleDiagnosisItem = IcdDiagnosisItem;

export function IcdDiagnosesWidget({ patientId }: { patientId?: string }) {
	const appLogic = useOptionalAppLogicContext();
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const mkb10CatalogQuery = useCatalogQuery("mkb10", {
		enabled: typeof window !== "undefined",
	});
	const mkb10NameByCode = useMemo(() => {
		const map = new Map<string, string>();
		for (const entry of extractCatalogItems(mkb10CatalogQuery.data)) {
			const code = Reflect.get(entry, "code");
			const name = Reflect.get(entry, "name") ?? Reflect.get(entry, "title");
			if (typeof code === "string" && typeof name === "string") {
				map.set(code, name);
			}
		}
		return map;
	}, [mkb10CatalogQuery.data]);

	const diagnosesQuery = useClinicQuery({
		queryKey: clinicQueryKeys.visit.detail(activeOrgId, `diagnoses:${patientId ?? "none"}`),
		endpoint: `/api/egisz/multiple-diagnoses?patientId=${encodeURIComponent(patientId ?? "")}`,
		responseSchema: icdDiagnosesListSchema,
		enabled: Boolean(patientId) && typeof window !== "undefined",
		staleTime: 30_000,
		errorTitle: "Ошибка загрузки диагнозов",
		...(appLogic?.auth?.denteClinicalReadHeaders
			? { headers: appLogic.auth.denteClinicalReadHeaders() }
			: {}),
	});

	const items: IcdDiagnosisItem[] = useMemo(() => {
		if (!patientId || !diagnosesQuery.data) return [];
		return diagnosesQuery.data.map((item) => ({
			...item,
			icdName: item.icdName || mkb10NameByCode.get(item.icdCode) || item.icdCode,
		}));
	}, [patientId, diagnosesQuery.data, mkb10NameByCode]);

	const loading = diagnosesQuery.isFetching;
	const error = diagnosesQuery.error
		? diagnosesQuery.error.message || "Не удалось загрузить реестр диагнозов"
		: null;
	const loadDiagnoses = () => {
		void diagnosesQuery.refetch();
	};

	return (
		<div className="pt-2.5 mt-2.5 border-t border-[var(--line)] space-y-2 text-xs" data-testid="icd-diagnoses-widget">
			<div className="flex items-center justify-between">
				<span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<Stethoscope className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" />
					Диагнозы МКБ-10 (Медицинская карта)
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					disabled={loading}
					onClick={loadDiagnoses}
					className="w-8 px-0 text-[var(--muted)] hover:text-[var(--ink)]"
					title="Обновить реестр диагнозов МКБ-10"
					aria-label="Обновить реестр диагнозов"
				>
					<RefreshCw className={`w-3.5 h-3.5 shrink-0 text-current ${loading ? "animate-spin" : ""}`} />
				</DenteButton>
			</div>

			{loading ? (
				<p className="text-[var(--muted)] italic text-xs py-1">Загружаем реестр диагнозов МКБ-10</p>
			) : error ? (
				<div
					role="alert"
					data-testid="icd-diagnoses-error"
					className="flex flex-wrap items-center justify-between gap-2 text-[var(--bad-fg)] bg-[var(--bad-bg)] p-2.5 rounded-lg border border-[var(--bad-line)] text-xs"
				>
					<div className="flex items-center gap-1.5 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0 text-current" />
						<span>{error}</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={loadDiagnoses}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0 text-current" />}
						className="bg-[var(--paper)] border-[var(--bad-line)] text-[var(--bad-fg)] hover:bg-[var(--paper-soft)] max-md:min-h-[44px] max-md:h-11 shrink-0"
						data-testid="icd-diagnoses-retry-btn"
					>
						Повторить
					</DenteButton>
				</div>
			) : items.length === 0 ? (
				<p className="text-[var(--muted)] text-xs py-1">Сопутствующих диагнозов в карте пока нет.</p>
			) : (
				<ul className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
					{items.map((item) => (
						<li key={item.id} className="flex items-center justify-between p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs">
							<div className="flex items-center gap-2">
								<span className="font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-border)]">
									{item.icdCode}
								</span>
								<span className="text-[var(--ink)] font-medium">{item.icdName}</span>
							</div>
							<span className="text-[10px] text-[var(--muted)] shrink-0">
								{item.diagnosisType === "main" ? "Основной" : item.diagnosisType === "complication" ? "Осложнение" : "Сопутствующий"}
							</span>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

export const EgiszMultipleDiagnosesWidget = IcdDiagnosesWidget;
