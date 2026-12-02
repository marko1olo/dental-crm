import { CheckCircle2, Info, Zap } from "lucide-react";
import React from "react";
import { DenteButton, DenteCard } from "../../ui/index.js";

export interface CabinetReadinessVerdictCardProps {
	readonly isFullyReady: boolean;
	readonly statusMessageRu: string;
	readonly missingItems: readonly string[];
	readonly onStartAppointmentPaperLogNorm: () => void;
	readonly onQuickFillAllReady: () => void;
}

export function CabinetReadinessVerdictCard({
	isFullyReady,
	statusMessageRu,
	missingItems,
	onStartAppointmentPaperLogNorm,
	onQuickFillAllReady,
}: CabinetReadinessVerdictCardProps) {
	return (
		<DenteCard
			padding="sm"
			className={`mb-3 ${
				isFullyReady
					? "bg-emerald-500/10 border-emerald-500/30"
					: "bg-amber-500/10 border-amber-500/30"
			}`}
		>
			<div
				className={`flex items-center gap-2 text-sm font-semibold ${
					isFullyReady ? "text-[var(--success)]" : "text-amber-700 dark:text-amber-300"
				}`}
			>
				{isFullyReady ? <CheckCircle2 size={18} /> : <Info size={18} />}
				<span>{statusMessageRu}</span>
			</div>

			{missingItems.length > 0 && (
				<div className="mt-2">
					<p className="m-0 mb-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
						Не заполнены пункты экспресс-проверки (при использовании бумажных журналов приём разрешён):
					</p>
					<ul className="m-0 mb-2 ml-5 p-0 text-xs text-[var(--ink-muted)] list-disc">
						{missingItems.map((item, idx) => (
							<li key={idx} className="mb-0.5">
								{item}
							</li>
						))}
					</ul>
					<div className="flex gap-2 flex-wrap mt-2">
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={onStartAppointmentPaperLogNorm}
							leftIcon={<CheckCircle2 className="w-4 h-4" />}
							className="flex-1"
							title="Начать приём в штатном режиме (бумажный журнал)"
						>
							Начать приём (норма)
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={onQuickFillAllReady}
							leftIcon={<Zap className="w-4 h-4" />}
							className="flex-1"
							title="Отметить все недостающие пункты чек-листа как готовые"
						>
							Заполнить чек-лист по норме
						</DenteButton>
					</div>
				</div>
			)}
		</DenteCard>
	);
}
