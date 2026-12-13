/**
 * Orthopedic & Restoration Geometry for Upper Canine Tooth 13 (Wheeler 2.0)
 * Post spans 2/3 of massive canine root canal (Y=40..114).
 */
import { TOOTH13_GEOMETRY } from "./tooth13GeometryConstants";

export const TOOTH13_RESTORATION_GEOMETRY = {
	zirconiaCrownPath: TOOTH13_GEOMETRY.crownMonolithPath,

	ferruleCollarPath:
		"M 31.0,116.0 " +
		"C 37.5,107.5 43.8,104.0 50.0,104.0 " +
		"C 56.2,104.0 62.5,107.5 69.0,116.0 " +
		"C 68.2,118.4 67.4,120.4 66.4,122.0 " +
		"C 61.0,114.5 55.5,111.0 50.0,111.0 " +
		"C 44.5,111.0 39.0,114.5 33.6,122.0 " +
		"C 32.6,120.4 31.8,118.4 31.0,116.0 Z",

	coreBuildUpPath:
		"M 33.0,119.5 " +
		"C 31.0,128.0 32.5,139.0 39.0,147.0 " +
		"C 44.5,152.0 50.5,153.0 56.5,150.0 " +
		"C 63.5,144.0 68.5,133.5 67.0,119.5 " +
		"C 61.5,113.0 55.8,110.5 50.0,110.5 " +
		"C 44.2,110.5 38.5,113.0 33.0,119.5 Z",

	caninePostPath:
		"M 46.6,40.0 " +
		"L 49.4,40.0 " +
		"C 50.2,64.0 51.4,89.0 52.6,114.0 " +
		"L 47.4,114.0 " +
		"C 47.1,89.0 46.8,64.0 46.6,40.0 Z",

	postSerrations: [
		{ y: 50, x1: 46.7, x2: 49.6 },
		{ y: 62, x1: 46.9, x2: 50.0 },
		{ y: 74, x1: 47.0, x2: 50.5 },
		{ y: 86, x1: 47.2, x2: 51.1 },
		{ y: 98, x1: 47.3, x2: 51.7 },
		{ y: 108, x1: 47.4, x2: 52.2 },
	],
} as const;
