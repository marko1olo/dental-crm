/**
 * apps/web/src/components/settings/clinic/taxationModules/KktConnectionCard.tsx
 *
 * KKT Fiscal Register Hardware Binding Component.
 */

import { Printer } from "lucide-react";
import type React from "react";
import { DenteCheckbox, DenteInput, DenteSelect } from "../../../ui";
import { BRANCH_OPTIONS, KKM_MODEL_OPTIONS } from "./TaxationCardTypes";

interface KktConnectionCardProps {
	kkmActive: boolean;
	kkmModel: string;
	kkmSerialNumber: string;
	branchId: string;
	cashBoxName: string;
	onToggleKkmActive: (active: boolean) => void;
	onChangeKkmModel: (model: string) => void;
	onChangeSerialNumber: (serial: string) => void;
	onChangeBranch: (branchId: string) => void;
	onChangeCashBoxName: (name: string) => void;
}

export const KktConnectionCard: React.FC<KktConnectionCardProps> = ({
	kkmActive,
	kkmModel,
	kkmSerialNumber,
	branchId,
	cashBoxName,
	onToggleKkmActive,
	onChangeKkmModel,
	onChangeSerialNumber,
	onChangeBranch,
	onChangeCashBoxName,
}) => {
	return (
		<div className="space-y-2.5 pt-3 border-t border-[var(--line)]" data-testid="kkt-connection-card-section">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Printer size={14} className="text-[var(--teal)] shrink-0" />
					<span>Фискальный регистратор ККТ и привязка к кассе:</span>
				</span>
				<DenteCheckbox
					checked={kkmActive}
					onCheckedChange={onToggleKkmActive}
					data-testid="checkbox-kkm-active"
					label="Кассовый аппарат активен"
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
				<DenteSelect
					label="Модель кассового аппарата (ККТ)"
					ariaLabel="Модель ККТ"
					testId="select-kkm-model"
					value={kkmModel}
					onChange={onChangeKkmModel}
					options={KKM_MODEL_OPTIONS.map((opt) => ({
						value: opt.value,
						label: opt.label,
					}))}
				/>

				<DenteInput
					type="text"
					label="Заводской номер ККТ / ФН"
					aria-label="Заводской номер ККТ"
					data-testid="input-kkm-serial"
					value={kkmSerialNumber}
					onChange={(e) => onChangeSerialNumber(e.target.value)}
					placeholder="Номер с корпуса кассы"
					className="font-mono"
				/>

				<DenteSelect
					label="Подразделение / Кассовый узел"
					ariaLabel="Подразделение кассы"
					testId="select-kkm-branch"
					value={branchId}
					onChange={onChangeBranch}
					options={BRANCH_OPTIONS.map((opt) => ({
						value: opt.value,
						label: opt.label,
					}))}
				/>

				<DenteInput
					type="text"
					label="Наименование кассы в учёте"
					aria-label="Наименование кассы"
					data-testid="input-cashbox-name"
					value={cashBoxName}
					onChange={(e) => onChangeCashBoxName(e.target.value)}
					placeholder="Основная касса"
				/>
			</div>
		</div>
	);
};
