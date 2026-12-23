// Williams Family Wins Pool — all standings, charts and history are computed here
// from data/pool.json (team results by week) and data/recaps.json (published recaps).
{
// Entries kept on their season pages and in the champions list, but left out of records and milestones.
const NOT_IN_HISTORY = ["Zach & Molly", "Brian"];
// All-time standings skip the league's first two seasons.
const CAREER_SKIP_SEASONS = 2;

const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const sum = a => a.reduce((x, y) => x + y, 0);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const listNames = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
const ord = n => n + (["th","st","nd","rd"][(n % 100 - 20) % 10] || ["th","st","nd","rd"][n % 100] || "th");

let POOL, RECAPS = [];

// ---------- core season math ----------
function playedWeeks(s) {
  let m = 0;
  for (const t of Object.values(s.teams)) t.results.forEach((r, i) => { if (r) m = Math.max(m, i + 1); });
  return m;
}
function rankOf(list, key) { // competition ranking: ties share a rank
  const sorted = [...list].sort((a, b) => key(b) - key(a));
  const r = new Map();
  sorted.forEach((x, i) => r.set(x, i && key(x) === key(sorted[i - 1]) ? r.get(sorted[i - 1]) : i + 1));
  return r;
}
function stats(s) {
  if (s._st) return s._st;
  const played = playedWeeks(s);
  const done = s.completeWeeks ?? played;
  const final = done >= s.weeks;
  const ms = s.members.map(name => {
    const picks = s.picks.filter(p => p.member === name).map(p => {
      const r = s.teams[p.team].results;
      return { ...p, round: Math.ceil(p.pick / s.members.length), w: r.filter(x => x === "W").length, l: r.filter(x => x === "L").length, t: r.filter(x => x === "T").length, exp: s.teams[p.team].exp, po: s.teams[p.team].playoff || null, elimWeek: s.teams[p.team].elimWeek };
    });
    const weekly = Array.from({ length: s.weeks }, (_, i) => picks.filter(p => s.teams[p.team].results[i] === "W").length);
    const weekHas = Array.from({ length: s.weeks }, (_, i) => picks.some(p => s.teams[p.team].results[i]));
    let c = 0; const cum = weekly.map(x => (c += x));
    return { name, picks, weekly, weekHas, cum, w: sum(picks.map(p => p.w)), l: sum(picks.map(p => p.l)), t: sum(picks.map(p => p.t)) };
  });
  const rank = rankOf(ms, m => m.w);
  ms.forEach(m => m.rank = rank.get(m));
  breakTie(ms, done >= s.weeks, s);
  // rank change over the last complete week
  if (done >= 2) {
    const prev = rankOf(ms, m => m.cum[done - 2]);
    const cur = rankOf(ms, m => m.cum[done - 1]);
    ms.forEach(m => m.move = prev.get(m) - cur.get(m));
  }
  ms.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return (s._st = { ms, played, done, final });
}
// Tiebreakers for first place.
// Through 2024-25: compare the tied people's best NFL team (most wins), then second-best, then third.
// From 2025-26 on: whoever's team goes furthest in the playoffs; if their last teams went out in the
// same round, most points scored in that round's game. Before the playoffs settle it, the tie stands.
const PLAYOFF_TB_FROM = 2025;
const ROUND = ["", "the wild card round", "the divisional round", "the conference championship", "the Super Bowl", "a Super Bowl title"];
const tbKey = m => m.picks.map(p => p.w).sort((a, b) => b - a);
function tbCompare(a, b) { const x = tbKey(a), y = tbKey(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; }
function playoffRun(s, m) { // furthest finished run, and whether any team is still alive
  const ps = s.postseason || { games: [], complete: false };
  let best = null, alive = false;
  for (const p of m.picks) {
    const games = ps.games.filter(g => p.team in g.teams);
    if (!games.length) { if (s.teams[p.team].playoff === "in" && !ps.complete) alive = true; continue; }
    const last = games.reduce((a, b) => (b.round > a.round ? b : a));
    const won = last.winner === p.team;
    if (won && last.round < 4) { if (!ps.complete) alive = true; continue; }
    const d = { round: last.round + (won ? 1 : 0), lostIn: last.round, pts: last.teams[p.team], team: p.team };
    if (!best || d.round > best.round || (d.round === best.round && d.pts > best.pts)) best = d;
  }
  return { best, alive };
}
function playoffCompare(s, a, b) { // <0 a ahead, >0 b ahead, 0 tie, null = not decided yet
  const A = playoffRun(s, a), B = playoffRun(s, b);
  if (!A.best && !A.alive && !B.best && !B.alive) return tbCompare(a, b); // nobody made the playoffs
  if (A.alive || B.alive) {
    if (A.alive && !B.best && !B.alive) return -1;
    if (B.alive && !A.best && !A.alive) return 1;
    return null;
  }
  if (!A.best) return 1; if (!B.best) return -1;
  return (B.best.round - A.best.round) || (B.best.pts - A.best.pts);
}
function tbWhy(s, m, other) {
  if (s.year < PLAYOFF_TB_FROM) { const best = tbKey(m)[0]; return `${m.name}'s ${m.picks.find(p => p.w === best).team} (${best} wins) settle the tiebreaker.`; }
  const A = playoffRun(s, m).best, B = other && playoffRun(s, other).best;
  if (!A) return `${m.name} wins the tiebreaker on best NFL team.`;
  const reach = A.round === 5 ? `won the Super Bowl` : `reached ${ROUND[A.round]}`;
  return B && B.round === A.round ? `${m.name}'s ${A.team} scored ${A.pts} in ${ROUND[A.lostIn]} to ${other.name}'s ${B.team} (${B.pts}), settling the playoff tiebreaker.`
    : `${m.name}'s ${A.team} ${reach}, the deepest playoff run, settling the tiebreaker.`;
}
function breakTie(ms, final, s) {
  const top = ms.filter(m => m.rank === 1);
  if (top.length < 2) return;
  if (s.year >= PLAYOFF_TB_FROM) {
    if (!final) return; // regular season: ties just stand
    const cmp = (a, b) => playoffCompare(s, a, b);
    if (top.some((a, i) => top.some((b, j) => i < j && cmp(a, b) === null))) { top.forEach(m => m.tbPending = true); return; }
    top.sort((a, b) => cmp(a, b));
    if (cmp(top[0], top[1]) === 0) return; // still level: co-champions
    top.forEach(m => { m.rank = m === top[0] ? 1 : 2; m.tb = true; });
    top[0].why = tbWhy(s, top[0], top[1]);
    return;
  }
  top.sort(tbCompare);
  const ahead = top.filter(m => tbCompare(m, top[0]) === 0);
  if (ahead.length > 1) return; // identical teams: a true tie
  if (final) { top.forEach(m => { m.rank = m === ahead[0] ? 1 : 2; m.tb = true; }); ahead[0].why = tbWhy(s, ahead[0]); }
  else ahead[0].tbLead = true;
}
const current = () => POOL.seasons[POOL.seasons.length - 1];
const bySeason = y => POOL.seasons.find(s => String(s.year) === String(y));

// ---------- shared pieces ----------
// Chip colour = that team's result in the given week (W green, L red, T yellow, bye grey).
function chipsFor(m, s, wk) {
  const cls = { W: "cw", L: "cl", T: "ct" };
  return `<div class="chips">${m.picks.map(p => {
    const r = s && wk > 0 ? s.teams[p.team].results[wk - 1] : undefined;
    const c = r === undefined ? "" : cls[r] || "cb";
    const what = r === undefined ? "" : ` title="Week ${wk}: ${r ? { W: "win", L: "loss", T: "tie" }[r] : "bye"}"`;
    const pc = p.po === "in" ? " pin" : p.po === "out" ? " pout" : "";
    return `<span class="chip ${c}${pc}"${what}>${esc(p.team)} <i>${p.w}-${p.l}${p.t ? "-" + p.t : ""}</i></span>`;
  }).join("")}</div>`;
}
function standingsTable(s, st) {
  const lastWk = st.done ? st.done - 1 : null;
  const rows = st.ms.map(m => {
    const mv = m.move > 0 ? `<span class="mv up">▲${m.move}</span>` : m.move < 0 ? `<span class="mv dn">▼${-m.move}</span>` : "";
    return `<tr class="${m.rank === 1 ? "lead" : ""}">
      <td class="rk" data-l="Rank">${m.rank}</td>
      <td><b>${esc(m.name)}</b> ${st.final ? "" : mv}${m.tb && m.rank === 1 ? ' <span class="tag steal">Won tiebreak</span>' : m.tbPending ? ' <span class="tag steal" title="Tied for first. Whoever\'s team goes furthest in the playoffs wins the title.">Playoffs decide</span>' : m.tbLead ? ' <span class="tag steal" title="Ahead on the tiebreaker (best NFL team\'s wins). It only decides the title after week 18.">Leads tiebreak</span>' : ""}<div class="m-only">${chipsFor(m, s, st.done)}</div></td>
      <td class="n big" data-l="Wins">${m.w}</td>
      <td class="n d-only">${m.w}-${m.l}${m.t ? "-" + m.t : ""}</td>
      ${lastWk !== null && !st.final ? `<td class="n d-only">${m.weekly[lastWk]}</td>` : ""}
      <td class="d-only">${chipsFor(m, s, st.done)}</td></tr>`;
  }).join("");
  return `<table><thead><tr><th>#</th><th>Name</th><th class="n">Wins</th><th class="n d-only">W-L-T</th>
    ${lastWk !== null && !st.final ? `<th class="n d-only">Wk ${st.done}</th>` : ""}<th class="d-only">Teams</th></tr></thead><tbody>${rows}</tbody></table>`;
}
function heatmap(s, st) {
  const weeks = st.final ? s.weeks : Math.max(st.played, 1);
  const cols = `minmax(4.5em,8em) repeat(${weeks},minmax(0,1fr))`;
  let h = `<div class="heat" style="grid-template-columns:${cols}"><div></div>`;
  for (let i = 1; i <= weeks; i++) h += `<div class="wk">${i}</div>`;
  for (const m of st.ms) {
    h += `<div class="nm">${esc(m.name)}</div>`;
    for (let i = 0; i < weeks; i++) h += m.weekHas[i] ? `<div class="c ${i < st.done ? "h" + m.weekly[i] : "hp"}" title="${esc(m.name)}, week ${i + 1}: ${m.weekly[i]} wins${i < st.done ? "" : " so far"}">${m.weekly[i]}</div>` : `<div class="c hn"></div>`;
  }
  return h + "</div>";
}
function draftBoard(s, st) {
  const all = st.ms.flatMap(m => m.picks);
  const rounds = [1, 2, 3].map(r => all.filter(p => p.round === r).sort((a, b) => a.pick - b.pick));
  const steal = [...rounds[2]].sort((a, b) => b.w - a.w)[0];
  const value = [...rounds[1]].sort((a, b) => b.w - a.w)[0];
  const bust = [...rounds[0]].sort((a, b) => a.w - b.w)[0];
  const taken = new Set(all.map(p => p.team));
  const undrafted = Object.entries(s.teams).filter(([t]) => !taken.has(t))
    .map(([team, v]) => ({ team, w: v.results.filter(x => x === "W").length, po: v.playoff || null, elimWeek: v.elimWeek })).sort((a, b) => b.w - a.w);
  const tag = p => p === steal ? '<span class="tag steal">Steal</span>' : p === value ? '<span class="tag value">Value</span>' : p === bust ? '<span class="tag bust">Bust</span>' : "";
  const po = p => !p.po ? "" : `<span class="po ${p.po}">${p.po === "in" ? (st.final ? "Playoffs" : "Clinched") : st.final && p.elimWeek ? `Out wk ${p.elimWeek}` : "Eliminated"}</span>`;
  const anyPo = all.some(p => p.po) || Object.values(s.teams).some(v => v.playoff);
  const col = (title, rows) => `<div class="rd"><h3>${title}</h3>${rows}</div>`;
  return `<div class="board">${rounds.map((ps, i) => col(`Round ${i + 1}`, ps.map(p =>
    `<div class="pk"><span class="no">${p.pick}</span><span class="tm">${esc(p.team)}</span><span class="who">${esc(p.member)}${tag(p)}</span>${po(p)}<span class="w">${p.w}</span></div>`).join(""))).join("")}
    ${undrafted.length ? col("Undrafted", undrafted.map(u => `<div class="pk"><span class="no">–</span><span class="tm">${esc(u.team)}</span><span class="who">Nobody</span>${po(u)}<span class="w">${u.w}</span></div>`).join("")) : ""}</div>
    <p class="note">Number on the right is the team's wins this season${anyPo ? `; next to it, whether the team ${st.final ? "made the playoffs or the week it was eliminated" : "has clinched a playoff spot or been eliminated"}` : ""}. Value is the round-2 pick with the most wins, steal the round-3 pick with the most, and bust the round-1 pick with the fewest.</p>`;
}
function raceChart(id, s, st) {
  const svg = document.getElementById(id);
  if (!svg) return;
  const draw = () => {
    const W = svg.clientWidth, H = svg.clientHeight, padL = 30, padR = 92, padT = 10, padB = 26;
    const wk = Math.max(st.done || st.played, 1);
    const maxY = Math.max(...st.ms.map(m => m.cum[wk - 1]), 1);
    const x = i => padL + (W - padL - padR) * i / wk;
    const y = v => H - padB - (H - padT - padB) * v / maxY;
    let g = "";
    for (let v = 0; v <= maxY; v += maxY > 20 ? 5 : 2) g += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" stroke-opacity=".12"/><text x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    for (let i = 1; i <= wk; i++) if (wk <= 10 || i % 2 === 1 || i === wk) g += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${i}</text>`;
    const top = st.ms[0].w;
    const ends = st.ms.map(m => ({ m, y: y(m.cum[wk - 1]) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
    const over = ends.length ? ends[ends.length - 1].y - (H - padB) : 0;
    if (over > 0) ends.forEach(e => e.y -= over);
    for (const m of [...st.ms].reverse()) {
      const lead = m.w === top;
      const pts = [`${x(0)},${y(0)}`].concat(m.cum.slice(0, wk).map((v, i) => `${x(i + 1)},${y(v)}`)).join(" ");
      g += `<polyline points="${pts}" fill="none" stroke="${lead ? "var(--accent)" : "currentColor"}" stroke-opacity="${lead ? 1 : .35}" stroke-width="${lead ? 3 : 1.6}"/>`;
    }
    for (const e of ends) g += `<text class="lbl" x="${W - padR + 8}" y="${e.y + 4}" ${e.m.w === top ? 'style="fill:var(--accent)"' : ""}>${esc(e.m.name)} ${e.m.cum[wk - 1]}</text>`;
    svg.innerHTML = g;
  };
  const ro = new ResizeObserver(draw); ro.observe(svg);
}

// ---------- views ----------
function seasonView(s, isCurrent) {
  const st = stats(s);
  const lead = st.ms.filter(m => m.rank === 1), second = st.ms.find(m => m.rank > 1 && !m.tb) || st.ms.find(m => m.rank > 1);
  const names = listNames(lead.map(m => m.name));
  let title;
  const tbNote = () => lead[0].why || "";
  const pending = lead.some(m => m.tbPending);
  const tbWon = lead.length === 1 && lead[0].tb;
  if (st.final) title = pending ? `${names} tie at ${lead[0].w} wins. The playoffs decide the ${s.season} title.` : lead.length > 1 ? `${names} share the ${s.season} title at ${lead[0].w} wins` : tbWon ? `${names} wins ${s.season} on the tiebreaker at ${lead[0].w} wins` : `${names} wins ${s.season} with ${lead[0].w} wins`;
  else if (!st.played) title = `${s.season} draft is in. Kickoff is coming.`;
  else title = lead.length > 1 ? `${names} share the lead at ${lead[0].w} wins` : tbWon ? `${names} leads on the tiebreaker at ${lead[0].w} wins` : `${names} leads by ${lead[0].w - second.w} with ${lead[0].w} wins`;
  const wkIdx = st.done - 1;
  const best = wkIdx >= 0 ? Math.max(...st.ms.map(m => m.weekly[wkIdx])) : 0;
  const bestNames = wkIdx >= 0 ? st.ms.filter(m => m.weekly[wkIdx] === best).map(m => m.name) : [];
  const shut = wkIdx >= 0 ? st.ms.filter(m => m.weekHas[wkIdx] && m.weekly[wkIdx] === 0).map(m => m.name) : [];
  const status = st.final ? "Final standings" : st.played > st.done ? `Week ${st.played} in progress` : `Through week ${st.done}`;
  const left = s.weeks - st.done;
  const figs = st.final
    ? [[lead[0].w, "Winning total"], [lead[0].w - (st.ms.find(m => m !== lead[0])?.w ?? lead[0].w), pending ? "Margin: tied, playoffs decide" : lead.length > 1 ? "Margin: co-champions" : lead[0].tb ? "Margin: won on the tiebreaker" : "Margin of victory"], [st.ms[st.ms.length - 1].w, `Last place: ${st.ms[st.ms.length - 1].name}`]]
    : [[second ? lead[0].w - second.w : 0, `Lead over ${second ? second.name : "the field"}`], [left, "Weeks left"],
       ...(wkIdx >= 0 ? [[best, `Best in week ${st.done}: ${listNames(bestNames)}`],
         [shut.length, shut.length ? `No wins in week ${st.done}: ${listNames(shut)}` : `Everyone won at least once in week ${st.done}`]] : [])];
  const tabs = isCurrent ? "" : `<div class="seltabs">${POOL.seasons.slice(0, -1).reverse().map(x => `<a href="#season-${x.year}" class="${x === s ? "on" : ""}">${esc(x.season)}</a>`).join("")}</div>`;
  return `<div class="hero"><div class="wrap">
      <div class="kicker">${esc(s.season)} season · ${status}</div>
      <h1>${esc(title)}</h1>
      ${tbWon ? `<p>${esc(tbNote())}</p>` : ""}
      <div class="figs">${figs.map(f => `<div class="fig"><b>${f[0]}</b><span>${esc(f[1])}</span></div>`).join("")}</div>
      ${tabs}</div></div>
    <section><div class="wrap grid2">
      <div><h2>Standings</h2><p class="sub">One point per team win. ${st.final ? "" : "Arrows show movement over the last complete week. "}${st.ms.some(m => m.tbLead) ? "A tie for first stays a tie until week 18, when the best NFL team's wins break it. " : ""}${s.year >= PLAYOFF_TB_FROM && st.ms.filter(m => m.rank === 1).length > 1 ? "A tie for first is settled by whose team goes furthest in the playoffs, then by points scored in the round they went out. " : ""}${st.done ? `Team colors show week ${st.done}: <span class="key cw">won</span> <span class="key cl">lost</span> <span class="key ct">tied</span> <span class="key cb">bye</span>. ` : ""}${st.ms.some(m => m.picks.some(p => p.po)) ? `<b>Bold</b>: ${st.final ? "made" : "clinched"} the playoffs. <em>Italic</em>: eliminated.` : ""}</p>${standingsTable(s, st)}</div>
      <div><h2>The race</h2><p class="sub">Cumulative wins by week.</p><svg class="chart" id="race"></svg></div>
    </div></section>
    <section><div class="wrap"><h2>Week by week</h2><p class="sub">Wins each week out of three teams. Blank means all three were on bye or haven't played. A week in progress stays uncolored until every game is final.</p><div class="scroll">${heatmap(s, st)}</div></div></section>
    <section><div class="wrap"><h2>Draft board</h2><p class="sub">${s.members.length * 3} picks in draft order, plus the teams nobody took.</p>${draftBoard(s, st)}</div></section>`;
}

// tiny markdown: headings, bold, italics, lists, quotes, links, paragraphs
function md(src) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(.+?)\*/g, "<i>$1</i>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  const out = []; let list = null;
  for (const raw of String(src).split(/\r?\n/)) {
    const l = raw.trimEnd();
    const li = l.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
    if (li) { if (!list) { list = []; } list.push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join("")}</ul>`); list = null; }
    const h = l.match(/^(#{1,3})\s+(.*)/);
    if (h) out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`);
    else if (l.startsWith(">")) out.push(`<blockquote>${inline(l.replace(/^>\s?/, ""))}</blockquote>`);
    else if (l.trim()) out.push(`<p>${inline(l)}</p>`);
  }
  if (list) out.push(`<ul>${list.join("")}</ul>`);
  return out.join("");
}
function glance(s, st) { // shown until the first recap of the season posts
  const i = st.done - 1;
  if (i < 0) return "<p>No complete weeks yet.</p>";
  const perfect = st.ms.filter(m => m.weekly[i] === 3).map(m => m.name);
  const zero = st.ms.filter(m => m.weekHas[i] && m.weekly[i] === 0).map(m => m.name);
  const up = st.ms.filter(m => m.move > 0).sort((a, b) => b.move - a.move);
  const climbers = up.filter(m => m.move === up[0]?.move);
  const leaders = st.ms.filter(m => m.rank === 1), nxt = st.ms.find(m => m.rank > 1);
  const top = leaders.length > 1 ? `${listNames(leaders.map(m => m.name))}, tied at ${leaders[0].w} wins.`
    : `${leaders[0].name} at ${leaders[0].w} wins${nxt ? `, ${leaders[0].w - nxt.w} ahead of ${nxt.name}` : ""}.`;
  const pts = [
    `**Top of the table:** ${top}`,
    perfect.length ? `**Perfect week:** ${listNames(perfect)} went 3-for-3.` : "**Perfect week:** no one went perfect.",
    zero.length ? `**Shut out:** ${listNames(zero)}.` : "**Shut out:** nobody this week.",
    up.length ? `**Biggest climb:** ${listNames(climbers.map(m => m.name))}, up ${plural(up[0].move, "spot")} to ${ord(up[0].rank)}.` : "**Biggest climb:** nobody moved up this week."];
  return md(`Week ${st.done} is in the books with ${plural(s.weeks - st.done, "week")} to go.\n\n` + pts.map(p => "- " + p).join("\n"));
}
function recapView(sel) {
  const s = current(), st = stats(s);
  const list = [...RECAPS].sort((a, b) => b.year - a.year || b.week - a.week);
  const r = sel ? list.find(x => `recap-${x.year}-${x.week}` === sel) : list[0];
  const body = r ? `<div class="kicker" style="color:var(--accent)">${esc(r.season)} · Week ${r.week} · posted ${esc(r.date || "")}</div><div class="recap">${md(r.body)}</div>`
    : `<div class="recap">${glance(s, st)}</div><p class="note">The full recap posts here each Tuesday after Monday night's game.</p>`;
  return `<div class="hero"><div class="wrap"><div class="kicker">Weekly recap</div><h1>${r ? esc(r.title || `Week ${r.week} recap`) : `Week ${st.done} in the books`}</h1></div></div>
    <section><div class="wrap grid2"><div>${body}</div>
      <div>${list.length ? `<h2>All recaps</h2><div class="arch">${list.map(x => `<a href="#recap-${x.year}-${x.week}" class="${x === r ? "on" : ""}">${esc(x.season.slice(0, 4))} wk ${x.week}</a>`).join("")}</div>` : ""}</div>
    </div></section>`;
}

// ---------- league history ----------
function historyView() {
  const done = POOL.seasons.filter(s => stats(s).final);
  const inHist = n => !NOT_IN_HISTORY.includes(n);
  const champs = done.map(s => { const st = stats(s); return { s, win: st.ms.filter(m => m.rank === 1), last: st.ms.filter(m => m.w === st.ms[st.ms.length - 1].w) }; });
  // career table
  const people = {};
  const careerSeasons = done.slice(CAREER_SKIP_SEASONS);
  for (const s of careerSeasons) for (const m of stats(s).ms) {
    if (!inHist(m.name)) continue;
    const p = people[m.name] ||= { name: m.name, seasons: 0, wins: 0, titles: 0, last: 0, podium: 0, finish: 0, best: 0 };
    p.seasons++; p.wins += m.w; p.finish += m.rank; p.best = Math.max(p.best, m.w);
    if (m.rank === 1 && !m.tbPending) p.titles++; if (m.rank <= 3) p.podium++;
    if (m.w === stats(s).ms[stats(s).ms.length - 1].w) p.last++;
  }
  const career = Object.values(people).sort((a, b) => b.titles - a.titles || b.wins / b.seasons - a.wins / a.seasons);
  // records, using every season including the current one for weekly feats
  const all = POOL.seasons.flatMap(s => stats(s).ms.filter(m => inHist(m.name)).map(m => ({ s, m })));
  const fin = all.filter(x => stats(x.s).final);
  const recs = [];
  const top = (arr, f, dir = -1) => [...arr].sort((a, b) => dir * (f(a) - f(b)))[0];
  if (fin.length) {
    const hi = top(fin, x => x.m.w); recs.push(["Best season ever", hi.m.w, `${hi.m.name}, ${hi.s.season}`]);
    const lo = top(fin, x => x.m.w, 1); recs.push(["Rock bottom", lo.m.w, `${lo.m.name}, ${lo.s.season}. The fewest wins in a full season.`]);
    const margins = done.map(s => { const ms = stats(s).ms; return { s, n: ms[0].w - ms[1].w, who: ms[0].name }; }).filter(x => x.n > 0 && inHist(x.who));
    const mg = top(margins, x => x.n); if (mg) recs.push(["Most dominant title", "+" + mg.n, `${mg.who} won ${mg.s.season} by ${plural(mg.n, "win")}.`]);
  }
  const picks = fin.flatMap(x => x.m.picks.map(p => ({ ...p, s: x.s })));
  const steal = top(picks.filter(p => p.round === 3), p => p.w);
  if (steal) recs.push(["Steal of all time", steal.w, `${steal.member} took the ${steal.team} at pick ${steal.pick} in ${steal.s.season}.`]);
  const bust = top(picks.filter(p => p.round === 1), p => p.w, 1);
  if (bust) recs.push(["Biggest bust", bust.w, `${bust.member} spent pick ${bust.pick} on the ${bust.team} in ${bust.s.season}.`]);
  const odds = picks.filter(p => p.exp != null);
  const beat = top(odds, p => p.w - p.exp);
  if (beat) recs.push(["Beat the odds", "+" + (beat.w - beat.exp).toFixed(1), `${beat.member}'s ${beat.team} in ${beat.s.season}: ${beat.w} wins against a preseason win total of ${beat.exp.toFixed(1)}.`, beat.s.oddsSource]);
  const flop = top(odds.filter(p => p.round === 1), p => p.w - p.exp, 1);
  if (flop && flop.w < flop.exp) recs.push(["Biggest letdown", (flop.w - flop.exp).toFixed(1), `${flop.member}'s first-round ${flop.team} in ${flop.s.season}: ${flop.w} wins against a preseason win total of ${flop.exp.toFixed(1)}.`, flop.s.oddsSource]);
  // longest drought: consecutive played weeks with zero wins
  let dr = null;
  for (const { s, m } of all) { let run = 0; m.weekly.forEach((w, i) => { if (!m.weekHas[i]) return; run = w === 0 ? run + 1 : 0; if (!dr || run > dr.n) dr = { n: run, m, s }; }); }
  if (dr && dr.n) recs.push(["Longest drought", plural(dr.n, "week"), `${dr.m.name} went ${dr.n} straight weeks without a win in ${dr.s.season}.`]);
  const perf = {}, eggs = {};
  for (const { s, m } of all) m.weekly.forEach((w, i) => { if (!m.weekHas[i]) return; if (w === 3) perf[m.name] = (perf[m.name] || 0) + 1; if (w === 0) eggs[m.name] = (eggs[m.name] || 0) + 1; });
  const pf = Object.entries(perf).sort((a, b) => b[1] - a[1])[0];
  if (pf) recs.push(["Most perfect weeks", pf[1], `${pf[0]} has gone 3-for-3 ${plural(pf[1], "time")}.`]);
  const eg = Object.entries(eggs).sort((a, b) => b[1] - a[1])[0];
  if (eg) recs.push(["Goose egg collector", eg[1], `${eg[0]} has the most weeks with zero wins.`]);
  // worst to first
  let wf = null;
  for (let i = 1; i < done.length; i++) for (const m of stats(done[i]).ms) {
    if (!inHist(m.name)) continue;
    const prev = stats(done[i - 1]).ms.find(x => x.name === m.name); if (!prev) continue;
    const jump = prev.rank - m.rank; if (!wf || jump > wf.n) wf = { n: jump, m, a: done[i - 1], b: done[i], from: prev.rank };
  }
  if (wf && wf.n > 0) recs.push(["Biggest glow-up", "+" + wf.n, `${wf.m.name} went from ${ord(wf.from)} in ${wf.a.season} to ${ord(wf.m.rank)} in ${wf.b.season}.`]);
  // loyalty
  const loyal = {};
  for (const p of POOL.seasons.flatMap(s => s.picks)) if (inHist(p.member)) { const k = p.member + "|" + p.team; loyal[k] = (loyal[k] || 0) + 1; }
  const ly = Object.entries(loyal).sort((a, b) => b[1] - a[1])[0];
  if (ly) { const [who, team] = ly[0].split("|"); recs.push(["Ride or die", plural(ly[1], "time"), `${who} has drafted the ${team} ${ly[1]} times.`]); }
  // cursed teams: average finish of whoever drafted them (min 4 drafts)
  const tf = {};
  for (const s of done) { const ms = stats(s).ms; for (const m of ms) if (inHist(m.name)) for (const p of m.picks) (tf[p.team] ||= []).push(m.rank); }
  const curse = Object.entries(tf).filter(([, a]) => a.length >= 4).map(([t, a]) => ({ t, avg: sum(a) / a.length, n: a.length }));
  const cu = top(curse, x => x.avg); const bl = top(curse, x => x.avg, 1);
  if (cu) recs.push(["The cursed team", cu.t, `Whoever drafts them finishes ${cu.avg.toFixed(1)} on average (${plural(cu.n, "draft")}).`]);
  if (bl) recs.push(["The lucky charm", bl.t, `Their drafters finish ${bl.avg.toFixed(1)} on average (${plural(bl.n, "draft")}).`]);

  const maxAvg = Math.max(...career.map(p => p.wins / p.seasons));
  const nTitles = sum(career.map(p => p.titles)), leader = career[0];
  return `<div class="hero"><div class="wrap"><div class="kicker">League history · ${esc(done[0]?.season)} to ${esc(done[done.length - 1]?.season)}</div>
      <h1>${esc(leader.name)} leads the trophy count with ${plural(leader.titles, "title")}</h1>
      <p>${plural(done.length, "complete season")} on record; the trophy count covers ${esc(careerSeasons[0]?.season)} on. Ties for first go to whoever's best NFL team won more games, and from 2025-26 on to whoever's team goes furthest in the playoffs.</p>
      <div class="champs" style="margin-top:20px">${[...champs].reverse().map(c => `<div class="ch" style="background:#00000033"><div class="y" style="color:#cfe2d3">${esc(c.s.season)}</div><div class="nm" style="color:#fff">${esc(listNames(c.win.map(m => m.name)))}</div><div class="lp" style="color:#cfe2d3">${c.win[0].w} wins${c.win.length === 1 && c.win[0].tb ? " (tiebreak)" : c.win.some(m => m.tbPending) ? " (playoffs decide)" : ""} · last: ${esc(listNames(c.last.map(m => m.name)))} (${c.last[0].w})</div></div>`).join("")}</div>
    </div></div>
    <section><div class="wrap grid2">
      <div><h2>All-time standings</h2><p class="sub">Seasons from ${esc(careerSeasons[0]?.season)} on, ranked by titles then wins per season.</p>
        <div class="scroll"><table><thead><tr><th>Name</th><th class="n">Yrs</th><th class="n">Titles</th><th class="n">Top 3</th><th class="n">Last</th><th class="n">Wins</th><th class="n">Avg</th><th class="n">Avg finish</th><th class="n">Best</th></tr></thead><tbody>
        ${career.map(p => `<tr><td><b>${esc(p.name)}</b></td><td class="n">${p.seasons}</td><td class="n big">${p.titles}</td><td class="n">${p.podium}</td><td class="n">${p.last}</td><td class="n">${p.wins}</td><td class="n">${(p.wins / p.seasons).toFixed(1)}</td><td class="n">${(p.finish / p.seasons).toFixed(1)}</td><td class="n">${p.best}</td></tr>`).join("")}
        </tbody></table></div></div>
      <div><h2>Wins per season</h2><p class="sub">Average from ${esc(careerSeasons[0]?.season)} on.</p><div class="bars">
        ${[...career].sort((a, b) => b.wins / b.seasons - a.wins / a.seasons).map((p, i) => `<div class="row ${i === 0 ? "me" : ""}"><span>${esc(p.name)}</span><div class="tr"><div class="fl" style="width:${(100 * p.wins / p.seasons / maxAvg).toFixed(1)}%"></div></div><b>${(p.wins / p.seasons).toFixed(1)}</b></div>`).join("")}
      </div></div>
    </div></section>
    <section><div class="wrap"><h2>Records and milestones</h2><p class="sub">Recomputed every day. Weekly records include the current season.</p>
      <div class="recs">${recs.map(r => `<div class="rec"><div class="t">${esc(r[0])}</div><div class="v">${esc(r[1])}</div><p>${esc(r[2])}${r[3] ? ` <a class="src" href="${esc(r[3])}">Source: Pro Football Reference preseason odds</a>` : ""}</p></div>`).join("")}</div>
      <p class="note" style="margin-top:16px">${esc(listNames(NOT_IN_HISTORY))} appear on their season pages and in the champions list, but aren't counted in records and milestones.</p></div></section>`;
}

// ---------- router ----------
function route() {
  const h = location.hash.slice(1) || "this-season";
  let html;
  if (h === "recap" || h.startsWith("recap-")) html = recapView(h === "recap" ? null : h);
  else if (h === "history") html = historyView();
  else if (h === "seasons" || h.startsWith("season-")) {
    const s = (h.startsWith("season-") && bySeason(h.slice(7))) || POOL.seasons[POOL.seasons.length - 2];
    html = seasonView(s, s === current());
  } else html = seasonView(current(), true);
  $("#view").innerHTML = html;
  const tab = h.startsWith("recap") ? "recap" : h.startsWith("season") ? "seasons" : h === "history" ? "history" : "this-season";
  document.querySelectorAll("nav a").forEach(a => a.classList.toggle("on", a.getAttribute("href") === "#" + tab));
  const s = h.startsWith("season-") ? bySeason(h.slice(7)) : h === "seasons" ? POOL.seasons[POOL.seasons.length - 2] : current();
  if (!h.startsWith("recap") && h !== "history" && s) raceChart("race", s, stats(s));
  window.scrollTo(0, 0);
}

Promise.all([
  fetch("data/pool.json", { cache: "no-store" }).then(r => r.json()),
  fetch("data/recaps.json", { cache: "no-store" }).then(r => r.ok ? r.json() : []).catch(() => [])
]).then(([p, r]) => {
  POOL = p; RECAPS = r;
  if (p.updated) $("#foot").textContent = `Scores update daily from ESPN (last update ${new Date(p.updated).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}). Recaps post on Tuesdays.`;
  addEventListener("hashchange", route);
  route();
}).catch(e => { $("#view").innerHTML = `<div class="wrap loading">Couldn't load the pool data (${esc(e.message)}).</div>`; });
}
