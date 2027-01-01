/**
 * apps/web/src/components/settings/clinic/taxationModules/KktConnectionCard.tsx
 *
 * KKT Fiscal Register Hardware Binding Component.
 */

import { Printer } from "lucide-react";
import type React from "react";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { DenteCheckbox, DenteInput, DenteSelect } from "../../../ui";
import { BRANCH_OPTIONS, DEMO_KKM_MODEL_OPTION, KKM_MODEL_OPTIONS } from "./TaxationCardTypes";

export interface KktBranchOption {
	readonly value: string;
	readonly label: string;
}

interface KktConnectionCardProps {
	kkmActive: boolean;
	kkmModel: string;
	kkmSerialNumber: string;
	branchId: string;
	cashBoxName: string;
	branches?: readonly KktBranchOption[] | undefined;
	isSoloDoctor?: boolean | undefined;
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
	branches,
	isSoloDoctor = false,
	onToggleKkmActive,
	onChangeKkmModel,
	onChangeSerialNumber,
	onChangeBranch,
	onChangeCashBoxName,
}) => {
	const modelOptions = isDemoShowcaseMode()
		? [...KKM_MODEL_OPTIONS, DEMO_KKM_MODEL_OPTION]
		: [...KKM_MODEL_OPTIONS];
	const baseBranchOptions: KktBranchOption[] =
		branches && branches.length > 0 ? [...branches] : [...BRANCH_OPTIONS];
	const hasCurrentBranch =
		branchId.trim().length === 0 ||
		baseBranchOptions.some((opt) => opt.value === branchId);
	const resolvedBranchOptions = hasCurrentBranch
		? baseBranchOptions
		: [...baseBranchOptions, { value: branchId, label: branchId }];

	return (
		<div className="space-y-2.5 pt-3 border-t border-[var(--line)]" data-testid="kkt-connection-card-section">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Printer size={14} className="text-[var(--teal-text)] shrink-0" />
					<span>Кассовый аппарат и привязка к кассе</span>
				</span>
				<DenteCheckbox
					checked={kkmActive}
					onCheckedChange={onToggleKkmActive}
					data-testid="checkbox-kkm-active"
					label="Кассовый аппарат активен"
				/>
			</div>

			<div
				className={`grid grid-cols-1 sm:grid-cols-2 ${isSoloDoctor ? "lg:grid-cols-3" : "lg:grid-cols-4"} gap-3`}
			>
				<DenteSelect
					label="Модель кассы"
					ariaLabel="Модель кассы"
					testId="select-kkm-model"
					value={kkmModel}
					onChange={onChangeKkmModel}
					options={modelOptions.map((opt) => ({
						value: opt.value,
						label: opt.label,
					}))}
				/>

				<DenteInput
					type="text"
					label="Серийный номер кассы"
					aria-label="Серийный номер кассы"
					data-testid="input-kkm-serial"
					value={kkmSerialNumber}
					onChange={(e) => onChangeSerialNumber(e.target.value)}
					placeholder="Серийный номер"
					className="font-mono"
				/>

				{!isSoloDoctor && (
					<DenteSelect
						label="Филиал"
						ariaLabel="Филиал кассы"
						testId="select-kkm-branch"
						value={branchId}
						onChange={onChangeBranch}
						options={resolvedBranchOptions.map((opt) => ({
							value: opt.value,
							label: opt.label,
						}))}
					/>
				)}

				<DenteInput
					type="text"
					label="Название кассы"
					aria-label="Название кассы"
					data-testid="input-cashbox-name"
					value={cashBoxName}
					onChange={(e) => onChangeCashBoxName(e.target.value)}
					placeholder="Основная касса"
				/>
			</div>
		</div>
	);
};
