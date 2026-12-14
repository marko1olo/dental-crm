import { photoTriageResultSchema, type PhotoTriageResult } from "@dental/shared";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PHOTO_BRIDGE_QUEUE = "photo_bridge_session";
export const MAX_PHOTO_UPLOAD_BYTES = 25 * 1024 * 1024;

export interface PhotoBridgeUploadedItem {
	id: string;
	slotId: string;
	url: string;
	fileName: string;
	mimeType: string;
	sizeBytes: number;
	uploadedAt: string;
	idempotencyKey?: string | undefined;
	triage?: PhotoTriageResult | undefined;
}

export interface PhotoBridgeSessionSlot {
	id: string;
	titleRu: string;
	shortLabelRu: string;
	category?: string | undefined;
	descriptionRu?: string | undefined;
}

export type PhotoBridgeSession = {
	token: string;
	organizationId: string;
	patientId: string;
	patientInitials: string;
	visitId?: string | null | undefined;
	presetId: string;
	slots?: PhotoBridgeSessionSlot[] | undefined;
	createdAt: number;
	expiresAt: number;
	photos: PhotoBridgeUploadedItem[];
};

export const photoBridgeUploadedItemSchema = z.object({
	id: z.string(),
	slotId: z.string(),
	url: z.string(),
	fileName: z.string(),
	mimeType: z.string(),
	sizeBytes: z.number(),
	uploadedAt: z.string(),
	idempotencyKey: z.string().optional(),
	triage: photoTriageResultSchema.optional(),
});

export const photoBridgeSessionSchema = z.object({
	token: z.string().min(1),
	organizationId: z.string(),
	patientId: z.string(),
	patientInitials: z.string(),
	visitId: z.string().nullable().optional(),
	presetId: z.string(),
	slots: z
		.array(
			z.object({
				id: z.string(),
				titleRu: z.string(),
				shortLabelRu: z.string(),
				category: z.string().optional(),
				descriptionRu: z.string().optional(),
			}),
		)
		.optional(),
	createdAt: z.number(),
	expiresAt: z.number(),
	photos: z.array(photoBridgeUploadedItemSchema),
});

export const createSessionSchema = z
	.object({
		patientId: z.string().min(1),
		visitId: z.string().optional().nullable(),
		presetId: z.string().optional().default("express_6_slots"),
		slots: z
			.array(
				z
					.object({
						id: z.string(),
						titleRu: z.string(),
						shortLabelRu: z.string(),
						category: z.string().optional(),
						descriptionRu: z.string().optional(),
					})
					.strict(),
			)
			.optional(),
	})
	.strict();

export const tokenParamSchema = z
	.object({
		token: z.string().min(8).max(128).regex(/^[a-zA-Z0-9_-]+$/),
	})
	.strict();

export const uploadQuerySchema = z
	.object({
		slotId: z.string().min(1).max(64).optional(),
	})
	.strict();

export const jsonPhotoPayloadSchema = z
	.object({
		dataUrl: z.string().max(25 * 1024 * 1024).optional(),
		imageUrl: z.string().max(25 * 1024 * 1024).optional(),
		imageBase64: z.string().max(25 * 1024 * 1024).optional(),
		slotId: z.union([z.string().max(64), z.number()]).optional(),
		fileName: z.string().max(255).optional(),
		filename: z.string().max(255).optional(),
	})
	.strict();

export const ALLOWED_IMAGE_EXTENSIONS = new Set([
	".webp",
	".jpg",
	".jpeg",
	".png",
	".heic",
	".heif",
]);

export const MIME_TO_EXTENSION: Record<string, string> = {
	"image/webp": ".webp",
	"image/jpeg": ".jpg",
	"image/jpg": ".jpg",
	"image/png": ".png",
	"image/heic": ".heic",
	"image/heif": ".heif",
};

export interface MultipartPart {
	type: "field" | "file";
	fieldname: string;
	value?: unknown;
	file: NodeJS.ReadableStream & { truncated?: boolean };
	filename?: string;
	mimetype?: string;
}

export interface FastifyWithMultipart {
	parts?: (opts?: {
		limits?: { fileSize?: number; fieldSize?: number; files?: number; fields?: number };
	}) => AsyncIterableIterator<MultipartPart>;
}

export function hasMultipartParts(
	req: FastifyRequest,
): req is FastifyRequest & { parts: NonNullable<FastifyWithMultipart["parts"]> } {
	return "parts" in req && typeof req.parts === "function";
}
