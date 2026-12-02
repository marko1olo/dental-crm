import React from "react";
import { Check, X } from "lucide-react";
import { DenteBadge, DenteButton, DenteInput } from "../../ui/index.js";
import type { RetroactiveDayRecord } from "../retroactiveSanpinEngine.js";

export interface RetroactiveEditingRowProps {
	readonly day: RetroactiveDayRecord;
	readonly idx: number;
	readonly editFormData: Partial<RetroactiveDayRecord>;
	readonly setEditFormData: React.Dispatch<React.SetStateAction<Partial<RetroactiveDayRecord>>>;
	readonly onSaveEditing: (dayId: string) => void;
	readonly onCancelEditing: () => void;
}

export function RetroactiveEditingRow({
	day, idx, editFormData, setEditFormData, onSaveEditing, onCancelEditing,
}: RetroactiveEditingRowProps) {
	const upd = <K extends keyof RetroactiveDayRecord>(field: K, val: RetroactiveDayRecord[K]) =>
		setEditFormData((prev) => ({ ...prev, [field]: val }));

	return (
		<tr style={{ background: "rgba(37, 99, 235, 0.06)" }}>
			<td style={{ textAlign: "center" }}>{idx + 1}</td>
			<td>
				<DenteInput type="date" value={editFormData.date || day.date} onChange={(e) => upd("date", e.target.value)} className="h-9 text-xs" />
			</td>
			<td>
				<DenteInput type="text" value={editFormData.cabinetsListRu ?? day.cabinetsListRu} onChange={(e) => upd("cabinetsListRu", e.target.value)} className="h-9 text-xs" />
			</td>
			<td>
				<div style={{ display: "flex", gap: "0.25rem" }}>
					<DenteInput type="number" value={editFormData.traysProcessedCount ?? day.traysProcessedCount} onChange={(e) => upd("traysProcessedCount", Number(e.target.value))} className="h-9 text-xs w-16" title="Лотков" />
					<DenteInput type="number" value={editFormData.visitsCount ?? day.visitsCount} onChange={(e) => upd("visitsCount", Number(e.target.value))} className="h-9 text-xs w-16" title="Приемов" />
				</div>
			</td>
			<td>
				<div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
					<label style={{ fontSize: "0.75rem" }}>
						Выборка: <DenteInput type="number" value={editFormData.psoSampleCount ?? day.psoSampleCount} onChange={(e) => upd("psoSampleCount", Number(e.target.value))} className="h-8 text-xs w-14" />
					</label>
					<DenteBadge tone="success">Азопирам отр.</DenteBadge>
				</div>
			</td>
			<td>
				<div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
					<label style={{ fontSize: "0.75rem" }}>
						Циклов: <DenteInput type="number" value={editFormData.autoclaveCyclesCount ?? day.autoclaveCyclesCount} onChange={(e) => upd("autoclaveCyclesCount", Number(e.target.value))} className="h-8 text-xs w-14" />
					</label>
					<span style={{ fontSize: "0.75rem", color: "var(--muted)" }}>134°C / 5 точек ОК</span>
				</div>
			</td>
			<td>
				<DenteInput type="number" step="0.5" value={editFormData.recirculatorOperatingHours ?? day.recirculatorOperatingHours} onChange={(e) => upd("recirculatorOperatingHours", Number(e.target.value))} className="h-9 text-xs w-16" />
			</td>
			<td>
				<DenteInput type="text" value={editFormData.cleaningTypeRu ?? day.cleaningTypeRu} onChange={(e) => upd("cleaningTypeRu", e.target.value)} className="h-9 text-xs" />
			</td>
			<td><DenteBadge tone="success" icon={<Check strokeWidth={1.75} />}>Норма</DenteBadge></td>
			<td>
				<DenteInput type="text" value={editFormData.nurseFullName ?? day.nurseFullName} onChange={(e) => upd("nurseFullName", e.target.value)} className="h-9 text-xs" />
			</td>
			<td style={{ textAlign: "center" }}>
				<div style={{ display: "flex", gap: "0.3rem", justifyContent: "center" }}>
					<DenteButton type="button" variant="primary" size="sm" onClick={() => onSaveEditing(day.id)} leftIcon={<Check strokeWidth={1.75} />} title="Сохранить" aria-label="Сохранить" />
					<DenteButton type="button" variant="secondary" size="sm" onClick={onCancelEditing} leftIcon={<X strokeWidth={1.75} />} title="Отмена" aria-label="Отмена" />
				</div>
			</td>
		</tr>
	);
}
