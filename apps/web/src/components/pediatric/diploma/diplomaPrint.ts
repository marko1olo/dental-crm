import { escapeHtml } from "@dental/shared";
import { DentePrintEngine } from "../../print/DentePrintEngine";
import {
	CORNER_ORNAMENT_PATHS,
	SPARK_STAR_PATH,
	STAR_POLYGON_POINTS,
	getBraveryDiplomaTheme,
	stripDoctorPrefix,
	stripHeroPrefix,
	type BraveryDiplomaTheme,
	type BraveryDiplomaThemeId,
} from "./diplomaThemes";

export interface PrintBraveryDiplomaOptions {
	readonly heroName: string;
	readonly patientAgeYears?: number | undefined;
	readonly effectiveDoctorName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly effectiveClinicName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly effectiveDate?: string | undefined;
	readonly visitDate?: string | undefined;
	readonly praiseText?: string | undefined;
	readonly diplomaNumber?: string | undefined;
	readonly themeId?: BraveryDiplomaThemeId | undefined;
}

function buildSealScallopPath(): string {
	const cx = 44;
	const cy = 40;
	const points = 24;
	const parts: string[] = [];
	for (let i = 0; i < points * 2; i++) {
		const angle = (Math.PI * i) / points - Math.PI / 2;
		const r = i % 2 === 0 ? 33 : 29.2;
		const x = (cx + Math.cos(angle) * r).toFixed(2);
		const y = (cy + Math.sin(angle) * r).toFixed(2);
		parts.push(`${i === 0 ? "M" : "L"}${x} ${y}`);
	}
	parts.push("Z");
	return parts.join(" ");
}

const PRINT_SEAL_SCALLOP_PATH = buildSealScallopPath();

function buildPrintCornerSvg(theme: BraveryDiplomaTheme, extraClass: string): string {
	return `<svg class="dp-corner ${extraClass}" viewBox="0 0 44 44" fill="none" aria-hidden="true">
		<path d="${CORNER_ORNAMENT_PATHS.outerScroll}" stroke="${theme.borderOuter}" stroke-width="1.6" stroke-linecap="round" />
		<path d="${CORNER_ORNAMENT_PATHS.innerScroll}" stroke="${theme.borderInner}" stroke-width="1.2" stroke-linecap="round" />
		<path d="${CORNER_ORNAMENT_PATHS.flourishA}" stroke="${theme.borderOuter}" stroke-width="1.1" stroke-linecap="round" />
		<path d="${CORNER_ORNAMENT_PATHS.flourishB}" stroke="${theme.borderInner}" stroke-width="1" stroke-linecap="round" stroke-opacity="0.7" />
		<path d="${CORNER_ORNAMENT_PATHS.flourishC}" stroke="${theme.borderInner}" stroke-width="1" stroke-linecap="round" stroke-opacity="0.7" />
		<path d="${SPARK_STAR_PATH}" transform="translate(8 8) scale(0.45)" fill="${theme.gold}" />
	</svg>`;
}

function buildPrintEmblemSvg(theme: BraveryDiplomaTheme): string {
	let innerMarkup = "";
	if (theme.id === "fairy") {
		innerMarkup = `
			<path d="M23 23 C20 23 18 26 18 30 C18 35 20.5 39 21.8 44.5 C22.3 46.8 24.5 47 25.7 45 C27 42.6 29 39.2 32 39.2 C35 39.2 37 42.6 38.3 45 C39.5 47 41.7 46.8 42.2 44.5 C43.5 39 46 35 46 30 C46 26 44 23 41 23 C38.5 23 36.2 24.6 32 24.6 C27.8 24.6 25.5 23 23 23 Z" fill="${theme.accentSoft}" stroke="${theme.accent}" stroke-width="2" stroke-linejoin="round" />
			<path d="M27.5 31.5 C29.2 33.8 34.8 33.8 36.5 31.5" stroke="${theme.accentText}" stroke-width="2" stroke-linecap="round" />
			<path d="${SPARK_STAR_PATH}" transform="translate(38 10) scale(0.62)" fill="url(#dp-emblem-grad)" />
			<path d="${SPARK_STAR_PATH}" transform="translate(12 13) scale(0.4)" fill="${theme.gold}" />
		`;
	} else if (theme.id === "space") {
		innerMarkup = `
			<ellipse cx="32" cy="34" rx="21" ry="8" transform="rotate(-22 32 34)" stroke="${theme.gold}" stroke-width="1.4" stroke-opacity="0.7" />
			<path d="M32 14 C38 20 40 28 38.5 37 L25.5 37 C24 28 26 20 32 14 Z" fill="${theme.accentSoft}" stroke="${theme.accent}" stroke-width="1.8" stroke-linejoin="round" />
			<circle cx="32" cy="27" r="3.6" fill="${theme.goldSoft}" stroke="${theme.gold}" stroke-width="1.5" />
			<path d="M25.5 33 L20.5 39 L26.5 38 Z" fill="${theme.gold}" />
			<path d="M38.5 33 L43.5 39 L37.5 38 Z" fill="${theme.gold}" />
			<path d="M29 39 L32 47 L35 39 Z" fill="url(#dp-emblem-grad)" />
			<path d="${SPARK_STAR_PATH}" transform="translate(13 15) scale(0.38)" fill="${theme.gold}" />
			<path d="${SPARK_STAR_PATH}" transform="translate(42 16) scale(0.36)" fill="${theme.accent}" />
		`;
	} else {
		innerMarkup = `
			<path d="M20 21 L44 21 L44 33 C44 41 38 46.5 32 49 C26 46.5 20 41 20 33 Z" fill="${theme.goldSoft}" stroke="${theme.borderOuter}" stroke-width="1.8" stroke-linejoin="round" />
			<path d="M22.5 20 L25 14 L29 18 L32 13 L35 18 L39 14 L41.5 20 Z" fill="url(#dp-emblem-grad)" stroke="${theme.goldDeep}" stroke-width="1.2" stroke-linejoin="round" />
			<svg x="24" y="25" width="16" height="16" viewBox="0 0 24 24"><polygon points="${STAR_POLYGON_POINTS}" fill="${theme.accent}" /></svg>
		`;
	}

	return `<svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden="true">
		<defs>
			<linearGradient id="dp-emblem-grad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
				<stop offset="0%" stop-color="#fbbf24" />
				<stop offset="55%" stop-color="${theme.gold}" />
				<stop offset="100%" stop-color="${theme.accent}" />
			</linearGradient>
		</defs>
		<circle cx="32" cy="32" r="29" fill="${theme.goldSoft}" stroke="${theme.borderOuter}" stroke-width="1.5" />
		<circle cx="32" cy="32" r="24" fill="${theme.paperBg}" stroke="${theme.borderInner}" stroke-width="1" stroke-dasharray="2.5 2.5" />
		${innerMarkup}
	</svg>`;
}

function buildPrintSealSvg(theme: BraveryDiplomaTheme): string {
	return `<svg width="96" height="102" viewBox="0 0 88 94" fill="none" aria-hidden="true">
		<defs>
			<linearGradient id="dp-seal-gold" x1="12" y1="8" x2="76" y2="74" gradientUnits="userSpaceOnUse">
				<stop offset="0%" stop-color="#fde68a" />
				<stop offset="45%" stop-color="#f59e0b" />
				<stop offset="100%" stop-color="#b45309" />
			</linearGradient>
				<linearGradient id="dp-seal-ring" x1="20" y1="16" x2="68" y2="64" gradientUnits="userSpaceOnUse">
					<stop offset="0%" stop-color="${theme.accent}" />
					<stop offset="100%" stop-color="${theme.accentText}" />
				</linearGradient>
				<path id="dp-seal-arc-top" d="M 26.8 43 A 17.5 17.5 0 1 1 61.2 43" />
			</defs>
			<path d="M31 64 L23 89 L33 83 L39 90 L42 66 Z" fill="${theme.accent}" stroke="${theme.borderOuter}" stroke-width="1" />
			<path d="M57 64 L65 89 L55 83 L49 90 L46 66 Z" fill="${theme.accentText}" stroke="${theme.borderOuter}" stroke-width="1" />
			<path d="${PRINT_SEAL_SCALLOP_PATH}" fill="url(#dp-seal-gold)" stroke="${theme.goldDeep}" stroke-width="1.2" />
			<circle cx="44" cy="40" r="24.5" fill="${theme.paperBg}" stroke="${theme.goldDeep}" stroke-width="1" />
			<circle cx="44" cy="40" r="22" fill="url(#dp-seal-ring)" />
			<circle cx="44" cy="40" r="14.2" fill="${theme.paperBg}" stroke="#fde68a" stroke-width="1.2" />
			<text fill="#fffdf7" font-size="4.9" font-weight="700" letter-spacing="0.85" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif">
				<textPath href="#dp-seal-arc-top" xlink:href="#dp-seal-arc-top" startOffset="50%" text-anchor="middle">ОТВАГА • УЛЫБКА</textPath>
			</text>
			<circle cx="29.5" cy="51.5" r="1.15" fill="#fde68a" />
			<circle cx="58.5" cy="51.5" r="1.15" fill="#fde68a" />
			<svg x="33" y="29" width="22" height="22" viewBox="0 0 24 24">
				<polygon points="${STAR_POLYGON_POINTS}" fill="url(#dp-seal-gold)" stroke="${theme.goldDeep}" stroke-width="0.9" />
			</svg>
		</svg>`;
}

export function generateBraveryDiplomaHtml(options: PrintBraveryDiplomaOptions): string {
	const theme = getBraveryDiplomaTheme(options.themeId);
	const rawHeroName = stripHeroPrefix(options.heroName || "") || "Юный пациент";
	const doctor = stripDoctorPrefix(options.doctorName ?? options.effectiveDoctorName ?? "") || "Врач-стоматолог";
	const clinic = (options.clinicName ?? options.effectiveClinicName ?? "").trim() || "Детская стоматология";
	const date = (options.visitDate ?? options.effectiveDate ?? "").trim()
		|| new Date().toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
	const praise = (options.praiseText ?? "").trim()
		|| "За удивительную смелость, спокойствие в кресле у доктора и ослепительную улыбку!";
	const number = (options.diplomaNumber ?? "001").trim();

	const hasAgeInName = /\(\s*\d+\s*(?:год|года|лет)/i.test(rawHeroName);
	const ageTag = !hasAgeInName && typeof options.patientAgeYears === "number" && options.patientAgeYears > 0
		? ` · ${options.patientAgeYears} ${options.patientAgeYears % 10 === 1 && options.patientAgeYears % 100 !== 11 ? "год" : options.patientAgeYears % 10 >= 2 && options.patientAgeYears % 10 <= 4 && (options.patientAgeYears % 100 < 10 || options.patientAgeYears % 100 >= 20) ? "года" : "лет"}`
		: "";

	const starsHtml = [0, 1, 2, 3, 4]
		.map(
			() => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
				<polygon points="${STAR_POLYGON_POINTS}" fill="url(#dp-star-gold)" />
			</svg>`,
		)
		.join("");

	return `<!DOCTYPE html>
<html lang="ru" data-theme="light">
<head>
<meta charset="UTF-8" />
<meta name="color-scheme" content="light" />
<title>Диплом за храбрость — ${escapeHtml(rawHeroName)}</title>
<style>
@page { size: A4 landscape; margin: 8mm; }
* {
	box-sizing: border-box;
	margin: 0;
	padding: 0;
	-webkit-print-color-adjust: exact !important;
	print-color-adjust: exact !important;
}
html, body {
	width: 100%;
	height: 100%;
	background: #ffffff !important;
	color: ${theme.ink};
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
	color-scheme: light !important;
}
.dp-stage {
	width: 100%;
	min-height: 100%;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 4mm;
}
.dp-sheet {
	position: relative;
	width: 100%;
	max-width: 278mm;
	min-height: 184mm;
	overflow: hidden;
	border-radius: 14px;
	padding: 12mm 16mm 11mm;
	background: radial-gradient(ellipse at 50% 34%, ${theme.paperBg} 0%, ${theme.paperBg} 62%, ${theme.paperTint} 100%) !important;
	color: ${theme.ink};
	border: 1.8pt solid ${theme.borderOuter};
	box-shadow: inset 0 0 0 4pt ${theme.paperBg}, inset 0 0 0 5.5pt ${theme.borderInner};
	display: flex;
	flex-direction: column;
	justify-content: space-between;
	page-break-inside: avoid;
	break-inside: avoid;
}
.dp-bg-svg {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	pointer-events: none;
}
.dp-corner {
	position: absolute;
	width: 14mm;
	height: 14mm;
	pointer-events: none;
}
.dp-corner--tl { top: 4.5mm; left: 4.5mm; }
.dp-corner--tr { top: 4.5mm; right: 4.5mm; transform: scaleX(-1); }
.dp-corner--bl { bottom: 4.5mm; left: 4.5mm; transform: scaleY(-1); }
.dp-corner--br { bottom: 4.5mm; right: 4.5mm; transform: scale(-1, -1); }
.dp-content {
	position: relative;
	z-index: 2;
	display: flex;
	flex-direction: column;
	align-items: center;
	text-align: center;
	gap: 3.5mm;
	flex: 1;
	justify-content: space-between;
}
.dp-top-row {
	width: 100%;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding: 0 8mm;
}
.dp-clinic {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	font-size: 11pt;
	font-weight: 700;
	color: ${theme.accentText};
}
.dp-serial {
	font-size: 9.5pt;
	font-weight: 600;
	color: ${theme.goldDeep};
	background: ${theme.goldSoft};
	border: 0.75pt solid ${theme.borderOuter};
	border-radius: 9999px;
	padding: 2pt 10pt;
	white-space: nowrap;
}
.dp-title {
	font-family: Georgia, "PT Serif", "Times New Roman", serif;
	font-size: 27pt;
	font-weight: 700;
	line-height: 1.15;
	letter-spacing: 0.02em;
	color: ${theme.ink};
}
.dp-subtitle {
	font-size: 11pt;
	font-weight: 600;
	color: ${theme.accentText};
	margin-top: 1.5mm;
}
.dp-lead {
	font-family: Georgia, "PT Serif", "Times New Roman", serif;
	font-style: italic;
	font-size: 11pt;
	color: ${theme.inkMuted};
}
.dp-ribbon {
	display: inline-flex;
	flex-direction: column;
	align-items: center;
	min-width: 96mm;
	padding: 3.5mm 14mm;
	background: linear-gradient(90deg, transparent 0%, ${theme.goldSoft} 14%, ${theme.goldSoft} 86%, transparent 100%);
	border-top: 0.9pt solid ${theme.borderOuter};
	border-bottom: 0.9pt solid ${theme.borderOuter};
}
.dp-hero-name {
	font-family: Georgia, "PT Serif", "Times New Roman", serif;
	font-size: 24pt;
	font-weight: 700;
	line-height: 1.2;
	color: ${theme.ink};
}
.dp-praise {
	max-width: 175mm;
	font-size: 11.5pt;
	line-height: 1.48;
	font-weight: 500;
	color: ${theme.ink};
}
.dp-honors {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	padding: 2.5pt 12pt;
	border-radius: 9999px;
	background: ${theme.accentSoft};
	color: ${theme.accentText};
	font-size: 10.5pt;
	font-weight: 600;
}
.dp-stars {
	display: inline-flex;
	align-items: center;
	gap: 3px;
}
.dp-footer {
	width: 100%;
	padding: 2mm 8mm 0;
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
	align-items: end;
	gap: 10mm;
}
.dp-sign-col {
	display: flex;
	flex-direction: column;
	gap: 1.5mm;
}
.dp-sign-col--left { align-items: flex-start; text-align: left; }
.dp-sign-col--right { align-items: flex-end; text-align: right; }
.dp-sign-val {
	width: 100%;
	font-size: 10.5pt;
	font-weight: 700;
	color: ${theme.ink};
	padding-bottom: 1.5mm;
	border-bottom: 0.85pt solid ${theme.borderOuter};
}
.dp-sign-cap {
	font-size: 9pt;
	font-weight: 500;
	color: ${theme.inkMuted};
}
</style>
</head>
<body>
<div class="dp-stage">
	<div class="dp-sheet">
		<svg class="dp-bg-svg" viewBox="0 0 800 560" preserveAspectRatio="none" aria-hidden="true">
			<defs>
				<pattern id="dp-guilloche" width="48" height="48" patternUnits="userSpaceOnUse">
					<path d="M0 24 Q12 6 24 24 T48 24 M0 24 Q12 42 24 24 T48 24" fill="none" stroke="${theme.borderOuter}" stroke-width="0.7" stroke-opacity="0.09" />
					<circle cx="24" cy="24" r="1.2" fill="${theme.accent}" fill-opacity="0.08" />
				</pattern>
				<linearGradient id="dp-star-gold" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
					<stop offset="0%" stop-color="#fde68a" />
					<stop offset="50%" stop-color="#f59e0b" />
					<stop offset="100%" stop-color="#d97706" />
				</linearGradient>
			</defs>
			<rect width="800" height="560" fill="url(#dp-guilloche)" />
			<g transform="translate(400 280)" opacity="0.065">
				<circle r="135" fill="none" stroke="${theme.borderOuter}" stroke-width="1.4" stroke-dasharray="5 5" />
				<circle r="105" fill="none" stroke="${theme.accent}" stroke-width="1.2" />
				<circle r="72" fill="none" stroke="${theme.borderOuter}" stroke-width="1" />
			</g>
		</svg>
		${buildPrintCornerSvg(theme, "dp-corner--tl")}
		${buildPrintCornerSvg(theme, "dp-corner--tr")}
		${buildPrintCornerSvg(theme, "dp-corner--bl")}
		${buildPrintCornerSvg(theme, "dp-corner--br")}
		<div class="dp-content">
			<div class="dp-top-row">
				<div class="dp-clinic">
					<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<path d="${SPARK_STAR_PATH}" fill="${theme.accent}" />
					</svg>
					<span>${escapeHtml(clinic)}</span>
				</div>
				<span class="dp-serial">№ ${escapeHtml(number)}</span>
			</div>

			${buildPrintEmblemSvg(theme)}

			<div>
				<h1 class="dp-title" aria-label="Диплом за храбрость">Диплом за храбрость</h1>
				<div class="dp-subtitle">${escapeHtml(theme.subtitleRu)}</div>
			</div>

			<svg width="240" height="14" viewBox="0 0 210 14" fill="none" aria-hidden="true">
				<line x1="6" y1="7" x2="90" y2="7" stroke="${theme.borderOuter}" stroke-width="1" stroke-opacity="0.7" />
				<line x1="120" y1="7" x2="204" y2="7" stroke="${theme.borderOuter}" stroke-width="1" stroke-opacity="0.7" />
				<path d="${SPARK_STAR_PATH}" transform="translate(97 -1) scale(0.66)" fill="${theme.gold}" />
			</svg>

			<div class="dp-lead">Настоящим дипломом награждается</div>

			<div class="dp-ribbon">
				<div class="dp-hero-name">${escapeHtml(rawHeroName)}${ageTag ? `<span style="font-weight:400;font-size:0.72em;opacity:0.8;">${escapeHtml(ageTag)}</span>` : ""}</div>
			</div>

			<p class="dp-praise">${escapeHtml(praise)}</p>

			<div class="dp-honors">
				<span class="dp-stars">${starsHtml}</span>
				<span>${escapeHtml(theme.badgeRu)}</span>
			</div>

			<div class="dp-footer">
				<div class="dp-sign-col dp-sign-col--left">
					<div class="dp-sign-val">${escapeHtml(doctor)}</div>
					<div class="dp-sign-cap">Подпись врача</div>
				</div>
				${buildPrintSealSvg(theme)}
				<div class="dp-sign-col dp-sign-col--right">
					<div class="dp-sign-val" style="white-space:nowrap;">${escapeHtml(date)}</div>
					<div class="dp-sign-cap">Дата награждения</div>
				</div>
			</div>
		</div>
	</div>
</div>
</body>
</html>`;
}

export function printBraveryDiploma(options: PrintBraveryDiplomaOptions): void {
	DentePrintEngine.printHtml(generateBraveryDiplomaHtml(options), {
		iframeId: "dente-bravery-diploma-print-iframe",
		title: `Диплом за храбрость — ${stripHeroPrefix(options.heroName) || "Юный пациент"}`,
	});
}

export type HeroDiplomaPrintOptions = PrintBraveryDiplomaOptions;
export const generateHeroDiplomaHtml = generateBraveryDiplomaHtml;
export const printHeroDiploma = printBraveryDiploma;
