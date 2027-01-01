import React from "react";
import type { Tooth46ContainerProps } from "../../tooth46Types";
import { DEFAULT_TOOTH46_LAYERS } from "../../tooth46Types";
import { Tooth46ShaderDefs } from "../../Tooth46ShaderDefs";
import { ToothStatusBadge } from "../../ToothStatusBadge";
import { getCrownFill } from "../../Tooth46CrownMaps";
import { useClinicLocale } from "../../../../../i18n/ClinicLocaleContext";
import {
	resolveToothAnatomicalAriaLabel,
	scopeOdontogramId,
	ToothNumberContext,
	useOdontogramIdPrefix,
} from "../../OdontogramSharedDefsContext";
import {
	getPediatricEnamelFillId,
	getRootDentinFillId,
	getToothCejStroke,
	getToothFissureStroke,
	getToothStroke,
	TOOTH_STROKE_WIDTH,
} from "../../toothNaturalPalette";
import type { AnatomicalTemplateData, RootResorptionStage } from "../../../anatomicalGeometriesTypes";
import {
	PEDIATRIC_UPPER_MOLAR_GEOMETRY,
	PEDIATRIC_LOWER_MOLAR_GEOMETRY,
	getPhysiologicalRootResorptionGeometry,
} from "../../../anatomicalPediatricGeometries";
import {
	UPPER_INCISOR_GEOMETRY,
	UPPER_CANINE_GEOMETRY,
	LOWER_INCISOR_GEOMETRY,
	LOWER_CANINE_GEOMETRY,
} from "../../../anatomicalPediatric/resorptionFallbackGeometries";

export function getPediatricGeometry(num: number): AnatomicalTemplateData {
	const pos = num % 10;
	const quadrant = Math.floor(num / 10);
	const isTop = quadrant === 5 || quadrant === 6;

	if (pos === 4 || pos === 5) {
		return isTop ? PEDIATRIC_UPPER_MOLAR_GEOMETRY : PEDIATRIC_LOWER_MOLAR_GEOMETRY;
	}
	if (pos === 3) {
		return isTop ? UPPER_CANINE_GEOMETRY : LOWER_CANINE_GEOMETRY;
	}
	return isTop ? UPPER_INCISOR_GEOMETRY : LOWER_INCISOR_GEOMETRY;
}

export const PediatricToothContainer: React.FC<
	Tooth46ContainerProps & { toothNumber?: number; isFlipped?: boolean }
> = ({
	isDark = false,
	zoom = 1,
	layers = DEFAULT_TOOTH46_LAYERS,
	presetId,
	className,
	style,
	badgeRadius,
	badgeCy,
	showBadge = true,
	toothNumber = 54,
	isFlipped: isFlippedProp,
	onClick,
}) => {
	const { t, formatTooth } = useClinicLocale();
	const a = { ...DEFAULT_TOOTH46_LAYERS, ...layers };
	if (showBadge === false) a.showBadge = false;

	const num = toothNumber;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const quadrant = Math.floor(num / 10);
	const isTop = quadrant === 5 || quadrant === 6;
	const isFlipped = isFlippedProp ?? (quadrant === 6 || quadrant === 7);

	const geom = getPediatricGeometry(num);

	const isUpperMolar = isTop && (num % 10 === 4 || num % 10 === 5);
	const r = badgeRadius ?? (isUpperMolar ? 8.0 : 14);
	const cy = badgeCy ?? (isUpperMolar ? 8.0 : isTop ? (r > 10 ? 16.0 : 14.0) : (r > 10 ? 176.0 : 160.0));
	const baseHeight = 218;
	const viewBox = "0 0 100 218";

	const stroke = getToothStroke(isDark);
	const cejStroke = getToothCejStroke(isDark);
	const fissureStroke = getToothFissureStroke(isDark);
	const enamelFill = `url(#${sid(getPediatricEnamelFillId(isDark))})`;
	const rootFill = `url(#${sid(getRootDentinFillId(isDark))})`;

	const isMetalCrown = a.crownMaterial === "metal";
	const isZirconiaCrown = Boolean(a.zirconiaCrown || a.crownMaterial === "zirconia");
	const isCrown = Boolean(isZirconiaCrown || isMetalCrown || a.crownMaterial);
	const crownFill = isMetalCrown
		? `url(#${sid("dente-crown-metal")})`
		: a.crownMaterial
			? getCrownFill(a.crownMaterial, prefix, isDark)
			: `url(#${sid(isDark ? "dente-zirconia-crown-dark" : "dente-zirconia-crown")})`;

	// Физиологическая резорбция корней
	const resorptionStage: RootResorptionStage = a.rootResorptionStage ?? (a.periapicalCondition === "resorption" ? 50 : 0);
	const resorptionGeom = getPhysiologicalRootResorptionGeometry(num, resorptionStage);
	const activeRootPath = resorptionGeom.isResorbed && resorptionGeom.rootPath
		? resorptionGeom.rootPath
		: geom.root;

	const isEndo = Boolean(a.canals || a.pulp);

	return (
		<ToothNumberContext.Provider value={num}>
			<svg
				viewBox={viewBox}
				width={100 * zoom}
				height={baseHeight * zoom}
				{...(className ? { className } : {})}
				style={{ display: "block", overflow: "visible", cursor: onClick ? "pointer" : "default", ...(style ?? {}) }}
				aria-label={resolveToothAnatomicalAriaLabel(t, formatTooth(num), true)}
				role="img"
				onClick={onClick}
			>
			<Tooth46ShaderDefs toothNumber={num} />
			<defs>
				<clipPath id={sid(`ped-${num}-crown-clip`)}>
					<path d={geom.crown} />
				</clipPath>
				<clipPath id={sid(`ped-${num}-endo-clip`)}>
					<path d={geom.crown} />
					<path d={activeRootPath} />
				</clipPath>
			</defs>
			<g transform={isTop ? (isFlipped ? "translate(100, 32) scale(-1, 1)" : "translate(0, 32)") : (isFlipped ? "translate(100, 0) scale(-1, 1)" : undefined)}>
				{/* 1. Периапикальная зона / верхушечные очаги */}
				{a.periapicalHalo && (
					<g data-testid="pediatric-periapical-halo">
						{geom.apexHalos.map((apex, i) => (
							<circle
								key={`apex-halo-${i}-${apex.x}-${apex.y}`}
								cx={apex.x}
								cy={apex.y}
								r={8}
								fill={isDark ? "rgba(239, 68, 68, 0.35)" : "rgba(220, 38, 38, 0.25)"}
								stroke={isDark ? "rgba(248, 113, 113, 0.8)" : "rgba(239, 68, 68, 0.7)"}
								strokeWidth={1.2}
							/>
						))}
					</g>
				)}

				{/* 2. Корневая система молочного зуба с физиологической резорбцией */}
				{a.roots && !a.missing && (
					<g data-testid="pediatric-roots" opacity={resorptionGeom.isResorbed ? resorptionGeom.opacity : 1.0}>
						<path
							d={activeRootPath}
							fill={rootFill}
							stroke={stroke}
							strokeWidth={TOOTH_STROKE_WIDTH}
							strokeLinejoin="round"
						/>
						{/* Анатомическая пришеечная граница CEJ */}
						{geom.cej && (
							<>
								<path
									d={geom.cej}
									fill="none"
									stroke={`url(#${sid(isDark ? "dente-cej-feather-blend-dark" : "dente-cej-feather-blend")})`}
									strokeWidth={7}
									strokeLinecap="round"
									opacity={0.55}
								/>
								<path
									d={geom.cej}
									fill="none"
									stroke={cejStroke}
									strokeWidth={0.65}
									strokeLinecap="round"
									opacity={0.75}
								/>
							</>
						)}
					</g>
				)}

				{/* 3. Анатомическая коронка молочного зуба */}
				{(a.crown || isCrown) && !a.missing && (
					<g data-testid="pediatric-crown">
						<path
							d={geom.crown}
							fill={isCrown ? crownFill : enamelFill}
							stroke={isMetalCrown ? (isDark ? "rgba(203, 213, 225, 0.85)" : "rgba(71, 85, 105, 0.60)") : stroke}
							strokeWidth={isMetalCrown ? 1.2 : 0.6}
							strokeLinejoin="round"
						/>
						{!isCrown && (
							<>
								<path
									d={geom.crown}
									fill={`url(#${sid(isDark ? "dente-proximal-contour-dark" : "dente-proximal-contour")})`}
									pointerEvents="none"
								/>
								<path
									d={geom.crown}
									fill={`url(#${sid(isDark ? "dente-enamel-specular-dark" : "dente-enamel-specular")})`}
									pointerEvents="none"
								/>
							</>
						)}
						{/* Окклюзионные фиссуры молочного зуба */}
						{geom.fissures && !isCrown && (
							<path
								d={geom.fissures}
								fill="none"
								stroke={fissureStroke}
								strokeWidth={0.75}
								strokeLinecap="round"
							/>
						)}
					</g>
				)}

				{/* 4. Пульпа и корневые каналы молочного зуба (unified crown + root silhouette clip, 0 gaps) */}
				{isEndo && !a.missing && (
					<g data-testid="pediatric-endo">
						<g clipPath={`url(#${sid(`ped-${num}-endo-clip`)})`}>
							{(resorptionGeom.isResorbed ? resorptionGeom.canals : geom.canals).map((c) => (
								<path
									key={`canal-${c.id}`}
									d={c.path}
									fill="none"
									stroke={a.guttaPercha ? "#f43f5e" : "#fb7185"}
									strokeWidth={2.0}
									strokeLinecap="round"
								/>
							))}
						</g>
						{geom.pulpChamber && a.pulp && (
							<path
								d={geom.pulpChamber}
								fill={a.guttaPercha ? `url(#${sid("dente-guttapercha-cone")})` : "rgba(244, 63, 94, 0.85)"}
								stroke="rgba(225, 29, 72, 0.9)"
								strokeWidth={1}
							/>
						)}
					</g>
				)}

				{/* 5. Патологии: кариес молочного зуба */}
				{a.caries && !isCrown && !a.missing && (
					<g data-testid="pediatric-caries" clipPath={`url(#${sid(`ped-${num}-crown-clip`)})`}>
						{(() => {
							const surfs = geom.surfaces;
							const cType = a.cariesType;
							const paths: string[] = [];
							if (cType === "class2_mo") {
								if (surfs.O) paths.push(surfs.O);
								if (surfs.M) paths.push(surfs.M);
							} else if (cType === "class2_do") {
								if (surfs.O) paths.push(surfs.O);
								if (surfs.D) paths.push(surfs.D);
							} else if (cType === "class2_mod") {
								if (surfs.O) paths.push(surfs.O);
								if (surfs.M) paths.push(surfs.M);
								if (surfs.D) paths.push(surfs.D);
							} else if (cType === "class2_m" || a.cariesSurface === "M" || a.cariesSurface === "mesial") {
								if (surfs.M) paths.push(surfs.M);
							} else if (cType === "class2_d" || a.cariesSurface === "D" || a.cariesSurface === "distal") {
								if (surfs.D) paths.push(surfs.D);
							} else if (cType === "class5" || a.cervicalCaries) {
								if (surfs.C) paths.push(surfs.C);
								else if (surfs.V) paths.push(surfs.V);
							} else {
								if (surfs.O) paths.push(surfs.O);
							}
							return paths.map((p, idx) => (
								<path
									key={`pediatric-caries-surf-${idx}`}
									d={p}
									fill="rgba(180, 83, 9, 0.85)"
									stroke="rgba(120, 53, 15, 0.9)"
									strokeWidth={1.2}
								/>
							));
						})()}
					</g>
				)}

				{/* 6. Реставрация: композитная пломба молочного зуба (Wheeler MODBL-изоляция) */}
				{a.composite && !isCrown && !a.missing && (
					<g data-testid="pediatric-composite" clipPath={`url(#${sid(`ped-${num}-crown-clip`)})`}>
						{(() => {
							const surfs = geom.surfaces;
							const paths: string[] = [];
							const compSurf = a.compositeSurface;
							const compSurfs = a.compositeSurfaces;

							const hasM = compSurf === "M" || compSurf === "mesial" || compSurfs?.includes("M");
							const hasD = compSurf === "D" || compSurf === "distal" || compSurfs?.includes("D");
							const isMO = compSurf === "MO" || (hasM && (compSurf?.includes("O") || compSurfs?.includes("O")));
							const isDO = compSurf === "DO" || (hasD && (compSurf?.includes("O") || compSurfs?.includes("O")));
							const isMOD = compSurf === "MOD" || (hasM && hasD && (compSurf?.includes("O") || compSurfs?.includes("O")));

							if (isMOD) {
								if (surfs.M) paths.push(surfs.M);
								if (surfs.O) paths.push(surfs.O);
								if (surfs.D) paths.push(surfs.D);
							} else if (isMO) {
								if (surfs.M) paths.push(surfs.M);
								if (surfs.O) paths.push(surfs.O);
							} else if (isDO) {
								if (surfs.D) paths.push(surfs.D);
								if (surfs.O) paths.push(surfs.O);
							} else if (hasM) {
								if (surfs.M) paths.push(surfs.M);
							} else if (hasD) {
								if (surfs.D) paths.push(surfs.D);
							} else {
								// Если кариес уже занимает окклюзионную поверхность, пломба изолируется на M
								if (a.caries && surfs.M) {
									paths.push(surfs.M);
								} else if (surfs.O) {
									paths.push(surfs.O);
								}
							}

							return paths.map((p, idx) => (
								<path
									key={`pediatric-comp-surf-${idx}`}
									d={p}
									fill={`url(#${sid("dente-composite-body")})`}
									stroke={stroke}
									strokeWidth={0.9}
								/>
							));
						})()}
					</g>
				)}

				{/* 7. Удаленный молочный зуб / физиологическая смена */}
				{a.missing && (
					<g data-testid="pediatric-missing" opacity={0.35}>
						<path
							d={geom.crown}
							fill="none"
							stroke={stroke}
							strokeWidth={1.2}
							strokeDasharray="3,3"
						/>
						{geom.root && (
							<path
								d={geom.root}
								fill="none"
								stroke={stroke}
								strokeWidth={1.2}
								strokeDasharray="3,3"
							/>
						)}
						<line x1={20} y1={20} x2={80} y2={140} stroke="#ef4444" strokeWidth={2.5} />
						<line x1={80} y1={20} x2={20} y2={140} stroke="#ef4444" strokeWidth={2.5} />
					</g>
				)}
			</g>

			{/* Статусный бейдж с номером зуба FDI */}
			{a.showBadge !== false && (
				<ToothStatusBadge
					presetId={presetId}
					layers={a}
					r={r}
					cy={cy}
					toothNumber={num}
				/>
			)}
		</svg>
		</ToothNumberContext.Provider>
	);
};

export const PediatricUpperIncisorContainer: React.FC<
	Tooth46ContainerProps & { toothNumber?: number; isFlipped?: boolean }
> = (props) => <PediatricToothContainer {...props} toothNumber={props.toothNumber ?? 51} />;

export const PediatricUpperCanineContainer: React.FC<
	Tooth46ContainerProps & { toothNumber?: number; isFlipped?: boolean }
> = (props) => <PediatricToothContainer {...props} toothNumber={props.toothNumber ?? 53} />;

export const PediatricUpperMolarContainer: React.FC<
	Tooth46ContainerProps & { toothNumber?: number; isFlipped?: boolean }
> = (props) => <PediatricToothContainer {...props} toothNumber={props.toothNumber ?? 54} />;

export const PediatricLowerIncisorContainer: React.FC<
	Tooth46ContainerProps & { toothNumber?: number; isFlipped?: boolean }
> = (props) => <PediatricToothContainer {...props} toothNumber={props.toothNumber ?? 71} />;

export const PediatricLowerCanineContainer: React.FC<
	Tooth46ContainerProps & { toothNumber?: number; isFlipped?: boolean }
> = (props) => <PediatricToothContainer {...props} toothNumber={props.toothNumber ?? 73} />;

export const PediatricLowerMolarContainer: React.FC<
	Tooth46ContainerProps & { toothNumber?: number; isFlipped?: boolean }
> = (props) => <PediatricToothContainer {...props} toothNumber={props.toothNumber ?? 74} />;
