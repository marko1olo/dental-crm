import React from "react";
import { DenteSelect } from "../../../ui";

interface Props {
	printerModel: string;
	labelSize: string;
	onPrinterModelChange: (model: string) => void;
	onLabelSizeChange: (size: string) => void;
}

export const PrinterModelConfig: React.FC<Props> = ({
	printerModel,
	labelSize,
	onPrinterModelChange,
	onLabelSizeChange,
}) => {
	return (
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
				gap: "12px",
			}}
		>
			<div className="hw-field-group">
				<DenteSelect
					label="Модель термопринтера"
					value={printerModel}
					onChange={onPrinterModelChange}
					options={[
						{ value: "xprinter_365", label: "Xprinter XP-365B (TSPL / USB / LAN)" },
						{ value: "godex_g500", label: "Godex G500 / EZ120 (GEPL / USB)" },
						{ value: "tsc_te200", label: "TSC TE200 / TDP-225 (TSPL / USB)" },
						{ value: "zebra_zd220", label: "Zebra ZD220 / GK420t (ZPL)" },
						{ value: "windows_system", label: "Системный драйвер печати Windows" },
					]}
				/>
			</div>

			<div className="hw-field-group">
				<DenteSelect
					label="Формат самоклеящейся ленты"
					value={labelSize}
					onChange={onLabelSizeChange}
					options={[
						{ value: "58x40", label: "58 × 40 мм (Стандартная маркировка)" },
						{ value: "43x25", label: "43 × 25 мм (Компактная для пробирок PRP)" },
						{ value: "58x60", label: "58 × 60 мм (Расширенная, стерилизация)" },
					]}
				/>
			</div>
		</div>
	);
};
