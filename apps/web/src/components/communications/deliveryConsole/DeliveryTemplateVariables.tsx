import React from "react";
import { DenteButton } from "../../ui";
import type { TemplateVariable } from "./types";

export interface DeliveryTemplateVariablesProps {
	variableCatalog: TemplateVariable[];
	insertTemplateVariable: (key: string) => void;
}

export function DeliveryTemplateVariables({
	variableCatalog,
	insertTemplateVariable,
}: DeliveryTemplateVariablesProps) {
	if (variableCatalog.length === 0) return null;

	return (
		<div
			role="toolbar"
			className="ops-variable-catalog"
			data-testid="comm-template-variables"
			aria-label="Подстановки для шаблона"
		>
			<span className="ops-note ops-variable-catalog__title">
				Подстановки — нажмите, чтобы вставить в текст:
			</span>
			{variableCatalog.map((v) => (
				<DenteButton
					key={v.key}
					type="button"
					variant="secondary"
					size="sm"
					data-testid={`comm-template-var-${v.key}`}
					title={v.phi ? `${v.label} · пример: ${v.example} · медицинские данные` : `${v.label} · пример: ${v.example}`}
					onClick={() => insertTemplateVariable(v.key)}
					className={v.phi ? "border-[var(--warn-fg)]/70 bg-[var(--warn-bg)] text-[var(--warn-fg)]" : ""}
				>
					<span>{`{${v.key}}`}</span>
					<span className={`quick-chip__label ${v.phi ? "text-[var(--warn-fg)]" : "text-[var(--ink-muted)]"}`}>
						{v.label}
						{v.phi ? " · мед." : ""}
					</span>
				</DenteButton>
			))}
		</div>
	);
}
