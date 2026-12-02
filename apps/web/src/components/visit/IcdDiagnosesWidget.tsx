import { AlertCircle, RefreshCw, Stethoscope } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton } from "../ui";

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
	const [loading, setLoading] = useState(false);
	const [items, setItems] = useState<IcdDiagnosisItem[]>([]);
	const [error, setError] = useState<string | null>(null);

	const loadDiagnoses = useCallback(async () => {
		if (!patientId) { setItems([]); setLoading(false); return; }
		setLoading(true);
		setError(null);
		try {
			const headers = appLogic?.auth?.denteClinicalReadHeaders?.() ?? {};
			const res = await fetch(`/api/egisz/multiple-diagnoses?patientId=${encodeURIComponent(patientId)}`, { headers });
			if (!res.ok) {
				let msg = `Ошибка загрузки диагнозов (HTTP ${res.status})`;
				try {
					const errJson: unknown = await res.json();
					if (isPlainRecord(errJson)) {
						const errMsg =
							typeof errJson.message === "string"
								? errJson.message
								: typeof errJson.error === "string"
									? errJson.error
									: "";
						if (errMsg) msg = errMsg;
					}
				} catch (parseErr) {
					clientLogger.warn("[IcdDiagnosesWidget] Non-JSON error response:", parseErr);
				}
				throw new Error(msg);
			}
			const data = await res.json();
			setItems(Array.isArray(data) ? data : []);
		} catch (err) {
			clientLogger.warn("[IcdDiagnosesWidget] Failed to load diagnoses:", err);
			setItems([]);
			setError(err instanceof Error ? err.message : "Не удалось загрузить реестр диагнозов");
		} finally {
			setLoading(false);
		}
	}, [appLogic?.auth, patientId]);

	useEffect(() => { loadDiagnoses(); }, [loadDiagnoses]);

	return (
		<div className="pt-2.5 mt-2.5 border-t border-[var(--line)] space-y-2 text-xs" data-testid="icd-diagnoses-widget">
			<div className="flex items-center justify-between">
				<span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<Stethoscope className="w-3.5 h-3.5 text-[var(--teal,var(--brand-primary))]" />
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
					<RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? "animate-spin" : ""}`} />
				</DenteButton>
			</div>

			{loading ? (
				<p className="text-[var(--muted)] italic text-xs py-1">Загрузка реестра диагнозов МКБ-10...</p>
			) : error ? (
				<div className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 p-2 rounded-lg border border-rose-200 dark:border-rose-800 text-xs">
					<AlertCircle className="w-4 h-4 shrink-0" />
					<span>{error}</span>
				</div>
			) : items.length === 0 ? (
				<p className="text-[var(--muted)] text-xs py-1">Нет зарегистрированных сопутствующих диагнозов.</p>
			) : (
				<ul className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
					{items.map((item) => (
						<li key={item.id} className="flex items-center justify-between p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs">
							<div className="flex items-center gap-2">
								<span className="font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--teal-surface)] text-[var(--teal,var(--brand-primary))] border border-[var(--teal-soft)]">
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
