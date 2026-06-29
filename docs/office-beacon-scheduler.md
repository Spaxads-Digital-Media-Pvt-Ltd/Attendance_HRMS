# Office Beacon — native scheduler setup

The in-browser beacon page works, but a phone OS can pause/kill a browser tab.
For a **guaranteed** update at 8 AM and every hour, use a native scheduler app on
the office phone. It must run **on a device connected to the office WiFi** so the
request comes from the office public IP. (A cloud cron service would report its
own IP — don't use one.)

Get your exact values from **Admin → Settings → Office Beacon** (the URL, header,
body, and a one-tap GET link are generated there with your token filled in).

```
POST URL : https://<your-domain>/api/beacon/office-ip
Header   : Content-Type: application/json
Body     : {"token":"<your-beacon-token>"}

One-tap GET alternative:
           https://<your-domain>/api/beacon/office-ip?token=<your-beacon-token>
```

> Behind your reverse proxy with `TRUST_PROXY=true`, the server reads the phone's
> IP from `X-Forwarded-For`, so the token alone is enough — you don't need to send
> the IP.

---

## Android — MacroDroid (recommended, free, easiest)

MacroDroid does both the scheduling and the HTTP request in one app, no scripting.

- App: **MacroDroid** — `com.arlosoft.macrodroid`
  (https://play.google.com/store/apps/details?id=com.arlosoft.macrodroid)

1. Install MacroDroid → **Add Macro**.
2. **Triggers**:
   - Add **"Regular Interval"** → every **60 minutes** (hourly), and
   - Add **"Day/Time"** → **08:00** (guarantees the 8 AM run).
     A macro can have multiple triggers — either one fires it.
3. **Actions** → **Connectivity** → **HTTP Request**:
   - Method: **POST**
   - URL: `https://<your-domain>/api/beacon/office-ip`
   - Content type / header: `application/json`
   - Body: `{"token":"<your-beacon-token>"}`
   - (Simpler alternative: Method **GET**, URL = the one-tap GET link, no body.)
4. *(Optional)* **Constraints** → **Wi-Fi SSID** = your office WiFi name, so it only
   runs on the office network.
5. Save, then **disable battery optimization** for MacroDroid so it runs reliably
   in the background.

## Android — Tasker

1. Install **Tasker** (or the free **HTTP Request Shortcuts** app — see below).
2. **Profiles** tab → **+** → **Time** → set **From 08:00**, tick **Repeat**,
   every **60 minutes** (leave "To" empty for a single daily window, or set a wide
   window like 08:00–20:00). Back out.
3. It asks for a task → **New Task** → name it `OfficeBeacon`.
4. In the task: **+** → **Net** → **HTTP Request**.
   - **Method:** `POST`
   - **URL:** `https://<your-domain>/api/beacon/office-ip`
   - **Headers:** `Content-Type: application/json`
   - **Body:** `{"token":"<your-beacon-token>"}`
5. ✅ Done. Tasker fires it at 8 AM and hourly even if the screen is off.
   Make sure Tasker is allowed to run in the background (disable battery
   optimization for it).

### Easier: "HTTP Request Shortcuts" (free, no scripting)

1. Install **HTTP Request Shortcuts** from Play Store.
2. **Create Shortcut** → Method **POST** → URL the POST URL above.
3. **Request Body** → Content type `application/json` → paste `{"token":"..."}`.
4. Save. Open the shortcut once to test (you should see `{"ok":true,...}`).
5. The app has a **Scheduling / "Trigger periodically"** option, or pair it with
   the phone's clock/automation to run at 08:00 and hourly.

---

## iPhone / iPad — Shortcuts

1. Open the **Shortcuts** app → **Automation** tab → **+** → **Create Personal
   Automation** → **Time of Day** → **08:00**, **Daily**.
2. Add action **Get Contents of URL**.
   - URL: `https://<your-domain>/api/beacon/office-ip`
   - Tap **Show More**:
     - **Method:** `POST`
     - **Headers:** add `Content-Type` = `application/json`
     - **Request Body:** **JSON** → add field `token` (Text) = `<your-beacon-token>`
3. Turn **off** "Ask Before Running" so it runs silently.
4. For hourly, either create additional time automations (09:00, 10:00, …) or use
   the **one-tap GET URL** with a repeating automation tool.

> Tip: the simplest iOS setup is **Get Contents of URL** pointed at the GET link
> (`…/office-ip?token=…`) with no headers/body — one action, done.

---

## Verify it's working

- Open **Admin → Settings → Office Beacon**: "Current auto office IP" and "Last
  reported" should update after each run.
- If it hasn't reported in 2+ hours, the panel shows a warning.
- Recommended belt-and-suspenders: also type the static office IP into **Allowed
  Office IPs** and Save, so attendance keeps working even if the beacon is down.
  The beacon then just auto-recovers the rare IP change after a router restart.

## Security

The token is a shared secret embedded in the request. Anyone who has it can set
the office IP, so keep it private. Rotate it anytime with **Regenerate link** in
Settings (old token stops working immediately).
