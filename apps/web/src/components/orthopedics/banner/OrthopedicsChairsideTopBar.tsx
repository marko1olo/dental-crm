import React from "react";
import { Camera, X, Box } from "lucide-react";
import { DentalCrown } from "../../icons/DentalIcons.js";
import type { OrthopedicsChairsideTopBarProps } from "./orthopedicsBannerTypes.js";
import { DenteButton } from "../../ui/DenteButton.js";

export function OrthopedicsChairsideTopBar({
	selectId,
	activeTeethInput,
	onChangeActiveTeethInput,
	activeXrayUrl,
	onDetachXray,
	jawScope,
	onChangeJawScope,
	selectedMaterial,
	onChangeSelectedMaterial,
	is3dViewerOpen,
	onToggle3dViewer,
}: OrthopedicsChairsideTopBarProps) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 mb-2.5 border-b border-[var(--line)]">
			<div className="flex items-center gap-2">
				<DentalCrown size={18} className="text-[var(--primary)] shrink-0" />
				<div className="leading-tight">
					<h3 className="text-xs sm:text-sm font-bold text-[var(--ink)] tracking-tight">
						Ортопедический протокол у кресла
					</h3>
					<p className="text-[11px] text-[var(--ink-muted)]">
						Клинические протоколы · Оттенки VITA · Наряды ЗТЛ
					</p>
				</div>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<div className="flex items-center gap-1.5">
					<label htmlFor={`${selectId}-teeth`} className="text-xs font-semibold text-[var(--ink)]">
						Зуб(ы):
					</label>
					<input
						id={`${selectId}-teeth`}
						type="text"
						value={activeTeethInput}
						onChange={(e) => onChangeActiveTeethInput(e.target.value)}
						placeholder="16, 21"
						aria-label="Номера зубов FDI"
						className="min-h-[44px] sm:h-9 w-20 px-2.5 text-xs font-mono font-bold rounded-lg border border-[var(--line)] bg-[var(--paper-subtle)] text-[var(--ink)] focus:outline-hidden focus:ring-1 focus:ring-[var(--primary)]"
						data-testid="ortho-teeth-input"
					/>
				</div>

				<div
					className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-subtle)] text-xs min-h-[44px] sm:h-9"
					data-testid="attached-xray-badge"
				>
					<Camera size={15} className={activeXrayUrl ? "text-[var(--primary)] shrink-0" : "text-[var(--ink-muted)] shrink-0"} />
					{activeXrayUrl ? (
						<div className="flex items-center gap-1.5">
							<span className="text-[var(--primary)] font-bold truncate max-w-[110px]" title="Снимок визита прикреплен к наряду ЗТЛ">
								Снимок привязан
							</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onDetachXray}
								className="h-auto min-h-0 px-0.5 text-xs text-[var(--ink-muted)] hover:text-[var(--danger)] font-bold"
								title="Открепить снимок"
							>
								<X className="w-3 h-3" />
							</DenteButton>
						</div>
					) : (
						<span className="text-[var(--ink-muted)] font-medium">Без снимка</span>
					)}
				</div>

				<div
					className="p-0.5 bg-[var(--paper-subtle)] rounded-lg border border-[var(--line)] inline-flex items-center gap-0.5 shrink-0"
					data-testid="jaw-scope-selector"
					role="group"
					aria-label="Область челюсти"
				>
					{(["upper", "lower", "both"] as const).map((scope) => {
						const labels: Record<typeof scope, { short: string; full: string }> = {
							upper: { short: "ВЧ", full: "Верхняя челюсть" },
							lower: { short: "НЧ", full: "Нижняя челюсть" },
							both: { short: "Обе", full: "Обе челюсти" },
						};
						const isSelected = jawScope === scope;
						return (
							<DenteButton
								key={scope}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onChangeJawScope(isSelected ? "none" : scope)}
								className={`min-h-[44px] sm:min-h-[30px] h-auto px-2.5 text-xs font-bold rounded-md ${
									isSelected
										? "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)] shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)] border-transparent bg-transparent"
								}`}
								title={labels[scope].full}
								data-testid={`jaw-scope-${scope}-btn`}
							>
								{labels[scope].short}
							</DenteButton>
						);
					})}
				</div>

				{onToggle3dViewer && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onToggle3dViewer}
						leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
						className={`min-h-[44px] sm:h-9 px-2.5 rounded-lg text-xs font-semibold ${
							is3dViewerOpen
								? "bg-[var(--primary)]/10 text-[var(--primary)] border-[var(--primary)]/40 shadow-xs"
								: "bg-[var(--paper-subtle)] text-[var(--ink)] hover:bg-[var(--paper-soft)]"
						}`}
						title="3D Интраоральный просмотрщик челюстей и прикуса"
						data-testid="toggle-ortho-3d-viewer-btn"
					>
						3D-скан
					</DenteButton>
				)}

				<select
					value={selectedMaterial}
					onChange={(e) => onChangeSelectedMaterial(e.target.value)}
					aria-label="Материал конструкции"
					className="min-h-[44px] sm:h-9 px-2.5 text-xs font-medium rounded-lg border border-[var(--line)] bg-[var(--paper-subtle)] text-[var(--ink)] focus:outline-hidden focus:ring-1 focus:ring-[var(--primary)]"
				>
					<option value="ZrO2 Multi-Layer">ZrO2 Multi-Layer (диоксид циркония)</option>
					<option value="Прессованная стеклокерамика">Прессованная стеклокерамика</option>
					<option value="Металлокерамика Co-Cr">Металлокерамика Co-Cr</option>
					<option value="PMMA CAD/CAM">PMMA CAD/CAM</option>
					<option value="Термопластический протез">Термопластический протез</option>
					<option value="Временная провизорная коронка">Временная провизорная коронка</option>
				</select>
			</div>
		</div>
	);
}
