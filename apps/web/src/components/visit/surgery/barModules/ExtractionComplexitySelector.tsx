import React from "react";
import { Plus, CheckCircle2 } from "lucide-react";
import { DenteButton } from "../../../ui";
import {
	EXTRACTION_COMPLEXITY_OPTIONS,
	type ExtractionComplexity,
} from "../../../surgery/surgeryCatalogData";

export interface ExtractionComplexitySelectorProps {
	readonly complexity: ExtractionComplexity;
	readonly onComplexityChange: (newComp: ExtractionComplexity) => void;
	readonly onAddServicesToInvoice: () => void;
}

export const ExtractionComplexitySelector: React.FC<ExtractionComplexitySelectorProps> = ({
	complexity,
	onComplexityChange,
	onAddServicesToInvoice,
}) => {
	return (
		<div className="space-y-1.5" data-testid="extraction-complexity-section">
			<div className="flex items-center justify-between">
				<span className="text-[11px] font-bold text-[var(--muted)]">Сложность экстракции (Услуга):</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onAddServicesToInvoice}
					className="text-[var(--primary-text)] max-md:min-h-[44px]"
					data-testid="btn-extraction-add-to-invoice"
					title="Добавить хирургические услуги в смету визита"
					leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>В смету</span>
				</DenteButton>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
				{EXTRACTION_COMPLEXITY_OPTIONS.map((opt) => {
					const isSel = complexity === opt.id;
					return (
						<DenteButton
							key={opt.id}
							type="button"
							variant={isSel ? "primary" : "secondary"}
							multiline
							onClick={() => onComplexityChange(opt.id)}
							className="max-md:min-h-[44px] px-3 py-2.5 text-xs justify-between text-left"
							data-testid={`btn-extraction-complexity-${opt.id}`}
							rightIcon={isSel ? <CheckCircle2 className="w-4 h-4 text-white shrink-0 ml-1" /> : undefined}
						>
							<span className="flex flex-col min-w-0">
								<span className="font-semibold whitespace-normal break-words leading-tight text-xs">
									{opt.labelRu.split("(")[0]?.trim()}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
