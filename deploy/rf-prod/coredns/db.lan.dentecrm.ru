$ORIGIN lan.dentecrm.ru.
$TTL 300
@	IN	SOA	ns1.lan.dentecrm.ru. ops.dentecrm.ru. (
			2026123101	; serial
			3600		; refresh
			600		; retry
			604800		; expire
			60		; minimum
)
@	IN	NS	ns1.lan.dentecrm.ru.
health	IN	TXT	"dente-coredns-lan-ready"
