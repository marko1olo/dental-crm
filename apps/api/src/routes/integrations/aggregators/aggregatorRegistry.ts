/**
 * aggregatorRegistry.ts — Реестр 6 адаптеров агрегаторов и карт РФ + СНГ.
 */

import {
	AGGREGATOR_CHANNELS,
	type AggregatorAdapter,
	type AggregatorChannel,
} from "./aggregatorTypes.js";
import { iDoctorKzAdapter, oneZeroThreeByAdapter } from "./cisAggregatorsAdapter.js";
import { naPopravkuAdapter } from "./naPopravkuAdapter.js";
import { sberHealthAdapter } from "./sberHealthAdapter.js";
import { twoGisBookingAdapter } from "./twoGisBookingAdapter.js";
import { yandexMapsBookingAdapter } from "./yandexMapsBookingAdapter.js";

const ADAPTER_MAP: Readonly<Record<AggregatorChannel, AggregatorAdapter>> = {
	yandex_maps: yandexMapsBookingAdapter,
	two_gis: twoGisBookingAdapter,
	sberhealth: sberHealthAdapter,
	napopravku: naPopravkuAdapter,
	idoctor_kz: iDoctorKzAdapter,
	one_zero_three_by: oneZeroThreeByAdapter,
};

export function getAggregatorAdapter(channel: AggregatorChannel): AggregatorAdapter {
	return ADAPTER_MAP[channel];
}

export function listAggregatorAdapters(): readonly AggregatorAdapter[] {
	return AGGREGATOR_CHANNELS.map((ch) => ADAPTER_MAP[ch]);
}
