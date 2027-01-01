$ORIGIN lan.dentecrm.ru.
$TTL 300
@	IN	SOA	ns1.lan.dentecrm.ru. ops.dentecrm.ru. (
			2027010101	; serial
			3600		; refresh
			600		; retry
			604800		; expire
			60		; minimum
)
@	IN	NS	ns1.lan.dentecrm.ru.
; RFC 5737 TEST-NET-1 glue record — replace with Node 2 public IPv4 before public NS delegation.
ns1	IN	A	192.0.2.1
health	IN	TXT	"dente-coredns-lan-ready"
