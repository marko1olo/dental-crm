/**
 * ChairsidePackageServiceList.tsx
 * Service items checklist with toggle checkboxes and prices.
 */

import React from "react";
import { money } from "../../AppHelpers";
import { DenteCheckbox } from "../ui";

interface ServiceItem {
	code804n: string;
	title: string;
	priceRub: number;
	checked: boolean;
}

interface ChairsidePackageServiceListProps {
	items: readonly ServiceItem[];
	onToggleCode: (code804n: string) => void;
}

export const ChairsidePackageServiceList: React.FC<ChairsidePackageServiceListProps> = ({
	items,
	onToggleCode,
}) => {
	return (
		<div className="space-y-1 mb-3 bg-[var(--paper)] rounded-lg p-2 border border-[var(--line)] divide-y divide-[var(--line)]">
			{items.map((svc) => (
				<div
					key={svc.code804n}
					className="flex items-start justify-between gap-2.5 py-2 px-1 rounded hover:bg-[var(--paper-soft)] min-h-[44px]"
				>
					<DenteCheckbox
						checked={svc.checked}
						onCheckedChange={() => onToggleCode(svc.code804n)}
						containerClassName="flex-1 min-w-0"
						label={
							<span className="inline-flex items-start gap-2 min-w-0">
								<span className="font-mono text-[11px] font-semibold text-[var(--ink-muted)] shrink-0">
									[{svc.code804n}]
								</span>
								<span
									className={`text-xs ${
										svc.checked
											? "text-[var(--ink)] font-medium"
											: "text-[var(--ink-muted)] line-through"
									} break-words leading-tight`}
								>
									{svc.title}
								</span>
							</span>
						}
					/>
					<span className="font-mono text-xs font-bold text-[var(--ink)] shrink-0 mt-1 whitespace-nowrap">
						{money(svc.priceRub)}
					</span>
				</div>
			))}
		</div>
	);
};
