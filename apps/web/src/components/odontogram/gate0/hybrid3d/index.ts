export {
	buildBrokenRootEdgePath,
	buildCanalPath,
	buildCejCurvePath,
	buildCrownClipPath,
	buildEdentulousRidgePath,
	buildGingivaMistPath,
	buildMissingSocketOutlinePath,
	buildPlannedCrownOutlinePath,
	buildRootClipPath,
	getAllCanonical3dSpriteUrls,
	getCanonicalArchMidlineGapPx,
	getCanonicalCellWidthPx,
	getCrownDirection,
	getCrownHeightPx,
	getFurcationPoint,
	getNaturalScaledWidthPx,
	getPrimaryApex,
	getPulpChamberCenter,
	getPxPerMm,
	getSurfaceZones,
	getTooth3dAnchor,
	getVector25dCejSpec,
	isPediatricFdi,
	isRightQuadrantFdi,
	RASTER_3D_LOWER_BRIDGE_BRACKET_Y,
	RASTER_3D_LOWER_BRIDGE_CONNECTOR_Y,
	RASTER_3D_UPPER_BRIDGE_BRACKET_Y,
	RASTER_3D_UPPER_BRIDGE_CONNECTOR_Y,
	RASTER_3D_VIEWBOX_HEIGHT,
	RASTER_3D_VIEWBOX_TOP,
	sampleCejY,
	TOOTH_3D_ANCHOR_MAP,
	WHEELER_COMPACT_BREAKPOINT_PX,
	type OdontogramRenderMode,
	type Tooth3dApexSpec,
	type Tooth3dSpriteSpec,
	type Tooth3dSurfaceLetter,
	type Tooth3dSurfaceZone,
	type Vector25dCejSpec,
} from "./tooth3dAnchorManifest";

export {
	hasOdontogram3dSpriteFailed,
	isOdontogram3dSpritePreloaded,
	markOdontogram3dSpriteFailed,
	preloadOdontogram3dSprites,
	resetOdontogram3dSpriteCache,
} from "./preloadOdontogram3dSprites";

export {
	useOdontogram3dDisplayStore,
	type Odontogram3dDisplayState,
} from "./odontogram3dDisplayStore";

export {
	Raster3dBridgeLayer,
	Raster3dImplantOverlay,
	Raster3dPathologyOverlay,
	Raster3dPeriapicalBackLayer,
	Raster3dPerioAndGingivaOverlay,
	resolveRaster3dClinicalModel,
	type MaterialVisual,
	type Raster3dClinicalModel,
	type Raster3dLayerComponentProps,
} from "./Raster3dPathologyOverlay";

export {
	Raster3dToothLayer,
	type Raster3dToothLayerProps,
} from "./Raster3dToothLayer";

export {
	Vector25dParityOverlay,
	type Vector25dParityOverlayProps,
} from "./Vector25dParityOverlay";
