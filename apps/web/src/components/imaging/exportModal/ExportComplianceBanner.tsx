/**
 * ExportComplianceBanner.tsx — Индикатор соответствия требованиям 152-ФЗ РФ (Мандат 8b <= 120 строк).
 */

import React from "react";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { DenteCheckbox } from "../../ui/DenteCheckbox";
import type { ImagingExportOptions } from "../types";

export interface ExportComplianceBannerProps {
	isAnonymized: boolean;
	onToggleAnonymized: (val: boolean) => void;
	format?: ImagingExportOptions["format"] | undefined;
	hasBurnedInAnnotation?: boolean | "YES" | "NO" | undefined;
}

export const ExportComplianceBanner: React.FC<ExportComplianceBannerProps> = ({
	isAnonymized,
	onToggleAnonymized,
	format,
	hasBurnedInAnnotation,
}) => {
	const isDicom = format === "dicom";
	const shouldWarnBurnedIn =
		isAnonymized && hasBurnedInAnnotation !== false && hasBurnedInAnnotation !== "NO";
	const burnedInNote = isDicom
		? "Если имя, дата или подпись уже есть на самом снимке, убрать их автоматически нельзя — в файле DICOM отметим это, проверьте изображение перед сохранением."
		: "Если имя, дата или подпись уже есть на самом снимке, убрать их автоматически нельзя — проверьте изображение перед сохранением.";

	return (
		<div
			className={`p-3 rounded-xl border flex items-start justify-between gap-3 transition-colors ${
				isAnonymized
					? "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200"
					: "bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200"
			}`}
		>
			<div className="flex items-start gap-2 min-w-0">
				{isAnonymized ? (
					<ShieldCheck size={18} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
				) : (
					<AlertTriangle size={18} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
				)}
				<div className="flex flex-col gap-1 min-w-0 text-xs">
					<strong className="font-semibold">
						{isAnonymized ? "Обезличивание включено" : "Экспорт с персональными данными"}
					</strong>
					<span className="text-[11px] opacity-90">
						{isAnonymized
							? "Данные пациента, врача и клиники не попадут в теги файла и подписи."
							: "Передача файла третьим лицам требует согласия пациента."}
					</span>
					{shouldWarnBurnedIn ? (
						<span
							className="text-[11px] font-medium text-amber-800 dark:text-amber-200"
							data-testid="burned-in-annotation-warning"
							role="note"
						>
							{burnedInNote}
						</span>
					) : null}
				</div>
			</div>
			<DenteCheckbox
				checked={isAnonymized}
				onCheckedChange={onToggleAnonymized}
				data-testid="checkbox-152fz-anonymize"
				label={<span className="text-xs font-semibold">152-ФЗ</span>}
				containerClassName="shrink-0"
			/>
		</div>
	);
};
