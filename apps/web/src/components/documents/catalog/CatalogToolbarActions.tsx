import React from "react";
import { Award, FileCheck } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface CatalogToolbarActionsProps {
	onOpenAutoclaveLog?: (() => void) | undefined;
	handleOpenIntake: () => void;
	setIsDiplomaModalOpen: (open: boolean) => void;
}

export function CatalogToolbarActions({
	onOpenAutoclaveLog,
	setIsDiplomaModalOpen,
}: CatalogToolbarActionsProps): React.JSX.Element {
	return (
		<div className="hidden lg:flex items-center gap-1.5 shrink-0">
			{onOpenAutoclaveLog && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenAutoclaveLog}
					leftIcon={<FileCheck className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
					className="documents-open-autoclave-log-btn documents-open-autoclave-log-257-btn"
					data-testid="documents-open-autoclave-log-btn"
					data-legacy-testid="documents-open-autoclave-log-257-btn"
					title="Журнал автоклавирования"
				>
					Журнал автоклава
				</DenteButton>
			)}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setIsDiplomaModalOpen(true)}
				leftIcon={<Award className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
				data-testid="btn-catalog-print-diploma"
				title="Печать памятного диплома маленькому пациенту за смелость"
			>
				Грамота
			</DenteButton>
		</div>
	);
}
