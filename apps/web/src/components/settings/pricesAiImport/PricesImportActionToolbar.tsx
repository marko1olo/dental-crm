import { CheckCircle2, Database, Sparkles, X } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import type { PricesImportActionToolbarProps } from "./types";

export const PricesImportActionToolbar: React.FC<
	PricesImportActionToolbarProps
> = ({
	importResult,
	isImporting,
	validRowsCount,
	onOpenDiffModal,
	onSubmitBatchImport,
}) => {
	return (
		<div className="pricelist-save-bar">
			<div>
				{importResult?.count !== undefined && (
					<span
						style={{
							color: "var(--teal-text)",
							fontWeight: 600,
							fontSize: "14px",
							display: "inline-flex",
							alignItems: "center",
							gap: "6px",
						}}
					>
						<CheckCircle2 size={16} />
						Успешно импортировано: {importResult.count} услуг. База обновлена.
					</span>
				)}
				{importResult?.error && (
					<span
						style={{
							color: "var(--danger-color, #ef4444)",
							fontWeight: 600,
							fontSize: "14px",
							display: "inline-flex",
							alignItems: "center",
							gap: "6px",
						}}
					>
						<X size={16} />
						Ошибка: {importResult.error}
					</span>
				)}
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={onOpenDiffModal}
					leftIcon={<Sparkles size={15} className="text-[var(--teal-text)] shrink-0" />}
				>
					<span>Сопоставление с каталогом услуг</span>
				</DenteButton>

				<DenteButton
					variant="primary"
					clinicalAutonomy={false}
					size="sm"
					type="button"
					disabled={isImporting || validRowsCount === 0}
					onClick={onSubmitBatchImport}
					leftIcon={<Database size={15} className="shrink-0" />}
				>
					<span>
						{isImporting
							? "Импорт в базу..."
							: `Импортировать в прейскурант (${validRowsCount})`}
					</span>
				</DenteButton>
			</div>
		</div>
	);
};
