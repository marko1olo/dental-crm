import { Building2, FileCheck, ShieldCheck, X } from "lucide-react";
import React, { useState, useEffect } from "react";
import { DenteButton, DenteInput } from "../../ui";
import { formatDmsPolicy } from "../../../utils/inputSanitation";
import { showToast } from "../../GlobalToast";

export interface InsurancePolicySectionProps {
	readonly initialPolicy?: string | undefined;
	readonly onUpdatePolicy?: ((policy: string) => void) | undefined;
}

export const InsurancePolicySection: React.FC<InsurancePolicySectionProps> = React.memo(({
	initialPolicy,
	onUpdatePolicy,
}) => {
	const [isEditing, setIsEditing] = useState(false);
	const [policy, setPolicy] = useState(initialPolicy || "");

	useEffect(() => {
		setPolicy(initialPolicy || "");
	}, [initialPolicy]);

	const handleSave = () => {
		setIsEditing(false);
		const cleanPolicy = policy.trim();
		setPolicy(cleanPolicy);
		if (onUpdatePolicy) {
			onUpdatePolicy(cleanPolicy);
			showToast("Полис ДМС / ОМС обновлен", "success");
		}
	};

	return (
		<div className="flex flex-col gap-2 py-2.5 last:pb-0 min-w-0">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="flex items-center gap-1.5 font-semibold text-xs text-[var(--ink)] whitespace-nowrap">
					<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
					<span>Страховой полис</span>
				</span>
				{policy ? (
					<span className="text-xs font-medium text-[var(--primary-text,var(--accent-text))] bg-[var(--teal-surface)] px-2 py-0.5 rounded flex items-center gap-1 whitespace-nowrap">
						<FileCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
						<span>Прикреплён</span>
					</span>
				) : (
					<span className="text-xs text-[var(--muted)] whitespace-nowrap">Не указан</span>
				)}
			</div>

			{isEditing ? (
				<div className="flex items-center gap-1.5 mt-1 min-w-0">
					<DenteInput
						type="text"
						value={policy}
						onChange={(e) => setPolicy(formatDmsPolicy(e.target.value))}
						placeholder="Номер полиса ДМС / ОМС"
						containerClassName="flex-1 min-w-0"
						className="text-sm sm:text-xs"
						autoFocus
					/>
					<DenteButton type="button" variant="secondary" size="sm" onClick={handleSave}>
						Сохранить
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsEditing(false)}
						aria-label="Отменить редактирование полиса"
						leftIcon={<X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					/>
				</div>
			) : (
				<div className="flex flex-wrap items-center justify-between gap-2 mt-0.5">
					<span className={policy ? "font-mono tabular-nums text-xs text-[var(--ink)] min-w-0 break-all" : "text-xs text-[var(--ink-muted)] min-w-0"}>
						{policy || "Нет полиса ДМС / ОМС"}
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsEditing(true)}
					>
						{policy ? "Изменить" : "Добавить"}
					</DenteButton>
				</div>
			)}
			<p className="text-xs text-[var(--muted)] m-0 mt-auto flex items-start gap-1.5 leading-relaxed">
				<Building2 size={12} className="shrink-0 mt-0.5" />
				<span>Согласование услуг по гарантийным письмам страховых компаний</span>
			</p>
		</div>
	);
});

InsurancePolicySection.displayName = "InsurancePolicySection";
