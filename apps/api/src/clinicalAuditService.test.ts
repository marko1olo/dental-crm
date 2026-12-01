import assert from "node:assert";
import { describe, test } from "node:test";
import type { FastifyRequest } from "fastify";
import {
	auditFromRequest,
	type ClinicalAuditInput,
	type ClinicalAuditInsertExecutor,
} from "./clinicalAuditService.js";

function createMockRequest(
	headers: Record<string, string>,
	ip?: string,
): Pick<FastifyRequest, "headers" | "ip"> {
	return { headers, ip: ip ?? "" };
}

type AuditCapturedRow = Omit<ClinicalAuditInput, "tx"> & {
	userId: string | null;
	patientId: string | null;
	ipAddress: string | null;
	userAgent: string | null;
};

function createStubTx(onValues: (vals: AuditCapturedRow) => void): ClinicalAuditInsertExecutor {
	return {
		insert: (() => ({
			values: (vals: AuditCapturedRow) => {
				onValues(vals);
				return Promise.resolve();
			},
		})) as unknown as ClinicalAuditInsertExecutor["insert"],
	};
}

describe("auditFromRequest", () => {
	test("extracts ip and user-agent from fastify request when both headers are present", async () => {
		let capturedValues: AuditCapturedRow | undefined;
		const tx = createStubTx((vals) => {
			capturedValues = vals;
		});

		const mockRequest = createMockRequest(
			{
				"x-forwarded-for": "203.0.113.195, 70.41.3.18, 150.172.238.178",
				"user-agent": "Mozilla/5.0",
			},
			"127.0.0.1",
		);

		const payload = {
			organizationId: "org-1",
			action: "VIEW_PATIENT" as const,
			entityType: "patient",
			entityId: "pat-1",
			tx,
		};

		await auditFromRequest(mockRequest, payload);

		assert.deepStrictEqual(capturedValues, {
			organizationId: "org-1",
			userId: null,
			patientId: null,
			action: "VIEW_PATIENT",
			entityType: "patient",
			entityId: "pat-1",
			ipAddress: "203.0.113.195",
			userAgent: "Mozilla/5.0",
		});
	});

	test("uses request.ip when x-forwarded-for is missing", async () => {
		let capturedValues: AuditCapturedRow | undefined;
		const tx = createStubTx((vals) => {
			capturedValues = vals;
		});

		const mockRequest = createMockRequest(
			{
				"user-agent": "CustomApp/1.0",
			},
			"10.0.0.5",
		);

		const payload = {
			organizationId: "org-2",
			action: "VIEW_CBCT" as const,
			entityType: "imaging",
			entityId: "img-1",
			tx,
		};

		await auditFromRequest(mockRequest, payload);

		assert.deepStrictEqual(capturedValues, {
			organizationId: "org-2",
			userId: null,
			patientId: null,
			action: "VIEW_CBCT",
			entityType: "imaging",
			entityId: "img-1",
			ipAddress: "10.0.0.5",
			userAgent: "CustomApp/1.0",
		});
	});

	test("handles missing ip and user-agent", async () => {
		let capturedValues: AuditCapturedRow | undefined;
		const tx = createStubTx((vals) => {
			capturedValues = vals;
		});

		const mockRequest = createMockRequest({});

		const payload = {
			organizationId: "org-3",
			action: "GENERATE_PLAN_PDF" as const,
			entityType: "plan",
			entityId: "plan-1",
			tx,
		};

		await auditFromRequest(mockRequest, payload);

		assert.deepStrictEqual(capturedValues, {
			organizationId: "org-3",
			userId: null,
			patientId: null,
			action: "GENERATE_PLAN_PDF",
			entityType: "plan",
			entityId: "plan-1",
			ipAddress: "",
			userAgent: null,
		});
	});

	test("handles single ip in x-forwarded-for header without spaces", async () => {
		let capturedValues: AuditCapturedRow | undefined;
		const tx = createStubTx((vals) => {
			capturedValues = vals;
		});

		const mockRequest = createMockRequest({
			"x-forwarded-for": "192.168.1.100",
		});

		const payload = {
			organizationId: "org-4",
			action: "VIEW_AUDIT_LOG" as const,
			entityType: "audit",
			entityId: "audit-1",
			tx,
		};

		await auditFromRequest(mockRequest, payload);

		assert.strictEqual(capturedValues?.ipAddress, "192.168.1.100");
	});
});
