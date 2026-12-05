// 모든 서비스 운영 점검. 의존성 없음 (Node 20+ 내장 fetch).
// 사용: node check.mjs            → status.json, STATUS.md 생성
//       GITHUB_TOKEN, GITHUB_REPOSITORY 가 있으면 문제별 이슈를 열고, 해결되면 닫는다.
import { readFileSync, writeFileSync } from "node:fs";

const TIMEOUT_MS = 15000;
const SLOW_MS = 4000;
const PRICE_MAX_AGE_DAYS = 30;
const MONEY_PATTERNS = /referralCode=|[?&](ref|via|aff|affiliate|referral)=|adsbygoogle|googlesyndication/i;
const COMMERCIAL = new Set(["affiliate", "ads", "paid"]);
// 수익화 판정 기준
const GRACE_DAYS = 14;        // 배포 후 이 기간은 판정 유예
const MIN_VISITORS_7D = 30;   // 유예 이후 주 방문이 이보다 적고 매출 0이면 제거예정
const METRIC_MAX_AGE = 14;    // metrics가 이보다 오래되면 "숫자 기록 필요"

const now = new Date();
const today = now.toISOString().slice(0, 10);
const { services, accounts = {} } = JSON.parse(readFileSync(new URL("./services.json", import.meta.url)));

// GitHub 리포 읽기: 계정(owner)별 토큰 → 없으면 기본 GITHUB_TOKEN(공개 리포만 읽힘)
async function gh(repo, path) {
  const owner = repo.split("/")[0];
  const token = process.env[accounts[owner]] || process.env.GITHUB_TOKEN;
  const headers = { accept: "application/vnd.github+json", "user-agent": "ops-check" };
  if (token) headers.authorization = `Bearer ${token}`;
  const r = await fetch(`https://api.github.com/repos/${repo}${path}`, { headers });
  return { status: r.status, json: r.ok ? await r.json() : null };
}

async function get(url, opts = {}) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal, headers: { "user-agent": "ops-check", ...(opts.headers || {}) } });
    const text = await r.text();
    return { ok: r.ok, status: r.status, ms: Date.now() - t0, text };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, text: "", error: e.name === "AbortError" ? "timeout" : e.message };
  } finally {
    clearTimeout(timer);
  }
}

function dig(obj, path) {
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function sameOriginScripts(html, base) {
  const out = new Set();
  const re = /<(?:script[^>]+src|link[^>]+rel=["']modulepreload["'][^>]*href)=["']([^"']+\.js)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const u = new URL(m[1], base);
      if (u.origin === new URL(base).origin) out.add(u.href);
    } catch {}
  }
  return [...out];
}


const daysSince = (d) => Math.floor((now - new Date(d)) / 864e5);
const addDays = (d, n) => new Date(new Date(d).getTime() + n * 864e5).toISOString().slice(0, 10);

// 유입 추세: metricsHistory(과거 기록) + metrics(최신)로 주간 방문 변화 계산
function trafficTrend(s) {
  const pts = [...(s.metricsHistory || [])];
  if (s.metrics && !pts.some((p) => p.date === s.metrics.date)) pts.push(s.metrics);
  const vals = pts.filter((p) => p.visitors7d != null).sort((a, b) => a.date.localeCompare(b.date));
  if (!vals.length) return { dir: "unknown", label: "숫자 없음", latest: null };
  const latest = vals[vals.length - 1], prev = vals[vals.length - 2];
  if (!prev) return { dir: "new", label: `주 ${latest.visitors7d}명 (비교 기록 없음)`, latest: latest.visitors7d, date: latest.date };
  const diff = latest.visitors7d - prev.visitors7d;
  const pct = prev.visitors7d ? Math.round((diff / prev.visitors7d) * 100) : null;
  const dir = diff > 0 ? "up" : diff < 0 ? "down" : "flat";
  const arrow = { up: "↑", down: "↓", flat: "→" }[dir];
  return { dir, label: `주 ${latest.visitors7d}명 ${arrow} (${prev.date} ${prev.visitors7d}명 대비 ${pct == null ? diff : (pct > 0 ? "+" : "") + pct + "%"})`, latest: latest.visitors7d, date: latest.date };
}

// 수익화 관점 판정: keep(유지) | update(업데이트) | retire(제거예정)
function moneyVerdict(s) {
  const m = s.metrics || {};
  const rev = m.revenue || 0;
  const v = (bucket, reason, fix = null) => ({ bucket, reason, fix });
  const deployedDays = s.deployed ? daysSince(s.deployed) : null;
  if (s.decision) return v(s.decision.bucket, `${s.decision.reason} (직접 결정 ${s.decision.date})`, s.decision.fix || null);
  if (rev > 0) return v("keep", `매출 ${rev.toLocaleString("ko-KR")}원 발생`, "매출이 나는 경로를 더 키우기");
  if (s.test) {
    const t = s.test;
    if (!t.start) return v("update", `${t.name} 준비 완료, 아직 시작 전`, `게시한 날을 services.json test.start에 기록 (목표: ${t.goal})`);
    const end = addDays(t.start, t.days || 14);
    if (today <= end) return v("keep", `${t.name} 진행 중 · ${end} 판정 (목표 ${t.goal})`);
    if (!t.result) return v("update", `${t.name} 판정일(${end}) 지남`, `${t.data || "결과"} 확인 → test.result 기록, 목표 미달이면 decision: retire`);
    return v("update", `${t.name} 결과: ${t.result}`, "결과를 보고 decision(keep/retire) 기록");
  }
  if (s.seasonEnds) return v("retire", `시즌 서비스 · ${s.seasonEnds} 종료`, "종료일이 지나면 status: retired");
  if (!s.payer) return v("retire", "돈 낼 사람이 정해지지 않음", "돈 낼 사람을 한 줄로 쓸 수 있으면 payer에 적고 재평가, 아니면 접기");
  if (!m.date || daysSince(m.date) > METRIC_MAX_AGE) return v("update", "최근 숫자 기록 없음", "7일 방문자·매출을 services.json metrics에 기록");
  if (s.money === "none") return v("update", `돈 낼 사람(${s.payer})은 있는데 돈 받는 장치가 없음`, "결제·제휴·광고 중 하나 붙이기");
  const vis = m.visitors7d ?? 0;
  if (deployedDays != null && deployedDays >= GRACE_DAYS && vis < MIN_VISITORS_7D)
    return v("retire", `배포 ${deployedDays}일 · 주 방문 ${vis}명 · 매출 0`, "추가 작업 중단");
  if (deployedDays != null && deployedDays < GRACE_DAYS)
    return v("update", `매출 0 · 주 방문 ${vis}명 (유예 ${addDays(s.deployed, GRACE_DAYS)}까지)`, `${addDays(s.deployed, GRACE_DAYS)}까지 주 방문 ${MIN_VISITORS_7D}명 넘기기, 못 넘기면 제거예정으로 자동 전환`);
  return v("update", `매출 0 · 주 방문 ${vis}명`, "돈 받는 장치의 전환을 한 번 더 시도");
}

async function checkService(s) {
  const findings = []; // { level: fail|warn|info, check, msg }
  const add = (level, check, msg, fix) => findings.push({ level, check, msg, ...(fix ? { fix } : {}) });
  const result = { id: s.id, name: s.name, url: s.url, status: s.status, pages: [], api: [], findings };

  if (s.status !== "active") return result;
  result.verdict = moneyVerdict(s);
  result.trend = trafficTrend(s);
  if (s.metrics) result.metrics = s.metrics;
  if (s.panel) result.panel = s.panel;
  if (s.kind) result.kind = s.kind;
  if (s.kind === "figma-plugin") return result; // 웹 점검 대상 아님, 수익화 판정만

  // 1) 페이지 응답
  let firstHtml = "";
  for (const p of s.pages || ["/"]) {
    const url = new URL(p, s.url).href;
    const r = await get(url);
    result.pages.push({ path: p, status: r.status, ms: r.ms });
    if (!r.ok) add("fail", `down:${p}`, `${p} 응답 실패 (${r.status || r.error})`, "배포 대시보드에서 최근 배포 실패 여부 확인 후 재배포");
    else if (r.ms > SLOW_MS) add("warn", `slow:${p}`, `${p} 응답 ${r.ms}ms (느림)`);
    if (!firstHtml && r.ok) firstHtml = r.text;
  }

  // 2) 번들 읽기 (GA·수익 링크 감지용)
  let bundle = firstHtml;
  if (firstHtml) {
    for (const src of sameOriginScripts(firstHtml, s.url)) {
      const r = await get(src);
      if (r.ok) bundle += "\n" + r.text;
    }
  }

  // 2.5) 성장 기본기: 방문자 측정 · 링크 미리보기 · 검색 등록 · 포털
  if (firstHtml) {
    const vercelAnalytics = firstHtml.includes("/_vercel/insights/script.js");
    const cfAnalytics = /static\.cloudflareinsights\.com|cf-beacon/i.test(firstHtml);
    const gaTag = /googletagmanager\.com\/gtag|gtag\(/i.test(bundle);
    if (vercelAnalytics) {
      const r = await get(new URL("/_vercel/insights/script.js", s.url).href);
      if (!r.ok) add("warn", "analytics-off", `Vercel Web Analytics가 꺼져 있음 (스크립트 ${r.status || r.error}) → 방문자 수가 0으로 쌓이는 중`,
        "Analytics 탭에서 Enable 확인 → 켜져 있으면 프로덕션 재배포(vercel --prod) 후 /_vercel/insights/script.js가 열리는지 확인 (Enable 전에 배포된 버전은 계속 404)");
    } else if (!cfAnalytics && !gaTag && !s.ga) {
      add("warn", "no-analytics", "방문자 측정 도구가 없음 → 이 서비스는 판정할 숫자가 안 쌓임",
        "Vercel이면 Analytics 탭에서 Enable 후 index.html에 스크립트 추가, Cloudflare면 Web Analytics 켜기");
    }

    const og = firstHtml.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      || firstHtml.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (!og) {
      add("warn", "og-image", "링크 미리보기 이미지(og:image)가 없음 → 카톡·Threads에 공유하면 글자만 보임",
        "1200×630 이미지를 만들어 <meta property=\"og:image\" content=\"https://…/og.png\"> 추가");
    } else {
      const r = await get(new URL(og[1], s.url).href);
      if (!r.ok) add("warn", "og-image", `미리보기 이미지 주소가 열리지 않음 (${r.status || r.error}): ${og[1]}`, "이미지 파일이 배포에 포함됐는지 확인");
    }

    if (s.seo) {
      for (const f of ["robots.txt", "sitemap.xml"]) {
        const r = await get(new URL("/" + f, s.url).href);
        const looksHtml = r.ok && /<html/i.test(r.text.slice(0, 500));
        if (!r.ok || looksHtml) add("warn", `seo:${f}`, `${f} 파일이 없음${looksHtml ? " (앱 화면이 대신 나옴)" : ""} → 검색엔진이 페이지를 찾기 어려움`, `public/${f} 추가 후 재배포`);
      }
      if (!s.searchConsole) add("info", "search-console", "Google Search Console 등록 여부가 services.json에 기록돼 있지 않음",
        "등록·인증했으면 services.json에 \"searchConsole\": \"YYYY-MM-DD\" 추가");
    }
  }
  for (const pt of s.portals || []) {
    const label = { review: "심사 중", live: "출시됨", rejected: "반려", draft: "준비 중" }[pt.status] || pt.status;
    if (pt.status === "rejected") add("warn", `portal:${pt.name}`, `${pt.name} ${label}${pt.note ? ` — ${pt.note}` : ""}`, "반려 사유 확인 후 수정해서 재제출");
    else if (pt.status === "review") {
      const days = pt.since ? Math.floor((now - new Date(pt.since)) / 864e5) : null;
      add(days != null && days > 7 ? "warn" : "info", `portal:${pt.name}`, `${pt.name} ${label}${days != null ? ` (${days}일째)` : ""}`,
        days != null && days > 7 ? "개발자 포털에서 진행 상황 확인" : undefined);
    }
  }
  result.portals = s.portals || [];

  // 3) GA 측정
  if (s.ga) {
    if (bundle && !bundle.includes(s.ga)) add("fail", "ga", `배포본에 GA ID(${s.ga})가 없음 → 방문·이벤트가 기록되지 않는 중`, "빌드 환경변수에 GA ID가 들어갔는지 확인 후 재배포");
  } else {
  }

  // 4) 수익 모델 vs 호스팅 정책
  const host = new URL(s.url).hostname;
  const onHobby = host.endsWith(".vercel.app");
  const moneyFound = MONEY_PATTERNS.test(bundle);
  if (onHobby && COMMERCIAL.has(s.money)) {
    add("warn", "policy", `Vercel Hobby(비상업 전용)에서 수익 모델 '${s.money}' 운영 중 → 프로젝트 정지 위험`, "Cloudflare Pages(무료, 상업 이용 가능)로 이전");
  }
  if (moneyFound && !COMMERCIAL.has(s.money)) {
    add("warn", "money-drift", `배포본에서 제휴/광고 링크 패턴 감지, services.json의 money='${s.money}'와 다름`);
  }

  // 5) API
  for (const a of s.api || []) {
    const url = a.url || new URL(a.path, s.url).href;
    const opts = a.method === "POST"
      ? { method: "POST", body: JSON.stringify(a.body || {}), headers: { "content-type": "application/json", origin: s.url } }
      : {};
    const r = await get(url, opts);
    let json = null;
    try { json = JSON.parse(r.text); } catch {}
    const entry = { name: a.name, status: r.status, ms: r.ms };
    result.api.push(entry);
    const key = `api:${a.name}`;
    if (!r.ok) { add("fail", key, `${a.name} 실패 (${r.status || r.error})`); continue; }
    if (a.expect && json) {
      for (const [k, v] of Object.entries(a.expect)) {
        if (dig(json, k) !== v) add("fail", key, `${a.name}: ${k}=${JSON.stringify(dig(json, k))} (기대값 ${JSON.stringify(v)})`);
      }
    }
    if (a.expectPath && (json == null || dig(json, a.expectPath) == null)) add("fail", key, `${a.name}: 응답에 ${a.expectPath} 없음`);
    const asOf = json && json.asOf;
    if (asOf) {
      const age = Math.floor((now - new Date(asOf)) / 864e5);
      entry.asOf = asOf;
      if (age > PRICE_MAX_AGE_DAYS) add("warn", "stale-data", `가격 데이터 기준일 ${asOf} (${age}일 지남) → 가격 재확인 필요`);
    }
  }

  // 6) 리포: 최근 커밋, 사용자 신고 이슈(feedback / error / down)
  if (s.repo) {
    const meta = await gh(s.repo, "");
    if (!meta.json) {
      add("warn", "repo-access", `리포 ${s.repo} 읽기 실패(${meta.status}) → 비공개라면 ops Secrets에 ${accounts[s.repo.split("/")[0]] || "토큰"} 필요`);
    } else {
      const since = new Date(now - 7 * 864e5).toISOString();
      const commits = await gh(s.repo, `/commits?per_page=1`);
      const last = commits.json?.[0]?.commit?.committer?.date;
      const issues = await gh(s.repo, `/issues?state=open&per_page=100`);
      const userIssues = (issues.json || []).filter((i) => !i.pull_request && i.labels.some((l) => ["feedback", "error", "down"].includes(l.name)));
      result.repo = {
        name: s.repo, private: meta.json.private, lastCommit: last || null,
        openUserIssues: userIssues.length,
        newUserIssues7d: userIssues.filter((i) => i.created_at >= since).length,
        issues: userIssues.slice(0, 10).map((i) => ({ title: i.title, labels: i.labels.map((l) => l.name), created: i.created_at, url: i.html_url })),
      };
      const errs = userIssues.filter((i) => i.labels.some((l) => ["error", "down"].includes(l.name)));
      if (errs.length) add("fail", "user-errors", `사용자 신고 에러/다운 이슈 ${errs.length}건 열림 (${s.repo})`, "GitHub 이슈 확인");
    }
  }

  // 6.5) 출시 체크리스트 — 자동 확인 가능한 건 봇이, 나머지는 services.json의 "launch"로 기록
  const has = (pre) => findings.some((f) => f.level !== "info" && f.check.startsWith(pre));
  const L = s.launch || {};
  const deployedDays = s.deployed ? Math.floor((now - new Date(s.deployed)) / 864e5) : null;
  const pageOk = result.pages.length > 0 && result.pages.every((p) => p.status >= 200 && p.status < 400);
  const portalDone = (s.portals || []).some((p) => ["review", "live"].includes(p.status));
  const seoDone = s.seo
    ? !has("seo:") && !!s.searchConsole
    : (L.search ? true : null);
  result.launch = [
    { step: "deploy",    label: "배포",            done: pageOk, auto: true,
      how: "배포 후 services.json에 url 등록" },
    { step: "analytics", label: "방문자 측정",      done: !has("analytics-off") && !has("no-analytics") && !has("ga"), auto: true,
      how: "Analytics Enable 후 프로덕션 재배포" },
    { step: "preview",   label: "링크 미리보기",    done: !has("og-image"), auto: true,
      how: "1200×630 og:image 추가" },
    { step: "search",    label: "검색 등록",        done: seoDone, auto: !!s.seo,
      how: s.seo ? "robots.txt·sitemap.xml 추가, Search Console 인증 후 services.json에 \"searchConsole\": \"날짜\"" : "필요 없으면 그대로 두기 (해당 없음)" },
    { step: "promote",   label: "홍보·포털 올리기", done: !!L.promoted || portalDone, auto: false,
      how: "홍보했으면 services.json \"launch\": { \"promoted\": \"날짜 채널\" }" },
    { step: "review",    label: "첫 주 숫자 확인",  done: !!L.reviewed, auto: false,
      how: "배포 7일 뒤 방문자·유입 확인 → \"launch\": { \"reviewed\": \"날짜 한 줄 판정\" }" },
  ];
  if (deployedDays != null && deployedDays >= 7 && !L.reviewed) {
    add("warn", "launch-review", `배포 ${deployedDays}일째, 첫 주 숫자 확인이 안 됨 → 계속할지 접을지 판정할 때`,
      "Vercel Analytics에서 7일 방문자·유입 확인 후 services.json launch.reviewed에 한 줄 판정 기록");
  }

  // 7) 운영 메모
  if (!s.repo) add("info", "no-repo", "GitHub 리포 없음 → 코드 백업·피드백 이슈 수집이 안 됨");
  if (s.seasonEnds && today > s.seasonEnds) add("info", "season", `시즌 종료(${s.seasonEnds}) → 접기 검토`);

  return result;
}

const results = [];
for (const s of services) results.push(await checkService(s));

// ---- 출력 ----
const icon = { fail: "🔴", warn: "🟡", info: "⚪" };
const worst = (r) => (r.status !== "active" ? "retired" : r.findings.some((f) => f.level === "fail") ? "fail" : r.findings.some((f) => f.level === "warn") ? "warn" : "ok");
const rank = { fail: 0, warn: 1, info: 2 };
for (const r of results) {
  r.state = worst(r);
  const top = [...r.findings].filter((f) => f.fix).sort((a, b) => rank[a.level] - rank[b.level])[0];
  r.next = r.verdict && r.verdict.fix ? { level: r.verdict.bucket === "retire" ? "warn" : "info", msg: r.verdict.reason, fix: r.verdict.fix } : null;
}
writeFileSync("status.json", JSON.stringify({ checkedAt: now.toISOString(), results }, null, 2));

const BUCKET = { keep: "🟢 유지", update: "🟡 업데이트", retire: "🔴 제거예정" };
const TREND = { up: "📈", down: "📉", flat: "➖", new: "🆕", unknown: "❔" };
let md = `# 유입·수익화 보고\n\n점검 시각: ${now.toISOString()} (UTC)\n\n봇은 두 가지만 본다: 유입이 늘고 있는가, 수익화 여지가 있는가.\n\n`;
for (const b of ["keep", "update", "retire"]) {
  const list = results.filter((r) => r.verdict && r.verdict.bucket === b);
  md += `## ${BUCKET[b]} (${list.length})\n\n`;
  if (!list.length) { md += `- 없음\n\n`; continue; }
  md += `| 서비스 | 유입 | 수익화 판단 | 다음 할 일 |\n|---|---|---|---|\n`;
  for (const r of list) md += `| [${r.name}](${r.url}) | ${TREND[r.trend.dir]} ${r.trend.label} | ${r.verdict.reason} | ${r.verdict.fix || "-"} |\n`;
  md += `\n`;
}
const downs = results.flatMap((r) => r.findings.filter((f) => f.check.startsWith("down:")).map((f) => `- 🔴 **${r.name}** — ${f.msg} (사이트가 꺼지면 유입이 0이 됨)`));
if (downs.length) md += `## 접속 불가\n\n${downs.join("\n")}\n`;
writeFileSync("STATUS.md", md);
console.log(md);

// ---- 이슈 동기화 (fail/warn만) ----
const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;
if (token && repo) {
  const api = (path, opts = {}) =>
    fetch(`https://api.github.com/repos/${repo}${path}`, {
      ...opts,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json" },
    }).then((r) => r.json());
  const open = await api(`/issues?state=open&labels=ops&per_page=100`);
  const openByTitle = new Map((Array.isArray(open) ? open : []).map((i) => [i.title, i]));
  const wanted = new Set();
  for (const r of results) {
    for (const f of r.findings.filter((f) => f.check.startsWith("down:"))) {
      const title = `[ops] ${r.name}: ${f.check}`;
      wanted.add(title);
      if (!openByTitle.has(title)) {
        await api(`/issues`, { method: "POST", body: JSON.stringify({ title, labels: ["ops", f.level], body: `${icon[f.level]} ${f.msg}\n\n서비스: ${r.url}\n처음 발견: ${now.toISOString()}\n\n해결되면 다음 점검 때 자동으로 닫힙니다.` }) });
      }
    }
  }
  for (const [title, issue] of openByTitle) {
    if (!wanted.has(title)) {
      await api(`/issues/${issue.number}/comments`, { method: "POST", body: JSON.stringify({ body: `✅ ${now.toISOString()} 점검에서 해결 확인. 자동으로 닫습니다.` }) });
      await api(`/issues/${issue.number}`, { method: "PATCH", body: JSON.stringify({ state: "closed" }) });
    }
  }
}

if (results.some((r) => worst(r) === "fail")) process.exitCode = 0; // 실패는 이슈로 알리고, 워크플로 자체는 성공 처리
