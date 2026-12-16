import {
	type CtImplantLibraryItem,
	ctImplantLibrary,
} from "./ctPlanningCatalog";
import { DenteButton } from "./components/ui";

export type CtPlanningImplantLibraryPanelProps = {
	effectiveSelectedImplantId: string;
	setLocalSelectedImplantId: (id: string) => void;
	onSelectImplant?: ((implant: CtImplantLibraryItem) => void) | undefined;
};

export function CtPlanningImplantLibraryPanel({
	effectiveSelectedImplantId,
	setLocalSelectedImplantId,
	onSelectImplant,
}: CtPlanningImplantLibraryPanelProps) {
	return (
		<section
			className="ct-implant-library-strip"
			data-testid="ct-implant-library-strip"
			aria-label="Библиотека имплантов для КТ-планирования"
		>
			<div className="ct-implant-library-head">
				<strong>Библиотека имплантов</strong>
				<span>
					Универсальные типоразмеры; брендовые каталоги подключаются отдельно.
				</span>
			</div>
			<div className="ct-implant-library-grid">
				{ctImplantLibrary.map((implant) => {
					const isSelected = effectiveSelectedImplantId === implant.id;
					return (
					<DenteButton
						className={`ct-implant-library-card ${isSelected ? "selected" : ""}`}
						key={implant.id}
						type="button"
						variant="ghost"
						size="sm"
						multiline
						style={{
							background: isSelected
								? "rgba(119, 215, 199, 0.14)"
								: "rgba(234, 255, 250, 0.07)",
							borderColor: isSelected
								? "rgba(119, 215, 199, 0.42)"
								: "rgba(215, 255, 246, 0.14)",
						}}
						onClick={() => {
							setLocalSelectedImplantId(implant.id);
							onSelectImplant?.(implant);
						}}
						aria-pressed={isSelected}
						aria-label={`Выбрать имплант ${implant.diameterMm} на ${implant.lengthMm} мм: ${implant.indication}`}
					>
						<span className="block">{implant.system}</span>
						<strong className="block" style={{ marginTop: "4px" }}>
							{implant.diameterMm} x {implant.lengthMm} мм
						</strong>
						<p className="block" style={{ marginTop: "4px", textTransform: "none" }}>
							{implant.line} · {implant.platform}
						</p>
						<small className="block" style={{ marginTop: "4px", textTransform: "none" }}>
							{implant.indication}
						</small>
					</DenteButton>
					);
				})}
			</div>
		</section>
	);
}
