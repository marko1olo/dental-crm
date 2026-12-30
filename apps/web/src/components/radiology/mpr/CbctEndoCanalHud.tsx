/**
 * DENTE CRM — CBCT Endo Canal Result HUD Chip
 * Standards: Directive 3 / Mandate 8e / Mandate 8k (<= 150 lines).
 */

import React, { useCallback, useMemo, useState } from "react";
import { Check, Copy, Spline, Trash2 } from "lucide-react";
import {
	type EndoCanalMeasurement,
	formatEndoCanalHudText,
	formatEndoCanalProtocolEntry,
} from "../cbctCaliperNerveMath";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue.js";

export interface CbctEndoCanalHudProps {
	readonly canal: EndoCanalMeasurement;
	readonly onCopyToProtocol?: ((text: string) => void) | undefined;
	readonly onClear?: (() => void) | undefined;
	readonly className?: string | undefined;
}

/**
 * Спокойный неблокирующий HUD эндодонтического калипера:
 * - Плашка с результатом: «Канал: 21.2 мм, изгиб 18°»
 * - Кнопка «В дневник» (1 кликом копирует замер в протокол эндодонтии)
 * - Строго иконки Lucide, ноль эмодзи
 */
export const CbctEndoCanalHud: React.FC<CbctEndoCanalHudProps> = ({
	canal,
	onCopyToProtocol,
	onClear,
	className = "",
}) => {
	const [copied, setCopied] = useState(false);

	const hudText = useMemo(
		() => formatEndoCanalHudText(canal.lengthMm, canal.schneiderAngleDeg),
		[canal.lengthMm, canal.schneiderAngleDeg],
	);

	const protocolText = useMemo(
		() => formatEndoCanalProtocolEntry(canal),
		[canal],
	);

	const handleCopyToProtocol = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			onCopyToProtocol?.(protocolText);
			void copyToClinicClipboard(protocolText).then((ok) => {
				if (ok) {
					setCopied(true);
					showToast("Замер канала скопирован в буфер обмена", "success");
					setTimeout(() => setCopied(false), 2200);
				} else {
					setCopied(false);
					clientLogger.warn("[CbctEndoCanalHud] Clipboard write failed");
					showToast("Не удалось скопировать замер в буфер обмена", "warning");
				}
			});
		},
		[protocolText, onCopyToProtocol],
	);

	const gradeBadgeClass =
		canal.curvatureGrade === "severe"
			? "bg-[var(--danger-soft,rgba(239,68,68,0.12))] text-[var(--danger)] border-[var(--danger)]/40"
			: canal.curvatureGrade === "moderate"
				? "bg-[var(--warning-soft)] text-[var(--warning)] border-[var(--warning)]/40"
				: "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.45)]";

	return (
		<div
			role="status"
			aria-label="Результат замера канала"
			data-testid="cbct-endo-canal-hud"
			className={`inline-flex items-center gap-2 pointer-events-auto select-none bg-[var(--paper-strong)]/95 border border-[var(--line)] shadow-lg backdrop-blur-md px-2.5 py-1 rounded-lg text-xs text-[var(--ink)] ${className}`}
		>
			<div className="flex items-center gap-1.5 font-mono">
				<Spline className="w-3.5 h-3.5 text-[var(--palette-teal-200)] shrink-0" />
				<span className="font-semibold text-[var(--ink)] whitespace-nowrap text-[12px]" data-testid="cbct-endo-hud-text">
					{hudText}
				</span>
			</div>

			<span
				className={`text-[10px] font-sans px-1.5 py-0.2 rounded border font-medium whitespace-nowrap ${gradeBadgeClass}`}
				data-testid="cbct-endo-grade-badge"
			>
				{canal.curvatureGradeRu}
			</span>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handleCopyToProtocol}
				className={`h-6 min-h-[24px] max-h-[24px] px-2 rounded-md text-[11px] font-medium gap-1 shadow-xs ${
					copied
						? "bg-[var(--success-soft)] text-[var(--success)] border-[var(--success)]/40"
						: "bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--palette-teal-200)] border-[var(--line)]"
				}`}
				title="Скопировать замер в протокол эндодонтии"
				aria-label="В дневник"
				data-testid="cbct-endo-copy-protocol-btn"
			>
				{copied ? (
					<>
						<Check className="w-3 h-3 shrink-0" />
						<span>Скопировано</span>
					</>
				) : (
					<>
						<Copy className="w-3 h-3 shrink-0" />
						<span>В дневник</span>
					</>
				)}
			</DenteButton>

			{onClear && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						onClear();
					}}
					className="h-6 min-h-[24px] max-h-[24px] w-6 min-w-[24px] max-w-[24px] px-0 rounded hover:bg-[var(--danger-soft,rgba(239,68,68,0.12))] text-[var(--ink-muted)] hover:text-[var(--danger)]"
					title="Очистить замер канала"
					aria-label="Очистить замер"
					data-testid="cbct-endo-clear-btn"
				>
					<Trash2 className="w-3 h-3" />
				</DenteButton>
			)}
		</div>
	);
};
