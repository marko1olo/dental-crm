import React, { useId } from "react";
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
import "./diplomaSheet.css";

export interface PediatricBraveryDiplomaPreviewProps {
	readonly effectiveClinicName: string;
	readonly heroName?: string | undefined;
	/** Backward-compatible fallback prop; any legacy "Герой:" prefix is stripped cleanly. */
	readonly heroDisplay?: string | undefined;
	readonly patientAgeYears?: number | undefined;
	readonly praiseText: string;
	readonly doctorName?: string | undefined;
	/** Backward-compatible fallback prop; any legacy "Доктор:" prefix is stripped cleanly. */
	readonly doctorDisplay?: string | undefined;
	readonly effectiveDate: string;
	readonly diplomaNumber?: string | undefined;
	readonly themeId?: BraveryDiplomaThemeId | undefined;
}

const SEAL_SCALLOP_PATH = (() => {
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
})();

const ThemeEmblemSvg: React.FC<{
	readonly theme: BraveryDiplomaTheme;
	readonly uid: string;
}> = ({ theme, uid }) => {
	const gradId = `${uid}-emblem-grad`;
	return (
		<svg
			viewBox="0 0 64 64"
			fill="none"
			aria-hidden="true"
			className="dente-diploma-emblem shrink-0"
		>
			<defs>
				<linearGradient id={gradId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
					<stop offset="0%" stopColor="#fbbf24" />
					<stop offset="55%" stopColor={theme.gold} />
					<stop offset="100%" stopColor={theme.accent} />
				</linearGradient>
			</defs>
			<circle cx="32" cy="32" r="29" fill={theme.goldSoft} stroke={theme.borderOuter} strokeWidth="1.5" />
			<circle cx="32" cy="32" r="24" fill={theme.paperBg} stroke={theme.borderInner} strokeWidth="1" strokeDasharray="2.5 2.5" />

			{theme.id === "fairy" && (
				<g>
					<path
						d="M23 23 C20 23 18 26 18 30 C18 35 20.5 39 21.8 44.5 C22.3 46.8 24.5 47 25.7 45 C27 42.6 29 39.2 32 39.2 C35 39.2 37 42.6 38.3 45 C39.5 47 41.7 46.8 42.2 44.5 C43.5 39 46 35 46 30 C46 26 44 23 41 23 C38.5 23 36.2 24.6 32 24.6 C27.8 24.6 25.5 23 23 23 Z"
						fill={theme.accentSoft}
						stroke={theme.accent}
						strokeWidth="2"
						strokeLinejoin="round"
					/>
					<path
						d="M27.5 31.5 C29.2 33.8 34.8 33.8 36.5 31.5"
						stroke={theme.accentText}
						strokeWidth="2"
						strokeLinecap="round"
					/>
					<path d={SPARK_STAR_PATH} transform="translate(38 10) scale(0.62)" fill={`url(#${gradId})`} />
					<path d={SPARK_STAR_PATH} transform="translate(12 13) scale(0.4)" fill={theme.gold} />
				</g>
			)}

			{theme.id === "space" && (
				<g>
					<ellipse
						cx="32"
						cy="34"
						rx="21"
						ry="8"
						transform="rotate(-22 32 34)"
						stroke={theme.gold}
						strokeWidth="1.4"
						strokeOpacity="0.7"
					/>
					<path
						d="M32 14 C38 20 40 28 38.5 37 L25.5 37 C24 28 26 20 32 14 Z"
						fill={theme.accentSoft}
						stroke={theme.accent}
						strokeWidth="1.8"
						strokeLinejoin="round"
					/>
					<circle cx="32" cy="27" r="3.6" fill={theme.goldSoft} stroke={theme.gold} strokeWidth="1.5" />
					<path d="M25.5 33 L20.5 39 L26.5 38 Z" fill={theme.gold} />
					<path d="M38.5 33 L43.5 39 L37.5 38 Z" fill={theme.gold} />
					<path d="M29 39 L32 47 L35 39 Z" fill={`url(#${gradId})`} />
					<path d={SPARK_STAR_PATH} transform="translate(13 15) scale(0.38)" fill={theme.gold} />
					<path d={SPARK_STAR_PATH} transform="translate(42 16) scale(0.36)" fill={theme.accent} />
				</g>
			)}

			{theme.id === "lion" && (
				<g>
					<path
						d="M20 21 L44 21 L44 33 C44 41 38 46.5 32 49 C26 46.5 20 41 20 33 Z"
						fill={theme.goldSoft}
						stroke={theme.borderOuter}
						strokeWidth="1.8"
						strokeLinejoin="round"
					/>
					<path
						d="M22.5 20 L25 14 L29 18 L32 13 L35 18 L39 14 L41.5 20 Z"
						fill={`url(#${gradId})`}
						stroke={theme.goldDeep}
						strokeWidth="1.2"
						strokeLinejoin="round"
					/>
					<svg x="24" y="25" width="16" height="16" viewBox="0 0 24 24">
						<polygon points={STAR_POLYGON_POINTS} fill={theme.accent} />
					</svg>
				</g>
			)}
		</svg>
	);
};

const SealMedalSvg: React.FC<{
	readonly theme: BraveryDiplomaTheme;
	readonly uid: string;
}> = ({ theme, uid }) => {
	const goldGradId = `${uid}-seal-gold`;
	const ringGradId = `${uid}-seal-ring`;
	const arcTopId = `${uid}-seal-arc-top`;

	return (
		<svg
			viewBox="0 0 88 94"
			fill="none"
			aria-hidden="true"
			className="dente-diploma-seal shrink-0"
		>
			<defs>
				<linearGradient id={goldGradId} x1="12" y1="8" x2="76" y2="74" gradientUnits="userSpaceOnUse">
					<stop offset="0%" stopColor="#fde68a" />
					<stop offset="45%" stopColor="#f59e0b" />
					<stop offset="100%" stopColor="#b45309" />
				</linearGradient>
				<linearGradient id={ringGradId} x1="20" y1="16" x2="68" y2="64" gradientUnits="userSpaceOnUse">
					<stop offset="0%" stopColor={theme.accent} />
					<stop offset="100%" stopColor={theme.accentText} />
				</linearGradient>
				{/* Center radius ~17.5px sits right in the middle of the 14.5..22px colored ring */}
				<path id={arcTopId} d="M 26.8 43 A 17.5 17.5 0 1 1 61.2 43" />
			</defs>

			<path d="M31 64 L23 89 L33 83 L39 90 L42 66 Z" fill={theme.accent} stroke={theme.borderOuter} strokeWidth="1" />
			<path d="M57 64 L65 89 L55 83 L49 90 L46 66 Z" fill={theme.accentText} stroke={theme.borderOuter} strokeWidth="1" />

			<path d={SEAL_SCALLOP_PATH} fill={`url(#${goldGradId})`} stroke={theme.goldDeep} strokeWidth="1.2" />
			<circle cx="44" cy="40" r="24.5" fill={theme.paperBg} stroke={theme.goldDeep} strokeWidth="1" />
			<circle cx="44" cy="40" r="22" fill={`url(#${ringGradId})`} />
			<circle cx="44" cy="40" r="14.2" fill={theme.paperBg} stroke="#fde68a" strokeWidth="1.2" />

			<text
				fill="#fffdf7"
				fontSize="4.9"
				fontWeight="700"
				letterSpacing="0.85"
				fontFamily="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
			>
				<textPath href={`#${arcTopId}`} startOffset="50%" textAnchor="middle">
					ОТВАГА • УЛЫБКА
				</textPath>
			</text>

			<circle cx="29.5" cy="51.5" r="1.15" fill="#fde68a" />
			<circle cx="58.5" cy="51.5" r="1.15" fill="#fde68a" />

			<svg x="33" y="29" width="22" height="22" viewBox="0 0 24 24">
				<polygon points={STAR_POLYGON_POINTS} fill={`url(#${goldGradId})`} stroke={theme.goldDeep} strokeWidth="0.9" />
			</svg>
		</svg>
	);
};

const CornerOrnamentSvg: React.FC<{
	readonly className: string;
	readonly theme: BraveryDiplomaTheme;
}> = ({ className, theme }) => (
	<svg viewBox="0 0 44 44" fill="none" aria-hidden="true" className={className}>
		<path d={CORNER_ORNAMENT_PATHS.outerScroll} stroke={theme.borderOuter} strokeWidth="1.6" strokeLinecap="round" />
		<path d={CORNER_ORNAMENT_PATHS.innerScroll} stroke={theme.borderInner} strokeWidth="1.2" strokeLinecap="round" />
		<path d={CORNER_ORNAMENT_PATHS.flourishA} stroke={theme.borderOuter} strokeWidth="1.1" strokeLinecap="round" />
		<path d={CORNER_ORNAMENT_PATHS.flourishB} stroke={theme.borderInner} strokeWidth="1" strokeLinecap="round" strokeOpacity="0.7" />
		<path d={CORNER_ORNAMENT_PATHS.flourishC} stroke={theme.borderInner} strokeWidth="1" strokeLinecap="round" strokeOpacity="0.7" />
		<path d={SPARK_STAR_PATH} transform="translate(8 8) scale(0.45)" fill={theme.gold} />
	</svg>
);

export const PediatricBraveryDiplomaPreview: React.FC<PediatricBraveryDiplomaPreviewProps> = ({
	effectiveClinicName,
	heroName,
	heroDisplay,
	patientAgeYears,
	praiseText,
	doctorName,
	doctorDisplay,
	effectiveDate,
	diplomaNumber,
	themeId,
}) => {
	const rawUid = useId();
	const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");
	const theme = getBraveryDiplomaTheme(themeId);

	const cleanHeroName = stripHeroPrefix(heroName ?? heroDisplay ?? "") || "Юный пациент";
	const cleanDoctorName = stripDoctorPrefix(doctorName ?? doctorDisplay ?? "") || "Врач-стоматолог";
	const hasAgeInName = /\(\s*\d+\s*(?:год|года|лет)/i.test(cleanHeroName);
	const ageTag = !hasAgeInName && typeof patientAgeYears === "number" && patientAgeYears > 0
		? ` · ${patientAgeYears} ${patientAgeYears % 10 === 1 && patientAgeYears % 100 !== 11 ? "год" : patientAgeYears % 10 >= 2 && patientAgeYears % 10 <= 4 && (patientAgeYears % 100 < 10 || patientAgeYears % 100 >= 20) ? "года" : "лет"}`
		: "";

	const guillochePatternId = `${uid}-guilloche`;
	const starGradId = `${uid}-star-grad`;

	return (
		<div
			className="dente-diploma-sheet"
			data-diploma-theme={theme.id}
			data-preserve-white="true"
			data-testid="diploma-certificate-preview"
		>
			{/* Layer 1: Guilloche background pattern + watermark rosette */}
			<svg className="dente-diploma-bg-svg" viewBox="0 0 800 560" preserveAspectRatio="none" aria-hidden="true">
				<defs>
					<pattern id={guillochePatternId} width="48" height="48" patternUnits="userSpaceOnUse">
						<path
							d="M0 24 Q12 6 24 24 T48 24 M0 24 Q12 42 24 24 T48 24"
							fill="none"
							stroke={theme.borderOuter}
							strokeWidth="0.7"
							strokeOpacity="0.09"
						/>
						<circle cx="24" cy="24" r="1.2" fill={theme.accent} fillOpacity="0.08" />
					</pattern>
					<linearGradient id={starGradId} x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
						<stop offset="0%" stopColor="#fde68a" />
						<stop offset="50%" stopColor="#f59e0b" />
						<stop offset="100%" stopColor="#d97706" />
					</linearGradient>
				</defs>
				<rect width="800" height="560" fill={`url(#${guillochePatternId})`} />
				<g transform="translate(400 280)" opacity="0.065">
					<circle r="135" fill="none" stroke={theme.borderOuter} strokeWidth="1.4" strokeDasharray="5 5" />
					<circle r="105" fill="none" stroke={theme.accent} strokeWidth="1.2" />
					<circle r="72" fill="none" stroke={theme.borderOuter} strokeWidth="1" />
				</g>
			</svg>

			{/* Layer 2: 4 Vector Corner Ornaments */}
			<CornerOrnamentSvg className="dente-diploma-corner dente-diploma-corner--tl" theme={theme} />
			<CornerOrnamentSvg className="dente-diploma-corner dente-diploma-corner--tr" theme={theme} />
			<CornerOrnamentSvg className="dente-diploma-corner dente-diploma-corner--bl" theme={theme} />
			<CornerOrnamentSvg className="dente-diploma-corner dente-diploma-corner--br" theme={theme} />

			{/* Layer 3: Certificate Typography & Honors */}
			<div data-testid="diploma-preview-card" className="dente-diploma-content">
				<div className="dente-diploma-top-row">
					<div className="dente-diploma-clinic">
						<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
							<path d={SPARK_STAR_PATH} fill={theme.accent} />
						</svg>
						<span>{effectiveClinicName}</span>
					</div>
					{diplomaNumber ? (
						<span className="dente-diploma-serial">№ {diplomaNumber}</span>
					) : null}
				</div>

				<ThemeEmblemSvg theme={theme} uid={uid} />

				<div className="flex flex-col items-center gap-1">
					<h2 className="dente-diploma-title">Диплом за храбрость</h2>
					<p className="dente-diploma-subtitle">{theme.subtitleRu}</p>
				</div>

				<svg width="210" height="14" viewBox="0 0 210 14" fill="none" aria-hidden="true">
					<line x1="6" y1="7" x2="90" y2="7" stroke={theme.borderOuter} strokeWidth="1" strokeOpacity="0.7" />
					<line x1="120" y1="7" x2="204" y2="7" stroke={theme.borderOuter} strokeWidth="1" strokeOpacity="0.7" />
					<path d={SPARK_STAR_PATH} transform="translate(97 -1) scale(0.66)" fill={theme.gold} />
				</svg>

				<p className="dente-diploma-lead">Настоящим дипломом награждается</p>

				<div className="dente-diploma-recipient-ribbon">
					<span className="dente-diploma-recipient-name">
						{cleanHeroName}
						{ageTag ? <span className="font-normal text-[0.72em] opacity-80">{ageTag}</span> : null}
					</span>
				</div>

				<p className="dente-diploma-praise">{praiseText}</p>

				<div className="dente-diploma-honors">
					<div className="inline-flex items-center gap-1" aria-hidden="true">
						{[0, 1, 2, 3, 4].map((idx) => (
							<svg key={idx} width="14" height="14" viewBox="0 0 24 24" fill="none">
								<polygon points={STAR_POLYGON_POINTS} fill={`url(#${starGradId})`} />
							</svg>
						))}
					</div>
					<span>{theme.badgeRu}</span>
				</div>

				{/* Noble Signature Footer (Zero Dashed Coupons, Zero Redundant Caption) */}
				<div className="dente-diploma-footer">
					<div className="dente-diploma-sign-col dente-diploma-sign-col--left">
						<span className="dente-diploma-sign-value">{cleanDoctorName}</span>
						<span className="dente-diploma-sign-caption">Подпись врача</span>
					</div>

					<SealMedalSvg theme={theme} uid={uid} />

					<div className="dente-diploma-sign-col dente-diploma-sign-col--right">
						<span className="dente-diploma-sign-value whitespace-nowrap">{effectiveDate}</span>
						<span className="dente-diploma-sign-caption">Дата награждения</span>
					</div>
				</div>
			</div>
		</div>
	);
};
