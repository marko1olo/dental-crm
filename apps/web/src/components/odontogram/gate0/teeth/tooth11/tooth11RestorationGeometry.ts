/**
 * Orthopedic & Restoration Geometry for Upper Central Incisor 11 (Wheeler 2.0)
 * - Post set to 2/3 of new canal length (Y=48..112) along root axis.
 * - Ferrule collar hugging parabolic CEJ (Y=116 -> 104).
 * - Monolithic crown bound directly to TOOTH11_GEOMETRY.crownMonolithPath.
 */
import { TOOTH11_GEOMETRY } from "./tooth11GeometryConstants";

export const TOOTH11_RESTORATION_GEOMETRY = {
	zirconiaCrownPath: TOOTH11_GEOMETRY.crownMonolithPath,

	ferruleCollarPath:
		"M 30.0,116.0 " +
		"C 37.0,107.5 43.5,104.0 50.0,104.0 " +
		"C 56.5,104.0 63.0,107.5 70.0,116.0 " +
		"C 69.2,118.4 68.2,120.4 67.2,122.0 " +
		"C 61.5,114.5 55.8,111.0 50.0,111.0 " +
		"C 44.2,111.0 38.5,114.5 32.8,122.0 " +
		"C 31.8,120.4 30.8,118.4 30.0,116.0 Z",

	coreBuildUpPath:
		"M 31.5,119.5 " +
		"C 29.0,128.0 30.0,138.0 36.0,145.0 " +
		"C 42.5,149.0 50.0,149.5 58.0,148.0 " +
		"C 65.0,144.5 71.0,135.0 68.5,119.5 " +
		"C 62.5,113.0 56.5,110.5 50.0,110.5 " +
		"C 43.5,110.5 37.5,113.0 31.5,119.5 Z",

	// Post spanning 2/3 of new root canal length (Y=48..114)
	centralPostPath:
		"M 47.8,48.0 " +
		"L 50.6,48.0 " +
		"C 51.0,70.0 51.8,92.0 52.8,114.0 " +
		"L 47.2,114.0 " +
		"C 47.4,92.0 47.6,70.0 47.8,48.0 Z",

	postSerrations: [
		{ y: 58, x1: 47.7, x2: 50.9 },
		{ y: 70, x1: 47.6, x2: 51.2 },
		{ y: 82, x1: 47.5, x2: 51.6 },
		{ y: 94, x1: 47.4, x2: 52.0 },
		{ y: 106, x1: 47.3, x2: 52.4 },
	],
} as const;
