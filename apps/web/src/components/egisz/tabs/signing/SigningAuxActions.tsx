/**
 * SigningAuxActions.tsx — Auxiliary action buttons (Print, XML download, Validation, Sig upload)
 */

import React from "react";
import { Building2, CheckCircle2, Download, FileCode2, Printer } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface SigningAuxActionsProps {
	readonly onPrint: () => void;
	readonly onDownloadXml: () => void;
	readonly onValidateCdaXml: () => void;
	readonly onUploadDetachedSig: (e: React.ChangeEvent<HTMLInputElement>) => void;
	readonly onUploadDetachedMoSig: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const SigningAuxActions: React.FC<SigningAuxActionsProps> = ({
	onPrint,
	onDownloadXml,
	onValidateCdaXml,
	onUploadDetachedSig,
	onUploadDetachedMoSig,
}) => {
	return (
		<div className="flex flex-wrap items-center gap-2">
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onPrint}
				leftIcon={<Printer className="w-3.5 h-3.5" strokeWidth={1.75} />}
			>
				Печать со штампом
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onDownloadXml}
				leftIcon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
			>
				Скачать XML
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onValidateCdaXml}
				leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary)]" strokeWidth={1.75} />}
			>
				Проверка XML
			</DenteButton>
			<label className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer max-md:min-h-[44px] max-md:h-11 max-md:px-4">
				<FileCode2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
				<span>Загрузить .sig / .p7s (врач)</span>
				<input type="file" accept=".sig,.p7s,.sgn,.bin" className="hidden" onChange={onUploadDetachedSig} />
			</label>
			<label className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer max-md:min-h-[44px] max-md:h-11 max-md:px-4">
				<Building2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
				<span>Загрузить .sig (клиника)</span>
				<input type="file" accept=".sig,.p7s,.sgn,.bin" className="hidden" onChange={onUploadDetachedMoSig} />
			</label>
		</div>
	);
};
