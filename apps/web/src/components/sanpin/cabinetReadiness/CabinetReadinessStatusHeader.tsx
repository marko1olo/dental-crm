import { CheckCircle2, Download, Printer, ShieldCheck, Zap } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";
import { CabinetReadinessKpiStrip } from "./CabinetReadinessKpiStrip.js";
import type { CabinetReadinessStatusHeaderProps } from "./types.js";

export function CabinetReadinessStatusHeader(props: CabinetReadinessStatusHeaderProps) {
	return (
		<div className="cabinet-readiness-status-header-wrap mb-3">
			<div className="sanpin-pane-header flex items-center justify-between gap-4 flex-wrap mb-2.5">
				<div className="flex-1 min-w-[280px]">
					<h2 className="text-base font-semibold m-0 flex items-center gap-2 text-[var(--ink)]">
						<ShieldCheck className="w-5 h-5 text-[var(--primary)] shrink-0" strokeWidth={1.75} />
						<span>Готовность кабинета и стоматологической установки</span>
					</h2>
					<p className="sanpin-pane-desc mt-1 mb-0 text-[var(--ink-muted)] text-xs">
						Протокол подготовки к смене. При ведении бумажных журналов приём пациентов ведётся в обычном порядке.
					</p>
				</div>

				<div className="sanpin-pane-actions flex gap-2 flex-wrap shrink-0">
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={props.onStartAppointmentPaperLogNorm}
						leftIcon={<CheckCircle2 strokeWidth={1.75} />}
						title="Начать приём пациента (журнал заполняется параллельно)"
						data-testid="cabinet-readiness-start-appointment-btn"
					>
						Начать приём (норма)
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={props.onOneClickConfirmCabinetReady}
						leftIcon={<Zap strokeWidth={1.75} />}
						title="Отметить все пункты текущего профиля как готовые"
						data-testid="cabinet-readiness-autofill-btn"
					>
						Кабинет готов к смене
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={props.onExportCsv}
						leftIcon={<Download strokeWidth={1.75} />}
						title="Экспорт истории проверок в CSV"
					>
						CSV
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={props.onPrint}
						leftIcon={<Printer strokeWidth={1.75} />}
						title="Печать официального листа передачи смены"
					>
						Печать и PDF
					</DenteButton>
				</div>
			</div>

			<CabinetReadinessKpiStrip
				selectedCabinet={props.selectedCabinet}
				currentPreset={props.currentPreset}
				isFullyReady={props.isFullyReady}
				disinfectionCompleted={props.disinfectionCompleted}
				turbineSterile={props.turbineSterile}
				contraAngleSterile={props.contraAngleSterile}
				bactericidalActive={props.bactericidalActive}
			/>
		</div>
	);
}
