# DENTE Dental CRM — установка и работа на Linux

Пакет предназначен для мини-ПК и серверов клиники под управлением **Ubuntu 22.04/24.04**, **Debian 12**, **Astra Linux**, **ALT Linux** и **RHEL-совместимых** дистрибутивов (`x64` и `arm64`).

## Режимы работы и порты (стандарт 08V)

Установщик поддерживает роли узла через флаг `--mode`:
- `solo_local` — один компьютер, локальная база PostgreSQL 18 и сервер на `127.0.0.1`.
- `server_host` — главный компьютер клиники (2–15 рабочих мест): защищённый вход `https://dente.local:4443`, автопоиск кабинетов и подключение по 6-значному коду.
- `client_workstation` — кабинет врача или второй ресепшен без локальной базы PostgreSQL 18.
- `cloud_saas` — работа через облако без локальной базы.

| Порт | Протокол | Назначение | Область доступа |
| :--- | :---: | :--- | :--- |
| **4443** | TCP | Защищённый HTTPS и WebSocket шлюз клиники | Только локальная сеть (RFC1918) |
| **4100** | TCP | Внутренний сервер приложения на хосте | Только `127.0.0.1` |
| **4101** | UDP | Автопоиск главного ПК клиники | Только локальная сеть (RFC1918) |
| **5353** | UDP | Обнаружение по имени `dente.local` (Avahi mDNS) | Только локальная сеть (RFC1918) |
| **5432 / 5438** | TCP | PostgreSQL 18 (резерв 5438 при конфликте) | Только `127.0.0.1` (закрыт снаружи) |

## Профили памяти (`systemd` + PostgreSQL 18)

Скрипты `install-linux.sh` и `db-preflight.sh` автоматически считывают объём RAM через `free -m` и настраивают лимиты:

| Профиль | ОЗУ хоста | PostgreSQL 18 | Node.js | `systemd` (`memory.conf`) |
| :--- | :--- | :--- | :--- | :--- |
| `potato` | до 4.5 ГБ | `shared_buffers=128MB`, `max_connections=15`, `poolMax=5` | `--max-old-space-size=1024` | `MemoryHigh=900M`, `MemoryMax=1200M` |
| `standard` | 4.5–10 ГБ | `shared_buffers=256MB`, `max_connections=25`, `poolMax=8` | `--max-old-space-size=1024` | `MemoryHigh=1280M`, `MemoryMax=1600M` |
| `pro` | от 10 ГБ | `shared_buffers=256MB`, `max_connections=25`, `poolMax=10` | `--max-old-space-size=1536` | `MemoryHigh=1800M`, `MemoryMax=2200M` |

## Состав пакета `installer/linux/`

| Файл | Назначение |
| :--- | :--- |
| `install-linux.sh` | Повторно безопасная установка: создаёт системного пользователя `dente`, каталоги `/etc/dente`, `/var/lib/dente`, `/var/log/dente`, генерирует `dente.env` и TLS-сертификаты, включает `dente-crm.service`. |
| `dente-crm.service` | Изолированный `systemd`-юнит (`NoNewPrivileges=true`, `ProtectSystem=strict`, `LimitNOFILE=65536`, лимиты памяти). |
| `db-preflight.sh` | Проверка диска, RAM, PostgreSQL 18 (`127.0.0.1:5432/5438`), очистка зависшего `postmaster.pid` и обязательный аудит роли `dental` (`NOSUPERUSER NOBYPASSRLS`). |
| `setup-dente-network-linux.sh` | Настройка `ufw` или `firewalld` (открывает `4443`, `4101`, `5353` только для подсетей RFC1918 и закрывает `5432`/`5438`/`4100`), настройка `avahi-daemon` и импорт локального корневого сертификата (`update-ca-certificates` / `update-ca-trust` / NSS DB). |
| `service-bootstrap.mjs` | Тонкая обёртка над `installer/shared/service-bootstrap-core.mjs` и `lan-tls-bootstrap.mjs`. |
| `manage-linux.sh` | Управление через `systemd`: `status`, `start`, `stop`, `restart`, `logs`, `doctor`. |
| `uninstall-linux.sh` | Снятие службы с сохранением `/var/lib/dente` по умолчанию (удаление БД только по явному флагу `--purge-data` после создания резервного архива). |

## Установка и подключение кабинетов

```bash
# 1. Установка главного компьютера клиники
sudo bash installer/linux/install-linux.sh --mode server_host

# 2. Установка на один компьютер без открытия LAN-портов
sudo bash installer/linux/install-linux.sh --mode solo_local

# 3. Предпросмотр сетевых правил без изменений
bash installer/linux/setup-dente-network-linux.sh --dry-run

# 4. Проверка состояния и диагностика
sudo ./installer/linux/manage-linux.sh status
sudo ./installer/linux/manage-linux.sh doctor
```

После запуска откройте `https://dente.local:4443` (или `http://127.0.0.1:4100` локально).
- **Подключение второго компьютера или планшета:** возьмите 6-значный код в разделе «Настройки → Сеть и режим работы».
- **Касса ККТ и визиограф на рабочем месте:** установите лёгкий помощник `dente-hw-agent` (`127.0.0.1:4190`) на компьютер с подключённым оборудованием.

## Удаление без потери данных

```bash
sudo bash installer/linux/uninstall-linux.sh
```

База пациентов в `/var/lib/dente` и конфигурация в `/etc/dente` остаются на диске. Для полного удаления передайте `--purge-data` — скрипт сначала сохранит страховочный архив в `/var/backups/dente/`.
