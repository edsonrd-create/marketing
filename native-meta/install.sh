#!/usr/bin/env bash
set -Eeuo pipefail
test "$(id -u)" = 0 || { echo 'Execute com sudo'; exit 1; }
src="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
test -x /usr/bin/node
getent group guto-cloud-shell >/dev/null
for p in /opt/guto-ads-intelligence /etc/guto-ads-intelligence /etc/systemd/system/guto-ads-intelligence.service; do
  test ! -e "$p" || { echo "Já existe $p; interrompido."; exit 1; }
done
getent passwd guto-ads >/dev/null && { echo 'Usuário de serviço já existe; interrompido.'; exit 1; }
node --test "$src/meta.test.mjs"
useradd --system --no-create-home --shell /usr/sbin/nologin --gid guto-cloud-shell guto-ads
install -d -m 0755 /opt/guto-ads-intelligence
install -d -m 0700 /etc/guto-ads-intelligence
install -m 0644 "$src/meta.mjs" "$src/server.mjs" "$src/client.mjs" /opt/guto-ads-intelligence/
install -m 0644 "$src/guto-ads-intelligence.service" /etc/systemd/system/guto-ads-intelligence.service
umask 077
printf '%s\n' 'META_AD_ACCOUNT_ID=act_1385766392968681' 'META_API_VERSION=v27.0' 'GUTO_ADS_WRITES=false' >/etc/guto-ads-intelligence/config
install -m 0600 /dev/null /etc/guto-ads-intelligence/meta-token
systemd-analyze verify /etc/systemd/system/guto-ads-intelligence.service
systemctl daemon-reload
systemctl enable --now guto-ads-intelligence.service
systemctl is-active guto-ads-intelligence.service
for i in $(seq 1 20); do test -S /run/guto-ads-intelligence/ads.sock && break; sleep .2; done
runuser -u guto-cloud-shell -- node /opt/guto-ads-intelligence/client.mjs health

