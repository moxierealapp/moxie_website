-- Tıklama ve kampanya takibi
--
-- Amaç: "Mağazada gör" tıklamalarını ve influencer/kampanya linklerinden gelen ziyaretleri
-- güvenilir şekilde saymak; affiliate programlarına geçişte kod değiştirmemek.
--
-- Gizlilik tasarımı:
--   * IP ve tarayıcı bilgisi HİÇ saklanmaz. Sadece günlük değişen gizli bir tuzla (salt) üretilmiş
--     özet (visitor_hash) tutulur. Tuz ertesi gün silinir; aynı kişinin farklı günlerdeki
--     kayıtları birbirine bağlanamaz. Özet yalnızca "aynı gün aynı kişi mi" sorusu için.
--   * Kampanya çerezi (mx_kampanya) kişiye özel değil: sadece "ref=ayse" gibi bir kampanya kodu taşır.
--   * Kayıt olan kullanıcının hangi kampanyayla geldiği profile_private.acquisition'da durur
--     (sadece sahibi ve admin görmez; istatistik fonksiyonu yalnızca toplam sayı döner).

-- ─────────────────────────────────────────────────────────────
-- Yardımcılar
-- ─────────────────────────────────────────────────────────────

-- Kampanya kodlarını temizler: küçük harf, a-z 0-9 _ . - ; en fazla 40 karakter. Aksi halde null.
create or replace function public.clean_tag(p text) returns text
language sql immutable set search_path = '' as $$
  select case when lower(btrim(p)) ~ '^[a-z0-9][a-z0-9_.-]{0,39}$' then lower(btrim(p)) end
$$;

-- jsonb kampanya nesnesini temizler; boş anahtarları atar
create or replace function public.clean_campaign(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'ref', public.clean_tag(p->>'ref'),
    'utm_source', public.clean_tag(p->>'utm_source'),
    'utm_medium', public.clean_tag(p->>'utm_medium'),
    'utm_campaign', public.clean_tag(p->>'utm_campaign')))
$$;

create table public.visitor_salts (
  day date primary key,
  salt text not null
);
alter table public.visitor_salts enable row level security;
revoke all on public.visitor_salts from anon, authenticated;

-- Günlük tuzla IP+tarayıcı özeti. Ham değerler hiçbir tabloya yazılmaz.
create or replace function public.visitor_hash(p_ip text, p_ua text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_day date := (now() at time zone 'Europe/Istanbul')::date;
  v_salt text;
begin
  if coalesce(p_ip, '') = '' and coalesce(p_ua, '') = '' then return null; end if;
  insert into public.visitor_salts (day, salt) values (v_day, gen_random_uuid()::text || gen_random_uuid()::text)
    on conflict (day) do nothing;
  delete from public.visitor_salts where day < v_day - 1;
  select salt into v_salt from public.visitor_salts where day = v_day;
  return encode(sha256(convert_to(v_salt || '|' || coalesce(p_ip, '') || '|' || left(coalesce(p_ua, ''), 400), 'UTF8')), 'hex');
end $$;
revoke execute on function public.visitor_hash(text, text) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────
-- Tablolar
-- ─────────────────────────────────────────────────────────────

alter table public.link_clicks
  add column ref text,
  add column utm_source text,
  add column utm_medium text,
  add column utm_campaign text,
  add column visitor_hash text;
create index link_clicks_time_idx on public.link_clicks (clicked_at desc);
create index link_clicks_visitor_idx on public.link_clicks (visitor_hash, clicked_at desc) where visitor_hash is not null;
create index link_clicks_ref_idx on public.link_clicks (ref, clicked_at desc) where ref is not null;

-- Kampanya linkiyle gelen ziyaretler (influencer pilotunun asıl ölçüsü)
create table public.campaign_visits (
  id bigint generated always as identity primary key,
  ref text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  path text check (char_length(path) <= 300),
  visitor_hash text,
  user_id uuid references public.profiles on delete set null,
  visited_at timestamptz not null default now()
);
create index campaign_visits_time_idx on public.campaign_visits (visited_at desc);
create index campaign_visits_ref_idx on public.campaign_visits (ref, visited_at desc);
alter table public.campaign_visits enable row level security;
revoke all on public.campaign_visits from anon, authenticated;

-- Kullanıcının kayıt olurken taşıdığı kampanya (ilk kez yazılır, sonra değişmez)
alter table public.profile_private add column acquisition jsonb;

-- ─────────────────────────────────────────────────────────────
-- Kayıt fonksiyonları
-- ─────────────────────────────────────────────────────────────

-- Kampanya linkiyle gelen ziyareti kaydeder. Aynı kişi aynı gün aynı kampanyayla bir kez sayılır.
create or replace function public.track_visit(p_campaign jsonb, p_path text, p_ip text, p_ua text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_c jsonb := public.clean_campaign(coalesce(p_campaign, '{}'));
  v_hash text;
begin
  if v_c = '{}'::jsonb then return; end if;
  v_hash := public.visitor_hash(p_ip, p_ua);
  if v_hash is not null and exists (
    select 1 from public.campaign_visits
     where visitor_hash = v_hash and visited_at > now() - interval '1 day'
       and ref is not distinct from v_c->>'ref' and utm_source is not distinct from v_c->>'utm_source'
       and utm_campaign is not distinct from v_c->>'utm_campaign') then
    return;
  end if;
  insert into public.campaign_visits (ref, utm_source, utm_medium, utm_campaign, path, visitor_hash, user_id)
  values (v_c->>'ref', v_c->>'utm_source', v_c->>'utm_medium', v_c->>'utm_campaign',
          left(split_part(coalesce(p_path, ''), '?', 1), 300), v_hash, auth.uid());
end $$;
grant execute on function public.track_visit(jsonb, text, text, text) to anon, authenticated;

-- "Mağazada gör": tıklamayı kaydeder, gidilecek linki döner (satışta değilse null).
--   * Bot / link önizlemesi (p_bot) sayılmaz.
--   * Aynı kişi aynı ürüne 30 dk içinde tekrar tıklarsa yeni kayıt açılmaz.
--   * Aynı kişiden saatte 60'tan fazla tıklama sayılmaz (sahte tıklamaya karşı).
--   * Affiliate linkinde {click_id} ve {ref} yer tutucuları doldurulur; satış raporu tıklamayla eşleşir.
create or replace function public.track_click(
  p_product uuid, p_source_type text, p_source_id uuid,
  p_campaign jsonb, p_ip text default null, p_ua text default null, p_bot boolean default false
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_c jsonb := public.clean_campaign(coalesce(p_campaign, '{}'));
  v_hash text;
  v_id bigint;
begin
  select coalesce(affiliate_url, url) into v_url from public.products where id = p_product and in_stock;
  if v_url is null then return null; end if;

  if not coalesce(p_bot, false) then
    v_hash := public.visitor_hash(p_ip, p_ua);
    if v_hash is not null then
      select id into v_id from public.link_clicks
       where visitor_hash = v_hash and product_id = p_product and clicked_at > now() - interval '30 minutes'
       order by clicked_at desc limit 1;
    end if;
    if v_id is null and (v_hash is null or (select count(*) from public.link_clicks
          where visitor_hash = v_hash and clicked_at > now() - interval '1 hour') < 60) then
      insert into public.link_clicks (product_id, source_type, source_id, user_id,
                                      ref, utm_source, utm_medium, utm_campaign, visitor_hash)
      values (p_product, case when p_source_type in ('look', 'tryon', 'product') then p_source_type end, p_source_id, auth.uid(),
              v_c->>'ref', v_c->>'utm_source', v_c->>'utm_medium', v_c->>'utm_campaign', v_hash)
      returning id into v_id;
    end if;
  end if;

  return replace(replace(v_url, '{click_id}', coalesce(v_id::text, '')), '{ref}', coalesce(v_c->>'ref', ''));
end $$;
grant execute on function public.track_click(uuid, text, uuid, jsonb, text, text, boolean) to anon, authenticated;

-- Eski imza: yeni kod yayına çıkana kadar çalışmaya devam etsin
create or replace function public.track_click(p_product uuid, p_source_type text, p_source_id uuid) returns text
language sql security definer set search_path = '' as $$
  select public.track_click(p_product, p_source_type, p_source_id, '{}'::jsonb, null, null, false)
$$;

-- Giriş yapan kullanıcının kampanyasını bir kez yazar (ilk kayıt anı)
create or replace function public.set_acquisition(p_campaign jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_c jsonb := public.clean_campaign(coalesce(p_campaign, '{}'));
begin
  if auth.uid() is null or v_c = '{}'::jsonb then return; end if;
  update public.profile_private
     set acquisition = v_c || jsonb_build_object('at', now())
   where user_id = auth.uid() and acquisition is null;
end $$;
revoke execute on function public.set_acquisition(jsonb) from public, anon;
grant execute on function public.set_acquisition(jsonb) to authenticated;

-- ─────────────────────────────────────────────────────────────
-- Admin istatistikleri (sadece toplamlar; kişi listesi dönmez)
-- ─────────────────────────────────────────────────────────────

create or replace function public.admin_click_stats(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since timestamptz := date_trunc('day', now() at time zone 'Europe/Istanbul') at time zone 'Europe/Istanbul'
                         - make_interval(days => v_days - 1);
begin
  perform public.assert_admin();
  return jsonb_build_object(
    'days', v_days,
    'clicks', (select count(*) from public.link_clicks where clicked_at >= v_since),
    'clickers', (select count(distinct coalesce(user_id::text, visitor_hash)) from public.link_clicks where clicked_at >= v_since),
    'visits', (select count(*) from public.campaign_visits where visited_at >= v_since),
    'signups', (select count(*) from public.profiles where created_at >= v_since),
    'by_day', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'clicks', coalesce(c.n, 0), 'visits', coalesce(v.n, 0)) order by d.day)
        from (select generate_series((v_since at time zone 'Europe/Istanbul')::date,
                                     (now() at time zone 'Europe/Istanbul')::date, interval '1 day')::date as day) d
        left join (select (clicked_at at time zone 'Europe/Istanbul')::date as day, count(*) n
                     from public.link_clicks where clicked_at >= v_since group by 1) c using (day)
        left join (select (visited_at at time zone 'Europe/Istanbul')::date as day, count(*) n
                     from public.campaign_visits where visited_at >= v_since group by 1) v using (day)), '[]'),
    'by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', s, 'clicks', n) order by n desc)
        from (select coalesce(source_type, 'diğer') s, count(*) n from public.link_clicks
               where clicked_at >= v_since group by 1) x), '[]'),
    'by_store', coalesce((
      select jsonb_agg(jsonb_build_object('store', s, 'clicks', n) order by n desc)
        from (select coalesce(nullif(p.store, ''), 'belirsiz') s, count(*) n
                from public.link_clicks c join public.products p on p.id = c.product_id
               where c.clicked_at >= v_since group by 1) x), '[]'),
    'top_products', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'brand', b.name, 'store', p.store,
                                          'affiliate', p.affiliate_url is not null, 'clicks', x.n) order by x.n desc)
        from (select product_id, count(*) n from public.link_clicks where clicked_at >= v_since
               group by 1 order by 2 desc limit 15) x
        join public.products p on p.id = x.product_id
        left join public.brands b on b.id = p.brand_id), '[]'),
    'top_looks', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'clicks', x.n) order by x.n desc)
        from (select source_id, count(*) n from public.link_clicks
               where clicked_at >= v_since and source_type = 'look' and source_id is not null
               group by 1 order by 2 desc limit 10) x
        join public.looks l on l.id = x.source_id), '[]'),
    -- Kampanya hunisi: ziyaret → kayıt → deneme ekleyen → mağaza tıklaması
    'campaigns', coalesce((
      with refs as (
        select coalesce(ref, utm_source) k from public.campaign_visits where visited_at >= v_since
        union select coalesce(ref, utm_source) from public.link_clicks where clicked_at >= v_since
        union select coalesce(pp.acquisition->>'ref', pp.acquisition->>'utm_source')
                from public.profile_private pp join public.profiles pr on pr.id = pp.user_id
               where pr.created_at >= v_since
      ),
      users as (
        select coalesce(pp.acquisition->>'ref', pp.acquisition->>'utm_source') k, pp.user_id
          from public.profile_private pp join public.profiles pr on pr.id = pp.user_id
         where pr.created_at >= v_since and pp.acquisition is not null
      )
      select jsonb_agg(jsonb_build_object(
               'campaign', r.k,
               'visits', (select count(*) from public.campaign_visits v
                           where v.visited_at >= v_since and coalesce(v.ref, v.utm_source) = r.k),
               'signups', (select count(*) from users u where u.k = r.k),
               'tryon_users', (select count(distinct t.user_id) from public.tryons t join users u on u.user_id = t.user_id
                                where u.k = r.k and t.status in ('pending', 'published')),
               'clicks', (select count(*) from public.link_clicks c
                           where c.clicked_at >= v_since and coalesce(c.ref, c.utm_source) = r.k))
             order by r.k)
        from refs r where r.k is not null), '[]'));
end $$;
revoke execute on function public.admin_click_stats(int) from public, anon;
grant execute on function public.admin_click_stats(int) to authenticated;
