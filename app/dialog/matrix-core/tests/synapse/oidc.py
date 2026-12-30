# SPDX-License-Identifier: AGPL-3.0-or-later
"""Поддельный сервер единого входа (OAuth 2) для проверки SSO: сразу «входит» пользователем sso-user. Только для тестов."""
import http.server
import json
import urllib.parse


class Handler(http.server.BaseHTTPRequestHandler):
    def reply(self, data, code=200, headers=()):
        body = json.dumps(data).encode()
        self.send_response(code)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        query = dict(urllib.parse.parse_qsl(url.query))
        if url.path == "/authorize":
            back = query["redirect_uri"] + "?" + urllib.parse.urlencode({"code": "code", "state": query["state"]})
            self.reply({}, 302, [("Location", back)])
        elif url.path == "/userinfo":
            self.reply({"sub": "1", "preferred_username": "sso-user", "name": "Сотрудник Единого Входа"})
        else:
            self.reply({}, 404)

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.reply({"access_token": "token", "token_type": "Bearer", "expires_in": 3600})

    def log_message(self, *args):
        pass


http.server.ThreadingHTTPServer(("127.0.0.1", 8009), Handler).serve_forever()
