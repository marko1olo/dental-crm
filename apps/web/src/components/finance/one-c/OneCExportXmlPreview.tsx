import React from "react";
import { Check, Copy } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

export interface OneCExportXmlPreviewProps {
	readonly generatedXml: string;
	readonly isXmlCopied: boolean;
	readonly handleCopyXml: () => void;
	readonly serverSha256?: string | null | undefined;
}

export const OneCExportXmlPreview: React.FC<OneCExportXmlPreviewProps> = ({
	generatedXml,
	isXmlCopied,
	handleCopyXml,
	serverSha256,
}) => {
	const handleCopyChecksum = () => {
		if (!serverSha256) return;
		void copyToClinicClipboard(serverSha256).then((ok) => {
			if (ok) {
				showToast("Контрольная сумма файла скопирована", "success", 2000);
			} else {
				showToast("Не удалось скопировать контрольную сумму", "warning", 2000);
			}
		});
	};

	return (
		<div className="space-y-2">
			<div className="flex items-center justify-between gap-2 flex-wrap">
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
			{serverSha256 && (
				<div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs">
					<div className="min-w-0 flex-1 break-all">
						<span className="font-medium text-[var(--ink-muted)] mr-1.5">Контрольная сумма файла:</span>
						<code className="font-mono text-[11px] text-[var(--ink)]">{serverSha256}</code>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={handleCopyChecksum}
						leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						className="shrink-0"
					>
						<span>Копировать</span>
					</DenteButton>
				</div>
			)}
			<pre className="p-3.5 rounded-2xl bg-[var(--paper-soft)] text-[var(--ink)] font-mono text-xs leading-relaxed overflow-x-auto max-h-[50vh] border border-[var(--line)] selection:bg-[var(--primary-soft)]">
				<code>{generatedXml}</code>
			</pre>
		</div>
	);
};
