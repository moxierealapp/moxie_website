import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  CAMPAIGN_COOKIE, CAMPAIGN_MAX_AGE, campaignFromParams, clientIp, encodeCampaign, isBotRequest, userAgent,
} from "@/lib/domain/attribution";

// Supabase oturum çerezlerini her istekte tazeler.
// Kampanya linkiyle gelindiyse (?ref=ayse, utm_*) kampanyayı çereze yazar ve ziyareti sayar.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // getClaims JWT'yi yerelde doğrular (asimetrik anahtar); süresi dolmuşsa oturumu yeniler
  await supabase.auth.getClaims();

  const campaign = campaignFromParams(request.nextUrl.searchParams);
  if (campaign && request.method === "GET" && !request.headers.get("rsc")) {
    // Son gelinen kampanya geçerli (30 gün); kayıt anında profile_private.acquisition'a yazılır
    response.cookies.set(CAMPAIGN_COOKIE, encodeCampaign(campaign), {
      maxAge: CAMPAIGN_MAX_AGE, path: "/", sameSite: "lax", httpOnly: true, secure: request.nextUrl.protocol === "https:",
    });
    if (!isBotRequest(request.headers, request.method)) {
      // Sayım başarısız olsa da sayfa açılmalı
      await supabase
        .rpc("track_visit", {
          p_campaign: campaign,
          p_path: request.nextUrl.pathname,
          p_ip: clientIp(request.headers),
          p_ua: userAgent(request.headers),
        })
        .then(() => undefined, () => undefined);
    }
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
