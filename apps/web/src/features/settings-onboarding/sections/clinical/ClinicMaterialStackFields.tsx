import React, { useState } from "react";
import { ChevronDown } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteTextarea,
} from "../../../../components/ui/index.js";
import {
	countFilledExtraMaterialFields,
	EXTRA_MATERIAL_FIELDS,
	IMPLANT_TIER_FIELDS,
	type ClinicMaterialStackDraft,
	type ClinicMaterialStackFieldKey,
} from "./clinicMaterialStackForm.js";

export interface ClinicMaterialStackFieldsProps {
	readonly draft: ClinicMaterialStackDraft;
	readonly onChangeField: (key: ClinicMaterialStackFieldKey, value: string) => void;
	readonly fieldErrors?: Readonly<Partial<Record<ClinicMaterialStackFieldKey, string>>> | undefined;
	readonly readOnly?: boolean | undefined;
	readonly testIdPrefix?: string | undefined;
	readonly defaultExtraExpanded?: boolean | undefined;
}

/**
 * Компактная двухзонная сетка выбора рабочих материалов клиники.
 * Переиспользуется в Настройках и необязательном блоке мастера запуска.
 */
export const ClinicMaterialStackFields: React.FC<ClinicMaterialStackFieldsProps> = ({
	draft,
	onChangeField,
	fieldErrors,
	readOnly = false,
	testIdPrefix = "material-stack",
	defaultExtraExpanded = false,
}) => {
	const filledExtraCount = countFilledExtraMaterialFields(draft);
	const [isExtraExpanded, setIsExtraExpanded] = useState<boolean>(
		defaultExtraExpanded || filledExtraCount > 0,
	);

	return (
		<div className="space-y-4 min-w-0">
			<div className="space-y-2 min-w-0">
				<div className="text-xs font-medium text-[var(--ink-2)] text-start">
					Имплантационные системы
				</div>
				<div className="grid grid-cols-1 md:grid-cols-3 gap-3 min-w-0">
					{IMPLANT_TIER_FIELDS.map((field) => (
						<DenteInput
							key={field.key}
							label={field.label}
							value={draft[field.key]}
							placeholder={field.placeholder}
							maxLength={field.maxLength + 1}
							readOnly={readOnly}
							disabled={readOnly}
							error={fieldErrors?.[field.key]}
							onChange={(e) => onChangeField(field.key, e.target.value)}
							data-testid={`${testIdPrefix}-${field.key}`}
						/>
					))}
				</div>
			</div>

			<div className="pt-2 border-t border-[var(--line-subtle)] space-y-3 min-w-0">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsExtraExpanded((prev) => !prev)}
						aria-expanded={isExtraExpanded}
						data-testid={`${testIdPrefix}-toggle-extra`}
						rightIcon={
							<ChevronDown
								className={`w-4 h-4 shrink-0 transition-transform ${
									isExtraExpanded ? "rotate-180" : ""
								}`}
								aria-hidden="true"
							/>
						}
					>
						Дополнительные материалы
					</DenteButton>
					{filledExtraCount > 0 ? (
						<DenteBadge tone="neutral">Заполнено: {filledExtraCount}</DenteBadge>
					) : null}
				</div>

				{isExtraExpanded ? (
					<div
						className="grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0"
						data-testid={`${testIdPrefix}-extra-grid`}
					>
						{EXTRA_MATERIAL_FIELDS.map((field) =>
							field.multiline ? (
								<div
									key={field.key}
									className={field.fullWidth ? "md:col-span-2 min-w-0" : "min-w-0"}
								>
									<DenteTextarea
										label={field.label}
										value={draft[field.key]}
										placeholder={field.placeholder}
										rows={2}
										maxLength={field.maxLength + 1}
										readOnly={readOnly}
										disabled={readOnly}
										error={fieldErrors?.[field.key]}
										onChange={(e) => onChangeField(field.key, e.target.value)}
										data-testid={`${testIdPrefix}-${field.key}`}
									/>
								</div>
							) : (
								<div
									key={field.key}
									className={field.fullWidth ? "md:col-span-2 min-w-0" : "min-w-0"}
								>
									<DenteInput
										label={field.label}
										value={draft[field.key]}
										placeholder={field.placeholder}
										maxLength={field.maxLength + 1}
										readOnly={readOnly}
										disabled={readOnly}
										error={fieldErrors?.[field.key]}
										onChange={(e) => onChangeField(field.key, e.target.value)}
										data-testid={`${testIdPrefix}-${field.key}`}
									/>
								</div>
							),
						)}
					</div>
				) : null}
			</div>
		</div>
	);
};
