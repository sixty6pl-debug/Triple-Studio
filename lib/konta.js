// Konta użytkowników Triple Studio w bazie Upstash Redis (podłączanej w Vercel przez Marketplace).
// Klucze: u/<id> – konto; email/<adres> – id konta; steam/<steamId> – id konta;
// discord/<discordId> – id konta; proby/<adres> – licznik nieudanych logowań.
import crypto from 'node:crypto';
import { rozpakuj, SESJA, json } from './sesja.js';

// Vercel dodaje zmienne KV_REST_API_URL i KV_REST_API_TOKEN po podłączeniu Upstash Redis;
// starsze podłączenia mają nazwy UPSTASH_REDIS_REST_URL i UPSTASH_REDIS_REST_TOKEN.
const PREFIKS = 'sf:';
async function redis(...polecenie) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('Brak bazy kont: podłącz Upstash Redis w zakładce Storage projektu na Vercel');
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(polecenie)
  });
  const d = await r.json();
  if (d.error) throw new Error('Redis: ' + d.error);
  return d.result;
}
const sklepRedis = {
  get: async klucz => { const v = await redis('GET', PREFIKS + klucz); return v == null ? null : JSON.parse(v); },
  setJSON: (klucz, wartosc) => redis('SET', PREFIKS + klucz, JSON.stringify(wartosc)),
  delete: klucz => redis('DEL', PREFIKS + klucz)
};
export function magazyn() {
  return globalThis.__MAGAZYN_TESTOWY__ || sklepRedis;
}

const pobierz = async klucz => (await magazyn().get(klucz)) || null;
const zapisz = (klucz, wartosc) => magazyn().setJSON(klucz, wartosc);
const usun = klucz => magazyn().delete(klucz);

export const normalizujEmail = e => String(e || '').trim().toLowerCase();
export const poprawnyEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 200;

export function oczyscNick(n) {
  return String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 32);
}

// ---------- hasła ----------
export function hashHasla(haslo) {
  const sol = crypto.randomBytes(16);
  const h = crypto.scryptSync(haslo, sol, 64, { N: 16384, r: 8, p: 1 });
  return 'scrypt$' + sol.toString('base64') + '$' + h.toString('base64');
}
export function sprawdzHaslo(haslo, zapis) {
  if (!zapis || !zapis.startsWith('scrypt$')) return false;
  const [, s, h] = zapis.split('$');
  const oczekiwany = Buffer.from(h, 'base64');
  const wynik = crypto.scryptSync(haslo, Buffer.from(s, 'base64'), oczekiwany.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(wynik, oczekiwany);
}
export function bladHasla(haslo) {
  if (typeof haslo !== 'string' || haslo.length < 8) return 'Hasło musi mieć co najmniej 8 znaków.';
  if (haslo.length > 200) return 'Hasło jest za długie.';
  return null;
}

// ---------- konta ----------
export const kontoPoId = id => pobierz('u/' + id);
export async function kontoPoEmailu(email) {
  const id = await pobierz('email/' + normalizujEmail(email));
  return id ? kontoPoId(id) : null;
}
export async function kontoPoSerwisie(serwis, idZewn) {
  const id = await pobierz(serwis + '/' + idZewn);
  return id ? kontoPoId(id) : null;
}
export const zapiszKonto = k => zapisz('u/' + k.id, k);

export async function utworzKonto({ email = null, haslo = null, nick, steam = null, discord = null }) {
  const k = {
    id: crypto.randomUUID(),
    nick: oczyscNick(nick) || 'Gracz',
    email: email ? normalizujEmail(email) : null,
    haslo: haslo ? hashHasla(haslo) : null,
    steam, discord,
    sv: 0,
    utworzono: new Date().toISOString()
  };
  await zapiszKonto(k);
  if (k.email) await zapisz('email/' + k.email, k.id);
  if (steam) await zapisz('steam/' + steam.id, k.id);
  if (discord) await zapisz('discord/' + discord.id, k.id);
  return k;
}

export async function zmienEmail(k, nowy) {
  if (k.email) await usun('email/' + k.email);
  k.email = nowy;
  if (nowy) await zapisz('email/' + nowy, k.id);
}

export async function polaczSerwis(k, serwis, dane) {
  if (k[serwis]) await usun(serwis + '/' + k[serwis].id);
  k[serwis] = dane;
  await zapisz(serwis + '/' + dane.id, k.id);
  await zapiszKonto(k);
}

export async function odlaczSerwis(k, serwis) {
  if (!k[serwis]) return;
  await usun(serwis + '/' + k[serwis].id);
  k[serwis] = null;
  await zapiszKonto(k);
}

// Ile sposobów logowania zostanie po odłączeniu danego serwisu
export function sposobyLogowania(k, bez = null) {
  let n = 0;
  if (k.email && k.haslo && bez !== 'haslo') n++;
  if (k.steam && bez !== 'steam') n++;
  if (k.discord && bez !== 'discord') n++;
  return n;
}

export async function usunKonto(k) {
  if (k.email) await usun('email/' + k.email);
  if (k.steam) await usun('steam/' + k.steam.id);
  if (k.discord) await usun('discord/' + k.discord.id);
  await usun('u/' + k.id);
}

// ---------- ochrona przed zgadywaniem haseł ----------
const LIMIT_PROB = 8, BLOKADA_MS = 15 * 60 * 1000;
export async function zablokowany(email) {
  const p = await pobierz('proby/' + normalizujEmail(email));
  return !!(p && p.n >= LIMIT_PROB && Date.now() - p.t < BLOKADA_MS);
}
export async function nieudanaProba(email) {
  const klucz = 'proby/' + normalizujEmail(email);
  const p = await pobierz(klucz);
  const swieza = p && Date.now() - p.t < BLOKADA_MS;
  await zapisz(klucz, { n: swieza ? p.n + 1 : 1, t: Date.now() });
}
export const wyczyscProby = email => usun('proby/' + normalizujEmail(email));

// ---------- bieżący użytkownik ----------
export async function biezacy(req) {
  const s = rozpakuj(req, SESJA);
  if (!s) return null;
  const k = await kontoPoId(s.uid);
  if (!k || (k.sv || 0) !== s.sv) return null;
  return k;
}

export function publiczne(k) {
  return {
    zalogowany: true,
    id: k.id,
    nick: k.nick,
    email: k.email,
    maHaslo: !!k.haslo,
    steam: k.steam ? { ...k.steam, profil: 'https://steamcommunity.com/profiles/' + k.steam.id } : null,
    discord: k.discord || null
  };
}

// Żądania zmieniające dane muszą przyjść z tej samej strony
export function zTejStrony(req) {
  const o = req.headers.get('origin');
  return !o || o === new URL(req.url).origin;
}

export async function wczytajJson(req) {
  try { return await req.json(); } catch (e) { return {}; }
}

export const discordWlaczony = () => !!(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET);

export const blad = (tekst, status = 400) => json({ ok: false, blad: tekst }, status);
