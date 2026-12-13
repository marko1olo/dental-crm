/**
 * Orthopedic & Restoration Geometry for Upper First Premolar Tooth 14 (Wheeler 2.0)
 * Post spans 2/3 of separated palatal root canal (Y=50..112).
 */
import { TOOTH14_GEOMETRY } from "./tooth14GeometryConstants";

export const TOOTH14_RESTORATION_GEOMETRY = {
	zirconiaCrownPath: TOOTH14_GEOMETRY.crownMonolithPath,

	ferruleCollarPath:
		"M 27.0,115.0 " +
		"C 34.5,108.5 42.2,106.0 50.0,106.0 " +
		"C 57.8,106.0 65.5,108.5 73.0,115.0 " +
		"C 72.2,117.4 71.2,119.4 70.0,121.0 " +
		"C 63.8,115.0 56.8,112.5 50.0,112.5 " +
		"C 43.2,112.5 36.2,115.0 30.0,121.0 " +
		"C 28.8,119.4 27.8,117.4 27.0,115.0 Z",

	coreBuildUpPath:
		"M 29.5,118.5 " +
		"C 28.0,127.0 29.5,137.0 36.5,144.0 " +
		"C 43.0,147.5 50.0,148.0 57.0,146.0 " +
		"C 64.5,142.0 70.5,132.5 70.5,118.5 " +
		"C 64.0,113.5 57.0,111.5 50.0,111.5 " +
		"C 43.0,111.5 36.0,113.5 29.5,118.5 Z",

	// Post following palatal root axis (55.5,112 -> 61.2,50)
	palatalFiberPostPath:
		"M 59.8,50.0 " +
		"L 62.4,50.0 " +
		"C 60.4,72.0 58.4,92.0 56.8,112.0 " +
		"L 54.2,112.0 " +
		"C 56.0,92.0 58.0,72.0 59.8,50.0 Z",

	postSerrations: [
		{ y: 60, x1: 59.0, x2: 61.6 },
		{ y: 72, x1: 57.9, x2: 60.5 },
		{ y: 84, x1: 56.8, x2: 59.4 },
		{ y: 96, x1: 55.6, x2: 58.2 },
		{ y: 106, x1: 54.7, x2: 57.3 },
	],
} as const;
