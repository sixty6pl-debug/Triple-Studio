// Podpisane ciasteczka: sesja zalogowanego użytkownika i krótkotrwały stan logowania przez Discord.
// Sekret do podpisu jest w zmiennej środowiskowej SESJA_SEKRET (ustawienia Vercel).
import crypto from 'node:crypto';

export const SESJA = 'sf_sesja';
export const STAN = 'sf_stan';
export const DNI = 30;

function sekret() {
  const s = process.env.SESJA_SEKRET;
  if (!s || s.length < 16) throw new Error('Brak zmiennej SESJA_SEKRET w ustawieniach Vercel');
  return s;
}

function podpis(dane) {
  return crypto.createHmac('sha256', sekret()).update(dane).digest('base64url');
}

export function zapakuj(obiekt, sekundy) {
  const dane = Buffer.from(JSON.stringify({ ...obiekt, exp: Date.now() + sekundy * 1000 })).toString('base64url');
  return dane + '.' + podpis(dane);
}

export function rozpakuj(req, nazwa) {
  const naglowek = req.headers.get('cookie') || '';
  const m = naglowek.split(/;\s*/).find(c => c.startsWith(nazwa + '='));
  if (!m) return null;
  const [dane, sig] = m.slice(nazwa.length + 1).split('.');
  if (!dane || !sig) return null;
  const oczekiwany = podpis(dane);
  if (sig.length !== oczekiwany.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(oczekiwany))) return null;
  try {
    const o = JSON.parse(Buffer.from(dane, 'base64url').toString());
    return o.exp > Date.now() ? o : null;
  } catch (e) { return null; }
}

export function ciasteczko(nazwa, wartosc, sekundy) {
  return nazwa + '=' + wartosc + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + sekundy;
}

export function ciasteczkoSesji(uzytkownik) {
  return ciasteczko(SESJA, zapakuj({ uid: uzytkownik.id, sv: uzytkownik.sv || 0 }, DNI * 86400), DNI * 86400);
}

export const usunSesje = () => ciasteczko(SESJA, '', 0);

export function przekieruj(gdzie, ...cookies) {
  const h = new Headers({ Location: gdzie, 'Cache-Control': 'no-store' });
  for (const c of cookies) if (c) h.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers: h });
}

export function json(obiekt, status = 200, ...cookies) {
  const h = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  for (const c of cookies) if (c) h.append('Set-Cookie', c);
  return new Response(JSON.stringify(obiekt), { status, headers: h });
}

// Adres powrotu po logowaniu: tylko ścieżka na tej samej stronie
export function bezpiecznyPowrot(wroc, domyslny = '/') {
  if (typeof wroc !== 'string' || !wroc.startsWith('/') || wroc.startsWith('//') || wroc.includes('\\')) return domyslny;
  return wroc;
}
