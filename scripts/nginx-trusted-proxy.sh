#!/bin/sh
# nginx 啟動前執行：決定哪些連線來源的 CF-Connecting-IP 可以採信。
#   * 本機與「容器的預設閘道」：主機上的 cloudflared 經 Docker 轉送後，來源就是這個位址
#   * TRUSTED_PROXIES（逗號分隔的 IP 或網段）：cloudflared 在另一台機器時填那台的 IP
set -eu
OUT=/etc/nginx/trusted_proxies.conf
{
  echo "127.0.0.1 1;"
  ip route | awk '/^default/ { print $3 " 1;" }'
  echo "${TRUSTED_PROXIES:-}" | tr ', ' '\n\n' | grep -E '^[0-9a-fA-F:.]+(/[0-9]+)?$' | sed 's/$/ 1;/' || true
} > "$OUT"
echo "trusted proxies: $(tr '\n' ' ' < "$OUT")"
