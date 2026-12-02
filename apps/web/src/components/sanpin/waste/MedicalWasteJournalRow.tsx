import { AlertTriangle, Clock, Printer } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton } from "../../ui/index.js";
import {
	type MedicalWasteJournalRecord,
	validateStorageDuration,
} from "./medicalWasteEngine.js";
import {
	getDecontaminationMethod,
	getMedicalWasteClass,
	getMedicalWastePackaging,
} from "./medicalWastePresets.js";

export interface MedicalWasteJournalRowProps {
	readonly record: MedicalWasteJournalRecord;
	readonly onPrintThermalSticker: (record: MedicalWasteJournalRecord) => void;
}

export function MedicalWasteJournalRow({
	record: r,
	onPrintThermalSticker,
}: MedicalWasteJournalRowProps) {
	const classDef = getMedicalWasteClass(r.wasteClass);
	const storageCheck = validateStorageDuration(r.timestamp, r.storageLocation);

	return (
		<tr
			className="sanpin-log-row"
			style={{
				minHeight: "44px",
				contentVisibility: "auto",
				containIntrinsicSize: "1px 44px",
				contain: "content",
			}}
		>
			<td className="whitespace-nowrap font-medium">{r.timestamp}</td>
			<td>
				<span
					className="waste-badge"
					style={{
						backgroundColor: classDef.colorTheme.hexBadgeBg,
						color: classDef.colorTheme.hexBadgeFg,
						border: `1px solid ${classDef.colorTheme.hexBorder}`,
					}}
				>
					Класс {classDef.letterCode}
				</span>
			</td>
			<td className="text-xs">{getMedicalWastePackaging(r.packageType).nameRu}</td>
			<td className="text-center font-bold">{r.packageCount}</td>
			<td className="text-right font-black text-ink">{r.netWeightKg.toFixed(2)}</td>
			<td className="font-mono text-xs font-semibold text-muted">{r.sealNumber || "—"}</td>
			<td className="text-xs">{getDecontaminationMethod(r.decontaminationMethod).nameRu}</td>
			<td>
				{storageCheck.isExpired ? (
					<span className="text-xs font-bold text-bad-fg flex items-center gap-1">
						<AlertTriangle size={14} /> Истек ({Math.abs(storageCheck.hoursRemaining)} ч)
					</span>
				) : (
					<span className="text-xs font-semibold text-ok-fg flex items-center gap-1">
						<Clock size={14} /> {storageCheck.hoursRemaining} ч
					</span>
				)}
			</td>
			<td>
				{r.status === "accumulating" ? (
					<DenteBadge tone="warning">Накопление</DenteBadge>
				) : (
					<DenteBadge tone="success">Вывезено ({r.transferActNumber})</DenteBadge>
				)}
			</td>
			<td className="text-center">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onPrintThermalSticker(r)}
					leftIcon={<Printer className="text-[var(--primary)]" strokeWidth={1.75} />}
					title="Печать термоэтикетки со штрихкодом 58x40 мм для бака/пакета"
					data-testid={`print-sticker-${r.id}`}
				>
					58×40 мм
				</DenteButton>
			</td>
		</tr>
	);
}
