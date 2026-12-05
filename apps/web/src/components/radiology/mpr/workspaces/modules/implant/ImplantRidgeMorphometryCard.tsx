import React from "react";
import { Activity, FileText } from "lucide-react";
import { showToast } from "../../../../../GlobalToast.js";
import { clientLogger } from "../../../../../../services/logging/clientLogger.js";
import { exportAlveolarRidgeToEmr, type EdentulousToothFdi, type AlveolarRidgeMeasurement } from "../../../../alveolarRidgeMorphometry.js";
import { emitClinicEvent } from "../../../../../../lib/clinicEventBus";
import { DenteButton } from "../../../../../ui";

export interface ImplantRidgeMorphometryCardProps {
	readonly ridgeWidths: {
		w2: number | null; w4: number | null; w6: number | null; h: number | null; isAdequate: boolean; isDetected: boolean;
	};
	readonly selectedDiameterMm: number;
	readonly selectedLengthMm: number;
	readonly edentulousTooth: EdentulousToothFdi;
	readonly setEdentulousTooth: (tooth: EdentulousToothFdi) => void;
	readonly activeCrossSection?: { nearestToothFdi?: string | null } | null | undefined;
	readonly isEditing043: boolean;
	readonly setIsEditing043: React.Dispatch<React.SetStateAction<boolean>>;
	readonly edited043Text: string;
	readonly setEdited043Text: (text: string) => void;
	readonly edentulousData: AlveolarRidgeMeasurement;
	readonly resolvedPatient: string;
	readonly handleExportToEmr?: (() => void) | undefined;
}

export const ImplantRidgeMorphometryCard: React.FC<ImplantRidgeMorphometryCardProps> = ({
	ridgeWidths, selectedDiameterMm, selectedLengthMm, edentulousTooth, setEdentulousTooth,
	activeCrossSection, isEditing043, setIsEditing043, edited043Text, setEdited043Text,
	edentulousData, resolvedPatient, handleExportToEmr,
}) => {
	const handleExport043 = () => {
		exportAlveolarRidgeToEmr(edentulousData, resolvedPatient, handleExportToEmr);
		if (isEditing043 && edited043Text) {
			try {
				emitClinicEvent("soap:apply-protocol", { soap: { statusLocalis: edited043Text, treatmentDescription: "", diagnosisIcd10: "K08.1", diagnosisTooth: String(edentulousTooth) }, immediate: true, mode: "smart_append" });
			} catch (error) {
				clientLogger.error("[ImplantRidgeMorphometryCard] Failed to dispatch SOAP protocol event", error, {
					module: "ImplantRidgeMorphometryCard",
				});
				showToast("Не удалось передать протокол морфометрии в дневник приёма", "error");
			}
		}
	};

	return (
		<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-2" data-testid="cbct-alveolar-ridge-automation">
			<div className="flex items-center justify-between text-xs">
				<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Activity className="w-3.5 h-3.5 text-[var(--primary)]" />
					<span>Морфометрия гребня (W2 / W4 / W6 / H):</span>
					{!ridgeWidths.isDetected && <span className="text-[10px] text-[var(--ink-muted)] font-normal ml-0.5 font-mono">(не измерено)</span>}
				</span>
				<div className="flex items-center gap-1">
					<DenteButton variant={edentulousTooth === 26 ? "primary" : "secondary"} size="sm" onClick={() => setEdentulousTooth(26)} className={`h-6 min-h-0 px-2 py-0.5 text-xs font-bold ${edentulousTooth === 26 ? "shadow-xs" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`} data-testid="cbct-ridge-tooth-26-btn">#26</DenteButton>
					<DenteButton variant={edentulousTooth === 27 ? "primary" : "secondary"} size="sm" onClick={() => setEdentulousTooth(27)} className={`h-6 min-h-0 px-2 py-0.5 text-xs font-bold ${edentulousTooth === 27 ? "shadow-xs" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`} data-testid="cbct-ridge-tooth-27-btn">#27</DenteButton>
					{activeCrossSection?.nearestToothFdi && activeCrossSection.nearestToothFdi !== "26" && activeCrossSection.nearestToothFdi !== "27" && (
						<DenteButton
							variant={edentulousTooth === Number.parseInt(activeCrossSection.nearestToothFdi, 10) ? "primary" : "secondary"}
							size="sm"
							onClick={() => {
								const fdiStr = activeCrossSection.nearestToothFdi;
								if (fdiStr) {
									const num = Number.parseInt(fdiStr, 10);
									if (!Number.isNaN(num)) setEdentulousTooth(num);
								}
							}}
							className="h-6 min-h-0 px-2 py-0.5 text-xs font-mono font-bold"
							data-testid="cbct-ridge-current-tooth-btn"
						>
							#{activeCrossSection.nearestToothFdi}
						</DenteButton>
					)}
				</div>
			</div>

			<div className="grid grid-cols-4 gap-1 text-xs font-mono text-center" data-testid="cbct-ridge-measurements-badge">
				<div className="p-1 rounded bg-[var(--paper)] border border-[var(--line)]" title="Доступная высота"><span className="text-[10px] text-[var(--ink-muted)] block">H (высота)</span><span className="font-bold text-[var(--ink)]">{ridgeWidths.h !== null ? `${ridgeWidths.h.toFixed(1)} мм` : "—"}</span></div>
				<div className="p-1 rounded bg-[var(--paper)] border border-[var(--line)]" title="Ширина -2мм"><span className="text-[10px] text-[var(--ink-muted)] block">W2 (-2мм)</span><span className="font-bold text-[var(--ink)]">{ridgeWidths.w2 !== null ? `${ridgeWidths.w2.toFixed(1)} мм` : "—"}</span></div>
				<div className="p-1 rounded bg-[var(--paper)] border border-[var(--line)]" title="Ширина -4мм" data-testid="cbct-ridge-width-w4"><span className="text-[10px] text-[var(--ink-muted)] block">W4 (-4мм)</span><span className="font-bold text-[var(--ink)]">{ridgeWidths.w4 !== null ? `${ridgeWidths.w4.toFixed(1)} мм` : "—"}</span></div>
				<div className="p-1 rounded bg-[var(--paper)] border border-[var(--line)]" title="Базальная ширина -6мм"><span className="text-[10px] text-[var(--ink-muted)] block">W6 (-6мм)</span><span className="font-bold text-[var(--ink)]">{ridgeWidths.w6 !== null ? `${ridgeWidths.w6.toFixed(1)} мм` : "—"}</span></div>
			</div>

			<div className="text-xs text-[var(--ink-muted)] flex items-center justify-between pt-0.5">
				<span className="truncate">
					{ridgeWidths.w2 === null || ridgeWidths.h === null ? (
						<span className="text-[var(--ink-muted)] font-medium">Замеры гребня на КЛКТ не выполнены</span>
					) : ridgeWidths.w2 < selectedDiameterMm + 3.0 ? (
						<span className="text-[var(--warning)] font-bold">Дефицит ширины W2 ({(selectedDiameterMm + 3.0 - ridgeWidths.w2).toFixed(1)} мм до цели)</span>
					) : ridgeWidths.h < selectedLengthMm + 2.0 ? (
						<span className="text-[var(--danger)] font-bold">Дефицит высоты H ({(selectedLengthMm + 2.0 - ridgeWidths.h).toFixed(1)} мм до цели)</span>
					) : (
						<span className="text-[var(--success)] font-bold">Геометрический запас гребня достаточен</span>
					)}
				</span>
				<div className="flex items-center gap-1">
					<DenteButton variant={isEditing043 ? "primary" : "secondary"} size="sm" onClick={() => setIsEditing043((prev) => !prev)} className="h-6 min-h-0 px-2 py-0.5 text-xs font-semibold" data-testid="cbct-ridge-edit-043-toggle-btn">{isEditing043 ? "Свернуть" : "Текст протокола"}</DenteButton>
					<DenteButton variant="secondary" size="sm" onClick={handleExport043} className="h-6 min-h-0 px-2.5 py-0.5 text-xs font-semibold gap-1 shrink-0" data-testid="cbct-ridge-export-043-btn" leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}><span>В медкарту</span></DenteButton>
				</div>
			</div>

			{isEditing043 && (
				<div className="flex flex-col gap-1.5 pt-1.5 border-t border-[var(--line)]">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]"><span>Редактирование протокола ({resolvedPatient}):</span><span className="text-[var(--ink-muted)] font-mono">{edited043Text.length} симв.</span></div>
					<textarea value={edited043Text} onChange={(e) => setEdited043Text(e.target.value)} rows={3} className="w-full rounded-lg bg-[var(--paper)] p-2 text-xs font-mono text-[var(--ink)] border border-[var(--line)] focus:border-[var(--primary)] focus:outline-none resize-none leading-relaxed" placeholder="Текст клинического протокола для медкарты..." data-testid="cbct-ridge-043-textarea" />
				</div>
			)}
		</div>
	);
};
