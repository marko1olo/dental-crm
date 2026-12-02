import { DenteButton } from "../../ui";

export interface CryptoProTypeSelectorProps {
	signatureType: "crypto" | "pin";
	setSignatureType: (type: "crypto" | "pin") => void;
	lockInProgress: boolean;
	setFailureText: (text: string | null) => void;
	setPinCode: (pin: string) => void;
	loadCertificates: () => void;
}

export function CryptoProTypeSelector({
	signatureType,
	setSignatureType,
	lockInProgress,
	setFailureText,
	setPinCode,
	loadCertificates,
}: CryptoProTypeSelectorProps) {
	return (
		<div className="flex gap-2 mb-6 p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]">
			<DenteButton
				type="button"
				variant="ghost"
				size="md"
				disabled={lockInProgress}
				onClick={() => {
					setSignatureType("crypto");
					setFailureText(null);
					setPinCode("");
					loadCertificates();
				}}
				className={`flex-1 font-semibold min-h-[40px] ${
					signatureType === "crypto"
						? "bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] shadow-xs"
						: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
				}`}
			>
				КриптоПро / Рутокен (УКЭП)
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="md"
				disabled={lockInProgress}
				onClick={() => {
					setSignatureType("pin");
					setFailureText(null);
					setPinCode("");
				}}
				className={`flex-1 font-semibold min-h-[40px] ${
					signatureType === "pin"
						? "bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] shadow-xs"
						: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
				}`}
			>
				Внутренняя отметка (черновик)
			</DenteButton>
		</div>
	);
}
