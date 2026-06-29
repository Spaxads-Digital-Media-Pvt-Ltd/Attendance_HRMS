// Self-contained HTML for the office-beacon device. Keep this page open on a
// phone that stays on the office WiFi; it reports the office public IP so the
// attendance allowlist stays current even when the ISP IP changes (e.g. the
// router restarts after a power cut).
//
// Schedule: pings on load, at the top of every hour (so 8:00 AM exactly and
// hourly), AND immediately whenever the device wakes/unlocks or the WiFi
// reconnects — the latter captures a new IP right after a router restart.
export function beaconPageHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Office Attendance Beacon</title>
<style>
  body { font-family: -apple-system, system-ui, sans-serif; background:#0f172a; color:#e2e8f0; margin:0; padding:24px; }
  .card { max-width:520px; margin:0 auto; background:#1e293b; border-radius:14px; padding:22px; }
  h1 { font-size:20px; margin:0 0 4px; }
  .muted { color:#94a3b8; font-size:14px; }
  .ip { font-size:34px; font-weight:700; font-family:ui-monospace,Menlo,monospace; margin:14px 0; letter-spacing:1px; }
  .row { display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid #334155; font-size:14px; }
  .ok { color:#4ade80; } .err { color:#f87171; }
  button { margin-top:16px; width:100%; padding:12px; border:0; border-radius:10px; background:#2563eb; color:#fff; font-size:15px; font-weight:600; }
  .hint { margin-top:14px; font-size:12.5px; color:#94a3b8; line-height:1.5; }
</style>
</head>
<body>
  <div class="card">
    <h1>Office Attendance Beacon</h1>
    <div class="muted">Keep this page open on a device that stays on the office WiFi. It updates at 8 AM and every hour, and instantly when the WiFi reconnects.</div>
    <div class="ip" id="ip">—</div>
    <div class="row"><span>Status</span><span id="status" class="muted">starting…</span></div>
    <div class="row"><span>Last update</span><span id="last" class="muted">never</span></div>
    <div class="row"><span>Next hourly update</span><span id="next" class="muted">—</span></div>
    <button id="now">Update now</button>
    <div class="hint">Tip: keep the screen on (or disable battery optimization for the browser) so the timers aren't paused. For guaranteed firing even with the screen off, use a scheduler app (Android Tasker / iOS Shortcuts) to POST to <code>/api/beacon/office-ip</code>.</div>
  </div>
<script>
  var params = new URLSearchParams(location.search);
  var token = params.get('token') || '';
  var lastOkPing = 0;
  var timer = null;

  function setText(id, txt, cls){ var el=document.getElementById(id); el.textContent=txt; el.className = cls || ''; }

  async function getPublicIp(){
    var urls = ['https://api.ipify.org?format=json','https://api64.ipify.org?format=json'];
    for (var i=0;i<urls.length;i++){
      try { var r = await fetch(urls[i], {cache:'no-store'}); if(r.ok){ var d = await r.json(); if(d && d.ip) return d.ip; } } catch(e){}
    }
    return null;
  }

  async function ping(reason){
    if(!token){ setText('status','No token in URL. Use the link from the admin panel.','err'); return; }
    setText('status','updating… ('+reason+')','muted');
    var ip = await getPublicIp();
    if(ip) setText('ip', ip);
    try {
      var res = await fetch('/api/beacon/office-ip', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ token: token, client_ip: ip })
      });
      var data = await res.json();
      if(res.ok){
        lastOkPing = Date.now();
        setText('ip', data.office_ip || ip || '—');
        setText('status', data.changed ? 'office IP updated ✓' : 'up to date ✓', 'ok');
        setText('last', new Date().toLocaleString(), 'muted');
      } else {
        setText('status', (data && data.error) || ('error '+res.status), 'err');
      }
    } catch(e){ setText('status','network error: '+e.message,'err'); }
  }

  // Self-correcting schedule: fire at the top of every hour (covers 8:00 AM).
  function msToNextTopOfHour(){
    var now = new Date();
    var next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours()+1, 0, 0, 0);
    return next - now;
  }
  function scheduleNext(){
    if(timer) clearTimeout(timer);
    var ms = msToNextTopOfHour();
    var when = new Date(Date.now()+ms);
    setText('next', when.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}), 'muted');
    timer = setTimeout(function(){ ping('hourly').finally(scheduleNext); }, ms);
  }

  // If more than ~58 min since the last successful report, ping now. Used when
  // the device wakes or timers were throttled.
  function catchUp(reason){
    if(Date.now() - lastOkPing > 58*60000){ ping(reason).finally(scheduleNext); }
  }

  document.getElementById('now').addEventListener('click', function(){ ping('manual').finally(scheduleNext); });

  // Wake / reconnect triggers — these are what save the morning case.
  document.addEventListener('visibilitychange', function(){ if(!document.hidden) catchUp('wake'); });
  window.addEventListener('focus', function(){ catchUp('focus'); });
  // WiFi reconnect after a router restart -> grab the new IP immediately.
  window.addEventListener('online', function(){ ping('reconnect').finally(scheduleNext); });

  // Safety net in case background timers were paused by the OS.
  setInterval(function(){ if(Date.now() - lastOkPing > 60*60000){ ping('catchup').finally(scheduleNext); } }, 60000);

  // Go.
  ping('startup').finally(scheduleNext);
</script>
</body>
</html>`;
}
