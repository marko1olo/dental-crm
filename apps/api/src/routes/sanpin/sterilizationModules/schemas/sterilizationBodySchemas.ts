import { z } from "zod";

export const quickNormCycleSchema = z
	.object({
		regime: z.enum(["standard_134", "delicate_121", "prion_134", "quick_134", "flash_134"]).default("standard_134").optional(),
		autoclaveId: z.string().optional(),
		deviceName: z.string().optional(),
		packagingType: z.string().optional(),
		itemsDescription: z.string().optional(),
		packagesCount: z.number().int().min(0).max(100).optional(),
		batchSize: z.union([z.number(), z.string()]).optional(),
		temperatureCelsius: z.union([z.number(), z.string()]).optional(),
		pressureBar: z.union([z.number(), z.string()]).optional(),
		durationMin: z.union([z.number(), z.string()]).optional(),
		barcode: z.string().optional(),
		cycleName: z.string().optional(),
		shiftCycleName: z.string().optional(),
		indicatorType: z.string().optional(),
		indicatorClass: z.string().optional(),
		passedIndicator: z.boolean().optional(),
		biologicalTestResult: z.string().optional(),
		operatorId: z.string().nullable().optional(),
	})
	.strict();

export const sanpinCycleCreateSchema = z
	.object({
		cycleNumber: z.union([z.number(), z.string()]).optional(),
		deviceName: z.string().optional(),
		sterilizerId: z.string().optional(),
		autoclaveId: z.string().optional(),
		temperatureCelsius: z.union([z.number(), z.string()]).optional(),
		pressureBar: z.union([z.number(), z.string()]).optional(),
		durationMin: z.number().optional(),
		exposureMinutes: z.number().optional(),
		itemsDescription: z.string().optional(),
		itemsDescriptionRu: z.string().optional(),
		packagingType: z.string().optional(),
		passedIndicator: z.boolean().optional(),
		status: z.enum(["passed", "failed"]).optional(),
		barcode: z.string().optional(),
		indicatorType: z.string().optional(),
		operatorId: z.string().uuid().nullable().optional(),
	})
	.passthrough();
