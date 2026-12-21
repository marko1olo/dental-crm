import { externalScheduleActionLogs } from "../../../../db/schema.js";
import { loadAggregatorConfigInTx } from "../aggregatorConfigService.js";
import { getAggregatorAdapter } from "../aggregatorRegistry.js";
import type {
	AggregatorChannel,
	AggregatorOutboundResult,
	AggregatorServiceDeps,
	AggregatorTxRunner,
	SlotClickedBody,
} from "../aggregatorTypes.js";
import {
	eventIdempKey,
	findAggregatorEventInTx,
	recordAggregatorEventInTx,
} from "./slotCoordinatorHelpers.js";

export async function recordSlotClickedWithTxSplit(
	txRunner: AggregatorTxRunner,
	params: {
		readonly organizationId: string;
		readonly body: SlotClickedBody;
	},
	deps: AggregatorServiceDeps = {},
): Promise<{
	readonly recorded: true;
	readonly duplicate: boolean;
	readonly channel: AggregatorChannel;
	readonly clickId: string;
	readonly yandexBusinessPaidContract: boolean;
	readonly outboundResult: AggregatorOutboundResult | null;
}> {
	const { organizationId, body } = params;
	const evtKey = eventIdempKey(body.channel, body.clickId, "slot_clicked");

	// TX 1: короткая Write TX для идемпотентной записи факта нажатия
	const txState = await txRunner.runWriteTx(async (tx) => {
		const config = await loadAggregatorConfigInTx(tx, organizationId, body.channel, true);
		const paidContract = body.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract;

		const existing = await findAggregatorEventInTx(tx, organizationId, evtKey);

		if (existing) {
			return { duplicate: true, paidContract, config };
		}

		const storedPayload: Record<string, unknown> = {
			channel: body.channel,
			eventType: "slot_clicked",
			clickId: body.clickId,
			externalBookingId: body.clickId,
			doctorId: body.doctorId ?? null,
			serviceId: body.serviceId ?? null,
			slotStartsAt: body.slotStartsAt,
			acquisitionChannel: body.channel,
			yandexBusinessPaidContract: paidContract,
			occurredAtIso: new Date().toISOString(),
		};

		await tx.insert(externalScheduleActionLogs).values({
			organizationId,
			externalProvider: body.channel,
			actionType: "slot_clicked",
			patientName: "Zero-PHI",
			appointmentSlot: body.slotStartsAt,
			status: "success",
		});

		await recordAggregatorEventInTx(tx, organizationId, evtKey, storedPayload);

		return { duplicate: false, paidContract, config };
	});

	// Внешний HTTP-вызов строго ПОСЛЕ закрытия PG TX
	let outboundResult: AggregatorOutboundResult | null = null;
	const adapter = getAggregatorAdapter(body.channel);
	if (!txState.duplicate && adapter.pushClickEvent) {
		outboundResult = await adapter.pushClickEvent(
			{
				organizationId,
				clickId: body.clickId,
				doctorId: body.doctorId,
				serviceId: body.serviceId,
				slotStartsAt: body.slotStartsAt,
				yandexBusinessPaidContract: txState.paidContract,
				config: txState.config,
			},
			{
				...deps.transport,
				allowTestLoopback:
					deps.transport?.allowTestLoopback ??
					txState.config.allowTestLoopback ??
					false,
			},
		);
	}

	return {
		recorded: true,
		duplicate: txState.duplicate,
		channel: body.channel,
		clickId: body.clickId,
		yandexBusinessPaidContract: txState.paidContract,
		outboundResult,
	};
}
