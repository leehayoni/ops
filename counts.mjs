// 점검 전에 GoatCounter에서 최근 7일 방문을 읽어 services.json의 metrics를 채운다.
// 워크플로 안에서만 덮어쓰고 커밋하지 않는다. 읽기에 실패하면 손으로 적은 값을 그대로 둔다.
import { readFileSync, writeFileSync } from "node:fs";

const DAY = 864e5;
const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const today = Date.parse(iso(Date.now() + 9 * 36e5)); // KST 날짜
const ago = (n) => iso(today - n * DAY);
const daysFrom = (d) => Math.round((today - Date.parse(d)) / DAY);

async function count(code, from, to) {
  const r = await fetch(`https://${code}.goatcounter.com/counter/TOTAL.json?start=${from}&end=${to}`, {
    headers: { "user-agent": "ops-check" }, signal: AbortSignal.timeout(15000),
  });
  if (r.status === 404) return 0; // 그 기간 방문 없음
  if (!r.ok) throw new Error(`GoatCounter ${r.status} (Settings의 visitor counts 허용 확인)`);
  const digits = String((await r.json()).count ?? "").replace(/\D/g, "");
  if (!digits) throw new Error("GoatCounter 응답에 count 없음");
  return Number(digits);
}

const config = read("./services.json");
const counters = read("./counters.json");
for (const s of config.services) {
  const c = counters[s.id];
  if (!c || s.status !== "active") continue;
  if (c.url) s.url = c.url;
  try {
    const week = await count(c.goatcounter, ago(6), ago(0));
    const full = daysFrom(c.since) >= 6;          // 7일이 다 쌓였는가
    const comparable = daysFrom(c.since) >= 13;   // 그 전 7일도 다 쌓였는가
    s.metrics = { date: ago(0), visitors7d: week, revenue: s.metrics?.revenue || 0, note: `GoatCounter 7일 방문 ${week}${full ? "" : ` (${c.since}부터 측정)`}` };
    s.metricsHistory = comparable ? [{ date: ago(7), visitors7d: await count(c.goatcounter, ago(13), ago(7)) }] : [];
    // 7일이 안 쌓였는데 방문이 적다고 제거예정이 되지 않게, 다 쌓이는 날까지 판정을 미룬다.
    if (!full && week < 30 && s.deployed && daysFrom(s.deployed) >= 13 && !s.test && !s.decision)
      s.test = { name: "방문 측정", start: c.since, days: 6, goal: "주 방문 30명 넘기기" };
    console.log(`${s.id}: 7일 ${week}명`);
  } catch (e) {
    console.log(`${s.id}: ${e.message} → 기존 숫자 유지`);
  }
}
writeFileSync(new URL("./services.json", import.meta.url), JSON.stringify(config, null, 2));
