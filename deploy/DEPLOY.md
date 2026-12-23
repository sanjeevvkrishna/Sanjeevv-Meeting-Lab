# Deploying to a Hostinger VPS (lab.sanjeevvkrishna.com)

Needs a Hostinger **VPS** (Ubuntu) with SSH access. Shared/Business hosting cannot run `main.py`.

1. **DNS (hPanel → Domains → DNS):** add an `A` record, name `lab`, pointing to the VPS IP.
2. **On the VPS:**
   ```
   sudo apt update && sudo apt install -y python3 nginx certbot python3-certbot-nginx
   sudo mkdir -p /opt/meeting-lab
   ```
3. **Upload** `main.py` and the `static/` folder to `/opt/meeting-lab` (scp, SFTP or git).
   **Create your login:** run `python3 /opt/meeting-lab/main.py --hash-password`, type your password twice, and copy the printed hash.
   Put your username, that hash and a long random `LAB_SECRET` into `deploy/meeting-lab.service` (the `Environment=` lines). The password itself is never stored.
   The app refuses to start on a public address without a login.
4. **Service:** copy `deploy/meeting-lab.service` to `/etc/systemd/system/`, then
   `sudo systemctl daemon-reload && sudo systemctl enable --now meeting-lab`
5. **nginx:** copy `deploy/nginx-meeting-lab.conf` to `/etc/nginx/sites-available/meeting-lab`, link it into `sites-enabled`, then
   `sudo nginx -t && sudo systemctl reload nginx`
6. **HTTPS:** `sudo certbot --nginx -d lab.sanjeevvkrishna.com`
7. Link to `https://lab.sanjeevvkrishna.com` from a page or menu item on your main site.

Settings (environment variables in the service file): `LAB_HOST`, `LAB_PORT`, `LAB_ALLOWED_ORIGINS` (must be your https address, or API calls are rejected), `LAB_USERNAME`, `LAB_PASSWORD_HASH`, `LAB_SECRET`.

To change your password later: generate a new hash, replace `LAB_PASSWORD_HASH`, and run `sudo systemctl daemon-reload && sudo systemctl restart meeting-lab`. Everyone is signed out.

Login details: sessions last 12 hours; 5 wrong attempts from one address locks it out for 5 minutes; the cookie is HttpOnly and SameSite=Strict (plus Secure over https).

Notes:
- Everything, including the pages themselves, is hidden behind the login.
- Visitors enter their own AI key; it is stored in their browser and only relayed to the AI provider they pick.
- The relay refuses private/internal addresses, so it cannot be pointed at your server's network.
- Windows-only features (meeting-window detection, global hotkeys) do not apply on a Linux server.
