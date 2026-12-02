import type React from "react";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteSegmented } from "../../../ui/DenteSegmented";
import type { ToothComplaint } from "./toothPickerTypes.js";
import { TOOTH_COMPLAINT_CATALOG } from "./toothPickerTypes.js";

export interface ToothPickerQuadrantViewProps {
	readonly dentitionMode: "adult" | "pediatric";
	readonly activeQuadrant: number;
	readonly onSelectQuadrant: (q: number) => void;
	readonly currentQuadrantTeeth: { title: string; teeth: readonly number[] };
	readonly selectedComplaints: readonly ToothComplaint[];
	readonly activeSheetTooth: number | null;
	readonly onOpenTooth: (toothNum: number) => void;
}

export function ToothPickerQuadrantView({
	dentitionMode,
	activeQuadrant,
	onSelectQuadrant,
	currentQuadrantTeeth,
	selectedComplaints,
	activeSheetTooth,
	onOpenTooth,
}: ToothPickerQuadrantViewProps): React.JSX.Element {
	const quadrantTabs = [
		{ id: 1, label: dentitionMode === "adult" ? "1 Вверх Пр" : "5 Вверх Пр", sub: "18-11" },
		{ id: 2, label: dentitionMode === "adult" ? "2 Вверх Лв" : "6 Вверх Лв", sub: "21-28" },
		{ id: 3, label: dentitionMode === "adult" ? "3 Низ Лв" : "7 Низ Лв", sub: "31-38" },
		{ id: 4, label: dentitionMode === "adult" ? "4 Низ Пр" : "8 Низ Пр", sub: "48-41" },
	];

	return (
		<div className="tg-quadrant-card">
			<div className="mb-3">
				<DenteSegmented
					ariaLabel="Выбор квадранта"
					fullWidth
					size="sm"
					value={String(activeQuadrant)}
					onChange={(val) => onSelectQuadrant(Number(val))}
					options={quadrantTabs.map((q) => ({
						value: String(q.id),
						label: q.label,
					}))}
				/>
			</div>

			<div className="text-center text-xs text-[var(--tg-text-muted)] mb-2">
				{currentQuadrantTeeth.title} • <span className="text-[var(--tg-accent)]">Нажмите на зуб для выбора симптома</span>
			</div>

			<div className="grid grid-cols-4 gap-2 py-1">
				{currentQuadrantTeeth.teeth.map((toothNum) => {
					const complaint = selectedComplaints.find((c) => c.toothNumber === toothNum);
					const isSheetOpen = activeSheetTooth === toothNum;
					const catalogItem = complaint ? TOOTH_COMPLAINT_CATALOG.find((c) => c.id === complaint.complaintType) : null;

					return (
						<DenteButton
							key={toothNum}
							variant="ghost"
							size="sm"
							className={`tg-tooth-cell flex-col ${complaint ? "has-complaint" : ""} ${isSheetOpen ? "is-active" : ""} ${catalogItem?.badgeClass || ""}`}
							onClick={() => onOpenTooth(toothNum)}
							aria-label={`Зуб ${toothNum}${complaint ? `, жалоба: ${complaint.symptomLabel}` : ""}`}
						>
							<span className="tg-tooth-num">{toothNum}</span>
							{complaint && (
								<span className="tg-tooth-indicator">
									{complaint.complaintType === "acute_throbbing" && "⚡"}
									{complaint.complaintType === "fracture_filling" && "🦷"}
									{complaint.complaintType === "food_impaction_caries" && "🕳️"}
									{complaint.complaintType === "temperature_sensitivity" && "❄️"}
									{complaint.complaintType === "crown_implant" && "👑"}
								</span>
							)}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
