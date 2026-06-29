// Fetches the browser's current public IP. Used to enforce the office-IP rule
// when the backend isn't behind a trusted proxy (e.g. local/dev). Behind a
// trusted proxy in production the backend uses X-Forwarded-For instead, so a
// null here is fine.
export async function getPublicIp() {
  const services = [
    'https://api.ipify.org?format=json',
    'https://api64.ipify.org?format=json',
  ];
  for (const url of services) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = await res.json();
      if (data && data.ip) return data.ip;
    } catch {
      // try next service
    }
  }
  return null;
}
