/**
 * marketingPromoSchemas.ts — Zod-схемы валидации маркетинговых акций клиники.
 */

import { z } from "zod";
import { rublesToKopecks, kopecksToRubles } from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

function hasConflictingRubAndKopecks(
	raw: Record<string, unknown>,
	rubKey: string,
	kopKey: string,
): boolean {
	const rubVal = raw[rubKey];
	const kopVal = raw[kopKey];
	if (typeof rubVal !== "number" || !Number.isFinite(rubVal)) return false;
	if (typeof kopVal !== "number" || !Number.isFinite(kopVal) || !Number.isInteger(kopVal)) return false;
	return Math.abs(rublesToKopecks(rubVal) - kopVal) > 0;
}

const isoDateOnlyOrTimestampSchema = z
	.string()
	.trim()
	.refine((val) => {
		if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
			const [yStr, mStr, dStr] = val.split("-");
			const y = Number(yStr);
			const m = Number(mStr);
			const d = Number(dStr);
			if (m < 1 || m > 12 || d < 1) return false;
			return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
		}
		return !Number.isNaN(Date.parse(val));
	}, "Ожидается корректная ISO-дата");

export const promoStatsSchema = z.preprocess(
	(raw: unknown) => {
		if (!isPlainRecord(raw)) return raw;
		const obj: Record<string, unknown> = { ...raw };
		if (obj.revenueKopecks === undefined && typeof obj.revenueRub === "number") {
			obj.revenueKopecks = rublesToKopecks(obj.revenueRub);
		} else if (obj.revenueRub === undefined && typeof obj.revenueKopecks === "number") {
			obj.revenueRub = kopecksToRubles(obj.revenueKopecks);
		}
		if (obj.budgetSpentKopecks === undefined && typeof obj.budgetSpentRub === "number") {
			obj.budgetSpentKopecks = rublesToKopecks(obj.budgetSpentRub);
		} else if (obj.budgetSpentRub === undefined && typeof obj.budgetSpentKopecks === "number") {
			obj.budgetSpentRub = kopecksToRubles(obj.budgetSpentKopecks);
		}
		return obj;
	},
	z
		.object({
			reach: z.number().nonnegative().default(0),
			delivered: z.number().nonnegative().default(0),
			deliveredPercent: z.number().nonnegative().nullable().default(null),
			visits: z.number().nonnegative().default(0),
			conversionPercent: z.number().nonnegative().nullable().default(null),
			revenueRub: z.number().default(0),
			budgetSpentRub: z.number().default(0),
			revenueKopecks: z.number().int().default(0),
			budgetSpentKopecks: z.number().int().default(0),
			romiPercent: z.number().nullable().default(null),
		})
		.strict()
		.superRefine((data, ctx) => {
			if (hasConflictingRubAndKopecks(data, "revenueRub", "revenueKopecks")) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: "Конфликт значений revenueRub и revenueKopecks",
					path: ["revenueKopecks"],
				});
			}
			if (hasConflictingRubAndKopecks(data, "budgetSpentRub", "budgetSpentKopecks")) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: "Конфликт значений budgetSpentRub и budgetSpentKopecks",
					path: ["budgetSpentKopecks"],
				});
			}
		}),
);

export const promoTemplatesSchema = z
	.object({
		sms: z.string().min(1).optional(),
		whatsapp: z.string().min(1).optional(),
		telegram: z.string().min(1).optional(),
	})
	.strict();

export const marketingPromoSchema = z.preprocess(
	(raw: unknown) => {
		if (!isPlainRecord(raw)) return raw;
		const obj: Record<string, unknown> = { ...raw };
		if (obj.minInvoiceKopecks === undefined && typeof obj.minInvoiceRub === "number") {
			obj.minInvoiceKopecks = rublesToKopecks(obj.minInvoiceRub);
		} else if (obj.minInvoiceRub === undefined && typeof obj.minInvoiceKopecks === "number") {
			obj.minInvoiceRub = kopecksToRubles(obj.minInvoiceKopecks);
		}
		return obj;
	},
	z
		.object({
			id: z.string().min(1),
			title: z.string().min(1).max(200),
			badge: z.string().max(80).default("Акция"),
			status: z.enum(["active", "archived", "paused"]).default("active"),
			category: z.string().max(120).default(""),
			discountText: z.string().min(1).max(120),
			promoCode: z.string().min(1).max(60),
			validUntil: z.string().max(80).default(""),
			validUntilIso: isoDateOnlyOrTimestampSchema.nullable().optional(),
			minInvoiceRub: z.number().nonnegative().default(0),
			minInvoiceKopecks: z.number().int().nonnegative().default(0),
			description: z.string().max(1000).default(""),
			conditions: z.array(z.string()).default([]),
			stats: promoStatsSchema.default({
				reach: 0,
				delivered: 0,
				deliveredPercent: null,
				visits: 0,
				conversionPercent: null,
				revenueRub: 0,
				budgetSpentRub: 0,
				revenueKopecks: 0,
				budgetSpentKopecks: 0,
				romiPercent: null,
			}),
			templates: promoTemplatesSchema,
			recommendedSegment: z.string().default(""),
			createdAt: z.string().default(() => new Date().toISOString()),
		})
		.strict()
		.superRefine((data, ctx) => {
			if (hasConflictingRubAndKopecks(data, "minInvoiceRub", "minInvoiceKopecks")) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: "Конфликт значений minInvoiceRub и minInvoiceKopecks",
					path: ["minInvoiceKopecks"],
				});
			}
		}),
);

export type StoredMarketingPromo = z.infer<typeof marketingPromoSchema>;
