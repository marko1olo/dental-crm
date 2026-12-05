import { Building2, Cloud, PhoneCall } from "lucide-react";
import React from "react";
import { DenteCard, DenteInput } from "../../../../components/ui";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";

export interface TelephonyAndDadataPanelProps {
	readonly publicWebhookBaseUrl?: string | undefined;
	readonly onChangePublicWebhookBaseUrl?: ((next: string) => void) | undefined;
}

export const TelephonyAndDadataPanel: React.FC<TelephonyAndDadataPanelProps> = ({
	publicWebhookBaseUrl = "",
	onChangePublicWebhookBaseUrl,
}) => {
	return (
		<div className="space-y-4" data-testid="telephony-and-dadata-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="flex items-center gap-2">
					<PhoneCall className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
					<h4 className="text-base font-semibold text-[var(--ink)] m-0">
						Облачная телефония и АТС
					</h4>
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					Подключите ключ вашей виртуальной АТС, чтобы карточка пациента открывалась при входящем звонке.
				</p>
				<ClinicSecretVaultInput
					secretKey="integrations.telephony.api_key"
					providerGroup="telephony"
					label="Ключ доступа к облачной АТС (UIS / Mango / Zadarma / Asterisk)"
					placeholder="Введите секретный ключ телефонии"
				/>
				<ConnectionTesterCard target="telephony" compact />
			</DenteCard>

			<DenteCard padding="md" className="space-y-4">
				<div className="flex items-center gap-2">
					<Building2 className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
					<h4 className="text-base font-semibold text-[var(--ink)] m-0">
						Справочник реквизитов и адресов (DaData)
					</h4>
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					Автоматическое заполнение реквизитов организации по ИНН и подсказки адресов пациентов.
				</p>
				<ClinicSecretVaultInput
					secretKey="integrations.gov.dadata_api_key"
					providerGroup="lookup"
					label="Ключ справочника DaData"
					placeholder="Введите ключ сервиса подсказок"
				/>
				<ConnectionTesterCard target="dadata" compact />
			</DenteCard>

			<DenteCard padding="md" className="space-y-4">
				<div className="flex items-center gap-2">
					<Cloud className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
					<h4 className="text-base font-semibold text-[var(--ink)] m-0">
						Шлюз входящих событий (Cloud Relay)
					</h4>
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					Внешний защищённый адрес клиники для стабильного приёма сообщений и звонков.
				</p>
				<label className="block space-y-1">
					<span className="text-xs font-medium text-[var(--ink-muted)]">
						Публичный адрес сервера (HTTPS)
					</span>
					<DenteInput
						value={publicWebhookBaseUrl}
						placeholder="https://clinic.example.ru"
						onChange={(e) => onChangePublicWebhookBaseUrl?.(e.target.value)}
						className="max-sm:min-h-[44px]"
					/>
				</label>
				<ConnectionTesterCard target="cloud_relay" compact />
			</DenteCard>
		</div>
	);
};
