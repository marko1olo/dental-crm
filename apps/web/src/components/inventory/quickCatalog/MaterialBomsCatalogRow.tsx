import type { ClinicalMarketMaterialItem } from "@dental/shared";
import { rublesToKopecks } from "@dental/shared";
import { Award, Check } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton, DenteCard, DenteMoney } from "../../ui/index.js";

export interface MaterialBomsCatalogRowProps {
	readonly mat: ClinicalMarketMaterialItem;
	readonly onSelectMaterial: (material: ClinicalMarketMaterialItem) => void;
	readonly onClose: () => void;
}

export const MaterialBomsCatalogRow: React.FC<MaterialBomsCatalogRowProps> = ({
	mat,
	onSelectMaterial,
	onClose,
}) => {
	const isTop = mat.marketRank === 1 || mat.isMarketLeader;
	const approxKopecks = rublesToKopecks(mat.approximatePriceRub);

	return (
		<DenteCard
			padding="sm"
			className={isTop ? "border-[var(--teal-border)] bg-[var(--teal-surface)]" : undefined}
		>
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
				<div className="min-w-0 flex-1 space-y-1">
					<div className="flex items-center gap-2 flex-wrap">
						<DenteBadge
							tone={isTop ? "accent" : "neutral"}
							icon={isTop ? <Award className="w-3 h-3 shrink-0" strokeWidth={1.75} /> : undefined}
						>
							{isTop ? "№1 Лидер рынка" : `№${mat.marketRank} в категории`}
						</DenteBadge>
						<span className="text-xs text-[var(--ink-muted)]">
							{mat.manufacturer} ({mat.country})
						</span>
					</div>
					<div className="text-sm font-semibold text-[var(--ink)]">{mat.nameRu}</div>
					<div className="text-xs text-[var(--ink-muted)]">
						Показания: {mat.clinicalIndicationsRu}
					</div>
				</div>

				<div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
					<div className="text-left sm:text-right">
						<div className="text-xs font-semibold text-[var(--ink)]">1 {mat.defaultUnit}</div>
						<div className="text-xs text-[var(--ink-muted)]">
							~<DenteMoney kopecks={approxKopecks} />
						</div>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Check className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
						onClick={() => {
							onSelectMaterial(mat);
							onClose();
						}}
					>
						Выбрать
					</DenteButton>
				</div>
			</div>
		</DenteCard>
	);
};

export default MaterialBomsCatalogRow;
