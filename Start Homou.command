#!/bin/zsh
# Double-click to start the CRM on a Mac. Close this window to stop it.
cd "${0:A:h}" || exit 1
url=http://localhost:4747
if curl -sf "$url/api/health" | grep -q '"app":"[a-z-]*crm"'; then open "$url"; exit 0; fi
command -v node >/dev/null || { echo "Node is not installed. Get it from https://nodejs.org, then try again."; read -k1; exit 1; }
# Opens the browser once it answers. The first start can take a few minutes.
(for _ in {1..2000}; do kill -0 $$ 2>/dev/null || break; curl -sf "$url/api/health" >/dev/null && { open "$url"; break; }; sleep 0.3; done) &
exec caffeinate -i npm start
