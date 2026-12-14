import React from "react";
import { POPULAR_RVG_SENSORS } from "../../radiology/directRvgFileValidation";

export const DiagnosticImagingSensorsList: React.FC = () => {
	return (
		<details className="rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] p-3 text-xs text-[var(--ink)]">
			<summary className="cursor-pointer font-semibold select-none list-none flex items-center justify-between gap-2">
				<span className="min-w-0">Поддерживаемые датчики визиографов ({POPULAR_RVG_SENSORS.length})</span>
				<span className="text-[var(--ink-muted)] font-normal whitespace-nowrap shrink-0">Показать список</span>
			</summary>
			<div className="flex flex-wrap gap-1.5 mt-3 pt-2.5 border-t border-[var(--line)]">
				{POPULAR_RVG_SENSORS.map((s) => (
					<span
						key={s.id}
						className="px-2 py-1 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-medium"
					>
						{s.name}
					</span>
				))}
			</div>
		</details>
	);
};
