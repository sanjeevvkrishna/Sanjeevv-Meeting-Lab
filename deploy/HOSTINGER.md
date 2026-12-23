# Put the app at sanjeevvkrishna.com/lab (Hostinger Premium Web Hosting)

No SSH, VPS or coding needed. Only the hPanel File Manager.

## 0. Make the upload file (on your computer)
```
.venv\Scripts\python.exe deploy\build_hostinger.py
```
This creates `dist\lab.zip`.

## 1. Create the sender email
hPanel -> **Emails** -> create `noreply@sanjeevvkrishna.com` (any password; you never type it anywhere).
The password-link emails are sent from it. If you use another name, edit `mail_from` in `hostinger_lab\config.php` and rebuild.

## 2. Upload
1. hPanel -> **Files -> File Manager -> public_html**.
2. Create a folder named `lab`, open it.
3. Upload `lab.zip`, right-click -> **Extract** here, then delete the zip.
4. Check that `public_html/lab` contains `router.php`, `.htaccess`, `config.php`, `login.html`, `lib`, `static`, `data`.
   (If `.htaccess` is not visible, turn on "show hidden files" in File Manager settings.)
5. Check that hPanel -> **Advanced -> PHP Configuration** uses PHP 8.1 or newer.

## 3. Create your password (first time)
1. Open `https://sanjeevvkrishna.com/lab`. You are sent to the login page.
2. Click **Email me a link to create my password**, enter `sanjeevvkrishna@gmail.com`.
3. Open the email (check Spam), click the link, choose a password (10+ characters).
4. Sign in with your email and that password.

**Forgot password:** on the login page type your email, click *Forgot password?*, use the emailed link. Links work once and expire in 30 minutes. Changing the password signs out all other sessions.

## 4. Add a menu link in AI Builder
In the Hostinger website editor add a button/menu item "Lab" linking to `https://sanjeevvkrishna.com/lab`, then publish.

**Important:** after publishing, open `sanjeevvkrishna.com/lab` again to confirm the folder survived. If AI Builder ever removes it, re-upload `lab.zip` (your password is kept only if you do not delete `lab/data`; otherwise create it again via the email link).

## Notes and limits
- Your AI keys stay in your browser and are sent only through your `/lab` server to the AI provider.
- Meeting detection and global hotkeys are Windows-desktop features and are unavailable on the web version. Screen recording, voice practice and the AI features work in the browser (use Chrome or Edge, over https).
- Live (streaming) AI replies may arrive all at once on shared hosting; answers still work.
- If emails land in Spam, mark them "Not spam". The app uses PHP `mail()`; SMTP can be added later if needed.
- Never share the `data` folder; it is blocked from web access by `.htaccess`.
