import React from "react";
import { DenteCheckbox } from "../../../ui";

interface Props {
	isEmulatorMode: boolean;
	onEmulatorModeChange: (val: boolean) => void;
}

export const KktHeaderAndMode: React.FC<Props> = ({ isEmulatorMode, onEmulatorModeChange }) => {
	return (
		<div
			style={{
				display: "flex",
				flexWrap: "wrap",
				alignItems: "center",
				justifyContent: "space-between",
				gap: "12px",
				padding: "12px 14px",
				background: "var(--paper-soft)",
				border: "1px solid var(--line)",
				borderRadius: "8px",
			}}
		>
			<div>
				<div style={{ fontWeight: 600, fontSize: "13px", color: "var(--ink)" }}>
					Фискальные регистраторы и онлайн-кассы
				</div>
				<div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "2px" }}>
					Прямой LAN / COM-порт протокол АТОЛ и ШТРИХ-М без посредников и задержек облака.
				</div>
			</div>

			<div
				className={`inline-flex items-center px-2.5 py-1.5 rounded-md border ${
					isEmulatorMode
						? "bg-[var(--success-soft)] border-[var(--success-line)] text-[var(--success-ink)]"
						: "bg-[var(--paper)] border-[var(--line)] text-[var(--ink)]"
				}`}
				title="В режиме эмулятора чеки рассчитываются с генерацией QR-кода без расхода фискального накопителя"
			>
				<DenteCheckbox
					checked={isEmulatorMode}
					onCheckedChange={onEmulatorModeChange}
					label="Режим эмулятора кассы (без расхода ФН)"
				/>
			</div>
		</div>
	);
};
