"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays, ChevronDown, Dices, LayoutDashboard, Lock, Menu, Pencil, Plus,
  RefreshCw, Search, Swords, Trash2, Trophy, Users, Wallet, X,
} from "lucide-react";

type Member = {
  id: string; name: string; job: string; power: number; defense?: number; accuracy?: number;
  created_at?: string; memo?: string | null;
};
type BossRecord = { id: string; week: number; date: string; boss: string; score: number; participants: string[]; spawn_time?: string | null; total_count?: number; attendance_times?: string[]; source?: string };
type DistributionRecord = { id: string; date: string; recipient: string; amount: number; reason: string; memo?: string | null };
type AdminMemo = { id: string; title: string; content: string; created_at: string; updated_at: string };
type Attendance = { id: string; member_name: string; discord_user_id?: string | null; discord_display_name?: string | null; attendance_date: string; attendance_time?: string | null; status: string; source: string; created_at: string };
type AppData = { members: Member[]; records: BossRecord[]; distributions: DistributionRecord[]; memos: AdminMemo[]; attendance: Attendance[] };

type MenuKey = "dashboard" | "members" | "boss" | "war" | "distribution" | "stats" | "memo" | "ladder";
const menus: { key: MenuKey; label: string; icon: typeof Users }[] = [
  { key: "dashboard", label: "대시보드", icon: LayoutDashboard },
  { key: "members", label: "길드원 목록", icon: Users },
  { key: "boss", label: "보스 참여 기록", icon: Swords },
  { key: "war", label: "쟁 출석 기록", icon: Swords },
  { key: "distribution", label: "분배금 내역", icon: Wallet },
  { key: "stats", label: "참여율 기록", icon: CalendarDays },
  { key: "memo", label: "관리자 메모", icon: Pencil },
  { key: "ladder", label: "사다리 게임", icon: Dices },
];

const ADMIN_PASSWORD = process.env.NEXT_PUBLIC_ADMIN_PASSWORD || "0910";

function requireAdmin(): boolean {
  const password = window.prompt("관리자 비밀번호를 입력해주세요.");
  if (password === null) return false;
  if (password !== ADMIN_PASSWORD) {
    window.alert("관리자 비밀번호가 올바르지 않습니다.");
    return false;
  }
  return true;
}

const LOCAL_MEMBERS_KEY = "eclipse-members-local-v1";
const LOCAL_DISTRIBUTIONS_KEY = "eclipse-distributions-local-v1";
const LOCAL_MEMOS_KEY = "eclipse-memos-local-v1";

function loadLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveLocalJson<T>(key: string, value: T) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

async function loadSheetBossRecords(): Promise<BossRecord[]> {
  const response = await fetch(`/api/google-sheet/boss-records?_ts=${Date.now()}`, { cache: "no-store" });
  const payload = await response.json();
  if (!response.ok || !payload?.ok) throw new Error(payload?.error || `Google Sheets 보스 기록 로드 실패 (${response.status})`);
  return Array.isArray(payload.records) ? payload.records as BossRecord[] : [];
}

async function loadSheetMembers(): Promise<Member[]> {
  const response = await fetch(`/api/google-sheet/sync?_ts=${Date.now()}`, {
    cache: "no-store",
    headers: { "Cache-Control": "no-cache" },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || `Google Sheets 길드원 동기화 실패 (${response.status})`);
  }
  const rawMembers = Array.isArray(payload.members) ? payload.members as Member[] : [];
  // API에서도 중복 제거하지만, 오래된 배포본/API 응답이 섞여도 화면에서는 중복을 막습니다.
  const memberMap = new Map<string, Member>();
  for (const member of rawMembers) {
    const name = String(member.name || "").trim().replace(/\s+/g, " ");
    if (!name) continue;
    const key = name.toLocaleLowerCase("ko-KR");
    memberMap.set(key, { ...member, name, id: member.id || `sheet-${encodeURIComponent(key)}` });
  }
  const sheetMembers = [...memberMap.values()];

  // Google Form/Sheet가 원본이어도, 홈페이지에서 기존에 작성해 둔
  // 길드원 메모는 닉네임 기준으로 반드시 유지합니다.
  // 시트에 메모 열이 비어 있으면 기존 브라우저 메모를 우선 사용합니다.
  const existing = loadLocalJson<Member[]>(LOCAL_MEMBERS_KEY, []);
  const existingByName = new Map<string, Member>();
  for (const member of existing) {
    const name = String(member.name || "").trim().replace(/\s+/g, " ");
    if (!name) continue;
    existingByName.set(name.toLocaleLowerCase("ko-KR"), member);
  }

  const members = sheetMembers.map((member) => {
    const old = existingByName.get(member.name.toLocaleLowerCase("ko-KR"));
    return {
      ...member,
      // 시트에 실제 메모가 있으면 그 값을 사용하고, 없으면 기존 홈페이지 메모를 유지
      memo: String(member.memo || "").trim() || old?.memo || "",
    };
  });

  // 마지막 정상 응답을 로컬에도 보관해 두어 다음 동기화에서도 기존 메모를 유지합니다.
  saveLocalMembers(members);
  return members;
}

async function loadLocalMembers(): Promise<Member[]> {
  // 기존 긴급 백업 모드는 유지하되, 정상적으로는 Google Sheets를 원본으로 사용합니다.
  try {
    const saved = window.localStorage.getItem(LOCAL_MEMBERS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return parsed as Member[];
    }
  } catch {}
  const response = await fetch("/data/members.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`members.json 로드 실패 (${response.status})`);
  const members = await response.json();
  if (!Array.isArray(members)) throw new Error("members.json 형식이 올바르지 않습니다.");
  return members as Member[];
}

function saveLocalMembers(members: Member[]) {
  window.localStorage.setItem(LOCAL_MEMBERS_KEY, JSON.stringify(members));
}

function weekStartDate(value: string): string {
  const d = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - day);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function weekLabel(start: string): string {
  const d = new Date(`${start}T12:00:00`);
  d.setDate(d.getDate() + 6);
  return `${start} ~ ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatNumber(value: number) { return Number(value || 0).toLocaleString("ko-KR"); }
function totalPower(m: Member) { return Number(m.power) || 0; }

// 보스 기록은 날짜뿐 아니라 실제 젠 시간까지 기준으로 정렬합니다.
// 시트에서 들어온 시간이 HH:mm:ss / HH:mm / 오전·오후 형식이어도 비교할 수 있게 합니다.
function bossSortTimestamp(r: BossRecord) {
  const date = String(r.date || "").trim();
  const raw = String(r.spawn_time || "").trim();
  if (!date && !raw) return 0;
  let time = raw;
  const ampm = raw.match(/^(오전|오후)\s*(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?$/);
  if (ampm) {
    let h = Number(ampm[2]);
    const m = Number(ampm[3] || 0);
    const sec = Number(ampm[4] || 0);
    if (ampm[1] === "오후" && h < 12) h += 12;
    if (ampm[1] === "오전" && h === 12) h = 0;
    time = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }
  const normalizedDate = date.replace(/[.\/]/g, "-").replace(/\s+/g, "").slice(0, 10);
  const match = time.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  const seconds = match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0) : -1;
  const dateNum = normalizedDate ? Date.parse(normalizedDate) : 0;
  return (Number.isNaN(dateNum) ? 0 : dateNum) + Math.max(seconds, 0) * 1000;
}

function sortBossRecords(records: BossRecord[]) {
  return [...records].sort((a, b) => bossSortTimestamp(b) - bossSortTimestamp(a));
}

export default function GuildManager() {
  const [active, setActive] = useState<MenuKey>("dashboard");
  const [sidebar, setSidebar] = useState(false);
  const [data, setData] = useState<AppData>({ members: [], records: [], distributions: [], memos: [], attendance: [] });
  const [loading, setLoading] = useState(true);

  // 중복 Google Sheets 조회 방지용 잠금입니다.
  const refreshInProgressRef = useRef(false);
  const localStorageHydratedRef = useRef(false);

  const refreshDataSilently = async () => {
    if (refreshInProgressRef.current) return;
    refreshInProgressRef.current = true;
    try {
      const [members, records] = await Promise.all([loadSheetMembers(), loadSheetBossRecords()]);
      setData(d => ({ ...d, members, records }));
    } finally {
      refreshInProgressRef.current = false;
    }
  };

  const load = async (_syncSheet = false) => {
    setLoading(true);
    try {
      const [members, records] = await Promise.all([loadSheetMembers(), loadSheetBossRecords()]);
      setData(d => ({ ...d, members, records }));
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Google Sheets 데이터를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // 분배금과 관리자 메모는 Google Sheets/Supabase와 무관하게 이 브라우저에만 저장합니다.
    setData(d => ({
      ...d,
      distributions: loadLocalJson<DistributionRecord[]>(LOCAL_DISTRIBUTIONS_KEY, []),
      memos: loadLocalJson<AdminMemo[]>(LOCAL_MEMOS_KEY, []),
    }));
    localStorageHydratedRef.current = true;
    void refreshDataSilently().catch(error => {
      window.alert(error instanceof Error ? error.message : "Google Sheets 데이터를 불러오지 못했습니다.");
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!localStorageHydratedRef.current) return;
    saveLocalJson(LOCAL_DISTRIBUTIONS_KEY, data.distributions);
  }, [data.distributions]);

  useEffect(() => {
    if (!localStorageHydratedRef.current) return;
    saveLocalJson(LOCAL_MEMOS_KEY, data.memos);
  }, [data.memos]);

  const title = menus.find(m => m.key === active)?.label || "대시보드";
  return <div className="app">
    {sidebar && <button aria-label="메뉴 닫기" className="shade" onClick={()=>setSidebar(false)} />}<aside className={`sidebar ${sidebar ? "open" : "closed"}`}>
      <div className="brand">
        <div className="brand-mark"><svg viewBox="0 0 60 64" width="44" height="44" aria-hidden="true"><path d="M13 32 6 2l9 3 12 22h6L45 5l9-3-7 30 8 8-4 14-13 6H22L9 54 5 40Z" fill="#ff79bb"/><path d="M16 32 11 9l12 22h14L49 9l-5 23 7 9-4 10-11 5H24l-11-5-4-10Z" fill="#201935"/><path fill="#f9b6e2" d="M14 37l13 5-2 5h-6zm32 0-13 5 2 5h6z"/><path fill="#ff79bb" d="M27 48h6l-3 4z"/><path d="M2 47h10m36 0h10M4 53l9-3m34 0 9 3" stroke="#ff79bb" strokeWidth="2.6"/></svg></div>
        <div><strong>직진</strong><span>길드 관리</span></div>
        <button className="icon-btn mobile-only" onClick={() => setSidebar(false)}><X size={19} /></button>
      </div>
      <nav>{menus.map(({ key, label, icon: Icon }) => <button key={key} className={`nav-item ${active === key ? "active" : ""}`} onClick={() => { setActive(key); window.scrollTo(0,0); if (window.innerWidth <= 900) setSidebar(false); }}><Icon size={18} /><span>{label}</span></button>)}</nav>
      <div className="side-foot">직진　 /　 GUILD</div>
    </aside>

    <main className="main">
      <header className="topbar"><div className="wordmark"><svg viewBox="0 0 60 64" width="44" height="44" aria-hidden="true"><path d="M13 32 6 2l9 3 12 22h6L45 5l9-3-7 30 8 8-4 14-13 6H22L9 54 5 40Z" fill="#ff79bb"/><path d="M16 32 11 9l12 22h14L49 9l-5 23 7 9-4 10-11 5H24l-11-5-4-10Z" fill="#201935"/><path fill="#f9b6e2" d="M14 37l13 5-2 5h-6zm32 0-13 5 2 5h6z"/><path fill="#ff79bb" d="M27 48h6l-3 4z"/><path d="M2 47h10m36 0h10M4 53l9-3m34 0 9 3" stroke="#ff79bb" strokeWidth="2.6"/></svg>직진</div>
        <button className="icon-btn menu-toggle" aria-label="메뉴 열기" onClick={() => setSidebar(!sidebar)}><Menu size={20} /></button>
        <div><div className="crumb">직진　/　GUILD</div><h1>{title}</h1></div>
        <div style={{display:"flex",gap:8,alignItems:"center"}}><span className="eyebrow-badge" title="길드원은 백업 JSON, 보스 참여 기록은 Google Sheets를 사용합니다.">시트 연동 모드</span><button className="refresh" onClick={() => void load(true)} title="Google Sheets 동기화"><RefreshCw size={16} /></button></div>
      </header>
      <section className="content">
        {loading ? <div className="loading-page"><div className="loading-dot" /> 데이터를 불러오는 중...</div> : <>
          {active === "dashboard" && <Dashboard data={data} go={setActive} />}
          {active === "members" && <Members data={data} setData={setData} />}
          {active === "boss" && <BossRecords data={data} setData={setData} />}
          {active === "war" && <WarAttendance members={data.members} />}
          {active === "distribution" && <Distribution data={data} setData={setData} />}
          {active === "stats" && <Stats data={data} />}
          {active === "memo" && <MemoManager data={data} setData={setData} />}
          {active === "ladder" && <Ladder members={data.members} />}
        </>}
      </section>
    </main>
  </div>;
}

function PageIntro({ title, desc, badge }: { title: string; desc: string; badge?: string }) {
  return <div className="page-head"><div><div className="eyebrow">직진 GUILD {badge && <span className="eyebrow-badge">{badge}</span>}</div><h2>{title}</h2><p>{desc}</p></div></div>;
}
function Empty({ text }: { text: string }) { return <div className="empty">{text}</div>; }
function StatCard({ icon, label, value, accent = "purple" }: { icon: React.ReactNode; label: string; value: string; accent?: string }) {
  return <div className={`stat-card ${accent}`}><div className="stat-icon">{icon}</div><div><span>{label}</span><strong>{value}</strong></div></div>;
}

function Dashboard({ data, go }: { data: AppData; go:(key:MenuKey)=>void }) {
  const avgPower = data.members.length ? Math.round(data.members.reduce((sum, m) => sum + totalPower(m), 0) / data.members.length) : 0;
  const guildPower = data.members.reduce((sum, m) => sum + totalPower(m), 0);
  const totalParticipation = data.records.length;
  const totalDistribution = data.distributions.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  return <div className="stack">
    <div className="eclipseArt"><svg viewBox="0 0 800 252" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
<defs>
<radialGradient id="dusk" cx=".68" cy=".64" r=".68"><stop stopColor="#ffb581"/><stop offset=".28" stopColor="#bd6cac"/><stop offset=".54" stopColor="#6246a1"/><stop offset="1" stopColor="#1b1a39"/></radialGradient>
<linearGradient id="rim" x2="0" y2="1"><stop stopColor="#e6cfff"/><stop offset=".85" stopColor="#ffcb88"/><stop offset="1" stopColor="white"/></linearGradient>
<radialGradient id="halo"><stop offset=".61" stopColor="#ffdc9f"/><stop offset="1" stopColor="#ffae87" stopOpacity="0"/></radialGradient>
</defs>
<path fill="url(#dusk)" d="M0 0H800V252H0Z"/><circle cx="311" cy="17" r="0.6699999999999999" fill="#fff" opacity="0.30000000000000004"/><circle cx="622" cy="68" r="0.99" fill="#fff" opacity="0.4"/><circle cx="143" cy="153" r="1.31" fill="#fff" opacity="0.5"/><circle cx="454" cy="85" r="0.35" fill="#fff" opacity="0.6000000000000001"/><circle cx="765" cy="51" r="0.6699999999999999" fill="#fff" opacity="0.7"/><circle cx="286" cy="51" r="0.99" fill="#fff" opacity="0.8"/><circle cx="597" cy="85" r="1.31" fill="#fff" opacity="0.2"/><circle cx="118" cy="153" r="0.35" fill="#fff" opacity="0.30000000000000004"/><circle cx="429" cy="68" r="0.6699999999999999" fill="#fff" opacity="0.4"/><circle cx="740" cy="17" r="0.99" fill="#fff" opacity="0.5"/><circle cx="261" cy="0" r="1.31" fill="#fff" opacity="0.6000000000000001"/><circle cx="572" cy="17" r="0.35" fill="#fff" opacity="0.7"/><circle cx="93" cy="68" r="0.6699999999999999" fill="#fff" opacity="0.8"/><circle cx="404" cy="153" r="0.99" fill="#fff" opacity="0.2"/><circle cx="715" cy="85" r="1.31" fill="#fff" opacity="0.30000000000000004"/><circle cx="236" cy="51" r="0.35" fill="#fff" opacity="0.4"/><circle cx="547" cy="51" r="0.6699999999999999" fill="#fff" opacity="0.5"/><circle cx="68" cy="85" r="0.99" fill="#fff" opacity="0.6000000000000001"/><circle cx="379" cy="153" r="1.31" fill="#fff" opacity="0.7"/><circle cx="690" cy="68" r="0.35" fill="#fff" opacity="0.8"/><circle cx="211" cy="17" r="0.6699999999999999" fill="#fff" opacity="0.2"/><circle cx="522" cy="0" r="0.99" fill="#fff" opacity="0.30000000000000004"/><circle cx="43" cy="17" r="1.31" fill="#fff" opacity="0.4"/><circle cx="354" cy="68" r="0.35" fill="#fff" opacity="0.5"/><circle cx="665" cy="153" r="0.6699999999999999" fill="#fff" opacity="0.6000000000000001"/><circle cx="186" cy="85" r="0.99" fill="#fff" opacity="0.7"/><circle cx="497" cy="51" r="1.31" fill="#fff" opacity="0.8"/><circle cx="18" cy="51" r="0.35" fill="#fff" opacity="0.2"/><circle cx="329" cy="85" r="0.6699999999999999" fill="#fff" opacity="0.30000000000000004"/><circle cx="640" cy="153" r="0.99" fill="#fff" opacity="0.4"/><circle cx="161" cy="68" r="1.31" fill="#fff" opacity="0.5"/><circle cx="472" cy="17" r="0.35" fill="#fff" opacity="0.6000000000000001"/><circle cx="783" cy="0" r="0.6699999999999999" fill="#fff" opacity="0.7"/><circle cx="304" cy="17" r="0.99" fill="#fff" opacity="0.8"/><circle cx="615" cy="68" r="1.31" fill="#fff" opacity="0.2"/><circle cx="136" cy="153" r="0.35" fill="#fff" opacity="0.30000000000000004"/><circle cx="447" cy="85" r="0.6699999999999999" fill="#fff" opacity="0.4"/><circle cx="758" cy="51" r="0.99" fill="#fff" opacity="0.5"/><circle cx="279" cy="51" r="1.31" fill="#fff" opacity="0.6000000000000001"/><circle cx="590" cy="85" r="0.35" fill="#fff" opacity="0.7"/><circle cx="111" cy="153" r="0.6699999999999999" fill="#fff" opacity="0.8"/><circle cx="422" cy="68" r="0.99" fill="#fff" opacity="0.2"/><circle cx="733" cy="17" r="1.31" fill="#fff" opacity="0.30000000000000004"/><circle cx="254" cy="0" r="0.35" fill="#fff" opacity="0.4"/><circle cx="565" cy="17" r="0.6699999999999999" fill="#fff" opacity="0.5"/><circle cx="86" cy="68" r="0.99" fill="#fff" opacity="0.6000000000000001"/><circle cx="397" cy="153" r="1.31" fill="#fff" opacity="0.7"/><circle cx="708" cy="85" r="0.35" fill="#fff" opacity="0.8"/><circle cx="229" cy="51" r="0.6699999999999999" fill="#fff" opacity="0.2"/><circle cx="540" cy="51" r="0.99" fill="#fff" opacity="0.30000000000000004"/><circle cx="61" cy="85" r="1.31" fill="#fff" opacity="0.4"/><circle cx="372" cy="153" r="0.35" fill="#fff" opacity="0.5"/><circle cx="683" cy="68" r="0.6699999999999999" fill="#fff" opacity="0.6000000000000001"/><circle cx="204" cy="17" r="0.99" fill="#fff" opacity="0.7"/><circle cx="515" cy="0" r="1.31" fill="#fff" opacity="0.8"/><circle cx="36" cy="17" r="0.35" fill="#fff" opacity="0.2"/><circle cx="347" cy="68" r="0.6699999999999999" fill="#fff" opacity="0.30000000000000004"/><circle cx="658" cy="153" r="0.99" fill="#fff" opacity="0.4"/><circle cx="179" cy="85" r="1.31" fill="#fff" opacity="0.5"/><circle cx="490" cy="51" r="0.35" fill="#fff" opacity="0.6000000000000001"/><circle cx="11" cy="51" r="0.6699999999999999" fill="#fff" opacity="0.7"/><circle cx="322" cy="85" r="0.99" fill="#fff" opacity="0.8"/><circle cx="633" cy="153" r="1.31" fill="#fff" opacity="0.2"/><circle cx="154" cy="68" r="0.35" fill="#fff" opacity="0.30000000000000004"/><circle cx="465" cy="17" r="0.6699999999999999" fill="#fff" opacity="0.4"/><circle cx="776" cy="0" r="0.99" fill="#fff" opacity="0.5"/><circle cx="297" cy="17" r="1.31" fill="#fff" opacity="0.6000000000000001"/><circle cx="608" cy="68" r="0.35" fill="#fff" opacity="0.7"/><circle cx="129" cy="153" r="0.6699999999999999" fill="#fff" opacity="0.8"/><circle cx="440" cy="85" r="0.99" fill="#fff" opacity="0.2"/><circle cx="751" cy="51" r="1.31" fill="#fff" opacity="0.30000000000000004"/><circle cx="272" cy="51" r="0.35" fill="#fff" opacity="0.4"/><circle cx="583" cy="85" r="0.6699999999999999" fill="#fff" opacity="0.5"/><circle cx="104" cy="153" r="0.99" fill="#fff" opacity="0.6000000000000001"/><circle cx="415" cy="68" r="1.31" fill="#fff" opacity="0.7"/><circle cx="726" cy="17" r="0.35" fill="#fff" opacity="0.8"/><circle cx="247" cy="0" r="0.6699999999999999" fill="#fff" opacity="0.2"/><circle cx="558" cy="17" r="0.99" fill="#fff" opacity="0.30000000000000004"/><circle cx="79" cy="68" r="1.31" fill="#fff" opacity="0.4"/><circle cx="390" cy="153" r="0.35" fill="#fff" opacity="0.5"/><circle cx="701" cy="85" r="0.6699999999999999" fill="#fff" opacity="0.6000000000000001"/><circle cx="222" cy="51" r="0.99" fill="#fff" opacity="0.7"/><circle cx="533" cy="51" r="1.31" fill="#fff" opacity="0.8"/><circle cx="54" cy="85" r="0.35" fill="#fff" opacity="0.2"/>
<g fill="none" stroke="#ffddbc" opacity=".46"><circle cx="548" cy="122" r="109"/><circle cx="548" cy="122" r="117" strokeDasharray="1 6"/><path d="M548 0v252M300 122h471"/></g>
<circle cx="548" cy="122" r="127" fill="url(#halo)"/><circle cx="548" cy="122" r="82" fill="url(#rim)"/><circle cx="545" cy="119" r="79" fill="#211b40"/>
<ellipse cx="548" cy="122" rx="227" ry="34" transform="rotate(-16 548 122)" stroke="#ffe3be" fill="none" opacity=".68"/>
<path fill="#fff5df" d="M411 36l2 10 10 2-10 2-2 10-2-10-10-2 10-2zm258 18 2 8 8 2-8 2-2 8-2-8-8-2 8-2zM603 157l3 19 22 3-22 3-3 19-3-19-22-3 22-3z"/>
<path fill="#695086" d="M0 210L260 116l87 50 48-30 45 30 19-8 61 37 58 5 101-78 21 14 51-36 49 32v120H0Z"/>
<path fill="#41366b" d="M0 237L282 177l50 4 34-26 67 33 33-13 64 32 103-29 32-28 19 13 66-46 50 53v82H0Z"/>
<path fill="#241f46" d="M0 210L270 156l123 54 38-9 115 28 81-16 58-43 42-3 73-43v128H0Z"/>
<path fill="#12132b" d="M0 200l328-12 108 40 96 7 96-18 103-28 69-34v97H0Z"/>
<g fill="#12132b"><path d="M648 212q-9-12 1-22l6-4q-11-24-6-25 5 0 10 23h4q2-25 8-25 5 0-3 27 10 6 5 15l5 5-3 5z"/><circle cx="646" cy="207" r="5"/></g>
</svg><div className="identity"><span>G U I L D　 /　 D A S H B O A R D</span><strong>직진</strong><div className="shortcuts"><button onClick={()=>go("members")}>길드원 보기 ↗</button><button onClick={()=>go("boss")}>보스 기록 ↗</button></div></div></div>
    <div className="cards cards-3">
      <StatCard icon={<Users />} label="총 길드원" value={`${data.members.length}명`} />
      <StatCard icon={<Trophy />} label="길드 총 투력" value={formatNumber(guildPower)} accent="pink" />
      <StatCard icon={<Swords />} label="평균 투력" value={formatNumber(avgPower)} accent="rose" />
    </div>
    <div className="grid-2">
      <div className="panel"><div className="panel-title"><span>최근 보스 기록</span><span className="muted">총 {data.records.length}건</span></div>
        {data.records.length ? <div className="table-wrap"><table className="dashboard-table"><thead><tr><th>날짜</th><th>보스</th><th>점수</th><th>참여</th></tr></thead><tbody>{data.records.slice(0, 7).map(r => <tr key={r.id}><td>{r.date}</td><td className="strong">{r.boss}</td><td>{formatNumber(r.score)}</td><td>{r.participants?.length || 0}명</td></tr>)}</tbody></table></div> : <Empty text="등록된 보스 기록이 없습니다." />}
      </div>
      <div className="panel"><div className="panel-title"><span>분배금 현황</span><b>{formatNumber(totalDistribution)} D</b></div><div className="soft-summary"><span>누적 보스 횟수</span><strong>{totalParticipation}회</strong></div>{data.distributions.length ? <div className="simple-list">{data.distributions.slice(0, 5).map(r => <div key={r.id}><span>{r.recipient}</span><b>{formatNumber(r.amount)} D</b></div>)}</div> : <Empty text="등록된 분배금 내역이 없습니다." />}</div>
    </div>
  </div>;
}

function Members({ data, setData }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>> }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"high" | "low" | "name">("high");
  const [editing, setEditing] = useState<Member | null>(null);
  const [form, setForm] = useState({ name: "", job: "", power: "", memo: "" });
  const [saving, setSaving] = useState(false);
  const [memoEditingId, setMemoEditingId] = useState<string | null>(null);
  const [memoDraft, setMemoDraft] = useState("");
  const [memoSaving, setMemoSaving] = useState(false);

  const list = useMemo(() => data.members.filter(m => `${m.name} ${m.job}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => {
    if (sort === "high") return totalPower(b) - totalPower(a);
    if (sort === "low") return totalPower(a) - totalPower(b);
    return a.name.localeCompare(b.name, "ko");
  }), [data.members, q, sort]);

  const reset = () => { setEditing(null); setForm({ name: "", job: "", power: "", memo: "" }); };

  // 신규 길드원 등록은 비밀번호 없이 누구나 가능
  const addMember = async () => {
    if (!form.name.trim()) return window.alert("닉네임을 입력해주세요.");
    setSaving(true);
    const row = { name: form.name.trim(), job: form.job.trim(), power: Number(form.power) || 0, memo: form.memo.trim() };
    const newMember: Member = { id: crypto.randomUUID(), ...row, created_at: new Date().toISOString() };
    const next = [...data.members, newMember];
    saveLocalMembers(next);
    setData(d => ({ ...d, members: next }));
    setSaving(false);
    reset();
  };

  const startEdit = (m: Member) => {
    if (!requireAdmin()) return;
    setEditing(m);
    setForm({ name: m.name, job: m.job || "", power: String(m.power || 0), memo: m.memo || "" });
  };

  // 길드원 메모는 별도 인라인 편집: 비밀번호 없이 바로 저장
  const startMemoEdit = (m: Member) => {
    setMemoEditingId(m.id);
    setMemoDraft(m.memo || "");
  };

  const cancelMemoEdit = () => {
    setMemoEditingId(null);
    setMemoDraft("");
  };

  const saveMemberMemo = async (m: Member) => {
    setMemoSaving(true);
    const next = data.members.map(member => member.id === m.id ? { ...member, memo: memoDraft.trim() } : member);
    saveLocalMembers(next);
    setData(d => ({ ...d, members: next }));
    setMemoSaving(false);
    cancelMemoEdit();
  };

  const updateMember = async () => {
    if (!editing) return;
    if (!form.name.trim()) return window.alert("닉네임을 입력해주세요.");
    if (!requireAdmin()) return;
    setSaving(true);
    const row = { name: form.name.trim(), job: form.job.trim(), power: Number(form.power) || 0, memo: form.memo.trim() };
    const next = data.members.map(m => m.id === editing.id ? { ...m, ...row } : m);
    saveLocalMembers(next);
    setData(d => ({ ...d, members: next }));
    setSaving(false);
    reset();
  };

  const del = async (id: string) => {
    if (!requireAdmin()) return;
    const member = data.members.find(m => m.id === id); if (!member) return;
    if (!window.confirm(`"${member.name}" 길드원을 삭제할까요?`)) return;
    const next = data.members.filter(m => m.id !== id);
    saveLocalMembers(next);
    setData(d => ({ ...d, members: next, records: d.records.map(r => ({ ...r, participants: (r.participants || []).filter(n => n !== member.name) })) }));
  };

  return <div className="stack">
    <PageIntro title="길드원 목록" desc="Google Sheets를 원본으로 사용합니다. 길드원 수정과 메모는 현재 사용 중인 브라우저에 저장됩니다." badge="OFFLINE BACKUP" />
    <div className="panel add-member-panel">
      <div className="panel-title"><span>➕ 길드원 등록 <small className="free-register-badge">비밀번호 없이 등록 가능</small></span></div>
      <div className="form-grid member-add-grid">
        <input placeholder="닉네임" value={editing ? "" : form.name} onChange={e => !editing && setForm({ ...form, name: e.target.value })} disabled={!!editing} />
        <input placeholder="직업" value={editing ? "" : form.job} onChange={e => !editing && setForm({ ...form, job: e.target.value })} disabled={!!editing} />
        <input type="number" placeholder="투력" value={editing ? "" : form.power} onChange={e => !editing && setForm({ ...form, power: e.target.value })} disabled={!!editing} />
        <button className="primary" disabled={saving || !!editing} onClick={addMember}><Plus size={16} /> {saving ? "등록 중..." : "등록"}</button>
      </div>
    </div>

    {editing && <div className="panel edit-member-banner">
      <div><strong>✏{editing.name} 길드원 수정</strong><span>수정은 관리자 비밀번호가 필요합니다.</span></div>
      <div className="edit-member-actions"><button className="secondary" onClick={reset}>취소</button><button className="primary" disabled={saving} onClick={updateMember}>{saving ? "저장 중..." : "수정 저장"}</button></div>
    </div>}

    {editing && <div className="panel member-edit-form">
      <div className="form-grid member-add-grid">
        <input placeholder="닉네임" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
        <input placeholder="직업" value={form.job} onChange={e => setForm({ ...form, job: e.target.value })} />
        <input type="number" placeholder="투력" value={form.power} onChange={e => setForm({ ...form, power: e.target.value })} />
        <textarea className="member-memo-input" placeholder="길드원 메모" value={form.memo} onChange={e => setForm({ ...form, memo: e.target.value })} />
      </div>
    </div>}

    <div className="members-toolbar">
      <div className="search member-search"><Search size={17} /><input placeholder="닉네임 또는 직업 검색" value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="toolbar-right"><span className="muted">검색 {list.length}명 / 전체 {data.members.length}명</span><label className="sort-select"><span>정렬</span><select value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="high">높은 투력순</option><option value="low">낮은 투력순</option><option value="name">닉네임순</option></select><ChevronDown size={15} /></label></div>
    </div>

    <div className="member-grid">
      {list.map((m,index) => <div className="member-card-v2" key={m.id}>
        <div className="member-avatar">{String(index+1).padStart(2,"0")}</div>
        <div className="member-main">
          <div className="member-top"><div><strong>{m.name}</strong><span className="job-pill">{m.job || "직업 미등록"}</span></div><div className="actions"><button title="메모 추가/수정" className="memo-action" onClick={() => startMemoEdit(m)}></button><button title="수정" onClick={() => startEdit(m)}><Pencil size={14} /></button><button title="삭제" className="danger" onClick={() => del(m.id)}><Trash2 size={14} /></button></div></div>
          <div className="total-power member-power-display"><span>투력</span><strong>{formatNumber(totalPower(m))}</strong></div>
          {memoEditingId === m.id ? (
            <div className="member-inline-memo">
              <div className="member-inline-memo-title">길드원 메모 <span>비밀번호 없이 수정 가능</span></div>
              <textarea value={memoDraft} onChange={e => setMemoDraft(e.target.value)} placeholder="이 길드원에게 남길 메모를 입력하세요." autoFocus />
              <div className="member-inline-memo-actions"><button className="secondary small" onClick={cancelMemoEdit}>취소</button><button className="primary small" disabled={memoSaving} onClick={() => saveMemberMemo(m)}>{memoSaving ? "저장 중..." : "메모 저장"}</button></div>
            </div>
          ) : (
            <button className="member-memo-preview member-memo-preview-button" onClick={() => startMemoEdit(m)}>{m.memo || "메모 추가하기"}</button>
          )}
        </div>
      </div>)}
    </div>
    {!list.length && <div className="panel"><Empty text={q ? "검색 결과가 없습니다." : "등록된 길드원이 없습니다."} /></div>}
  </div>;
}

function BossRecords({ data }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>> }) {
  const [selectedWeek, setSelectedWeek] = useState("all");
  const [selectedDate, setSelectedDate] = useState("");
  const weeks = useMemo(() => [...new Set(data.records.map(r => weekStartDate(r.date)).filter(Boolean))].sort().reverse(), [data.records]);
  const records = useMemo(() => sortBossRecords(data.records).filter(r =>
    (selectedWeek === "all" || weekStartDate(r.date) === selectedWeek) &&
    (!selectedDate || r.date === selectedDate)
  ), [data.records, selectedWeek, selectedDate]);
  const dates = useMemo(() => [...new Set(data.records.filter(r => selectedWeek === "all" || weekStartDate(r.date) === selectedWeek).map(r => r.date))].sort().reverse(), [data.records, selectedWeek]);
  return <div className="stack">
    <PageIntro title="보스 참여 기록" desc="기록을 초기화하지 않고 주차별로 확인할 수 있습니다. 주간 기준은 월요일~일요일입니다." badge="GOOGLE SHEETS" />
    <div className="panel">
      <div className="panel-title"><span>📊 시트 연동 현황</span><span className="muted">표시 {records.length}건 · 전체 {data.records.length}건</span></div>
      <div className="form-grid boss-form">
        <select value={selectedWeek} onChange={e => { setSelectedWeek(e.target.value); setSelectedDate(""); }}>
          <option value="all">전체 주차</option>
          {weeks.map(week => <option key={week} value={week}>{weekLabel(week)}</option>)}
        </select>
        <select value={selectedDate} onChange={e => setSelectedDate(e.target.value)}>
          <option value="">해당 주 전체 날짜</option>
          {dates.map(date => <option key={date} value={date}>{date}</option>)}
        </select>
        <div className="panel-note">참여자: A열 · 참여시간: B열 · 보스명: C열 · 총인원: D열 · 참여점수: E열 · 젠시간: F열</div>
      </div>
    </div>
    <div className="panel table-panel"><div className="table-wrap"><table className="boss-table"><thead><tr><th>날짜</th><th>젠 시간</th><th>보스</th><th>총인원</th><th>점수</th><th>참여자</th></tr></thead><tbody>{records.map(r => <tr key={r.id}><td data-field="날짜">{r.date}</td><td data-field="젠 시간">{r.spawn_time || "-"}</td><td data-field="보스" className="strong">{r.boss}</td><td data-field="총인원">{r.total_count ?? r.participants.length}명</td><td data-field="점수">{formatNumber(r.score)}</td><td data-field="참여자">{r.participants?.length ? r.participants.join(", ") : "-"}</td></tr>)}</tbody></table></div>{!records.length && <Empty text="선택한 주차에 보스 참여 기록이 없습니다." />}</div>
    <div className="panel"><div className="panel-title"><span>💡 기록 보관 안내</span></div><p className="muted">기존 기록은 삭제하거나 초기화하지 않습니다. 주차를 바꾸면 해당 기간의 기록만 필터링해서 보여줍니다.</p></div>
  </div>;
}


type WarAttendanceRow = {
  id: string; nickname: string; attendedAt: string; attendedDate: string; attendedTime: string;
  category: string; totalCount: number; score: number; warStartAt: string;
  warStartDate: string; warStartTime: string; sheetRow: number;
};

function WarAttendance({members}:{members:Member[]}) {
  const [expanded,setExpanded]=useState(false);
  const [showRates,setShowRates]=useState(true);
  const [records, setRecords] = useState<WarAttendanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedDate, setSelectedDate] = useState("all");
  const [fetchedAt, setFetchedAt] = useState("");

  const refresh = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/google-sheet/war-attendance?_ts=${Date.now()}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || `쟁 출석 기록 로드 실패 (${response.status})`);
      setRecords(Array.isArray(payload.records) ? payload.records : []);
      setFetchedAt(payload.fetchedAt || "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "쟁 출석 기록을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const categories = [...new Set(records.map(r => r.category).filter(Boolean))];
  const [selectedWeek, setSelectedWeek] = useState("current");
  const today = new Date();
  const todayText = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const currentWeek = weekStartDate(todayText);
  const weeks = [...new Set([currentWeek,...records.map(r=>weekStartDate(r.warStartDate || r.attendedDate))].filter(Boolean))].sort().reverse();
  const activeWeek = selectedWeek === "current" ? currentWeek : selectedWeek;
  const weekRecords = activeWeek === "all" ? records : records.filter(r=>weekStartDate(r.warStartDate || r.attendedDate) === activeWeek);
  const dates = [...new Set(weekRecords.map(r => r.warStartDate || r.attendedDate).filter(Boolean))].sort().reverse();
  const scope = weekRecords.filter(r =>
    (category === "all" || r.category === category) &&
    (selectedDate === "all" || (r.warStartDate || r.attendedDate) === selectedDate)
  );
  const matches = (name:string) => name.toLowerCase().includes(query.trim().toLowerCase());
  const filtered = scope.filter(r => matches(r.nickname));
  const wars = new Set<string>();
  const roster = new Set(members.map(m=>m.name.trim()).filter(Boolean));
  const visits = new Map<string,Set<string>>();
  let skipped = 0;
  for(const r of scope){
    const start = r.warStartDate && r.warStartTime ? r.warStartDate+" "+r.warStartTime : String(r.warStartAt||"").trim();
    if(!start||start==="-"){skipped++;continue}
    const id=JSON.stringify([start,r.category]);
    wars.add(id);
    const name=r.nickname.trim();
    const events=visits.get(name) || new Set<string>();
    events.add(id);
    visits.set(name,events);
  }
  const uniqueWarCount=wars.size;
  const uniqueMembers=visits.size;
  const rates=Array.from(new Set([...roster,...visits.keys()])).filter(matches).map(name=>{
    const count=visits.get(name)?.size||0;
    return {name,count,percent:uniqueWarCount?Math.round(count*1000/uniqueWarCount)/10:0};
  }).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,"ko"));
  return <div className="stack war-page">
    <PageIntro title="쟁 출석 기록" desc="월요일부터 일요일까지 쟁 시작일 기준으로 집계합니다." badge="GOOGLE SHEETS" />
    <div className="cards cards-3">
      <StatCard icon={<Swords />} label="선택 범위 출석" value={`${scope.length}건`} />
      <StatCard icon={<CalendarDays />} label="쟁 진행 기록" value={`${uniqueWarCount}회`} />
      <StatCard icon={<Users />} label="참여 닉네임" value={`${uniqueMembers}명`} accent="pink" />
    </div>
    <div className={expanded?"panel war-filters expanded":"panel war-filters"}>
      <div className="panel-title">
        <span>조회 주차</span>
        <button className="refresh" aria-label="시트 새로고침" onClick={() => void refresh()} disabled={loading}><RefreshCw size={15} /> <span>{loading ? "불러오는 중" : "시트 새로고침"}</span></button>
      </div>
      <div className="form-grid boss-form">
        <select aria-label="쟁 조회 주차" className="war-week" value={activeWeek} onChange={e=>{setSelectedWeek(e.target.value===currentWeek?"current":e.target.value);setSelectedDate("all")}}>
          <option value="all">전체 기간</option>
          {weeks.map(w=><option key={w} value={w}>{w===currentWeek?"이번 주 · ":""}{weekLabel(w)}</option>)}
        </select>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="닉네임 검색" />
        <button type="button" className={category!=="all"||selectedDate!=="all"?"war-more marked":"war-more"} aria-label="구분 및 날짜 필터" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M3 12h18M3 18h18M8 3v6m8 0v6m-8 0v6"/></svg></button>
        <select aria-label="쟁 구분" value={category} onChange={e => setCategory(e.target.value)}>
          <option value="all">전체 구분</option>
          {categories.map(v => <option key={v} value={v}>{v}</option>)}
        </select>
        <select aria-label="쟁 날짜" value={selectedDate} onChange={e => setSelectedDate(e.target.value)}>
          <option value="all">전체 쟁 날짜</option>
          {dates.map(v => <option key={v} value={v}>{v}</option>)}
        </select>
      </div>
      <p className="panel-note">같은 시작 시각과 구분은 한 번의 쟁으로 집계합니다. 닉네임 검색은 참여율에 영향을 주지 않습니다.</p>
      {fetchedAt && <p className="panel-note">최근 조회: {new Date(fetchedAt).toLocaleString("ko-KR")}</p>}
      {error && <p role="alert" style={{color:"#ef6b83"}}>{error}</p>}
    </div>
    <div className="war-switch">
      <button aria-pressed={showRates} onClick={()=>setShowRates(true)}>참여율</button>
      <button aria-pressed={!showRates} onClick={()=>setShowRates(false)}>출석 내역</button>
    </div>
    {showRates ? <div className="panel">
      <div className="panel-title">쟁 참여율 <span className="muted">{activeWeek==="all"?"전체 기간":weekLabel(activeWeek)} · 총 {uniqueWarCount}회 기준</span></div>
      {skipped>0 && <p className="panel-note">시작 시간이 없는 기록 {skipped}건은 제외했습니다.</p>}
      {loading ? <Empty text="참여율을 계산하고 있습니다."/> : error ? <Empty text="시트 새로고침을 다시 시도하세요."/> : !uniqueWarCount ? <Empty text="집계할 쟁 기록이 없습니다."/> : !rates.length ? <Empty text="검색 결과가 없습니다."/> :
      <div className="war-rates">{rates.map(r=><article key={r.name}>
        <div><b>{r.name}{!roster.has(r.name)&& <small> · 명단 외</small>}</b><span>{r.count}회 / {uniqueWarCount}회</span></div>
        <div><progress max={uniqueWarCount} value={r.count} aria-label={r.name+" 쟁 참여율"}/><strong>{r.percent}%</strong></div>
      </article>)}</div>}
    </div> :
    <div className="panel table-panel">
      <div className="panel-title"><span>쟁 출석 내역</span><span className="muted">{filtered.length}건 표시</span></div>
      <div className="table-wrap"><table className="stats-table war"><thead><tr><th>쟁 시작 시간</th><th>참여 닉네임</th><th>참여 시간</th><th>구분</th><th>총인원</th><th>참여 점수</th></tr></thead>
        <tbody>{filtered.map(r => <tr key={r.id}>
          <td data-field="쟁 시작 시간">{r.warStartAt || "-"}</td><td data-field="참여 닉네임" className="strong">{r.nickname}</td><td data-field="참여 시간">{r.attendedAt || "-"}</td>
          <td data-field="구분">{r.category || "-"}</td><td data-field="총인원">{r.totalCount || "-"}</td><td data-field="참여 점수">{r.score || "-"}</td>
        </tr>)}</tbody></table></div>
      {!loading && !error && !filtered.length && <Empty text="조건에 맞는 쟁 출석 기록이 없습니다." />}
      {loading && <Empty text="쟁 출석 기록을 불러오는 중입니다." />}
    </div>
  }
  </div>;
}

function Distribution({ data, setData }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>> }) {
  const [totalPool, setTotalPool] = useState("0");
  const [ratio, setRatio] = useState("100");
  const [saving, setSaving] = useState(false);
  const [sort, setSort] = useState<"high" | "low">("high");
  const [bonusByName, setBonusByName] = useState<Record<string, number>>({});
  const settlementMemo = "ECLIPSE_AUTO_SETTLEMENT";

  const totalBossRecords = data.records.length;
  const targetAmount = Math.floor((Number(totalPool) || 0) * Math.min(100, Math.max(0, Number(ratio) || 0)) / 100);

  const members = useMemo(() => data.members.map(member => {
    const participationCount = data.records.filter(record => (record.participants || []).includes(member.name)).length;
    const participation = totalBossRecords ? (participationCount / totalBossRecords) * 100 : 0;
    return { member, participationCount, participation };
  }).sort((a, b) => sort === "high" ? b.participation - a.participation || totalPower(b.member) - totalPower(a.member) : a.participation - b.participation || totalPower(a.member) - totalPower(b.member)), [data.members, data.records, sort, totalBossRecords]);

  const participationSum = members.reduce((sum, row) => sum + row.participation, 0);
  const rows = members.map(row => ({
    ...row,
    amount: participationSum > 0 ? Math.floor(targetAmount * row.participation / participationSum) : 0,
  }));

  const paidRecords = data.distributions.filter(r => r.memo === settlementMemo);
  const paidByName = useMemo(() => {
    const map = new Map<string, DistributionRecord>();
    paidRecords.forEach(record => map.set(record.recipient, record));
    return map;
  }, [paidRecords]);
  const paidTotal = rows.reduce((sum, row) => sum + (paidByName.get(row.member.name)?.amount || 0), 0);
  const remaining = Math.max(0, targetAmount - paidTotal);
  const paidCount = rows.filter(row => paidByName.has(row.member.name)).length;

  const bonusFor = (row: typeof rows[number]) => {
    const existing = paidByName.get(row.member.name);
    if (existing) return Math.max(0, existing.amount - row.amount);
    return Math.max(0, bonusByName[row.member.name] || 0);
  };

  const saveBonus = async (row: typeof rows[number], value: number) => {
    const bonus = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
    setBonusByName(prev => ({ ...prev, [row.member.name]: bonus }));
    const existing = paidByName.get(row.member.name);
    if (!existing) return;
    const newAmount = row.amount + bonus;
    if (newAmount <= 0) return;
    setData(d => ({ ...d, distributions: d.distributions.map(r => r.id === existing.id ? { ...r, amount: newAmount } : r) }));
  };

  const payMember = async (row: typeof rows[number]) => {
    if (row.amount <= 0) return window.alert("분배할 금액이 없습니다. 먼저 보스 참여 기록을 확인해주세요.");
    setSaving(true);
    const existing = paidByName.get(row.member.name);
    if (existing) {
      setData(d => ({ ...d, distributions: d.distributions.filter(r => r.id !== existing.id) }));
    } else {
      const record: DistributionRecord = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        date: new Date().toISOString().slice(0, 10),
        recipient: row.member.name,
        amount: row.amount + bonusFor(row),
        reason: "분배금 정산",
        memo: settlementMemo,
      };
      setData(d => ({ ...d, distributions: [record, ...d.distributions] }));
    }
    setSaving(false);
  };

  const resetSettlement = async () => {
    if (!paidRecords.length) return;
    if (!requireAdmin()) return;
    if (!window.confirm("현재 분배금 정산 상태를 모두 초기화할까요?")) return;
    setSaving(true);
    setData(d => ({ ...d, distributions: d.distributions.filter(r => r.memo !== settlementMemo) }));
    setSaving(false);
  };

  return <div className="stack distribution-settlement-page">
    <PageIntro title="분배금 정산 내역" desc="보스 참여율을 기준으로 분배금을 자동 계산하고 지급 상태를 관리합니다." />

    <div className="pool"><div><span>분배 대상 금액</span><b>{formatNumber(targetAmount)} D</b></div>
      <progress aria-label="지급 진행률" value={Math.max(0,Math.min(paidTotal,targetAmount))} max={Math.max(1,targetAmount)}/>
      <div><span>지급 {formatNumber(paidTotal)} D</span><span>잔여 {formatNumber(remaining)} D</span></div></div>
    <div className="distribution-controls">
      <div className="distribution-control-card highlight">
        <span>총 분배금</span>
        <input type="number" value={totalPool} onChange={e => setTotalPool(e.target.value)} />
      </div>
      <div className="distribution-control-card">
        <span>분배 대상 금액</span>
        <strong>{formatNumber(targetAmount)} D</strong>
      </div>
      <div className="distribution-control-card">
        <span>분배 비율 (%)</span>
        <input type="number" min="0" max="100" value={ratio} onChange={e => setRatio(e.target.value)} />
      </div>
      <div className="distribution-control-card">
        <span>총 지급액</span>
        <strong className="pink-number">{formatNumber(paidTotal)} D</strong>
      </div>
      <div className="distribution-control-card">
        <span>남은 금액</span>
        <strong className="pink-number">{formatNumber(remaining)} D</strong>
      </div>
    </div>

    <div className="distribution-settlement-panel">
      <div className="settlement-head">
        <div>
          <h3>길드원 분배 정산</h3>
          <p>보스 참여율 {totalBossRecords ? `${totalBossRecords}건 기준` : "기록 없음"} · {paidCount}/{rows.length}명 지급 완료</p>
        </div>
        <div className="settlement-tools">
          <select value={sort} onChange={e => setSort(e.target.value as "high" | "low")}>
            <option value="high">참여율 높은 순</option>
            <option value="low">참여율 낮은 순</option>
          </select>
          <button className="settlement-reset" disabled={saving || !paidRecords.length} onClick={resetSettlement}>↻ 정산 초기화</button>
        </div>
      </div>

      <div className="settlement-list">
        {rows.map(row => {
          const paid = paidByName.get(row.member.name);
          return <div className={`settlement-row ${paid ? "is-paid" : ""}`} key={row.member.id}>
            <div className="settlement-name">
              <strong>{row.member.name}</strong>
              <span>참여율 {row.participation.toFixed(0)}%</span>
            </div>
            <div className="settlement-base">
              <span>기본 참여율 분배금</span>
              <strong>{formatNumber(row.amount)} D</strong>
            </div>
            <div className="settlement-bonus">
              <span>추가 분배금</span>
              <input
                type="number"
                min="0"
                step="1"
                value={bonusFor(row)}
                onChange={e => setBonusByName(prev => ({ ...prev, [row.member.name]: Math.max(0, Number(e.target.value) || 0) }))}
                onBlur={e => saveBonus(row, Number(e.target.value) || 0)}
                aria-label={`${row.member.name} 추가 분배금`}
              />
              <b>D</b>
            </div>
            <div className="settlement-amount"><span>총 지급액</span><strong>{formatNumber(row.amount + bonusFor(row))} D</strong></div>
            <button className={`payment-button ${paid ? "paid" : ""}`} disabled={saving} onClick={() => payMember(row)}>
              <span className="payment-square">{paid ? "✓" : "■"}</span>{paid ? "지급완료" : "미지급"}
            </button>
          </div>;
        })}
        {!rows.length && <Empty text="등록된 길드원이 없습니다." />}
      </div>
    </div>

    <div className="distribution-note">
      <span>💡</span>
      <p><b>자동 계산 방식</b> · 각 길드원의 참여율을 합산한 뒤, 분배 대상 금액을 참여율 비중대로 자동 배분합니다. 금액은 1 다이아 단위로 내림 처리됩니다.</p>
    </div>
  </div>;
}

function Stats({ data }: { data: AppData }) {
  const [selectedWeek, setSelectedWeek] = useState("current");
  const [nickname,setNickname] = useState("");
  const needle = nickname.trim().toLowerCase();
  const today = new Date();
  const todayText = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const currentWeek = weekStartDate(todayText);
  const weeks = useMemo(() => [...new Set([
    ...data.records.map(r => weekStartDate(r.date)),
    ...data.attendance.map(a => weekStartDate(a.attendance_date)),
    currentWeek,
  ].filter(Boolean))].sort().reverse(), [data.records, data.attendance, currentWeek]);
  const activeWeek = selectedWeek === "current" ? currentWeek : selectedWeek;
  const weeklyRecords = data.records.filter(r => weekStartDate(r.date) === activeWeek);
  const weeklyAttendance = data.attendance.filter(a => weekStartDate(a.attendance_date) === activeWeek && a.status === "present");
  const total = weeklyRecords.length;
  const rows = data.members.filter(m => m.name.toLowerCase().includes(needle)).map(m => ({
    name: m.name,
    count: weeklyRecords.filter(r => r.participants.includes(m.name)).length,
    attendance: weeklyAttendance.filter(a => a.member_name === m.name).length
  })).sort((a, b) => b.count - a.count);
  const todayAttendance = data.attendance.filter(a => a.attendance_date === todayText && a.status === "present");
  return <div className="stack war-page boss-summary">
    <PageIntro title="보스 참여율" desc="주차별 보스 참여율과 Discord 출석 현황을 조회합니다. 기록은 초기화되지 않고 누적 보관됩니다." />
    <div className="panel boss-week-box">
      <div className="panel-title"><span>🗓조회 주차</span></div>
      <div className="form-grid boss-form">
        <select aria-label="보스 조회 주차" value={selectedWeek === "current" ? currentWeek : selectedWeek} onChange={e => setSelectedWeek(e.target.value)}>
          {weeks.map(week => <option key={week} value={week}>{week === currentWeek ? `이번 주 · ${weekLabel(week)}` : weekLabel(week)}</option>)}
        </select>
        <input type="search" className="boss-nickname" aria-label="보스 참여율 닉네임 검색" placeholder="닉네임 검색" value={nickname} onChange={e=>setNickname(e.target.value)} />
        <span className="panel-note">월요일~일요일 기준 · 선택한 주차의 기록만 집계합니다.</span>
      </div>
    </div>
    <div className="cards cards-3">
      <StatCard icon={<CalendarDays />} label="주간 보스 기록" value={`${total}건`} />
      <StatCard icon={<Users />} label="주간 보스 참여" value={`${weeklyRecords.reduce((a, r) => a + r.participants.length, 0)}회`} />
      <StatCard icon={<CalendarDays />} label="오늘 Discord 출석" value={`${todayAttendance.length}명`} accent="pink" />
    </div>
    <div className="panel boss-mobile-rates">
      <div className="panel-title">주간 참여율 <span className="muted">보스 총 {total}회 기준</span></div>
      <div className="war-rates">{rows.map(r=><article key={r.name}>
        <div><b>{r.name}</b><small>디스코드 {r.attendance}회</small><span>{r.count} / {total}회</span></div>
        <div><progress aria-label={r.name+" 보스 참여율"} value={r.count} max={total||1}/><strong>{total ? Math.round(r.count/total*100)+"%" : "–"}</strong></div>
      </article>)}</div>
      {!rows.length && <Empty text={needle ? "검색 결과가 없습니다." : "길드원을 등록하면 참여율이 표시됩니다."} />}
    </div>
    <div className="panel boss-pc-rates"><div className="panel-title"><span>길드원별 주간 참여 현황</span><span className="muted">{weekLabel(activeWeek)}</span></div><div className="table-wrap"><table className="stats-table"><thead><tr><th>길드원</th><th>보스 참여</th><th>주간 참여율</th><th>Discord 출석</th></tr></thead><tbody>{rows.map(r => <tr key={r.name}><td data-field="길드원" className="strong">{r.name}</td><td data-field="보스 참여">{r.count}회</td><td data-field="주간 참여율"><div className="mini-rate"><span>{total ? Math.round(r.count / total * 100) : 0}%</span><i style={{ width: `${total ? Math.min(100, r.count / total * 100) : 0}%` }} /></div></td><td data-field="Discord 출석">{r.attendance}회</td></tr>)}</tbody></table></div>{!rows.length && <Empty text={needle ? "검색 결과가 없습니다." : "길드원을 등록하면 참여율이 표시됩니다."} />}</div>
    <div className="panel"><div className="panel-title"><span>선택 주차 Discord 출석</span><span className="muted">{weeklyAttendance.length}건 · 최근 기록 순</span></div>{weeklyAttendance.length ? <div className="table-wrap"><table className="stats-table"><thead><tr><th>날짜</th><th>출석 시간</th><th>길드원</th><th>Discord</th><th>상태</th></tr></thead><tbody>{[...weeklyAttendance].sort((a,b) => `${b.attendance_date} ${b.attendance_time || ""}`.localeCompare(`${a.attendance_date} ${a.attendance_time || ""}`)).map(a => <tr key={a.id}><td data-field="날짜">{a.attendance_date}</td><td data-field="출석 시간" className="strong">{a.attendance_time || "-"}</td><td data-field="길드원">{a.member_name}</td><td data-field="Discord">{a.discord_display_name || "-"}</td><td data-field="상태"><span className="status-chip paid">출석</span></td></tr>)}</tbody></table></div> : <Empty text="선택한 주차의 Discord 출석 기록이 없습니다." />}</div>
  </div>;
}

function MemoManager({ data, setData }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>> }) {
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<AdminMemo | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [viewing, setViewing] = useState<AdminMemo | null>(null);
  const [memoPage, setMemoPage] = useState(1);
  const MEMOS_PER_PAGE = 6;

  const rows = useMemo(() => data.memos.filter(m => `${m.title} ${m.content}`.toLowerCase().includes(q.trim().toLowerCase())), [data.memos, q]);
  const totalMemoPages = Math.max(1, Math.ceil(rows.length / MEMOS_PER_PAGE));
  const pagedRows = rows.slice((memoPage - 1) * MEMOS_PER_PAGE, memoPage * MEMOS_PER_PAGE);
  useEffect(() => { setMemoPage(1); }, [q]);
  useEffect(() => { if (memoPage > totalMemoPages) setMemoPage(totalMemoPages); }, [memoPage, totalMemoPages]);

  const openNew = () => {
    setEditing(null);
    setTitle("");
    setContent("");
    setEditorOpen(true);
  };
  const openView = (memo: AdminMemo) => {
    setViewing(memo);
  };
  const closeView = () => setViewing(null);

  const openEdit = (memo: AdminMemo) => {
    setEditing(memo);
    setTitle(memo.title);
    setContent(memo.content);
    setEditorOpen(true);
  };
  const closeEditor = () => {
    setEditing(null);
    setTitle("");
    setContent("");
    setEditorOpen(false);
  };

  const save = async () => {
    if (!title.trim()) return window.alert("제목을 입력해주세요.");
    if (!content.trim()) return window.alert("내용을 입력해주세요.");
    if (!requireAdmin()) return;
    setSaving(true);
    const now = new Date().toISOString();
    const saved: AdminMemo = editing
      ? { ...editing, title: title.trim(), content: content.trim(), updated_at: now }
      : { id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, title: title.trim(), content: content.trim(), created_at: now, updated_at: now };
    setData(d => ({ ...d, memos: editing ? d.memos.map(m => m.id === editing.id ? saved : m) : [saved, ...d.memos] }));
    setSaving(false);
    closeEditor();
  };

  const remove = async (memo: AdminMemo) => {
    if (!requireAdmin()) return;
    if (!window.confirm("이 게시글을 삭제할까요?")) return;
    setData(d => ({ ...d, memos: d.memos.filter(m => m.id !== memo.id) }));
  };

  const dateText = (value: string) => new Date(value).toLocaleString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

  return <div className="stack">
    <div className="memo-page-head">
      <PageIntro title="관리자 메모" desc="길드 운영 공지와 메모를 게시판처럼 작성하고 관리합니다." badge="ADMIN" />
      <button className="primary memo-create-button" onClick={openNew}><Plus size={16} /> 작성</button>
    </div>
    <div className="panel">
      <div className="members-toolbar">
        <div className="search member-search"><Search size={17} /><input placeholder="제목 또는 내용 검색" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="memo-board-actions"><span className="admin-chip"><Lock size={12} /> 관리자 전용</span></div>
      </div>
    </div>

    <div className="memo-board">
      {pagedRows.map((memo, index) => <article className="memo-post memo-post-clickable" key={memo.id} onClick={() => openView(memo)} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openView(memo); } }}>
        <div className="memo-post-no">{rows.length - ((memoPage - 1) * MEMOS_PER_PAGE + index)}</div>
        <div className="memo-post-main">
          <div className="memo-post-head"><div><h3>{memo.title}</h3><span className="memo-post-date">{dateText(memo.updated_at || memo.created_at)}</span></div></div>
          <p className="memo-post-content">{memo.content}</p>
          <span className="memo-post-read-hint">클릭해서 전체 내용 보기</span>
        </div>
        <div className="memo-post-actions" onClick={e => e.stopPropagation()}><button className="secondary small" onClick={() => openEdit(memo)}><Pencil size={13} /> 수정</button><button className="danger-outline small" onClick={() => remove(memo)}><Trash2 size={13} /> 삭제</button></div>
      </article>)}
      {!rows.length && <div className="panel"><Empty text={q ? "검색 결과가 없습니다." : "작성된 메모가 없습니다. 상단의 '글 작성' 버튼으로 첫 글을 작성해주세요."} /></div>}
    </div>

    {rows.length > 0 && <div className="memo-pagination" aria-label="관리자 메모 페이지 이동">
      <button className="secondary small" disabled={memoPage === 1} onClick={() => setMemoPage(p => Math.max(1, p - 1))}>‹ 이전</button>
      <div className="memo-page-numbers">{Array.from({ length: totalMemoPages }, (_, i) => i + 1).map(page => <button key={page} className={page === memoPage ? "active" : ""} onClick={() => setMemoPage(page)}>{page}</button>)}</div>
      <button className="secondary small" disabled={memoPage === totalMemoPages} onClick={() => setMemoPage(p => Math.min(totalMemoPages, p + 1))}>다음 ›</button>
    </div>}

    {viewing && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeView(); }}>
      <div className="member-edit-modal memo-view-modal">
        <div className="modal-head"><div><div className="eyebrow">ADMIN MEMO BOARD</div><h3>📖 {viewing.title}</h3><span className="memo-view-date">{dateText(viewing.updated_at || viewing.created_at)}</span></div><button className="icon-btn" onClick={closeView}><X size={20} /></button></div>
        <div className="memo-view-content">{viewing.content}</div>
        <div className="modal-actions"><button className="secondary" onClick={closeView}>닫기</button><button className="primary" onClick={() => { closeView(); openEdit(viewing); }}><Pencil size={14} /> 수정</button></div>
      </div>
    </div>}

    {editorOpen && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeEditor(); }}>
      <div className="member-edit-modal memo-board-modal">
        <div className="modal-head"><div><div className="eyebrow">ADMIN MEMO BOARD</div><h3>{editing ? "✏관리자 메모 수정" : "관리자 메모 작성"}</h3></div><button className="icon-btn" onClick={closeEditor}><X size={20} /></button></div>
        <label className="memo-field-label">제목<input value={title} onChange={e => setTitle(e.target.value)} placeholder="게시글 제목을 입력하세요." /></label>
        <label className="memo-field-label">내용<textarea className="memo-editor board-editor" value={content} onChange={e => setContent(e.target.value)} placeholder="길드 운영에 필요한 내용을 작성하세요." /></label>
        <div className="modal-actions"><button className="secondary" onClick={closeEditor}>취소</button><button className="primary" disabled={saving} onClick={save}>{saving ? "저장 중..." : "메모 저장"}</button></div>
      </div>
    </div>}
  </div>;
}

function Ladder({ members }: { members: Member[] }) {
  const [players, setPlayers] = useState<string[]>([]); const [results, setResults] = useState<string[]>(["당첨", "꽝"]); const [out, setOut] = useState<Record<string, string> | null>(null); const [running, setRunning] = useState(false);
  const shuffle = () => {
    if (players.length < 2) return window.alert("참가자는 2명 이상 선택해주세요.");
    if (players.length > 10) return window.alert("참가자는 최대 10명까지 가능합니다.");
    if (results.length !== players.length) return window.alert("결과 항목 수를 참가자 수와 맞춰주세요.");
    setRunning(true); setOut(null);
    window.setTimeout(() => {
      const a = [...results].sort(() => Math.random() - 0.5); const p = [...players].sort(() => Math.random() - 0.5); const map: Record<string, string> = {}; p.forEach((name, i) => { map[name] = a[i]; }); setOut(map); setRunning(false);
    }, 900);
  };
  const addResult = () => { if (results.length >= 10) return; setResults([...results, `결과 ${results.length + 1}`]); };
  return <div className="stack"><PageIntro title="사다리 게임" desc="2~10명의 길드원을 선택하고 결과를 랜덤 배정합니다. 누구나 사용할 수 있습니다." />
    <div className="ladder-top"><div className="ladder-count"><strong>{players.length}</strong><span>/ 10명 선택</span></div><button className="secondary" onClick={() => { setPlayers([]); setOut(null); }}>전체 초기화</button></div>
    <div className="grid-2"><div className="panel"><div className="panel-title"><span>참가자 선택</span><span className="muted">최대 10명</span></div><div className="member-picker ladder-picker">{members.map(m => <button key={m.id} className={players.includes(m.name) ? "selected" : ""} onClick={() => { setOut(null); setPlayers(s => s.includes(m.name) ? s.filter(x => x !== m.name) : s.length >= 10 ? s : [...s, m.name]); }}>{players.includes(m.name) ? "✓ " : ""}{m.name}</button>)}</div></div>
      <div className="panel"><div className="panel-title"><span>🎯 결과 항목</span><button className="small" onClick={addResult}><Plus size={14} /> 추가</button></div><div className="result-list">{results.map((r, i) => <div className="result-input" key={i}><span>{i + 1}</span><input value={r} onChange={e => setResults(results.map((x, j) => j === i ? e.target.value : x))} />{results.length > 2 && <button onClick={() => setResults(results.filter((_, j) => j !== i))}><X size={14} /></button>}</div>)}</div><button className="primary full ladder-run" disabled={running} onClick={shuffle}>{running ? "사다리 추첨 중..." : "사다리 돌리기"}</button></div></div>
    {out && <div className="panel ladder-result"><div className="panel-title"><span>🎉 사다리 결과</span><span className="muted">랜덤 배정 완료</span></div><div className="result-grid">{Object.entries(out).map(([p, r]) => <div className="result-card" key={p}><div className="result-avatar">🐰</div><strong>{p}</strong><span>{r}</span></div>)}</div></div>}
  </div>;
}
