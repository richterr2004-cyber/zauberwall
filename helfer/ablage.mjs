// Helfer für die automatische Sicherung der Spielstände. Läuft alle paar Stunden von selbst auf GitHub (.github/workflows/ablage.yml).
// Er holt verschlüsselte Päckchen aus einem Fach bei ntfy.sh, prüft die Unterschrift der App und legt je Gerät genau eine Datei ab. Die alte ist danach weg.
// Lesen kann er die Päckchen nicht, dafür fehlt ihm der Schlüssel. Aufbau und Gegenstück: Ablage.java in der App.
// Aufruf: node ablage.mjs ORDNER
import { createHash, createPublicKey, verify } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DIENST = process.env.DIENST || 'https://ntfy.sh/', FACH = process.env.FACH || 'zwa4d802c9f26fa6f8b1302919f1febf', AUSWEIS = process.env.AUSWEIS || 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEpARJJqVNmoIxzeqf8QlJ6h91RBS0JPr4iVvMD2tBEM98cg0zj9gYokeEY/wiF9Azan0tpbpC0FtDXdyLAMJGfQ==';
export const GRENZE = { antwort: 8 << 20, datei: 90000, geraete: 60, teile: 24, voraus: 48 * 36e5, ab: Date.UTC(2027, 0, 1), saetze: 20000 };
const ZETTEL = /^Z1;([0-9a-f]{32});([0-9]{13});([0-9]{1,2});([0-9]{1,2});([A-Za-z0-9_-]{1,3900})$/, NAME = /^[0-9a-f]{32}\.bin$/;
const warte = ms => new Promise(ok => setTimeout(ok, ms));

/** Alles, was gerade im Fach liegt. Ist der Dienst überlastet, wird mehrmals gewartet. */
async function hole() {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`${DIENST}${FACH}/json?poll=1&scheduled=1&since=all`, { redirect: 'error', signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'Zauberwall' } });
      if (r.status === 200) { const stuecke = []; let n = 0; for await (const s of r.body) { n += s.length; if (n > GRENZE.antwort) throw new Error('viel zu viel im Fach'); stuecke.push(s); } return Buffer.concat(stuecke).toString('utf8'); }
      throw new Error('Antwort ' + r.status);
    } catch (e) { if (i >= 5) throw e; console.log('Versuch', i + 1, String(e.message)); await warte(process.env.DIENST ? 50 : 15000 * (i + 1)); }
  }
}

/** Setzt die Stücke zusammen: Name, Uhrzeit und die ganze Datei. Unvollständiges bleibt liegen. */
export function sammle(text) {
  const M = new Map(); let n = 0;
  for (const zeile of text.split('\n')) {
    if (!zeile.trim()) continue; if (++n > GRENZE.saetze) break; let q; try { q = JSON.parse(zeile); } catch (e) { continue; }
    const m = q && q.event === 'message' && q.topic === FACH && typeof q.message === 'string' && ZETTEL.exec(q.message); if (!m) continue;
    const [, name, zeit, i, von, s] = m, k = `${name};${zeit};${von}`; if (+von < 1 || +von > GRENZE.teile || +i >= +von) continue; if (!M.has(k)) M.set(k, { name, zeit: +zeit, t: Array(+von).fill(null) }); M.get(k).t[+i] = s;
  }
  return [...M.values()].filter(q => q.t.every(Boolean)).map(q => ({ name: q.name, zeit: q.zeit, b: Buffer.from(q.t.join(''), 'base64url') }));
}

const ausweis = () => createPublicKey({ key: Buffer.from(AUSWEIS, 'base64'), format: 'der', type: 'spki' });
/** Steht die Unterschrift der App darunter, und passen Name und Uhrzeit dazu? */
export function echt({ name, zeit, b }, jetzt = Date.now(), wer = ausweis()) {
  if (b.length > GRENZE.datei || b.length < 11 + 60 + 28 || b.subarray(0, 4).toString('latin1') !== 'ZWA1' || b.readUIntBE(4, 6) !== zeit || zeit < GRENZE.ab || zeit > jetzt + GRENZE.voraus) return false;
  const n = b[10], inhalt = b.subarray(11 + n); if (n < 60 || n > 80 || inhalt.length < 28) return false;
  try { return verify('sha256', Buffer.from(`Zauberwall-Ablage|${name}|${zeit}|${createHash('sha256').update(inhalt).digest('hex')}`), wer, b.subarray(11, 11 + n)); } catch (e) { return false; }
}
export const zeitVon = b => b.length > 11 && b.subarray(0, 4).toString('latin1') === 'ZWA1' ? b.readUIntBE(4, 6) : 0;

/** Je Gerät bleibt genau eine Datei, die neueste. Liefert, wie viele neu sind. */
export function ablegen(ordner, pakete, jetzt = Date.now()) {
  fs.mkdirSync(ordner, { recursive: true }); const da = new Map(); for (const f of fs.readdirSync(ordner)) if (NAME.test(f)) da.set(f.slice(0, 32), zeitVon(fs.readFileSync(path.join(ordner, f)))); let neu = 0, falsch = 0, voll = 0; const wer = ausweis();
  for (const p of pakete.sort((a, b) => b.zeit - a.zeit)) {
    if (da.has(p.name) && da.get(p.name) >= p.zeit) continue; if (!echt(p, jetzt, wer)) { falsch++; continue; } if (!da.has(p.name) && da.size >= GRENZE.geraete) { voll++; continue; }
    fs.writeFileSync(path.join(ordner, p.name + '.bin'), p.b); da.set(p.name, p.zeit); neu++;
  }
  if (voll) console.log('Kein Platz für weitere Geräte:', voll); return { neu, falsch, geraete: da.size };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = ablegen(process.argv[2], sammle(await hole())); console.log(`${r.neu} neu, ${r.geraete} Geräte, ${r.falsch} ohne gültige Unterschrift`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `neu=${r.neu}\n`);
}
