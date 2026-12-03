import React from "react";
import { Copy } from "lucide-react";
import { DenteButton } from "../../../ui";

interface VisitSurgeryProtocolEditorProps {
	protocolText: string;
	onChangeText: (text: string) => void;
	onCopy: () => void;
}

export const VisitSurgeryProtocolEditor: React.FC<VisitSurgeryProtocolEditorProps> = ({
	protocolText,
	onChangeText,
	onCopy,
}) => {
	return (
		<div className="space-y-2">
			<div className="flex items-center justify-between">
				<label
					htmlFor="visit-surgery-text"
					className="text-xs font-semibold text-[var(--muted)] tracking-tight"
				>
					Текст протокола операции:
				</label>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCopy}
					data-testid="btn-copy-protocol-text"
					leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Скопировать</span>
				</DenteButton>
			</div>

			<textarea
				id="visit-surgery-text"
				value={protocolText}
				onChange={(e) => onChangeText(e.target.value)}
				rows={4}
				className="w-full p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs font-mono text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--primary)]"
				data-testid="textarea-visit-surgery-protocol"
			/>
		</div>
	);
};
