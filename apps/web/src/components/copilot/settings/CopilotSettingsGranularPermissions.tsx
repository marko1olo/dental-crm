/**
 * @file CopilotSettingsGranularPermissions.tsx
 * @description Fine-grained agent tool auto-approve permissions in the style of Cline, Roo-Code and Cursor SOTA.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e (Doctor Autonomy).
 */

import React from "react";
import type { GranularAgentPermissions } from "../../../store/copilotStore";
import { DenteCheckbox } from "../../ui/index.js";

export interface CopilotSettingsGranularPermissionsProps {
	granularPermissions?: GranularAgentPermissions | undefined;
	setGranularPermissions: (perms: GranularAgentPermissions) => void;
}

const DEFAULT_GRANULAR_PERMISSIONS: GranularAgentPermissions = {
	autoApproveFileReads: true,
	autoApproveFileWrites: false,
	autoApproveClinicalMutations: true,
	autoApproveFinancialDrafts: true,
	autoApproveExternalSoftware: false,
};

export function CopilotSettingsGranularPermissions({
	granularPermissions,
	setGranularPermissions,
}: CopilotSettingsGranularPermissionsProps) {
	const perms = granularPermissions ?? DEFAULT_GRANULAR_PERMISSIONS;
	return (
		<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2">
			<div className="font-bold text-[var(--ink)] flex items-center justify-between gap-2">
				<span>Разрешённые действия без подтверждения</span>
				<span className="text-xs text-[var(--primary-text)] font-semibold shrink-0">Быстрое применение</span>
			</div>
			<p className="text-xs text-[var(--muted)] m-0 leading-relaxed">
				Выберите, какие действия ассистент выполняет без всплывающих подтверждений:
			</p>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
				<DenteCheckbox
					checked={perms.autoApproveFileReads}
					onCheckedChange={(checked) => setGranularPermissions({ ...perms, autoApproveFileReads: checked })}
					label="Чтение снимков и файлов на ПК"
				/>
				<DenteCheckbox
					checked={perms.autoApproveClinicalMutations}
					onCheckedChange={(checked) => setGranularPermissions({ ...perms, autoApproveClinicalMutations: checked })}
					label="Разметка формулы и дневника приёма"
				/>
				<DenteCheckbox
					checked={perms.autoApproveFinancialDrafts}
					onCheckedChange={(checked) => setGranularPermissions({ ...perms, autoApproveFinancialDrafts: checked })}
					label="Формирование черновиков сметы"
				/>
				<DenteCheckbox
					checked={perms.autoApproveFileWrites}
					onCheckedChange={(checked) => setGranularPermissions({ ...perms, autoApproveFileWrites: checked })}
					label="Запись и экспорт файлов на диск"
				/>
				<DenteCheckbox
					containerClassName="sm:col-span-2"
					checked={perms.autoApproveExternalSoftware}
					onCheckedChange={(checked) => setGranularPermissions({ ...perms, autoApproveExternalSoftware: checked })}
					label="Запуск внешнего стоматологического ПО (Romexis, Ez3D Plus)"
				/>
			</div>
		</section>
	);
}
