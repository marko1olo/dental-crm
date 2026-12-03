import React from "react";
import { HardDrive, PhoneCall, Printer, QrCode, RefreshCw } from "lucide-react";
import { DenteButton } from "../../../ui";

interface Props {
	kktLoading: boolean;
	hotFolderLoading: boolean;
	telephonyLoading: boolean;
	testPrintLoading: boolean;
	onTestKkt: () => void;
	onTestHotFolder: () => void;
	onTestTelephony: () => void;
	onTestPrint: () => void;
	onOpenLanQr: () => void;
	onPurgeMemory?: (() => void) | undefined;
}

export const CockpitActionButtons: React.FC<Props> = ({
	kktLoading,
	hotFolderLoading,
	telephonyLoading,
	testPrintLoading,
	onTestKkt,
	onTestHotFolder,
	onTestTelephony,
	onTestPrint,
	onOpenLanQr,
}) => {
	return (
		<div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="hw-btn-compact"
				onClick={onTestKkt}
				title="Проверить связь с кассовым аппаратом по локальной сети"
				data-testid="cockpit-btn-kkt"
				leftIcon={<RefreshCw size={13} className={kktLoading ? "animate-spin shrink-0" : "shrink-0"} />}
			>
				<span className="inline-flex items-center gap-2">
					<Printer size={13} className="shrink-0" />
					<span>Тест связи с ККТ</span>
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="hw-btn-compact"
				onClick={onTestHotFolder}
				title="Тестовый опрос папки снимков: Проверить доступность папки автозахвата"
				data-testid="cockpit-btn-hotfolder"
				leftIcon={<RefreshCw size={13} className={hotFolderLoading ? "animate-spin shrink-0" : "shrink-0"} />}
			>
				<span className="inline-flex items-center gap-2">
					<HardDrive size={13} className="shrink-0" />
					<span>Тест папки автозахвата</span>
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="hw-btn-compact"
				onClick={onTestTelephony}
				title="Проверить сетевой пинг и регистрацию SIP-транка АТС"
				data-testid="cockpit-btn-telephony"
				leftIcon={<RefreshCw size={13} className={telephonyLoading ? "animate-spin shrink-0" : "shrink-0"} />}
			>
				<span className="inline-flex items-center gap-2">
					<PhoneCall size={13} className="shrink-0" />
					<span>Проверка пинга АТС</span>
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="hw-btn-compact"
				onClick={onTestPrint}
				title="Отправить тестовую страницу на принтер (TCP 9100 / ESC/POS)"
				data-testid="cockpit-btn-test-print"
				leftIcon={<RefreshCw size={13} className={testPrintLoading ? "animate-spin shrink-0" : "shrink-0"} />}
			>
				<span className="inline-flex items-center gap-2">
					<Printer size={13} className="shrink-0" />
					<span>Тест печати (9100)</span>
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="hw-btn-compact"
				onClick={onOpenLanQr}
				title="Подключить планшет врача или медсестры по локальной сети через PIN-код или QR"
				data-testid="cockpit-btn-lan-qr"
				leftIcon={<QrCode size={13} />}
			>
				<span>LAN планшет (PIN/QR)</span>
			</DenteButton>
		</div>
	);
};
