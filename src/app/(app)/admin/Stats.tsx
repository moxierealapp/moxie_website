import Link from "next/link";

export type ClickStats = {
  days: number;
  clicks: number;
  clickers: number;
  visits: number;
  signups: number;
  by_day: { day: string; clicks: number; visits: number }[];
  by_source: { source: string; clicks: number }[];
  by_store: { store: string; clicks: number }[];
  top_products: { id: string; name: string; brand: string | null; store: string | null; affiliate: boolean; clicks: number }[];
  top_looks: { id: string; title: string; clicks: number }[];
  campaigns: { campaign: string; visits: number; signups: number; tryon_users: number; clicks: number }[];
};

const PERIODS = [7, 30, 90];
const SOURCE_LABELS: Record<string, string> = { look: "Kombin sayfası", tryon: "Deneme", product: "Ürün sayfası" };

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-3">
      <div className="text-2xl font-semibold tabular-nums">{value.toLocaleString("tr-TR")}</div>
      <div className="text-xs text-muted">{label}</div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-xs font-semibold tracking-widest text-royal">{title.toLocaleUpperCase("tr-TR")}</h2>
      {children}
    </section>
  );
}

function Bars({ rows }: { rows: { label: React.ReactNode; value: number; key: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="text-sm text-muted">Henüz veri yok.</p>;
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.key} className="text-sm">
          <div className="flex justify-between gap-3">
            <span className="min-w-0 truncate">{r.label}</span>
            <span className="tabular-nums text-muted">{r.value}</span>
          </div>
          <div className="mt-0.5 h-1.5 rounded-full bg-placeholder">
            <div className="h-1.5 rounded-full bg-mocha" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Stats({ stats }: { stats: ClickStats | null }) {
  if (!stats) return <p className="text-sm text-muted">İstatistikler yüklenemedi. Tıklama takibi migration&apos;ı uygulandı mı?</p>;
  const maxDay = Math.max(1, ...stats.by_day.map((d) => Math.max(d.clicks, d.visits)));

  return (
    <div className="pb-10">
      <nav className="flex gap-2 text-sm">
        {PERIODS.map((d) => (
          <Link key={d} href={`/admin?sekme=istatistik&gun=${d}`}
            className={`rounded-full border px-3 py-1 ${stats.days === d ? "border-royal bg-royal text-bg" : "border-line"}`}>
            Son {d} gün
          </Link>
        ))}
      </nav>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Tile label="Mağaza tıklaması" value={stats.clicks} />
        <Tile label="Tıklayan kişi (günlük tekil)" value={stats.clickers} />
        <Tile label="Kampanya ziyareti" value={stats.visits} />
        <Tile label="Yeni kayıt" value={stats.signups} />
      </div>

      <Section title="Günlük">
        <div className="flex h-28 items-end gap-px" aria-label="Günlük tıklama ve ziyaret">
          {stats.by_day.map((d) => (
            <div key={d.day} className="flex flex-1 items-end gap-px" title={`${d.day}: ${d.clicks} tıklama, ${d.visits} ziyaret`}>
              <div className="flex-1 rounded-t-sm bg-royal" style={{ height: `${(d.clicks / maxDay) * 100}%` }} />
              <div className="flex-1 rounded-t-sm bg-mocha/60" style={{ height: `${(d.visits / maxDay) * 100}%` }} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex gap-4 text-xs text-muted">
          <span><span className="mr-1 inline-block size-2 rounded-sm bg-royal" />Tıklama</span>
          <span><span className="mr-1 inline-block size-2 rounded-sm bg-mocha/60" />Kampanya ziyareti</span>
        </div>
      </Section>

      <Section title="Kampanyalar">
        {stats.campaigns.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr><th className="py-1 font-normal">Kod</th><th className="font-normal">Ziyaret</th><th className="font-normal">Kayıt</th><th className="font-normal">Deneme ekleyen</th><th className="font-normal">Tıklama</th></tr>
              </thead>
              <tbody className="tabular-nums">
                {stats.campaigns.map((c) => (
                  <tr key={c.campaign} className="border-t border-line">
                    <td className="py-1.5 font-medium">{c.campaign}</td><td>{c.visits}</td><td>{c.signups}</td><td>{c.tryon_users}</td><td>{c.clicks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted">Henüz kampanya yok. Influencer&apos;a özel link: <code>www.moxie.com.tr/u/kullaniciadi?ref=kod</code></p>
        )}
      </Section>

      <Section title="En çok tıklanan ürünler">
        <Bars rows={stats.top_products.map((p) => ({
          key: p.id,
          value: p.clicks,
          label: <Link href={`/urun/${p.id}`}>{p.brand ? `${p.brand} · ` : ""}{p.name}{p.affiliate ? " · işbirliği" : ""}</Link>,
        }))} />
      </Section>

      <Section title="En çok tıklatan kombinler">
        <Bars rows={stats.top_looks.map((l) => ({ key: l.id, value: l.clicks, label: <Link href={`/k/${l.id}`}>{l.title}</Link> }))} />
      </Section>

      <div className="grid grid-cols-2 gap-4">
        <Section title="Mağaza">
          <Bars rows={stats.by_store.map((s) => ({ key: s.store, value: s.clicks, label: s.store }))} />
        </Section>
        <Section title="Nereden">
          <Bars rows={stats.by_source.map((s) => ({ key: s.source, value: s.clicks, label: SOURCE_LABELS[s.source] ?? s.source }))} />
        </Section>
      </div>

      <p className="mt-6 text-xs text-muted">
        Botlar ve link önizlemeleri sayılmaz; aynı kişinin aynı ürüne 30 dakika içindeki tekrar tıklaması bir kez sayılır.
        IP saklanmaz, sadece gün içinde geçerli bir özet tutulur.
      </p>
    </div>
  );
}
