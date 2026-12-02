import { calculateDmsCoverage, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../../core/routeFactories.js";
import { insuranceContracts } from "../../../db/schema.js";
import {
	INSURANCE_CONTRACT_NOT_FOUND,
	INSURER_DIRECTORY,
} from "../constants.js";
import {
	formatInsuranceContractResponse,
	isValidUuid,
} from "../guaranteeLetterModules/guaranteeLetterFormatters.js";
import { calculateCoverageBodySchema } from "../types.js";

const INSURANCE_READ_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export async function registerPolicyQueryRoutes(app: FastifyInstance) {
	// GET all insurance contracts for the organization
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/insurance/contracts",
		permission: { anyOf: ["patients.read", "finance.read", "clinical.read"] },
		authOptions: INSURANCE_READ_AUTH,
		handler: async ({ organizationId: orgId, runReadTx }) => {
			const contracts = await runReadTx((tx) =>
				tx
					.select()
					.from(insuranceContracts)
					.where(
						and(
							eq(insuranceContracts.organizationId, orgId),
							eq(insuranceContracts.isActive, true),
						),
					)
					.orderBy(insuranceContracts.companyName),
			);

			return contracts.map(formatInsuranceContractResponse);
		},
	});

	// GET all known statutory insurers and clinic's active contracts
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/insurance/insurers",
		permission: { anyOf: ["patients.read", "finance.read", "clinical.read"] },
		authOptions: INSURANCE_READ_AUTH,
		handler: async ({ organizationId: orgId, reply, runReadTx }) => {
			const activeContracts = await runReadTx((tx) =>
				tx
					.select()
					.from(insuranceContracts)
					.where(
						and(
							eq(insuranceContracts.organizationId, orgId),
							eq(insuranceContracts.isActive, true),
						),
					)
					.orderBy(insuranceContracts.companyName),
			);

			const statutoryList = Object.entries(INSURER_DIRECTORY).map(([key, info]) => ({
				key,
				name: info.name,
				shortName: info.name,
				inn: info.inn,
				isPartner: activeContracts.some((c) =>
					c.companyName.toLowerCase().includes(info.name.toLowerCase()),
				),
			}));

			const contractInsurers = activeContracts.map((c) => {
				const formatted = formatInsuranceContractResponse(c);
				return {
					key: `contract_${c.id}`,
					name: c.companyName,
					shortName: c.companyName,
					contractId: c.id,
					annualLimitRub: formatted.annualLimitRub,
					annualLimitKopecks: formatted.annualLimitKopecks,
					patientFranchisePct: formatted.patientFranchisePct,
					isPartner: true,
				};
			});

			return reply.code(200).send({
				insurers: statutoryList,
				contracts: contractInsurers,
			});
		},
	});

	// GET a single contract by id
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/insurance/contracts/:contractId",
		permission: { anyOf: ["patients.read", "finance.read", "clinical.read"] },
		authOptions: INSURANCE_READ_AUTH,
		handler: async ({ organizationId: orgId, request, reply, runReadTx }) => {
			const rawParams = request.params;
			const contractId =
				typeof rawParams === "object" &&
				rawParams !== null &&
				"contractId" in rawParams &&
				typeof rawParams.contractId === "string"
					? rawParams.contractId
					: "";
			if (!isValidUuid(contractId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Параметр contractId должен быть валидным UUID.",
				});
			}

			const [contract] = await runReadTx((tx) =>
				tx
					.select()
					.from(insuranceContracts)
					.where(
						and(
							eq(insuranceContracts.id, contractId),
							eq(insuranceContracts.organizationId, orgId),
						),
					)
					.limit(1),
			);

			if (!contract)
				return reply.code(404).send({
					error: "ContractNotFound",
					message: INSURANCE_CONTRACT_NOT_FOUND,
				});
			return formatInsuranceContractResponse(contract);
		},
	});

	// POST calculate coverage and co-payment for an invoice or treatment plan
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/insurance/contracts/:contractId/calculate-coverage",
		permission: { anyOf: ["patients.read", "finance.read", "clinical.read"] },
		authOptions: INSURANCE_READ_AUTH,
		handler: async ({ organizationId: orgId, request, reply, runReadTx }) => {
			const rawParams = request.params;
			const contractId =
				typeof rawParams === "object" &&
				rawParams !== null &&
				"contractId" in rawParams &&
				typeof rawParams.contractId === "string"
					? rawParams.contractId
					: "";
			if (!isValidUuid(contractId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Параметр contractId должен быть валидным UUID.",
				});
			}

			const [contract] = await runReadTx((tx) =>
				tx
					.select()
					.from(insuranceContracts)
					.where(
						and(
							eq(insuranceContracts.id, contractId),
							eq(insuranceContracts.organizationId, orgId),
						),
					)
					.limit(1),
			);

			if (!contract || !contract.isActive) {
				return reply.code(404).send({
					error: "ContractNotFound",
					message: INSURANCE_CONTRACT_NOT_FOUND,
				});
			}

			const parsed = calculateCoverageBodySchema.safeParse(request.body);
			if (!parsed.success) {
				const msg = parsed.error.issues[0]?.message ?? "Проверьте список услуг для расчёта покрытия ДМС.";
				return reply.code(400).send({
					error: "ValidationError",
					message: msg,
					details: parsed.error.issues,
				});
			}

			const { items, usedAnnualAmountRub, usedAnnualAmountKopecks } = parsed.data;
			const usedAnnualKop =
				usedAnnualAmountKopecks !== undefined
					? usedAnnualAmountKopecks
					: rublesToKopecks(usedAnnualAmountRub);
			const contractAnnualKop = contract.annualLimitKopecks != null ? Number(contract.annualLimitKopecks) : null;
			const contractAnnualRub =
				contractAnnualKop != null ? kopecksToRubles(contractAnnualKop) : null;

			const result = calculateDmsCoverage(
				{
					id: contract.id,
					companyName: contract.companyName,
					coverageTherapyPct: Number(contract.coverageTherapyPct),
					coverageSurgeryPct: Number(contract.coverageSurgeryPct),
					coverageOrthoPct: Number(contract.coverageOrthoPct),
					coverageHygienePct: Number(contract.coverageHygienePct),
					annualLimitRub: contractAnnualRub,
				},
				items,
				kopecksToRubles(usedAnnualKop),
			);

			return reply.code(200).send(result);
		},
	});
}
