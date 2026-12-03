import React from "react";
import { Filter, Plus, RefreshCw, Scan } from "lucide-react";
import { DenteButton } from "../../../ui";
import { DicomAutoDetectStatusBadge } from "../../../imaging/DicomAutoDetectStatusBadge";

interface PatientRadiologyToolbarProps {
	isLoading: boolean;
	onStudyBound: () => void;
	onOpenTactileSearch: () => void;
	onOpenCtSelector: () => void;
	onOpenHotFolder: () => void;
	onRefresh: () => void;
}

export const PatientRadiologyToolbar: React.FC<PatientRadiologyToolbarProps> = ({
	isLoading,
	onStudyBound,
	onOpenTactileSearch,
	onOpenCtSelector,
	onOpenHotFolder,
	onRefresh,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
			<div className="flex items-center gap-2.5 min-w-0">
				<div className="w-8 h-8 rounded-lg bg-[var(--primary)]/10 text-[var(--primary)] border border-[var(--primary)]/20 flex items-center justify-center shrink-0">
					<Scan className="w-4 h-4" />
				</div>
				<div>
					<h3 className="text-xs font-bold text-[var(--ink)] leading-tight">
						Рентгенологические исследования пациента
					</h3>
					<p className="text-[11px] text-[var(--muted)]">
						Компьютерные томограммы (КЛКТ), ортопантомограммы и прицельные снимки
					</p>
				</div>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<DicomAutoDetectStatusBadge onStudyBound={onStudyBound} />

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenTactileSearch}
					data-testid="btn-patient-tactile-search"
					title="Тактильная матрица поиска исследований по датам и аппаратам"
					leftIcon={<Filter className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Матрица поиска</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenCtSelector}
					data-testid="btn-patient-open-ct-selector"
					title="Клинический КТ-селектор"
					leftIcon={<Scan className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>КТ-селектор</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={onOpenHotFolder}
					data-testid="btn-patient-upload-ct"
					title="Импорт снимка из горячей папки томографа или загрузка файла"
					leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Загрузить КТ</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onRefresh}
					disabled={isLoading}
					className="w-8 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
					title="Обновить список исследований"
					aria-label="Обновить список исследований"
					data-testid="btn-refresh-patient-radiology"
				>
					<RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isLoading ? "animate-spin" : ""}`} />
				</DenteButton>
			</div>
		</div>
	);
};
