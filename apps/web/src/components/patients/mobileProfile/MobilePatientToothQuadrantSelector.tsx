import React, { useState, useEffect, useMemo } from "react";
import type { ToothData, ToothState } from "../../odontogram/ToothChart";
import { TOOTH_STATE_LABELS } from "../../odontogram/chart/types/toothStateLabels";
import { loadStoredTeethData } from "../../odontogram/odontogramStorage";
import { emitClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { DenteButton } from "../../ui";

const VALID_TOOTH_STATE_LIST: readonly ToothState[] = [
	"Healthy", "Caries", "Pulpitis", "Periodontitis", "Filled", "Crown",
	"Planned_Crown", "Implant", "Planned_Implant", "Missing", "Retained", "Root",
	"Temporary_Crown", "Veneer", "Inlay", "Primary", "Resection", "Gingivitis",
	"Periodontitis_Mild", "Periodontitis_Moderate", "Periodontitis_Severe",
	"Mobility_1", "Mobility_2", "Mobility_3", "Mobility_I", "Mobility_II",
	"Mobility_III", "Mobility_IV", "Furcation_1", "Furcation_2", "Furcation_3",
	"Furcation_I", "Furcation_II", "Furcation_III", "Root_Canal_Treated",
	"Bridge", "Bridge_Abutment", "Extracted", "Impacted", "Calculus",
	"Bleeding", "Recession", "Pocket", "Defective_Restoration",
];

function parseToothState(value: unknown): ToothState | null {
	if (typeof value !== "string") return null;
	return VALID_TOOTH_STATE_LIST.find((candidate) => candidate === value) ?? null;
}

function parseToothDataArray(raw: unknown): ToothData[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const items: ToothData[] = [];
	for (const entry of raw) {
		if (!isPlainRecord(entry) || typeof entry.toothNumber !== "number") continue;
		const state = parseToothState(entry.state);
		if (!state) continue;
		const surfaces = Array.isArray(entry.surfaces)
			? entry.surfaces.filter((s): s is string => typeof s === "string")
			: undefined;
		items.push({
			toothNumber: entry.toothNumber,
			state,
			...(surfaces !== undefined ? { surfaces } : {}),
		});
	}
	return items;
}

export interface MobilePatientToothQuadrantSelectorProps {
	readonly patientId?: string | undefined;
	readonly teethData?: readonly ToothData[] | undefined;
	readonly onSelectTooth?: ((tooth: number) => void) | undefined;
}

export const MobilePatientToothQuadrantSelector: React.FC<MobilePatientToothQuadrantSelectorProps> = ({
	patientId,
	teethData: propTeethData,
	onSelectTooth,
}) => {
	const [activeQuadrant, setActiveQuadrant] = useState<1 | 2 | 3 | 4>(1);
	const [liveTeeth, setLiveTeeth] = useState<readonly ToothData[]>(() => {
		if (propTeethData && propTeethData.length > 0) return propTeethData;
		if (patientId) {
			const stored = loadStoredTeethData(patientId);
			if (stored && stored.length > 0) return stored;
		}
		return propTeethData || [];
	});

	useEffect(() => {
		if (propTeethData && propTeethData.length > 0) {
			setLiveTeeth(propTeethData);
		} else if (patientId) {
			const stored = loadStoredTeethData(patientId);
			setLiveTeeth(stored && stored.length > 0 ? stored : []);
		} else {
			setLiveTeeth([]);
		}
	}, [propTeethData, patientId]);

	useEffect(() => {
		if (!patientId) return;
		return onClinicEvent("odontogram:update", (detail) => {
			if (!detail || typeof detail !== "object") return;
			const detailPatientId = "patientId" in detail && typeof detail.patientId === "string" ? detail.patientId : undefined;
			if (detailPatientId && detailPatientId !== patientId) return;
			const teethDataField = "teethData" in detail ? parseToothDataArray(detail.teethData) : undefined;
			const teethField = "teeth" in detail ? parseToothDataArray(detail.teeth) : undefined;
			const incoming = teethDataField || teethField;
			if (incoming && incoming.length > 0) {
				setLiveTeeth(incoming);
			} else {
				const stored = loadStoredTeethData(patientId);
				if (stored && stored.length > 0) {
					setLiveTeeth(stored);
				}
			}
		});
	}, [patientId]);

	const teethMap = useMemo(() => {
		const map = new Map<number, ToothData>();
		for (const t of liveTeeth) {
			map.set(t.toothNumber, t);
		}
		return map;
	}, [liveTeeth]);

	const teethList =
		activeQuadrant === 1
			? [18, 17, 16, 15, 14, 13, 12, 11]
			: activeQuadrant === 2
				? [21, 22, 23, 24, 25, 26, 27, 28]
				: activeQuadrant === 3
					? [31, 32, 33, 34, 35, 36, 37, 38]
					: [48, 47, 46, 45, 44, 43, 42, 41];

	const handleToothClick = (tooth: number) => {
		if (onSelectTooth) {
			onSelectTooth(tooth);
		}
		if (typeof window !== "undefined") {
			emitClinicEvent("odontogram:select-tooth", { toothNumber: tooth, patientId });
		}
	};

	return (
		<div className="p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-2.5">
			<div className="flex items-center justify-between">
				<h3 className="text-xs font-bold text-[var(--muted)] m-0">Зубная формула (Квадранты)</h3>
				<span className="text-[11px] text-[var(--muted)]">Взрослая (FDI)</span>
			</div>

			<div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
				{([1, 2, 3, 4] as const).map((q) => (
					<DenteButton
						key={q}
						type="button"
						variant={activeQuadrant === q ? "primary" : "ghost"}
						onClick={() => setActiveQuadrant(q)}
						className={`min-h-[44px] py-1 px-1 text-xs font-bold rounded-lg ${
							activeQuadrant === q
								? "shadow-xs"
								: "text-[var(--muted)] hover:text-[var(--ink)]"
						}`}
						data-testid={`btn-quadrant-${q}`}
					>
						Q{q} {q === 1 ? "18-11" : q === 2 ? "21-28" : q === 3 ? "31-38" : "48-41"}
					</DenteButton>
				))}
			</div>

			<div className="grid grid-cols-4 gap-2 pt-1">
				{teethList.map((tooth) => {
					const toothInfo = teethMap.get(tooth);
					const rawState = toothInfo?.state || "Healthy";
					const isHealthy = rawState === "Healthy";
					const statusLabel =
						TOOTH_STATE_LABELS[rawState] ||
						(isHealthy ? "Норма" : rawState);

					return (
						<DenteButton
							key={tooth}
							type="button"
							variant="secondary"
							onClick={() => handleToothClick(tooth)}
							className="min-h-[48px] h-12 rounded-xl bg-[var(--paper-soft)] hover:border-[var(--primary)] flex-col gap-0 text-xs font-bold"
							data-testid={`btn-quadrant-tooth-${tooth}`}
						>
							<span className={`text-sm font-black ${isHealthy ? "text-[var(--primary)]" : "text-[var(--danger,#ef4444)]"}`}>
								{tooth}
							</span>
							<span className="text-[10px] text-[var(--muted)] font-normal capitalize truncate max-w-[64px]">
								{statusLabel}
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
MobilePatientToothQuadrantSelector.displayName = "MobilePatientToothQuadrantSelector";
