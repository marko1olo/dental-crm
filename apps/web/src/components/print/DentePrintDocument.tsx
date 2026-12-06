import React from "react";
import { useShallow } from "zustand/react/shallow";
import { useOptionalClinicBranding } from "../../providers/ClinicBrandingProvider.js";
import {
	BRAND_COLOR_PALETTES,
	useDocumentBrandingStore,
} from "../../store/documentBrandingStore.js";
import type { DentePrintFontProfile } from "./DentePrintEngine.js";

export interface DentePrintDocumentProps {
	readonly children: React.ReactNode;
	readonly fontProfile?: DentePrintFontProfile | undefined;
	readonly isDraft?: boolean | undefined;
	readonly watermarkText?: string | undefined;
	readonly pageBreakAfter?: boolean | undefined;
	readonly className?: string | undefined;
	readonly testId?: string | undefined;
}

export const DentePrintDocument: React.FC<DentePrintDocumentProps> = ({
	children,
	fontProfile,
	isDraft = false,
	watermarkText,
	pageBreakAfter = false,
	className = "",
	testId = "dente-a4-doc",
}) => {
	const { storeFontFamily, storeBrandAccentColor } = useDocumentBrandingStore(
		useShallow((s) => ({
			storeFontFamily: s.fontFamily,
			storeBrandAccentColor: s.brandAccentColor,
		})),
	);
	const clinicBrandingCtx = useOptionalClinicBranding();
	const resolvedFont =
		fontProfile ??
		(clinicBrandingCtx
			? clinicBrandingCtx.branding.fontFamily === "serif_academic"
				? "serif"
				: "sans"
			: storeFontFamily === "serif"
				? "serif"
				: "sans");
	const palette =
		BRAND_COLOR_PALETTES[storeBrandAccentColor] ?? BRAND_COLOR_PALETTES.deep_teal;
	const brandPrimaryHex = clinicBrandingCtx?.palette.primaryHex ?? palette.primary;
	const resolvedWatermark = watermarkText?.trim() || (isDraft ? "ЧЕРНОВИК" : "");

	const classes = [
		"dente-a4-doc",
		"print-paper-sheet",
		resolvedFont === "serif" ? "dente-a4-doc--serif" : "",
		pageBreakAfter ? "dente-a4-doc--page-break" : "",
		className,
	]
		.filter(Boolean)
		.join(" ");

	return (
		<section
			className={classes}
			data-paper-sheet="true"
			data-preserve-white="true"
			data-testid={testId}
			style={{ "--print-brand": brandPrimaryHex } as React.CSSProperties}
		>
			{resolvedWatermark ? (
				<div
					className="dente-print-watermark"
					aria-hidden="true"
					data-testid="dente-print-watermark"
				>
					<span className="dente-print-watermark-text">{resolvedWatermark}</span>
				</div>
			) : null}
			<div className="dente-print-content">{children}</div>
		</section>
	);
};

DentePrintDocument.displayName = "DentePrintDocument";
