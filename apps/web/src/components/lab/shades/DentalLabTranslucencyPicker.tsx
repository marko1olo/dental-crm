import React from "react";
import { DenteButton } from "../../ui/index.js";

export function DentalLabTranslucencyPicker({
	translucency,
	setTranslucency,
}: {
	readonly translucency: string;
	readonly setTranslucency: (t: string) => void;
}) {
	return (
		<div className="space-y-1">
			<span className="text-[11px] font-semibold text-[var(--ink)] block">
				Степень прозрачности:
			</span>
			<div className="grid grid-cols-5 gap-1.5">
				{[
					{ id: "UTML", label: "UTML" },
					{ id: "STML", label: "STML" },
					{ id: "HT", label: "HT" },
					{ id: "MT", label: "MT" },
					{ id: "LT", label: "LT" },
				].map((t) => (
					<DenteButton
						key={t.id}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setTranslucency(t.id)}
						data-testid={`translucency-${t.id}`}
						className={`min-h-[30px] max-sm:min-h-[44px] max-sm:min-w-[44px] text-[11px] font-bold ${
							translucency === t.id
								? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-fg)]"
								: ""
						}`}
					>
						{t.label}
					</DenteButton>
				))}
			</div>
		</div>
	);
}
