import type { MedicalWasteLog } from "@dental/shared";
import { Printer } from "lucide-react";
import React, { useMemo } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import { printWasteStickerForLog } from "./wasteStickerHelper";

interface MedicalWasteMovementsTableProps {
	loading: boolean;
	logs: MedicalWasteLog[];
}

export function MedicalWasteMovementsTable({ loading, logs }: MedicalWasteMovementsTableProps) {
	const columns = useMemo<readonly DenteVirtualColumn<MedicalWasteLog>[]>(
		() => [
			{
				key: "date",
				header: "Дата операции",
				render: (log) => (
					<span className="whitespace-nowrap tabular-nums">
						{new Date(log.logDate).toLocaleString("ru-RU", {
							day: "2-digit",
							month: "2-digit",
							year: "numeric",
							hour: "2-digit",
							minute: "2-digit",
						})}
					</span>
				),
			},
			{
				key: "class",
				header: "Класс отходов",
				render: (log) =>
					log.wasteClass === "class_B" ? (
						<DenteBadge tone="warning">Класс Б (Опасные)</DenteBadge>
					) : log.wasteClass === "class_A" ? (
						<DenteBadge tone="neutral">Класс А (Безопасные)</DenteBadge>
					) : log.wasteClass === "class_G" ? (
						<DenteBadge tone="danger">Класс Г (Токсичные)</DenteBadge>
					) : (
						<DenteBadge tone="danger">Класс В</DenteBadge>
					),
			},
			{
				key: "desc",
				header: "Состав / Описание",
				render: (log) => <span className="font-medium text-[var(--ink)]">{log.wasteDescription}</span>,
			},
			{
				key: "pack",
				header: "Упаковка (тип/кол-во)",
				render: (log) => (
					<span className="text-xs text-[var(--ink-muted)]">
						{log.packageType === "yellow_bag"
							? "Желтый пакет"
							: log.packageType === "yellow_sharps_container"
								? "Непрокалываемый контейнер игл"
								: log.packageType === "white_bag"
									? "Белый пакет"
									: "Контейнер Класса Г"}{" "}
						({log.packageCount} шт.)
					</span>
				),
			},
			{
				key: "weight",
				header: "Масса (кг)",
				align: "right",
				render: (log) => <span className="font-bold tabular-nums">{log.weightKg} кг</span>,
			},
			{
				key: "disinfection",
				header: "Обеззараживание на месте",
				render: (log) => (
					<div>
						<div className="text-xs">
							{log.disinfectionMethod === "chemical_soaking"
								? "Хим. замачивание"
								: log.disinfectionMethod === "steam_autoclave"
									? "Автоклавирование"
									: "Централизованно"}
						</div>
						{log.disinfectantUsed ? (
							<div className="text-[11px] text-[var(--ink-muted)]">{log.disinfectantUsed}</div>
						) : null}
					</div>
				),
			},
			{
				key: "disposal",
				header: "Вывоз / Организация",
				render: (log) =>
					log.disposalCompany ? (
						<div>
							<div className="font-semibold text-xs">{log.disposalCompany}</div>
							<div className="text-[11px] text-[var(--ink-muted)]">
								{log.contractNumber && `Договор: ${log.contractNumber}`}
								{log.transferActNumber && ` (Акт ${log.transferActNumber})`}
							</div>
						</div>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">Накопление в ЦСО</span>
					),
			},
			{
				key: "responsible",
				header: "Ответственный",
				render: (log) => (
					<span className="text-xs">{log.responsibleStaffName || "Медсестра ЦСО"}</span>
				),
			},
			{
				key: "sticker",
				header: "Этикетка",
				align: "center",
				render: (log) => (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => printWasteStickerForLog(log)}
						leftIcon={<Printer strokeWidth={1.75} />}
						title="Печать термоэтикетки со штрихкодом"
						data-testid={`print-waste-sticker-${log.id}`}
					>
						58x40 мм
					</DenteButton>
				),
			},
		],
		[],
	);

	if (loading) {
		return (
			<div className="py-8 text-center text-sm text-[var(--ink-muted)]">
				Загрузка журнала отходов...
			</div>
		);
	}

	return (
		<DenteVirtualTable
			rows={logs}
			columns={columns}
			getRowKey={(log) => log.id}
			rowHeightPx={54}
			containerHeightPx={420}
			ariaLabel="Журнал движения медицинских отходов"
			emptyState={
				<DenteEmptyState
					title="Записи движения отходов не найдены"
					description="Зафиксируйте отходы смены или добавьте запись вручную."
				/>
			}
		/>
	);
}
