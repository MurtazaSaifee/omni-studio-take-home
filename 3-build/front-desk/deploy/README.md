# Public address (Caddy)

`Caddyfile` serves `https://$PUBLIC_HOST` and proxies to the app on `127.0.0.1:3000`. Caddy gets the certificate itself and redirects HTTP to HTTPS, so ports 80 and 443 must be open.

1. Turn the posted server IP into its sslip.io name: `203.0.113.10` becomes `203-0-113-10.sslip.io`.
2. Copy `Caddyfile` to `/etc/caddy/Caddyfile`. Run `sudo systemctl edit caddy` and add `[Service]` then `Environment=PUBLIC_HOST=203-0-113-10.sslip.io`.
3. Validate: `sudo PUBLIC_HOST=203-0-113-10.sslip.io caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`.
4. Apply: first time `sudo systemctl daemon-reload && sudo systemctl restart caddy`; after later edits `sudo systemctl reload caddy`. Then open `https://203-0-113-10.sslip.io`.
