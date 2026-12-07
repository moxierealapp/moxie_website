// Kampanya (influencer linki, UTM) ve tıklama takibi için ortak yardımcılar.
// Kural mantığı (tekilleştirme, sahte tıklama sınırı, istatistik) veritabanında; burada sadece
// istekten bilgi okuma ve temizleme var. Mobil uygulama da aynı RPC'leri çağırır.

export type Campaign = {
  ref?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
};

export const CAMPAIGN_KEYS = ["ref", "utm_source", "utm_medium", "utm_campaign"] as const;

// İçinde sadece kampanya kodu var ("ref=ayse"); kişiye özel kimlik taşımaz.
export const CAMPAIGN_COOKIE = "mx_kampanya";
export const CAMPAIGN_MAX_AGE = 60 * 60 * 24 * 30; // 30 gün

const TAG = /^[a-z0-9][a-z0-9_.-]{0,39}$/;

export function cleanTag(v: string | null | undefined): string | undefined {
  const t = v?.trim().toLowerCase();
  return t && TAG.test(t) ? t : undefined;
}

export function campaignFromParams(sp: URLSearchParams): Campaign | null {
  const c: Campaign = {};
  for (const k of CAMPAIGN_KEYS) {
    const v = cleanTag(sp.get(k));
    if (v) c[k] = v;
  }
  return Object.keys(c).length ? c : null;
}

export function encodeCampaign(c: Campaign): string {
  return CAMPAIGN_KEYS.filter((k) => c[k]).map((k) => `${k}=${c[k]}`).join("&");
}

export function decodeCampaign(raw: string | undefined | null): Campaign {
  if (!raw) return {};
  try {
    return campaignFromParams(new URLSearchParams(decodeURIComponent(raw))) ?? {};
  } catch {
    return {};
  }
}

// Link önizlemeleri (WhatsApp, Instagram, Telegram…), arama botları ve tarayıcı ön yüklemeleri
// gerçek tıklama değildir; sayılmaz.
const BOT_UA =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|facebookcatalog|whatsapp|telegram|discord|skype|embedly|pinterest|vkshare|quora link|bitlybot|headless|lighthouse|curl|wget|python|go-http|java\/|okhttp|axios|node-fetch|postman/i;

export function isBotRequest(headers: Headers, method = "GET"): boolean {
  if (method !== "GET") return true;
  const purpose = `${headers.get("sec-purpose") ?? ""} ${headers.get("purpose") ?? ""} ${headers.get("x-purpose") ?? ""}`;
  if (/prefetch|prerender|preview/i.test(purpose)) return true;
  if (headers.get("next-router-prefetch")) return true;
  const ua = headers.get("user-agent") ?? "";
  return !ua || BOT_UA.test(ua);
}

// Vercel gerçek istemci IP'sini x-forwarded-for'un ilk değerine yazar. IP veritabanına gönderilir
// ama orada sadece günlük tuzla özetlenir; ham hali saklanmaz.
export function clientIp(headers: Headers): string | null {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || headers.get("x-real-ip") || null;
}

export function userAgent(headers: Headers): string | null {
  return headers.get("user-agent")?.slice(0, 400) ?? null;
}
