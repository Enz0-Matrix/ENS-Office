#!/bin/sh
# Локальный Synapse для проверок чата. Нужен python3-venv: pip install matrix-synapse authlib.
# Запуск: sh start.sh <каталог> [<каталог venv>]
#   http://127.0.0.1:8008 и https://localhost:8448 (свой удостоверяющий центр: <каталог>/ca.pem),
#   пользователи proba и proba2 (пароль testpass), вход через браузер (SSO) пользователем sso-user.
#   Третий аргумент `reg`: открыта регистрация по коду приглашения (код пишется в <каталог>/token).
set -e
DIR=${1:?каталог}
VENV=${2:-/var/tmp/syn}
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$DIR"
cd "$DIR"
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 30 -subj "/CN=ENS test CA" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout tls.key -out tls.csr -subj "/CN=localhost" 2>/dev/null
printf 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > ext.cnf
openssl x509 -req -in tls.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out tls.crt -days 30 -extfile ext.cnf 2>/dev/null
"$VENV/bin/python" -m synapse.app.homeserver --server-name ens.test -c h.yaml --generate-config --report-stats=no >/dev/null
sed -i '/::1/d' h.yaml
cat >> h.yaml <<CONF

public_baseurl: "https://localhost:8448/"
tls_certificate_path: "$DIR/tls.crt"
tls_private_key_path: "$DIR/tls.key"
rc_login: { address: { per_second: 100, burst_count: 100 }, account: { per_second: 100, burst_count: 100 }, failed_attempts: { per_second: 100, burst_count: 100 } }
rc_message: { per_second: 100, burst_count: 100 }
oidc_providers:
  - idp_id: test
    idp_name: "Единый вход (проверка)"
    discover: false
    issuer: "http://127.0.0.1:8009"
    client_id: "ens"
    client_secret: "secret"
    authorization_endpoint: "http://127.0.0.1:8009/authorize"
    token_endpoint: "http://127.0.0.1:8009/token"
    userinfo_endpoint: "http://127.0.0.1:8009/userinfo"
    scopes: ["profile"]
    skip_verification: true
    user_mapping_provider:
      config:
        localpart_template: "{{ user.preferred_username }}"
sso:
  client_whitelist: ["http://127.0.0.1"]
CONF
if [ "$3" = reg ]; then
  printf 'enable_registration: true\nregistration_requires_token: true\nrc_registration: { per_second: 100, burst_count: 100 }\n' >> h.yaml
fi
python3 - <<'PY'
import re
text = open("h.yaml").read()
tls = "listeners:\n  - port: 8448\n    tls: true\n    type: http\n    bind_addresses: ['127.0.0.1']\n    resources:\n      - names: [client]\n"
open("h.yaml", "w").write(text.replace("listeners:\n", tls, 1))
PY
nohup python3 "$here/oidc.py" > oidc.log 2>&1 &
echo $! > oidc.pid
"$VENV/bin/synctl" start h.yaml >/dev/null
for i in $(seq 60); do curl -sf http://127.0.0.1:8008/_matrix/client/versions >/dev/null && break; sleep 1; done
for u in proba proba2 keys; do "$VENV/bin/register_new_matrix_user" -c h.yaml -u $u -p testpass --no-admin http://127.0.0.1:8008 >/dev/null; done
if [ "$3" = reg ]; then
  "$VENV/bin/register_new_matrix_user" -c h.yaml -u admin -p testpass --admin http://127.0.0.1:8008 >/dev/null
  python3 - > token <<'PY'
import json, urllib.request
def post(path, body, token=None):
    head = {"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})}
    return json.load(urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:8008" + path, json.dumps(body).encode(), head)))
access = post("/_matrix/client/v3/login", {"type": "m.login.password", "identifier": {"type": "m.id.user", "user": "admin"}, "password": "testpass"})["access_token"]
print(post("/_synapse/admin/v1/registration_tokens/new", {}, access)["token"], end="")
PY
fi
echo "Synapse готов: http://127.0.0.1:8008, https://localhost:8448"
