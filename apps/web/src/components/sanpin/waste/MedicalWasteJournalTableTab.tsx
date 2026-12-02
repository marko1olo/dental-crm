import { AlertTriangle, Clock, FileSpreadsheet, Printer, ShieldCheck } from "lucide-react";
import React, { useMemo } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import {
	type MedicalWasteJournalRecord,
	validateStorageDuration,
} from "./medicalWasteEngine.js";
import {
	getDecontaminationMethod,
	getMedicalWasteClass,
	getMedicalWastePackaging,
} from "./medicalWastePresets.js";

export interface MedicalWasteJournalTableTabProps {
	readonly records: MedicalWasteJournalRecord[];
	readonly onExportCsv: () => void;
	readonly onPrintThermalSticker: (record: MedicalWasteJournalRecord) => void;
}

export function MedicalWasteJournalTableTab({
	records,
	onExportCsv,
	onPrintThermalSticker,
}: MedicalWasteJournalTableTabProps) {
	const columns = useMemo<readonly DenteVirtualColumn<MedicalWasteJournalRecord>[]>(
		() => [
			{
				key: "timestamp",
				header: "Дата / Время",
				render: (r) => <span className="whitespace-nowrap font-medium tabular-nums">{r.timestamp}</span>,
			},
			{
				key: "class",
				header: "Класс",
				render: (r) => {
					const classDef = getMedicalWasteClass(r.wasteClass);
					return (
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
					);
				},
			},
			{
				key: "package",
				header: "Тара",
				render: (r) => <span className="text-xs">{getMedicalWastePackaging(r.packageType).nameRu}</span>,
			},
			{
				key: "count",
				header: "Мест",
				align: "center",
				render: (r) => <span className="font-semibold tabular-nums">{r.packageCount}</span>,
			},
			{
				key: "weight",
				header: "Нетто (кг)",
				align: "right",
				render: (r) => <span className="font-bold tabular-nums text-[var(--ink)]">{r.netWeightKg.toFixed(2)}</span>,
			},
			{
				key: "seal",
				header: "Пломба",
				render: (r) => <span className="font-mono text-xs font-semibold text-[var(--ink-muted)]">{r.sealNumber || "—"}</span>,
			},
			{
				key: "method",
				header: "Метод обеззараживания",
				render: (r) => <span className="text-xs">{getDecontaminationMethod(r.decontaminationMethod).nameRu}</span>,
			},
			{
				key: "storage",
				header: "Хранение / Срок",
				render: (r) => {
					const storageCheck = validateStorageDuration(r.timestamp, r.storageLocation);
					return storageCheck.isExpired ? (
						<span className="text-xs font-bold text-[var(--bad-fg)] inline-flex items-center gap-1">
							<AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
							Истек ({Math.abs(storageCheck.hoursRemaining)} ч)
						</span>
					) : (
						<span className="text-xs font-semibold text-[var(--ok-fg)] inline-flex items-center gap-1">
							<Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
							{storageCheck.hoursRemaining} ч
						</span>
					);
				},
			},
			{
				key: "status",
				header: "Статус",
				render: (r) =>
					r.status === "accumulating" ? (
						<DenteBadge tone="warning">Накопление</DenteBadge>
					) : (
						<DenteBadge tone="success">Вывезено ({r.transferActNumber})</DenteBadge>
					),
			},
			{
				key: "sticker",
				header: "Этикетка",
				align: "center",
				render: (r) => (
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
				),
			},
		],
		[onPrintThermalSticker],
	);

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="font-semibold text-sm text-[var(--ink)]">
					Записи технологического журнала отходов подразделения
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onExportCsv}
					leftIcon={<FileSpreadsheet strokeWidth={1.75} />}
				>
					Экспорт журнала (CSV)
				</DenteButton>
			</div>

			<DenteVirtualTable
				rows={records}
				columns={columns}
				getRowKey={(r) => r.id}
				rowHeightPx={54}
				containerHeightPx={400}
				ariaLabel="Технологический журнал медицинских отходов"
				emptyState={
					<DenteEmptyState
						icon={<ShieldCheck className="w-10 h-10 opacity-50" strokeWidth={1.5} />}
						title="В журнале пока нет записей медотходов"
						description="Зафиксируйте первый пакет или емкость с отходами классов А, Б, В или Г на вкладке «Фиксация отходов»."
					/>
				}
			/>
		</div>
	);
}
