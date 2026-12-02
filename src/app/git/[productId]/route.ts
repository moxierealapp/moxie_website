import { NextResponse, type NextRequest } from "next/server";
import { CAMPAIGN_COOKIE, clientIp, decodeCampaign, isBotRequest, userAgent } from "@/lib/domain/attribution";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f-]{36}$/i;

// "Mağazada gör": tıklamayı link_clicks'e yazar, sonra mağazaya (varsa affiliate linke) yönlendirir.
// Botlar ve link önizlemeleri yönlendirilir ama sayılmaz; tekilleştirme veritabanında (track_click).
export async function GET(request: NextRequest, ctx: RouteContext<"/git/[productId]">) {
  const { productId } = await ctx.params;
  if (!UUID.test(productId)) return NextResponse.redirect(new URL("/", request.url));

  const sp = request.nextUrl.searchParams;
  const sourceId = sp.get("id");
  const args = {
    p_product: productId,
    p_source_type: sp.get("from"),
    p_source_id: sourceId && UUID.test(sourceId) ? sourceId : null,
  };

  const supabase = await createClient();
  const tracked = await supabase.rpc("track_click", {
    ...args,
    p_campaign: decodeCampaign(request.cookies.get(CAMPAIGN_COOKIE)?.value),
    p_ip: clientIp(request.headers),
    p_ua: userAgent(request.headers),
    p_bot: isBotRequest(request.headers, request.method),
  });
  // Yeni migration henüz uygulanmadıysa eski imzayla devam et; kullanıcı mağazaya gitsin
  const url = tracked.error ? (await supabase.rpc("track_click", args)).data : tracked.data;

  // Satışta değilse ya da linki yoksa ürün sayfasına dön
  const res = NextResponse.redirect(url ? url : new URL(`/urun/${productId}`, request.url));
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
