import React, { useState, useEffect, useMemo } from "react";
import type { ToothData, ToothState } from "../../odontogram/ToothChart";
import { TOOTH_STATE_LABELS } from "../../odontogram/chart/types/toothStateLabels";
import { loadStoredTeethData } from "../../odontogram/odontogramStorage";
import { emitClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { DenteButton, DenteSegmented } from "../../ui";

type DentitionMode = "adult" | "primary";

const QUADRANT_TEETH: Readonly<Record<DentitionMode, Readonly<Record<1 | 2 | 3 | 4, readonly number[]>>>> = {
	adult: {
		1: [18, 17, 16, 15, 14, 13, 12, 11],
		2: [21, 22, 23, 24, 25, 26, 27, 28],
		3: [31, 32, 33, 34, 35, 36, 37, 38],
		4: [48, 47, 46, 45, 44, 43, 42, 41],
	},
	primary: {
		1: [55, 54, 53, 52, 51],
		2: [61, 62, 63, 64, 65],
		3: [71, 72, 73, 74, 75],
		4: [85, 84, 83, 82, 81],
	},
};

const QUADRANT_LABELS: Readonly<Record<DentitionMode, Readonly<Record<1 | 2 | 3 | 4, string>>>> = {
	adult: { 1: "18–11", 2: "21–28", 3: "31–38", 4: "48–41" },
	primary: { 1: "55–51", 2: "61–65", 3: "71–75", 4: "85–81" },
};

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
	const [dentition, setDentition] = useState<DentitionMode>("adult");
	const [activeQuadrant, setActiveQuadrant] = useState<1 | 2 | 3 | 4>(1);
	const [selectedTooth, setSelectedTooth] = useState<number | null>(null);
	const [liveTeeth, setLiveTeeth] = useState<readonly ToothData[]>(() => {
		if (propTeethData && propTeethData.length > 0) return propTeethData;
		if (patientId) {
			const stored = loadStoredTeethData(patientId);
			if (stored && stored.length > 0) return stored;
		}
		return propTeethData || [];
	});

	useEffect(() => {
		setSelectedTooth(null);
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

	const teethList = QUADRANT_TEETH[dentition][activeQuadrant];

	const handleToothClick = (tooth: number) => {
		setSelectedTooth(tooth);
		if (onSelectTooth) {
			onSelectTooth(tooth);
		}
		if (typeof window !== "undefined") {
			emitClinicEvent("odontogram:select-tooth", { toothNumber: tooth, patientId });
		}
	};

	return (
		<div className="p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-2.5 min-w-0">
			<div className="flex items-center justify-between gap-2 min-w-0">
				<h3 className="text-xs font-bold text-[var(--muted)] m-0">Зубная формула</h3>
				{selectedTooth !== null ? (
					<span
						className="text-[11px] font-semibold text-[var(--primary-text)] bg-[var(--primary-soft)] px-2 py-0.5 rounded-full whitespace-nowrap font-mono"
						data-testid="selected-quadrant-tooth-badge"
					>
						Выбран: {selectedTooth}
					</span>
				) : (
					<span className="text-[11px] text-[var(--muted)] whitespace-nowrap">
						{dentition === "adult" ? "Взрослые зубы" : "Молочные зубы"}
					</span>
				)}
			</div>

			<DenteSegmented<DentitionMode>
				ariaLabel="Тип прикуса"
				size="sm"
				fullWidth
				value={dentition}
				onChange={setDentition}
				options={[
					{ value: "adult", label: "Взрослые", testId: "btn-dentition-adult" },
					{ value: "primary", label: "Молочные", testId: "btn-dentition-primary" },
				]}
			/>

			<div
				className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] min-w-0"
				role="tablist"
				aria-label="Квадранты зубной формулы"
			>
				{([1, 2, 3, 4] as const).map((q) => {
					const isActive = activeQuadrant === q;
					return (
						<DenteButton
							key={q}
							type="button"
							variant="ghost"
							size="sm"
							role="tab"
							aria-selected={isActive}
							onClick={() => setActiveQuadrant(q)}
							className={`min-h-[44px] h-11 min-w-0 max-md:[&.dente-ui-btn]:px-1 px-1 text-xs font-mono font-semibold rounded-lg whitespace-nowrap ${
								isActive
									? "bg-[var(--paper)] text-[var(--ink)] shadow-xs border border-[var(--line)]"
									: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
							}`}
							data-testid={`btn-quadrant-${q}`}
						>
							{QUADRANT_LABELS[dentition][q]}
						</DenteButton>
					);
				})}
			</div>

			<div className="grid grid-cols-4 gap-2 pt-0.5 min-w-0">
				{teethList.map((tooth) => {
					const toothInfo = teethMap.get(tooth);
					const rawState = toothInfo?.state || "Healthy";
					const isHealthy = rawState === "Healthy";
					const isSelected = selectedTooth === tooth;
					const statusLabel =
						TOOTH_STATE_LABELS[rawState] ||
						(isHealthy ? "Норма" : rawState);

					return (
						<DenteButton
							key={tooth}
							type="button"
							variant="secondary"
							size="sm"
							multiline
							aria-pressed={isSelected}
							onClick={() => handleToothClick(tooth)}
							className={`min-h-[48px] h-12 min-w-0 max-md:[&.dente-ui-btn]:px-1.5 max-md:[&.dente-ui-btn]:py-1 px-1.5 py-1 rounded-xl gap-0 text-xs font-bold ${
								isSelected
									? "border-[var(--primary)] bg-[var(--primary-soft)]"
									: "bg-[var(--paper-soft)] hover:border-[var(--primary)]"
							}`}
							data-testid={`btn-quadrant-tooth-${tooth}`}
						>
							<span className="flex flex-col items-center justify-center w-full min-w-0 leading-tight">
								<span className={`text-sm font-black font-mono leading-tight ${isHealthy ? "text-[var(--primary-text)]" : "text-[var(--bad-fg)]"}`}>
									{tooth}
								</span>
								<span className="text-[11px] text-[var(--ink-muted)] font-normal leading-tight truncate max-w-full">
									{statusLabel}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
MobilePatientToothQuadrantSelector.displayName = "MobilePatientToothQuadrantSelector";
