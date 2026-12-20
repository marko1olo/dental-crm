import { VECTOR_SCISSORS_CUT_SVG } from "@dental/shared";
import { escapeHtml } from "./renderUtilsModules/renderTypographyAndCss.js";

/**
 * Print page layout variants for DENTE server HTML/PDF rendering.
 * Vector SVG cut-lines are used instead of Unicode scissors emoji (\u2702)
 * so headless Chromium does not embed multi-megabyte emoji fallback fonts.
 */
export type DocumentPageLayoutMode =
	| "a4_portrait"
	| "a5_portrait"
	| "a4_landscape_2xa5";

export interface VectorCutLineOptions {
	readonly orientation?: "horizontal" | "vertical" | undefined;
	readonly label?: string | undefined;
}

/**
 * Renders a pure CSS + inline geometric SVG dashed cut line without Unicode emoji.
 */
export function renderVectorCutLineHtml(
	options: VectorCutLineOptions = {},
): string {
	const orientation = options.orientation ?? "vertical";
	const labelText = options.label?.trim() || "Линия отреза";
	const safeLabel = escapeHtml(labelText);

	if (orientation === "horizontal") {
		return `<div class="cut-line-horizontal" role="separator" aria-label="${safeLabel}">
  <span class="cut-line-rule"></span>
  <span class="cut-line-badge">${VECTOR_SCISSORS_CUT_SVG}<span>${safeLabel}</span></span>
  <span class="cut-line-rule"></span>
</div>`;
	}

	return `<div class="cut-line-vertical" role="separator" aria-label="${safeLabel}">
  <span class="cut-line-stem"></span>
  <span class="cut-line-icon" title="${safeLabel}">${VECTOR_SCISSORS_CUT_SVG}</span>
  <span class="cut-line-stem"></span>
</div>`;
}

/**
 * Builds @page rules, container width, and 2xA5 grid styles for the chosen page layout.
 */
export function buildDocumentPageLayoutCss(
	layout: DocumentPageLayoutMode = "a4_portrait",
): string {
	if (layout === "a5_portrait") {
		return `
    @page {
      size: A5 portrait;
      margin: 10mm 8mm 10mm 12mm;
      @bottom-right {
        content: "Стр. " counter(page);
        font-family: "PT Astra Sans", Arial, sans-serif;
        font-size: 7pt;
        color: #64748b;
      }
    }
    .doc-container {
      width: 100%;
      max-width: 128mm;
      margin: 0 auto;
    }
    body {
      font-size: 8.2pt;
      line-height: 1.22;
    }
    h1 { font-size: 10.5pt; margin: 6px 0; }
    h2 { font-size: 8.5pt; margin: 7px 0 3px; }
    table { font-size: 7.5pt; }
    td, th { padding: 2.5pt 4pt; }
    .signatures { gap: 10px; margin-top: 8pt; }
    .stamp-seal-circle { width: 15mm; height: 15mm; font-size: 7.5pt; }`;
	}

	if (layout === "a4_landscape_2xa5") {
		return `
    @page {
      size: A4 landscape;
      margin: 6mm 8mm;
      @bottom-right {
        content: "Стр. " counter(page);
        font-family: "PT Astra Sans", Arial, sans-serif;
        font-size: 7.5pt;
        color: #64748b;
      }
    }
    .doc-container {
      width: 100%;
      max-width: 281mm;
      margin: 0 auto;
    }
    body {
      font-size: 8.2pt;
      line-height: 1.22;
    }
    .two-up-a5-sheet {
      box-sizing: border-box;
      width: 100%;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 18px minmax(0, 1fr);
      gap: 3mm;
      align-items: stretch;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .two-up-a5-half {
      box-sizing: border-box;
      min-width: 0;
      border: 0.5pt solid #cbd5e1;
      border-radius: 4px;
      padding: 4mm 5mm;
      background: #ffffff;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .cut-line-vertical {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      color: #64748b;
    }
    .cut-line-stem {
      flex: 1 1 auto;
      width: 0;
      border-left: 1px dashed #94a3b8;
    }
    .cut-line-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #475569;
      padding: 2px 0;
    }
    .cut-line-horizontal {
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 6mm 0;
      color: #64748b;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .cut-line-rule {
      flex: 1 1 auto;
      border-top: 1px dashed #94a3b8;
    }
    .cut-line-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-family: "PT Astra Sans", Arial, sans-serif;
      font-size: 7.5pt;
      color: #475569;
    }`;
	}

	return `
    @page {
      size: A4 portrait;
      margin: 20mm 15mm 20mm 20mm;
      @bottom-right {
        content: "Стр. " counter(page);
        font-family: "PT Astra Sans", Arial, sans-serif;
        font-size: 8pt;
        color: #64748b;
      }
    }
    .doc-container {
      width: 100%;
      max-width: 180mm;
      margin: 0 auto;
    }`;
}

/**
 * Places two A5 panels side-by-side inside a landscape A4 sheet separated
 * by a clean vector dashed cut-line.
 */
export function wrapTwoUpA5LandscapeBodyHtml(
	leftBodyHtml: string,
	rightBodyHtml: string = leftBodyHtml,
	cutLabel = "Линия отреза",
): string {
	return `<div class="two-up-a5-sheet">
  <section class="two-up-a5-half">${leftBodyHtml}</section>
  ${renderVectorCutLineHtml({ orientation: "vertical", label: cutLabel })}
  <section class="two-up-a5-half">${rightBodyHtml}</section>
</div>`;
}
