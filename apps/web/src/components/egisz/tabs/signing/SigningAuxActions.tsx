/**
 * SigningAuxActions.tsx — Auxiliary action buttons (Print, XML download, Validation, Sig upload)
 */

import React from "react";
import { CheckCircle2, Download, Printer } from "lucide-react";
import { DenteButton, DenteFileDropzone } from "../../../ui";

export interface SigningAuxActionsProps {
	readonly onPrint: () => void;
	readonly onDownloadXml: () => void;
	readonly onValidateCdaXml: () => void;
	readonly onUploadDetachedSig: (input: React.ChangeEvent<HTMLInputElement> | readonly File[]) => void;
	readonly onUploadDetachedMoSig: (input: React.ChangeEvent<HTMLInputElement> | readonly File[]) => void;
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
				leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary-text)]" strokeWidth={1.75} />}
			>
				Проверка пакета
			</DenteButton>
			<DenteFileDropzone
				compact
				accept=".sig,.p7s,.sgn,.bin"
				selectLabel="Файл подписи врача"
				onFilesSelected={(files) => onUploadDetachedSig(files)}
				className="w-auto"
			/>
			<DenteFileDropzone
				compact
				accept=".sig,.p7s,.sgn,.bin"
				selectLabel="Файл подписи клиники"
				onFilesSelected={(files) => onUploadDetachedMoSig(files)}
				className="w-auto"
			/>
		</div>
	);
};
