/**
 * Orthopedic & Restoration Geometry for Upper Lateral Incisor 12 (Wheeler 2.0)
 */
import { TOOTH12_GEOMETRY } from "./tooth12GeometryConstants";

export const TOOTH12_RESTORATION_GEOMETRY = {
	zirconiaCrownPath: TOOTH12_GEOMETRY.crownMonolithPath,

	ferruleCollarPath:
		"M 33.0,115.0 " +
		"C 39.0,107.2 44.5,104.0 50.0,104.0 " +
		"C 55.5,104.0 61.0,107.2 67.0,115.0 " +
		"C 66.2,117.4 65.4,119.4 64.4,121.0 " +
		"C 59.5,113.8 54.8,110.8 50.0,110.8 " +
		"C 45.2,110.8 40.5,113.8 35.6,121.0 " +
		"C 34.6,119.4 33.8,117.4 33.0,115.0 Z",

	coreBuildUpPath:
		"M 35.0,118.5 " +
		"C 33.2,126.5 34.0,136.0 39.0,142.0 " +
		"C 44.0,145.5 50.0,145.8 56.0,144.2 " +
		"C 61.8,140.5 66.5,132.0 65.0,118.5 " +
		"C 60.0,112.2 55.0,110.0 50.0,110.0 " +
		"C 45.0,110.0 40.0,112.2 35.0,118.5 Z",

	// Post spanning 2/3 of new curved lateral canal (Y=50..113)
	lateralPostPath:
		"M 45.4,50.0 " +
		"L 47.8,50.0 " +
		"C 48.8,71.0 50.2,92.0 51.6,113.0 " +
		"L 48.4,113.0 " +
		"C 47.4,92.0 46.2,71.0 45.4,50.0 Z",

	postSerrations: [
		{ y: 60, x1: 45.8, x2: 48.2 },
		{ y: 72, x1: 46.4, x2: 48.8 },
		{ y: 84, x1: 47.0, x2: 49.5 },
		{ y: 96, x1: 47.6, x2: 50.3 },
		{ y: 106, x1: 48.1, x2: 51.0 },
	],
} as const;
