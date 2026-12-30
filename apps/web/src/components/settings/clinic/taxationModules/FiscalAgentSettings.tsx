/**
 * apps/web/src/components/settings/clinic/taxationModules/FiscalAgentSettings.tsx
 *
 * OFD Operator, FFD Protocol, Offline FN Buffer & Fiscal Agent Settings.
 * Supports FFD 1.2 Tags 1057/1222 for Doctor Chair Rental & Dental Lab Settlements.
 */

import { HardDrive, ShieldCheck } from "lucide-react";
import type React from "react";
import type { Ffd12AgentSign } from "@dental/shared";
import { DenteCheckbox, DenteSelect } from "../../../ui";
import { FISCAL_AGENT_OPTIONS, OFD_PROVIDER_OPTIONS } from "./TaxationCardTypes";

interface FiscalAgentSettingsProps {
	ofdProvider: string;
	ffdVersion: "1.2" | "1.05";
	autoSendReceipt: boolean;
	allowAutonomousBuffer: boolean;
	agentSign?: Ffd12AgentSign | "none";
	onChangeOfdProvider: (provider: string) => void;
	onChangeFfdVersion: (version: "1.2" | "1.05") => void;
	onToggleAutoSendReceipt: (autoSend: boolean) => void;
	onToggleAutonomousBuffer: (buffer: boolean) => void;
	onChangeAgentSign?: (sign: Ffd12AgentSign | "none") => void;
}

export const FiscalAgentSettings: React.FC<FiscalAgentSettingsProps> = ({
	ofdProvider, ffdVersion, autoSendReceipt, allowAutonomousBuffer, agentSign = "none",
	onChangeOfdProvider, onChangeFfdVersion, onToggleAutoSendReceipt, onToggleAutonomousBuffer, onChangeAgentSign,
}) => {
	return (
		<div className="space-y-3 pt-3 border-t border-[var(--line)]" data-testid="fiscal-agent-settings-section">
			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end min-w-0">
				<DenteSelect
					label="Оператор фискальных данных (ОФД)"
					ariaLabel="Оператор фискальных данных"
					testId="select-ofd-provider"
					value={ofdProvider}
					onChange={onChangeOfdProvider}
					options={[
						{ value: "", label: "ОФД не настроен" },
						...OFD_PROVIDER_OPTIONS.map((opt) => ({
							value: opt.value,
							label: opt.label,
						})),
					]}
				/>

				<DenteSelect
					label="Формат фискальных документов"
					ariaLabel="Формат фискальных документов"
					testId="select-ffd-version"
					value={ffdVersion}
					onChange={(val) => onChangeFfdVersion(val === "1.05" ? "1.05" : "1.2")}
					options={[
						{ value: "1.2", label: "Маркировка товаров" },
						{ value: "1.05", label: "Базовый режим медуслуг" },
					]}
				/>

				<div className="flex flex-col justify-center space-y-1.5 py-0.5">
					<DenteCheckbox
						checked={autoSendReceipt}
						onCheckedChange={onToggleAutoSendReceipt}
						data-testid="checkbox-auto-send-receipt"
						label="Электронный чек пациенту (SMS / Email)"
					/>
					<DenteCheckbox
						checked={allowAutonomousBuffer}
						onCheckedChange={onToggleAutonomousBuffer}
						data-testid="checkbox-autonomous-buffer"
						label="Офлайн-очередь ФН при обрыве ОФД"
					/>
				</div>
			</div>

			{onChangeAgentSign && (
				<div className="pt-2 border-t border-[var(--line)]/50 max-w-md">
					<DenteSelect
						label="Признак агента (для комиссий и лабораторий)"
						ariaLabel="Признак агента"
						testId="select-agent-sign"
						value={agentSign}
						onChange={(val) => {
							const matched = FISCAL_AGENT_OPTIONS.find((opt) => opt.value === val);
							if (matched) onChangeAgentSign(matched.value);
						}}
						options={FISCAL_AGENT_OPTIONS.map((opt) => ({
							value: opt.value,
							label: opt.label,
						}))}
					/>
				</div>
			)}

			<div className="px-3 py-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
				<span className="inline-flex items-center gap-1.5">
					<ShieldCheck size={14} className="text-[var(--teal-text)] shrink-0" />
					<span>Оплата физлиц принимается без обязательного ИНН плательщика.</span>
				</span>
				<span className="inline-flex items-center gap-1 font-mono text-[var(--ink)]">
					<HardDrive size={12} className="text-[var(--teal-text)] shrink-0" />
					<span>Способы оплаты: Наличные · Карта · СБП · ДМС · Депозит</span>
				</span>
			</div>
		</div>
	);
};
