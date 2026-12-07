import { z } from "zod";

export const AUDIO_ZONE_ROLES = [
	"off",
	"lounge",
	"reception",
	"cabinet",
	"custom",
] as const;

export type AudioZoneRole = (typeof AUDIO_ZONE_ROLES)[number];

export const AMBIENT_MOOD_CODES = [
	"morning_light",
	"calm_focus",
	"lounge_jazz",
	"ambient_spa",
	"pediatric_soft",
	"custom",
] as const;

export type AmbientMoodCode = (typeof AMBIENT_MOOD_CODES)[number];

export const AMBIENT_LICENSE_KINDS = [
	"google_lyria_commercial_free",
	"cc0",
	"proprietary_cleared",
	"clinic_custom",
] as const;

export type AmbientLicenseKind = (typeof AMBIENT_LICENSE_KINDS)[number];

export const AMBIENT_SOURCE_KINDS = [
	"builtin_royalty_free",
	"builtin_lyria_ai",
	"clinic_custom",
] as const;

export type AmbientSourceKind = (typeof AMBIENT_SOURCE_KINDS)[number];

export const AMBIENT_TRACK_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

export const AmbientMusicManifestTrackSchema = z
	.object({
		id: z.string().trim().min(1).max(120).regex(AMBIENT_TRACK_ID_RE),
		title: z.string().trim().min(1).max(200),
		artistLabel: z.string().trim().min(1).max(120),
		mood: z.enum(AMBIENT_MOOD_CODES),
		bpm: z.number().int().min(30).max(240).nullable(),
		durationSec: z.number().positive().max(3600),
		lufs: z.number().min(-60).max(0),
		licenseKind: z.enum(AMBIENT_LICENSE_KINDS),
		licenseNote: z.string().trim().max(500).optional(),
		sha256: z.string().regex(/^[0-9a-f]{64}$/i),
		opusFile: z.string().trim().min(1).max(240).nullable(),
		m4aFile: z.string().trim().min(1).max(240).nullable(),
		opusBytes: z.number().int().nonnegative().optional(),
		m4aBytes: z.number().int().nonnegative().optional(),
	})
	.strict()
	.refine((track) => track.opusFile !== null || track.m4aFile !== null, {
		message: "Track must provide at least one audio file (opusFile or m4aFile).",
	});

export type AmbientMusicManifestTrack = z.infer<typeof AmbientMusicManifestTrackSchema>;

export const AmbientMusicManifestSchema = z
	.object({
		schemaVersion: z.literal(1),
		generatedAt: z.string().datetime(),
		targetLufs: z.number().min(-30).max(-6),
		tracks: z.array(AmbientMusicManifestTrackSchema),
	})
	.strict();

export type AmbientMusicManifest = z.infer<typeof AmbientMusicManifestSchema>;

export type AmbientAudioEngineStatus =
	| "idle"
	| "loading"
	| "playing"
	| "paused"
	| "muted_by_mic"
	| "awaiting_user_gesture"
	| "error";

export type AmbientDuckingSource = "chime" | "phone_call";
export type AmbientMicLockSource = "dictation" | "manual";

export function createEmptyAmbientMusicManifest(
	nowIso = new Date().toISOString(),
): AmbientMusicManifest {
	return {
		schemaVersion: 1,
		generatedAt: nowIso,
		targetLufs: -18,
		tracks: [],
	};
}

export function safeParseAmbientMusicManifest(raw: unknown) {
	return AmbientMusicManifestSchema.safeParse(raw);
}

export function parseAmbientMusicManifest(raw: unknown): AmbientMusicManifest {
	return AmbientMusicManifestSchema.parse(raw);
}
