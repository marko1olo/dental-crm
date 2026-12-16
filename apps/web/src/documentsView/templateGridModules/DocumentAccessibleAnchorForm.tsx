/**
 * DocumentAccessibleAnchorForm.tsx
 * Accessible hidden form for screen readers, test anchors, and automated workflows.
 * Mandate 8e: Doctor autonomy, buttons are never blocked (disabled={false}).
 */

import type { DocumentKind } from "@dental/shared";
import React from "react";
import { normalizedDocumentKind } from "../../AppHelpers";
import { DenteButton, DenteSelect } from "../../components/ui";
import { CANONICAL_TEMPLATES } from "./canonicalTemplatesData";

export interface DocumentAccessibleAnchorFormProps {
	readonly selectedDocumentKind: DocumentKind | (string & {});
	readonly onSelectDocumentKind: (kind: DocumentKind | (string & {})) => void;
	readonly onCreateDocument: (kind: DocumentKind | (string & {})) => void | Promise<void>;
	readonly sanitizedDocumentFactoryGroups?:
		| Array<{ title: string; kinds: DocumentKind[] }>
		| undefined;
	readonly documentLabels?: Record<string, string> | undefined;
}

export const DocumentAccessibleAnchorForm: React.FC<
	DocumentAccessibleAnchorFormProps
> = ({
	selectedDocumentKind,
	onSelectDocumentKind,
	onCreateDocument,
	sanitizedDocumentFactoryGroups,
	documentLabels,
}) => {
	return (
		<section
			className="document-factory document-factory-accessible-hidden hidden"
			aria-label="Быстро создать документ"
			style={{ display: "none" }}
		>
			<DenteSelect
				id="document-kind-selector"
				testId="select-document-kind"
				value={selectedDocumentKind}
				onChange={(val) => onSelectDocumentKind(normalizedDocumentKind(val))}
				options={[
					...(sanitizedDocumentFactoryGroups ?? []).flatMap((group) =>
						(group?.kinds ?? []).map((k) => ({
							value: k,
							label: documentLabels?.[k] ?? k,
						})),
					),
					...CANONICAL_TEMPLATES.map((tmpl) => ({
						value: tmpl.kind,
						label: tmpl.titleRu,
					})),
				]}
			/>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				disabled={false}
				onClick={() => void onCreateDocument(selectedDocumentKind)}
				data-testid="btn-create-selected-document"
			>
				Создать выбранный документ
			</DenteButton>
		</section>
	);
};
