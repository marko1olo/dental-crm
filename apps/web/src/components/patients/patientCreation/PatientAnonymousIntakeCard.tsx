import { EyeOff } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export interface PatientAnonymousIntakeCardProps {
	readonly isAnonymous: boolean;
	readonly onToggleAnonymous: () => void;
}

export function PatientAnonymousIntakeCard({
	isAnonymous,
	onToggleAnonymous,
}: PatientAnonymousIntakeCardProps) {
	return (
		<div
			style={{
				marginBottom: "12px",
				padding: "10px 12px",
				borderRadius: "8px",
				border: isAnonymous
					? "1px solid var(--warn-fg)"
					: "1px solid var(--glass-border)",
				backgroundColor: isAnonymous
					? "var(--warn-bg)"
					: "var(--glass-panel)",
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				gap: "12px",
			}}
		>
			<div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
				<EyeOff
					size={18}
					style={{
						flexShrink: 0,
						color: isAnonymous ? "var(--warn-fg)" : "var(--muted)",
					}}
				/>
				<div style={{ fontSize: "12px" }}>
					<div style={{ fontWeight: "bold", display: "flex", alignItems: "center", gap: "6px" }}>
						Анонимный приём
						{isAnonymous && (
							<span
								style={{
									fontSize: "10px",
									fontWeight: "bold",
									padding: "1px 6px",
									borderRadius: "4px",
									backgroundColor: "var(--paper)",
									color: "var(--warn-fg)",
									border: "1px solid var(--warn-fg)",
								}}
							>
								Активен
							</span>
						)}
					</div>
					<div style={{ fontSize: "11px", color: isAnonymous ? "var(--ink-2)" : "var(--muted)" }}>
						{isAnonymous
							? "Паспорт и СНИЛС не требуются. Оплата только коммерческая (ОМС запрещён законом)."
							: "Режим создания карты без паспорта с фиксацией со слов пациента"}
					</div>
				</div>
			</div>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				aria-pressed={isAnonymous}
				className={`shrink-0 ${isAnonymous ? "bg-[var(--paper)]! text-[var(--warn-fg)]! border-[var(--warn-fg)]/70! hover:bg-[var(--paper-soft)]! font-semibold" : ""}`}
				onClick={onToggleAnonymous}
			>
				{isAnonymous ? "Отключить" : "Включить"}
			</DenteButton>
		</div>
	);
}
