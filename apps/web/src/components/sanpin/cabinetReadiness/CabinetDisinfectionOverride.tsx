import { Sparkles } from "lucide-react";
import React from "react";
import { DenteCheckbox, DenteInput } from "../../ui";

interface CabinetDisinfectionOverrideProps {
	disinfectionCompleted: boolean;
	setDisinfectionCompleted: (v: boolean) => void;
	disinfectantBrand: string;
	setDisinfectantBrand: (v: string) => void;
	exposureMinutes: number;
	setExposureMinutes: (v: number) => void;
	minExposureMinutes: number;
}

export function CabinetDisinfectionOverride(p: CabinetDisinfectionOverrideProps) {
	return (
		<div
			style={{
				background: "var(--paper-subtle, #f8fafc)",
				border: "1px solid var(--paper-border, #e2e8f0)",
				borderRadius: "0.75rem",
				padding: "1rem",
			}}
		>
			<h4
				style={{
					fontSize: "0.9rem",
					fontWeight: 700,
					marginBottom: "0.6rem",
					color: "var(--teal, #0d9488)",
					display: "flex",
					alignItems: "center",
					gap: "0.4rem",
				}}
			>
				<Sparkles size={16} /> Параметры дезинфекции поверхностей:
			</h4>

			<div className="mb-2.5">
				<DenteCheckbox
					checked={p.disinfectionCompleted}
					onCheckedChange={p.setDisinfectionCompleted}
					label="Санитарная дезинфекция поверхностей (СанПиН 3.3686-21)"
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-[1.5fr_1fr] gap-2">
				<DenteInput
					label="Дезсредство"
					type="text"
					value={p.disinfectantBrand}
					onChange={(e) => p.setDisinfectantBrand(e.target.value)}
				/>
				<DenteInput
					label="Экспозиция (мин)"
					type="number"
					min={1}
					max={30}
					value={p.exposureMinutes}
					onChange={(e) => p.setExposureMinutes(Number(e.target.value))}
				/>
			</div>
			{p.exposureMinutes < p.minExposureMinutes && (
				<div style={{ color: "var(--bad-fg, #ef4444)", fontSize: "0.75rem", marginTop: "0.3rem", fontWeight: 600 }}>
					Внимание: по нормативу требуется экспозиция не менее {p.minExposureMinutes} мин!
				</div>
			)}
		</div>
	);
}
