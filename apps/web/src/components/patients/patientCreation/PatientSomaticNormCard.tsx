import { Check, ShieldCheck } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export interface PatientSomaticNormCardProps {
	readonly isSomaticNorm: boolean;
	readonly onToggleSomaticNorm: () => void;
}

export function PatientSomaticNormCard({
	isSomaticNorm,
	onToggleSomaticNorm,
}: PatientSomaticNormCardProps) {
	return (
		<div className="mt-3 pt-3 border-t border-[var(--glass-border)]">
			<div
				className={`p-2.5 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-2 transition-all ${
					isSomaticNorm
						? "bg-[var(--ok-bg)] border-[var(--ok-fg)]/40 text-[var(--ink)]"
						: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)]"
				}`}
				data-testid="patient-creation-somatic-norm-banner"
			>
				<div className="flex items-center gap-2 min-w-0">
					<ShieldCheck
						size={16}
						aria-hidden="true"
						className={isSomaticNorm ? "text-[var(--ok-fg)] shrink-0" : "text-[var(--ink-muted)] shrink-0"}
					/>
					<div className="text-xs font-medium break-words min-w-0">
						<span className="font-bold">Соматический статус:</span>{" "}
						{isSomaticNorm
							? "Физиологическая норма (соматически здоров)"
							: "Анкета заполняется вручную"}
					</div>
				</div>
				<span className="inline-flex shrink-0 rounded-xl md:rounded-lg bg-[var(--paper)] self-start md:self-auto">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onToggleSomaticNorm}
						aria-pressed={isSomaticNorm}
						data-testid="btn-somatic-healthy-norm"
						className={`min-h-[44px] h-11 md:min-h-[36px] md:h-9 px-3 text-xs font-medium gap-1.5 rounded-xl md:rounded-lg shrink-0 ${
							isSomaticNorm
								? "bg-[var(--ok-bg)]! hover:bg-[var(--ok-bg)]! border-[var(--ok-fg)]/70! text-[var(--ok-fg)]! shadow-xs"
								: "shadow-2xs"
						}`}
						title="Соматически здоров / Аллергий нет"
						leftIcon={<Check size={14} aria-hidden="true" className="shrink-0" />}
					>
						<span>Соматически здоров / Аллергий нет</span>
					</DenteButton>
				</span>
			</div>
		</div>
	);
}
