import type { PsoCleaningLog } from "@dental/shared";
import { Award, CheckCircle2, XCircle } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton } from "../ui/index.js";
import { STATUTORY_PSO_REAGENTS } from "./sanpinAzopyramEngine.js";

export interface PsoMobileCardItemProps {
	readonly log: PsoCleaningLog;
	readonly isStamped: boolean;
	readonly nurseName: string;
	readonly onStampVerification: (logId: string) => void;
}

export function PsoMobileCardItem({ log, isStamped, nurseName, onStampVerification }: PsoMobileCardItemProps) {
	const isApproved = log.isBatchApproved ?? true;
	const reagentLot = STATUTORY_PSO_REAGENTS.azopyram.standardLotNumber;
	const rawDate = log.timestamp || log.createdAt;
	const safeDate = rawDate && !isNaN(new Date(rawDate).getTime()) ? new Date(rawDate) : new Date();

	return (
		<div className="sanpin-mobile-card touch-manipulation" data-testid={`pso-sample-card-${log.id}`}>
			<div className="sanpin-mobile-card-header">
				<div className="flex items-baseline gap-2">
					<span className="text-sm font-semibold text-[var(--ink)] tracking-tight">
						{safeDate.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" })}
					</span>
					<span className="text-xs text-[var(--ink-muted)] font-medium">
						{safeDate.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
					</span>
				</div>

				<DenteBadge
					tone={isApproved ? "success" : "danger"}
					icon={isApproved ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
				>
					{isApproved ? "Норма (отрицательно)" : "Брак очистки"}
				</DenteBadge>
			</div>

			<div className="sanpin-mobile-card-body">
				<div className="text-xs font-semibold text-[var(--ink)] leading-snug">
					{log.instrumentName || "Стоматологический инструментарий"}
				</div>

				<div className="text-xs text-[var(--ink-muted)] flex items-center gap-2">
					<span>Объём партии: <strong className="text-[var(--ink)]">{log.batchItemCount} шт.</strong></span>
					<span>·</span>
					<span>Контроль (1%): <strong className="text-[var(--primary)]">{log.testedSampleCount} шт.</strong></span>
				</div>

				<div className="flex flex-wrap items-center gap-1.5 pt-1">
					<DenteBadge
						tone={log.isAzopyramNegative ? "success" : "danger"}
						icon={log.isAzopyramNegative ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
					>
						Азопирам (кровь): {log.isAzopyramNegative ? "отрицательно" : "положительно"}
					</DenteBadge>
					<DenteBadge
						tone={log.isPhenolphthaleinNegative ? "success" : "danger"}
						icon={log.isPhenolphthaleinNegative ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
					>
						Щёлочь: {log.isPhenolphthaleinNegative ? "отрицательно" : "положительно"}
					</DenteBadge>
				</div>

				<div className="text-[11px] text-[var(--ink-muted)] pt-1 border-t border-[var(--line)] flex flex-wrap justify-between gap-1">
					<span>Моющее: <span className="font-semibold text-[var(--ink)]">{log.detergentBrand || "Биолот 0.5% и Аламинол 1%"}</span></span>
					<span>Реактив: <span className="font-mono font-medium">{reagentLot}</span></span>
				</div>

				<div className="flex items-center justify-between pt-2">
					<div className="text-xs text-[var(--ink-muted)]">
						<span>Оператор: </span>
						<span className="font-semibold text-[var(--ink)]">{log.operatorName || nurseName}</span>
					</div>

					{isStamped ? (
						<DenteBadge tone="success" icon={<CheckCircle2 className="w-3 h-3" />}>
							ЭЦП
						</DenteBadge>
					) : (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onStampVerification(log.id)}
							leftIcon={<Award className="w-3.5 h-3.5 text-[var(--primary)]" />}
							title="Заверить пробу электронной подписью ответственного"
						>
							Заверить (ЭЦП)
						</DenteButton>
					)}
				</div>
			</div>
		</div>
	);
}
