/**
 * ExportContextCard.tsx — Карточка контекста исследования и пациента (Мандат 8b <= 120 строк).
 */

import React from "react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import type { ImagingStudy } from "../types";
import type { RulerMeasurement, AngleMeasurement, PeriapicalLesion } from "../../radiology/radiologyMeasurementMath.js";
import { isVerifiedDigitalSignature } from "../../radiology/radiologyLegalWatermark.js";

interface ExportContextCardProps {
	effectiveStudy: Partial<ImagingStudy>;
	toothCode?: string | null | undefined;
	patientName: string;
	cardNum: string;
	doctorName: string;
	digitalSignatureHash?: string | undefined;
	clinicTimezone?: string | null | undefined;
	rulers?: RulerMeasurement[] | undefined;
	angles?: AngleMeasurement[] | undefined;
	lesions?: PeriapicalLesion[] | undefined;
}

export const ExportContextCard: React.FC<ExportContextCardProps> = ({
	effectiveStudy,
	toothCode,
	patientName,
	cardNum,
	doctorName,
	digitalSignatureHash,
	clinicTimezone,
	rulers,
	angles,
	lesions,
}) => {
	const storeTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedTz = resolveClinicTimeZone(clinicTimezone ?? storeTimezone);
	const capturedDate = effectiveStudy.capturedAt ? new Date(effectiveStudy.capturedAt) : new Date();
	const capturedDateLabel = Number.isNaN(capturedDate.getTime())
		? "—"
		: formatInClinicTz(capturedDate, resolvedTz, "DD.MM.YYYY");
	const hasVerifiedSignature = isVerifiedDigitalSignature({
		doctorFullName: doctorName,
		digitalSignatureHash,
	});
	return (
		<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-1.5 text-xs">
			<div className="flex items-center justify-between">
				<span className="text-[var(--ink-muted)]">Исследование:</span>
				<strong className="font-semibold truncate max-w-[240px]">{effectiveStudy.title}</strong>
			</div>
			{toothCode && (
				<div className="flex items-center justify-between">
					<span className="text-[var(--ink-muted)]">Зуб:</span>
					<strong className="font-semibold text-[var(--primary-text)]">№ {toothCode}</strong>
				</div>
			)}
			<div className="flex items-center justify-between">
				<span className="text-[var(--ink-muted)]">Пациент:</span>
				<strong className="font-semibold">{patientName}</strong>
			</div>
			<div className="flex items-center justify-between">
				<span className="text-[var(--ink-muted)]">Амб. карта:</span>
				<span className="font-mono text-[11px]">{cardNum}</span>
			</div>
			{doctorName.trim() ? (
				<div className="flex items-center justify-between">
					<span className="text-[var(--ink-muted)]">Врач:</span>
					<span>{doctorName.trim()}</span>
				</div>
			) : null}
			{rulers && (rulers.length > 0 || (angles && angles.length > 0) || (lesions && lesions.length > 0)) && (
				<div className="flex items-center justify-between border-t border-[var(--line)] pt-1 mt-0.5">
					<span className="text-[var(--ink-muted)]">Замеры на снимке:</span>
					<span className="font-medium text-[var(--success-ink,#34d399)]">
						{rulers.length} линеек, {angles?.length ?? 0} углов, {lesions?.length ?? 0} очагов
					</span>
				</div>
			)}
			<div className="flex items-center justify-between">
				<span className="text-[var(--ink-muted)]">Дата съёмки:</span>
				<span>{capturedDateLabel}</span>
			</div>
			<div className="flex items-center justify-between border-t border-[var(--line)] pt-1 mt-0.5">
				<span className="text-[var(--ink-muted)]">Подлинность:</span>
				<span className={hasVerifiedSignature ? "font-medium text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}>
					{hasVerifiedSignature
						? "Подписано электронной подписью"
						: "Контрольная сумма SHA-256 при экспорте"}
				</span>
			</div>
		</div>
	);
};
