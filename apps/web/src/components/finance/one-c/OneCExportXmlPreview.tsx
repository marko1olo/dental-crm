import React from "react";
import { Check, Copy } from "lucide-react";
import { DenteButton } from "../../ui";

export interface OneCExportXmlPreviewProps {
	readonly generatedXml: string;
	readonly isXmlCopied: boolean;
	readonly handleCopyXml: () => void;
}

export const OneCExportXmlPreview: React.FC<OneCExportXmlPreviewProps> = ({
	generatedXml,
	isXmlCopied,
	handleCopyXml,
}) => {
	return (
		<div className="space-y-2">
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-bold text-[var(--muted,#64748b)]">
					Предпросмотр XML-структуры CommerceML 2.09:
				</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleCopyXml}
					leftIcon={
						isXmlCopied
							? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
							: <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
					}
				>
					<span>{isXmlCopied ? "Скопировано" : "Скопировать XML"}</span>
				</DenteButton>
			</div>
			<pre className="p-3.5 rounded-2xl bg-[var(--paper-soft)] text-[var(--ink)] font-mono text-xs leading-relaxed overflow-x-auto max-h-[50vh] border border-[var(--line)] selection:bg-[var(--primary-soft)]">
				<code>{generatedXml}</code>
			</pre>
		</div>
	);
};
