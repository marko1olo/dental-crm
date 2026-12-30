import React from "react";
import { Camera, X, Box } from "lucide-react";
import { DentalCrown } from "../../icons/DentalIcons.js";
import type { OrthopedicsChairsideTopBarProps } from "./orthopedicsBannerTypes.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteInput } from "../../ui/DenteInput.js";
import { DenteSelect } from "../../ui/DenteSelect.js";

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
				<DentalCrown size={18} className="text-[var(--primary-text)] shrink-0" />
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
					<div className="w-20 shrink-0">
						<DenteInput
							id={`${selectId}-teeth`}
							type="text"
							value={activeTeethInput}
							onChange={(e) => onChangeActiveTeethInput(e.target.value)}
							placeholder="16, 21"
							aria-label="Номера зубов FDI"
							className="min-h-[44px] sm:h-9 px-2.5 text-xs font-mono font-bold rounded-lg border border-[var(--line)] bg-[var(--paper-subtle)] text-[var(--ink)] focus:outline-hidden focus:ring-1 focus:ring-[var(--teal-ring)]"
							data-testid="ortho-teeth-input"
						/>
					</div>
				</div>

				<div
					className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-subtle)] text-xs min-h-[44px] sm:h-9"
					data-testid="attached-xray-badge"
				>
					<Camera size={15} className={activeXrayUrl ? "text-[var(--primary-text)] shrink-0" : "text-[var(--ink-muted)] shrink-0"} />
					{activeXrayUrl ? (
						<div className="flex items-center gap-1.5">
							<span className="text-[var(--primary-text)] font-bold truncate max-w-[110px]" title="Снимок визита прикреплен к наряду ЗТЛ">
								Снимок привязан
							</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onDetachXray}
								className="max-md:min-h-[44px] max-md:min-w-[44px] h-auto min-h-0 px-0.5 text-xs text-[var(--ink-muted)] hover:text-[var(--danger)] font-bold"
								title="Открепить снимок"
								aria-label="Открепить снимок"
								leftIcon={<X className="w-3.5 h-3.5 shrink-0 text-current" />}
							/>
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
										? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] shadow-xs"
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
						leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
						className={`min-h-[44px] sm:h-9 px-2.5 rounded-lg text-xs font-semibold ${
							is3dViewerOpen
								? "bg-[var(--teal-surface)] text-[var(--primary-text)] border-[var(--teal-border)] shadow-xs"
								: "bg-[var(--paper-subtle)] text-[var(--ink)] hover:bg-[var(--paper-soft)]"
						}`}
						title="3D Интраоральный просмотрщик челюстей и прикуса"
						data-testid="toggle-ortho-3d-viewer-btn"
					>
						3D-скан
					</DenteButton>
				)}

				<div className="shrink-0">
					<DenteSelect
						value={selectedMaterial}
						onChange={(next) => onChangeSelectedMaterial(next)}
						ariaLabel="Материал конструкции"
						options={[
							{ value: "ZrO2 Multi-Layer", label: "Диоксид циркония Multi-Layer" },
							{ value: "Прессованная стеклокерамика", label: "Прессованная стеклокерамика" },
							{ value: "Металлокерамика Co-Cr", label: "Металлокерамика Co-Cr" },
							{ value: "PMMA CAD/CAM", label: "PMMA CAD/CAM" },
							{ value: "Термопластический протез", label: "Термопластический протез" },
							{ value: "Временная провизорная коронка", label: "Временная провизорная коронка" },
						]}
					/>
				</div>
			</div>
		</div>
	);
}
