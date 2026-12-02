const express = require('express');
const path = require('path');

const app = express();
app.set('trust proxy', true);          // مهم جدًا: Railway بيحط بروكسي
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  const raw = xff ? xff.split(',')[0].trim() : (req.socket.remoteAddress || '');
  return raw.replace(/^::ffff:/, '');
}

const isPrivate = ip =>
  !ip || /^(::1|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|f[cd])/i.test(ip);

async function jget(url, headers = {}) {
  const r = await fetch(url, {
    headers: { 'Accept': 'application/json', 'User-Agent': 'where-am-i/1.0', ...headers },
    signal: AbortSignal.timeout(7000)
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

function norm(o) {
  return {
    ip: o.ip, city: o.city, region: o.region, country: o.country,
    countryCode: o.countryCode, lat: o.lat, lon: o.lon,
    isp: o.isp, org: o.org, asn: o.asn,
    timezone: o.timezone, utcOffset: o.utcOffset,
    flag: o.flag, proxy: !!o.proxy, vpn: !!o.vpn, hosting: !!o.hosting,
    source: o.source
  };
}

async function geo(ip) {
  const target = ip || '';
  const providers = [
    async () => {
      const d = await jget(`https://ipwho.is/${target}?lang=ar`);
      if (!d.success) throw new Error('no');
      return norm({
        ip: d.ip, city: d.city, region: d.region, country: d.country,
        countryCode: d.country_code, lat: d.latitude, lon: d.longitude,
        isp: d.connection?.isp, org: d.connection?.org, asn: d.connection?.asn,
        timezone: d.timezone?.id, utcOffset: d.timezone?.utc,
        flag: d.flag?.emoji, proxy: d.security?.proxy, vpn: d.security?.vpn,
        hosting: d.security?.hosting, source: 'ipwho.is'
      });
    },
    async () => {
      const d = await jget(`https://ipapi.co/${target}/json/`);
      if (d.error) throw new Error('no');
      return norm({
        ip: d.ip, city: d.city, region: d.region, country: d.country_name,
        countryCode: d.country_code, lat: d.latitude, lon: d.longitude,
        org: d.org, asn: d.asn, timezone: d.timezone, utcOffset: d.utc_offset,
        source: 'ipapi.co'
      });
    },
    async () => {
      const d = await jget(`http://ip-api.com/json/${target}?fields=status,country,countryCode,regionName,city,lat,lon,timezone,isp,org,as,proxy,hosting,query`);
      if (d.status !== 'success') throw new Error('no');
      return norm({
        ip: d.query, city: d.city, region: d.regionName, country: d.country,
        countryCode: d.countryCode, lat: d.lat, lon: d.lon,
        isp: d.isp, org: d.org, asn: d.as, timezone: d.timezone,
        proxy: d.proxy, hosting: d.hosting, source: 'ip-api.com'
      });
    }
  ];

  for (const p of providers) {
    try { return await p(); } catch { /* جرّب اللي بعده */ }
  }
  return { ip, unknown: true };
}

function parseUA(ua = '') {
  const os =
    /Windows NT 1[01]/.test(ua) ? 'Windows 10/11' :
    /Windows/.test(ua) ? 'Windows' :
    /Android (\d+(\.\d+)?)/.test(ua) ? 'Android ' + ua.match(/Android (\d+(\.\d+)?)/)[1] :
    /iPhone|iPad|iPod/.test(ua) ? 'iOS' :
    /Mac OS X/.test(ua) ? 'macOS' :
    /Linux/.test(ua) ? 'Linux' : 'غير معروف';

  const br =
    /Edg\//.test(ua) ? 'Edge' :
    /OPR\/|Opera/.test(ua) ? 'Opera' :
    /SamsungBrowser/.test(ua) ? 'Samsung Internet' :
    /Chrome\//.test(ua) ? 'Chrome' :
    /Firefox\//.test(ua) ? 'Firefox' :
    /Safari\//.test(ua) ? 'Safari' : 'غير معروف';

  const type = /iPad|Tablet/.test(ua) ? 'تابلت' : /Mobi|Android|iPhone/.test(ua) ? 'موبايل' : 'كمبيوتر';
  return { os, br, type };
}

app.get('/api/locate', async (req, res) => {
  const ip = clientIp(req);
  const ua = req.headers['user-agent'] || '';

  const data = isPrivate(ip)
    ? { ip, private: true }
    : await geo(ip);

  res.set('Cache-Control', 'no-store');
  res.json({
    ok: true,
    location: data,
    device: {
      ...parseUA(ua),
      ua,
      lang: req.headers['accept-language'] || '',
      referer: req.headers['referer'] || '',
      protocol: req.headers['x-forwarded-proto'] || req.protocol,
      secure: (req.headers['x-forwarded-proto'] || req.protocol) === 'https'
    },
    serverTime: new Date().toISOString(),
    serverTz: Intl.DateTimeFormat().resolvedOptions().timeZone
  });
});

app.get('/api/reverse', async (req, res) => {
  const { lat, lon } = req.query;
  if (!lat || !lon) return res.status(400).json({ ok: false });
  try {
    const d = await jget(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&accept-language=ar`,
      { 'User-Agent': 'where-am-i/1.0 (railway app)' }
    );
    res.json({ ok: true, address: d.display_name, details: d.address || {} });
  } catch {
    res.json({ ok: false });
  }
});

app.get('/api/health', (_, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log('listening on ' + PORT));