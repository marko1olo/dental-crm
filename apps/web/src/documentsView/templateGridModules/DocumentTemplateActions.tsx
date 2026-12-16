/**
 * DocumentTemplateActions.tsx
 * Action button group for document templates.
 * Mandate 8e: Doctor autonomy, buttons are never blocked (disabled={false}).
 * Mandate 8am: Exactly 1 Primary CTA per visible item.
 */

import type { DocumentKind } from "@dental/shared";
import { Eye, FilePlus, Printer } from "lucide-react";
import React from "react";
import { DenteButton } from "../../components/ui";
import type {
	DocumentTemplateItem,
	TemplateActionHandlers,
} from "./documentTemplateTypes";

export interface DocumentTemplateActionsProps extends TemplateActionHandlers {
	readonly template: DocumentTemplateItem;
	readonly isSaving: boolean;
}

export const DocumentTemplateActions: React.FC<
	DocumentTemplateActionsProps
> = ({
	template,
	isSaving,
	onSelectDocumentKind,
	onCreateDocument,
	onOpenFocusEditor,
	onOpenPrimaryIntakePackage,
}) => {
	const isPackage = template.id === "primary_intake_package_quick";

	const handleEditorClick = () => {
		if (isPackage && onOpenPrimaryIntakePackage) {
			onOpenPrimaryIntakePackage();
			return;
		}
		onOpenFocusEditor(template.kind as DocumentKind);
	};

	const handlePrimaryClick = () => {
		if (isPackage && onOpenPrimaryIntakePackage) {
			onOpenPrimaryIntakePackage();
			return;
		}
		onSelectDocumentKind(template.kind as DocumentKind);
		void onCreateDocument(template.kind as DocumentKind);
	};

	return (
		<div className="flex items-center justify-between gap-1.5 pt-2.5 border-t border-[var(--line-subtle,#f1f5f9)]">
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={handleEditorClick}
				title="Открыть в редакторе"
				leftIcon={<Eye className="w-4 h-4 shrink-0" />}
			>
				Редактор
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				disabled={false}
				onClick={handlePrimaryClick}
				title={
					isPackage
						? "Распечатать комплект первичных документов"
						: "Сформировать и сохранить документ"
				}
				leftIcon={
					isPackage ? (
						<Printer className="w-4 h-4 shrink-0" />
					) : (
						<FilePlus className="w-4 h-4 shrink-0" />
					)
				}
			>
				{isPackage ? "Распечатать" : isSaving ? "Создаю..." : "Создать"}
			</DenteButton>
		</div>
	);
};
