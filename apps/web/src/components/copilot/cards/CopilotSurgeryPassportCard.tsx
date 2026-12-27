/**
 * @file CopilotSurgeryPassportCard.tsx
 * @description Generative UI Action Card for Chairside Surgery & Implant Passports.
 * Mandate 8b: <= 160 lines, exactly 1 Primary CTA, osteointegration timers (Mandate 8n).
 */

import React, { useState } from "react";
import { ArrowRight, CheckCircle2, Clock, FileSignature, Gauge, Layers, ShieldCheck } from "lucide-react";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton } from "../../ui/index.js";

export interface CopilotSurgeryPassportData {
	toothNumber: number | string;
	procedureName: string;
	implantSystem?: string;
	implantSize?: string;
	torqueNcm?: number;
	isqIndex?: number;
	membrane?: string;
	boneGraft?: string;
	lotNumber?: string;
	osteointegrationMonths?: number;
	isApplied?: boolean;
	amountKopecks?: bigint;
	materialsCostKopecks?: bigint;
}

export interface CopilotSurgeryPassportCardProps {
	data: CopilotSurgeryPassportData;
	onApplySurgeryProtocol?: (passport: CopilotSurgeryPassportData) => void;
}

export const CopilotSurgeryPassportCard: React.FC<CopilotSurgeryPassportCardProps> = ({
	data,
	onApplySurgeryProtocol,
}) => {
	const [applied, setApplied] = useState(Boolean(data.isApplied));
	const rawTooth = data.toothNumber == null ? "" : String(data.toothNumber).trim();
	const primaryTooth = (rawTooth.split(/[,;\s]+/)[0] ?? "").trim();
	const parsedTooth = primaryTooth !== "" ? Number(primaryTooth) : Number.NaN;
	const hasValidTooth = Number.isInteger(parsedTooth) && parsedTooth >= 11 && parsedTooth <= 85;
	const toothNum = hasValidTooth ? parsedTooth : Number.NaN;
	const isMandible = hasValidTooth && ((toothNum >= 31 && toothNum <= 48) || (toothNum >= 71 && toothNum <= 85));
	const isMaxilla = hasValidTooth && ((toothNum >= 11 && toothNum <= 28) || (toothNum >= 51 && toothNum <= 65));
	const jawLabel = isMandible ? "Н/Ч" : isMaxilla ? "В/Ч" : "";
	const osteoMonths =
		typeof data.osteointegrationMonths === "number" && Number.isFinite(data.osteointegrationMonths) && data.osteointegrationMonths > 0
			? data.osteointegrationMonths
			: null;
	const effectiveLot = data.lotNumber?.trim() || "";
	const hasToothText = rawTooth.length > 0 && rawTooth !== "0";

	const handleApply = () => {
		setApplied(true);
		const fullPassport: CopilotSurgeryPassportData = {
			...data,
			...(effectiveLot ? { lotNumber: effectiveLot } : {}),
			isApplied: true,
		};

		if (onApplySurgeryProtocol) {
			onApplySurgeryProtocol(fullPassport);
		} else if (typeof window !== "undefined") {
			useModalOrchestratorStore.getState().openStudio({
				kind: "surgery",
				scenario: data.procedureName.toLowerCase().includes("синус") ? "sinus_gbr" : "implant",
			});
		}
	};

	const implantLabelParts = [data.implantSystem?.trim(), data.implantSize?.trim()].filter(Boolean);
	const stabilityParts = [
		typeof data.torqueNcm === "number" && Number.isFinite(data.torqueNcm) ? `${data.torqueNcm} Н·см` : "",
		typeof data.isqIndex === "number" && Number.isFinite(data.isqIndex) ? `ISQ ${data.isqIndex}` : "",
	].filter(Boolean);

	return (
		<div
			className={`p-3.5 rounded-xl border transition-all text-xs shadow-xs ${
				applied
					? "border-[var(--teal,#0d9488)]/40 bg-[var(--teal-soft,rgba(13,148,136,0.08))]"
					: "border-[var(--teal,#0d9488)]/30 bg-[var(--paper)]"
			}`}
			data-testid="copilot-surgery-passport-card"
		>
			<div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
				<div className="flex items-center gap-2">
					<div className="w-6 h-6 rounded-lg bg-[var(--teal-soft,rgba(13,148,136,0.12))] border border-[var(--teal,#0d9488)]/25 flex items-center justify-center text-[var(--teal,#0d9488)] shrink-0">
						<FileSignature size={13} />
					</div>
					<div>
						<div className="font-bold text-[var(--ink)] leading-tight flex items-center gap-1.5">
							<span>{hasToothText ? `Хирургия: Зуб ${rawTooth}` : "Хирургия: Зуб не указан"}</span>
							{jawLabel && (
								<span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)]">
									{jawLabel}
								</span>
							)}
						</div>
						<div className="text-[10px] text-[var(--muted)]">{data.procedureName}</div>
					</div>
				</div>
				<span
					className={`px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 ${
						applied
							? "bg-[var(--teal-soft,rgba(13,148,136,0.12))] text-[var(--teal,#0d9488)] border border-[var(--teal,#0d9488)]/25"
							: "bg-[var(--teal-soft,rgba(13,148,136,0.1))] text-[var(--teal,#0d9488)]"
					}`}
				>
					{applied ? <CheckCircle2 size={11} /> : <Clock size={11} />}
					<span>{applied ? "В протоколе" : osteoMonths !== null ? `Таймер: ${osteoMonths} мес` : "Срок не указан"}</span>
				</span>
			</div>

			<div className="py-2 grid grid-cols-2 gap-2 border-b border-[var(--line)] text-[11px]">
				<div>
					<span className="text-[10px] text-[var(--muted)] block">Имплант</span>
					<span className="font-semibold text-[var(--ink)]">
						{implantLabelParts.length > 0 ? implantLabelParts.join(" ") : "Не указана"}
					</span>
				</div>
				<div>
					<span className="text-[10px] text-[var(--muted)] block">Торк / Стабильность</span>
					<span className="font-semibold text-[var(--ink)] flex items-center gap-1">
						<Gauge size={11} className="text-[var(--teal,#0d9488)]" />
						<span>{stabilityParts.length > 0 ? stabilityParts.join(" · ") : "Не указано"}</span>
					</span>
				</div>
				{data.boneGraft && (
					<div className="col-span-2 flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
						<Layers size={11} className="text-[var(--teal,#0d9488)]" />
						<span>Костная пластика: {data.boneGraft} (Партия: {effectiveLot || "Не указана"})</span>
					</div>
				)}
			</div>

			<div className="pt-2.5 flex items-center justify-between gap-2">
				<div className="text-[10px] text-[var(--muted)] flex items-center gap-1">
					<ShieldCheck size={11} className="text-[var(--primary)]" />
					<span>Списание материалов со склада</span>
				</div>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={handleApply}
					data-testid="copilot-apply-surgery-primary-btn"
					rightIcon={<ArrowRight size={13} />}
				>
					{applied ? "Открыть протокол" : "Внести в протокол"}
				</DenteButton>
			</div>
		</div>
	);
};
