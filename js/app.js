import {
  state,
  save,
  resetAll,
  exportJSON,
  importJSON,
  replaceStateFromCloud,
  uid,
} from "./store.js";
import { FOOD_DB, MEAL_TYPES, VOLUME_COMPARES } from "./data.js";
import { dkey, parseKey, todayKey, addDays, fmtDateJP, estimate1RM, round1, esc, el } from "./util.js";
import { lineChart, barChart } from "./charts.js";
import { getExerciseVideo, saveExerciseVideo, deleteExerciseVideo, clearExerciseVideos } from "./video-store.js";
import { buildDaySummary, formatShareText, drawShareCard, canvasToFile, shareUrls } from "./share.js";
import { formatAIContext } from "./ai-context.js";
import { STRETCH_AREAS, stretchArea, guideDose } from "./stretch-guide.js";
import {
  CORE_GUIDE,
  CORE_MENU,
  CORE_PATTERNS,
  CORE_TARGETS,
  coreClock,
  coreMenuForTarget,
  coreSessionSteps,
  coreSessionTotalSec,
  coreTargetLabel,
  coreTargetsLabel,
} from "./core-menu.js";
import {
  GroupError,
  GROUP_POST_WINDOW_DAYS,
  INVITE_CODE_RE,
  callGroupRpc,
  checkinLines,
  checkinPayload,
  decodeTransferCode,
  detectRemovalSupport,
  encodeTransferCode,
  hasCheckinContent,
  inviteText,
  inviteUrl,
  loadMemberships,
  membershipFromResponse,
  newMemberSecret,
  normalizeInviteCode,
  parseJoinHash,
  reactionCounts,
  removeMembership,
  saveMemberships,
  upsertMembership,
} from "./group.js";
import {
  connectCloud,
  disconnectCloud,
  getCloudStatus,
  initCloudSync,
  sendTestAdvice,
  syncCloudNow,
} from "./cloud-sync.js";

/* ================= グローバルUI状態 ================= */
const STRETCH_AREA_KEY = "kintore-stretch-area-v1"; // ストレッチ画面で最後に開いた部位

const ui = {
  view: "home",
  selectedDate: todayKey(),   // ホームで選択中の日付（起動時は今日を自動入力）
  homeDateFollowsToday: true, // 今日を選択中なら日付が変わったときに追従する
  historyMonth: new Date(),
  historyPart: "ALL",
  historyMode: "calendar",
  historySelected: null,
  mealDate: todayKey(),
  runDate: todayKey(),
  kickboxingDate: todayKey(),
  runTipOffset: 0,
  runDrafts: {},              // 日付ごとの未保存入力（ガイド往復・再描画で保持）
  coreFilter: "ALL",          // 腹筋メニューの部位フィルター
  workoutDate: todayKey(),    // ワークアウト詳細の対象日
  pickerDate: todayKey(),
  pickerFrom: "home",         // picker の戻り先
  pickerPart: null,           // picker で絞り込む部位（null はすべて）
  pickerMode: "log",          // 部位の種目画面の表示（log: 記録する / video: フォーム動画）
  pickerEdit: false,
  coreFrom: "picker",         // 腹筋メニューの戻り先
  groupMemberId: null,        // 表示中のグループ（この端末の参加情報のID）
  groupWeek: null,            // グループ画面で表示中の週（月曜のキー）
  stretchArea: loadStretchArea(), // ストレッチ画面で開いている部位（胸椎・肩）
};

const $ = sel => document.querySelector(sel);
const MONTH_EN = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

const RUNNING_TIPS = [
  { kind: "フォーム", text: "目線は足元ではなく10〜20m先へ。頭が起きると上体も安定しやすい。" },
  { kind: "豆知識", text: "平均ペースは信号や坂で変わる。単発の数字より、同じコースでの推移を見る。" },
  { kind: "フォーム", text: "肩と手の力を抜き、腕は前へ振るより肘を後ろへ引く意識で。" },
  { kind: "豆知識", text: "楽な日は会話できる強度が一つの目安。毎回速く走る必要はない。" },
  { kind: "フォーム", text: "腰から折れず、足首から体全体をわずかに前へ傾ける。" },
  { kind: "豆知識", text: "最初の5〜10分を抑えると、後半までフォームを保ちやすい。" },
  { kind: "フォーム", text: "足を前へ伸ばしすぎず、体の真下に近い位置で着地する。" },
  { kind: "豆知識", text: "暑さや向かい風では同じペースでも負荷が上がる。数字より体感を優先する。" },
  { kind: "フォーム", text: "接地音が大きいときは、歩幅を少し狭めて静かな着地を試す。" },
  { kind: "豆知識", text: "距離を増やす日は速さを控え、速さを上げる日は距離を控えると負荷を管理しやすい。" },
  { kind: "フォーム", text: "疲れてきたら胸を軽く起こし、肘を後ろへ引いて姿勢を戻す。" },
  { kind: "豆知識", text: "睡眠不足の日は、目標ペースより短時間の軽い走りへ切り替える選択もある。" },
  { kind: "フォーム", text: "歩幅を無理に広げず、自然に足が回るリズムを優先する。" },
  { kind: "豆知識", text: "痛みで走り方が変わるなら、その日は記録より中止を優先する。" },
  { kind: "フォーム", text: "顎を上げすぎず、首から背中までを長く保つ。" },
  { kind: "豆知識", text: "坂道では平地のペースを守らず、呼吸のきつさを一定に保つ。" },
];

/* ================= 共通ヘルパー ================= */
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._tm);
  toast._tm = setTimeout(() => { t.hidden = true; }, 1800);
}

function openModal(html) {
  const bd = $("#modal-backdrop");
  const box = $("#modal-box");
  box.innerHTML = html;
  bd.hidden = false;
  return box;
}
let activeVideoUrl = null;
function closeModal() {
  if (activeVideoUrl) {
    URL.revokeObjectURL(activeVideoUrl);
    activeVideoUrl = null;
  }
  $("#modal-backdrop").hidden = true;
}
$("#modal-backdrop").addEventListener("click", e => {
  if (e.target === e.currentTarget) closeModal();
});

function exName(id) {
  const ex = state.exercises.find(e => e.id === id);
  return ex ? ex.name : null;
}

/* ================= 計算 ================= */
function dayVolume(key, part = "ALL") {
  const entries = state.workouts[key] || [];
  let v = 0;
  for (const en of entries) {
    if (part !== "ALL" && entryPart(en) !== part) continue;
    for (const s of en.sets) v += (Number(s.w) || 0) * (Number(s.r) || 0);
  }
  return v;
}

function entryPart(en) {
  const ex = state.exercises.find(e => e.id === en.exerciseId);
  return ex ? ex.part : en.part || "";
}

function entryName(en) {
  return exName(en.exerciseId) || en.name || "（削除された種目）";
}

function rangeVolume(fromKey, toKey, part = "ALL") {
  let v = 0;
  for (const key of Object.keys(state.workouts)) {
    if (key >= fromKey && key <= toKey) v += dayVolume(key, part);
  }
  return v;
}

function totalVolume(part = "ALL") {
  return Object.keys(state.workouts).reduce((a, k) => a + dayVolume(k, part), 0);
}

function workoutDays() {
  const days = new Set(Object.keys(state.workouts).filter(k => dayVolume(k) > 0 || (state.workouts[k] || []).some(e => e.sets.length)));
  Object.keys(state.runs || {}).forEach(k => {
    if ((state.runs[k] || []).length) days.add(k);
  });
  Object.keys(state.kickboxing).forEach(k => days.add(k));
  return [...days];
}

function runsForDay(key) {
  return state.runs?.[key] || [];
}

function runDistance(key) {
  return runsForDay(key).reduce((sum, run) => sum + (Number(run.distance) || 0), 0);
}

function formatDuration(totalSeconds) {
  const sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function formatPace(paceSeconds) {
  const sec = Math.max(0, Math.round(Number(paceSeconds) || 0));
  if (!sec) return "—";
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function formatDistance(distance) {
  return Number(distance || 0).toLocaleString("ja-JP", { maximumFractionDigits: 2 });
}

function lastExerciseEntryBefore(exerciseId, key) {
  for (const date of Object.keys(state.workouts).filter(k => k < key).sort().reverse()) {
    const entry = (state.workouts[date] || []).find(en => en.exerciseId === exerciseId && en.sets?.length);
    if (entry) return { date, entry };
  }
  return null;
}

// 週の開始（月曜）キー
function weekStart(key) {
  const d = parseKey(key);
  const dow = (d.getDay() + 6) % 7; // 月=0
  d.setDate(d.getDate() - dow);
  return dkey(d);
}

function bestRM(en) {
  let best = 0;
  for (const s of en.sets) best = Math.max(best, estimate1RM(Number(s.w) || 0, Number(s.r) || 0));
  return best;
}

function mealDayTotals(key) {
  const day = state.meals[key] || {};
  const tot = { kcal: 0, p: 0, f: 0, c: 0 };
  for (const mt of MEAL_TYPES) {
    for (const item of day[mt.key] || []) {
      tot.kcal += item.kcal; tot.p += item.p; tot.f += item.f; tot.c += item.c;
    }
  }
  return tot;
}

/* ================= ナビゲーション ================= */
function showView(name) {
  // 非表示にした動画が裏で再生され続けないよう、ストレッチ画面を離れたら破棄する
  if (ui.view === "stretch" && name !== "stretch") releaseStretchVideos();
  if (ui.view === "picker" && name !== "picker") releasePickerVideos();
  // 腹筋ガイドのタイマーは画面を離れたら止める（裏でカウントし続けない）
  if (ui.view === "core" && name !== "core") stopCoreSession({ silent: true });
  if (name !== "group") groupRenderToken += 1;
  ui.view = name;
  document.querySelectorAll(".view").forEach(v => { v.hidden = v.id !== `view-${name}`; });
  const activeNav = name === "running-guide" ? "running" : name === "core" || name === "parts" ? "home" : name;
  document.querySelectorAll(".nav-item").forEach(b => {
    b.classList.toggle("active", b.dataset.view === activeNav);
  });
  window.scrollTo(0, 0);
  const renderers = { home: renderHome, history: renderHistory, running: renderRunning, kickboxing: renderKickboxing, meals: renderMeals, body: renderBody, settings: renderSettings, picker: renderPicker, workout: renderWorkout, stretch: renderStretch, groups: renderGroups, group: renderGroup, core: renderCore, parts: renderParts };
  renderers[name]?.();
}

document.querySelectorAll(".nav-item").forEach(btn => {
  btn.addEventListener("click", () => showView(btn.dataset.view));
});

function showViewAndFocus(name, selector) {
  showView(name);
  requestAnimationFrame(() => $(selector)?.focus({ preventScroll: true }));
}

/* ================= カレンダー共通描画 ================= */
function renderCalendar(container, monthDate, { light = false, markers = new Set(), selectedKey = null, onSelect, onMonthChange, title } = {}) {
  container.innerHTML = "";
  const y = monthDate.getFullYear(), m = monthDate.getMonth();
  const head = el(`<div class="cal-head">
    <button class="cal-nav" aria-label="前の月">‹</button>
    <span class="month-title">${title || `${y}年${String(m + 1).padStart(2, "0")}月`}</span>
    <button class="cal-nav" aria-label="次の月">›</button>
  </div>`);
  head.children[0].addEventListener("click", () => onMonthChange?.(-1));
  head.children[2].addEventListener("click", () => onMonthChange?.(1));
  container.appendChild(head);

  const table = document.createElement("table");
  table.className = "cal-grid";
  const days = light ? ["日", "月", "火", "水", "木", "金", "土"] : ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  table.innerHTML = `<thead><tr>${days.map(d => `<th>${d}</th>`).join("")}</tr></thead>`;
  const tbody = document.createElement("tbody");

  const first = new Date(y, m, 1);
  const start = new Date(y, m, 1 - first.getDay()); // 日曜始まり
  const today = todayKey();
  for (let w = 0; w < 6; w++) {
    const tr = document.createElement("tr");
    for (let i = 0; i < 7; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + w * 7 + i);
      const key = dkey(d);
      const inMonth = d.getMonth() === m;
      const td = document.createElement("td");
      const btn = document.createElement("button");
      btn.className = "cal-day " + (inMonth ? "in-month" : "out-month");
      if (markers.has(key)) btn.classList.add("has-workout");
      if (key === today) btn.classList.add("today");
      if (key === selectedKey) btn.classList.add("selected");
      btn.textContent = d.getDate();
      if (inMonth && onSelect) btn.addEventListener("click", () => onSelect(key));
      td.appendChild(btn);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  container.appendChild(table);
}

/* ================= ホーム ================= */
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function selectHomeDate(key) {
  ui.selectedDate = key;
  ui.homeDateFollowsToday = key === todayKey();
}

function previousWorkoutDate(key) {
  return Object.keys(state.workouts)
    .filter(k => k < key && (state.workouts[k] || []).length)
    .sort().reverse()[0];
}

function renderHomeEntry() {
  const key = ui.selectedDate;
  const isToday = key === todayKey();
  $("#home-date").value = key;
  $("#home-date-weekday").textContent = `(${"日月火水木金土"[parseKey(key).getDay()]})`;
  $("#home-date-auto").hidden = !isToday;
  $("#btn-home-today").hidden = isToday;

  const distance = runDistance(key);
  const runDone = runsForDay(key).length > 0;
  $("#entry-run-status").textContent = runDone ? `${formatDistance(distance)} km 記録済み` : "距離・タイムを記録";
  $("#btn-entry-run").classList.toggle("done", runDone);
  const kickboxingCount = state.kickboxing[key]?.length || 0;
  $("#entry-kickboxing-status").textContent = kickboxingCount ? `${kickboxingCount}件 記録済み` : "動画・フィードバックを記録";
  $("#btn-entry-kickboxing").classList.toggle("done", kickboxingCount > 0);

  const stretchCount = stretchList().length;
  const guideCount = STRETCH_AREAS.reduce((sum, area) => sum + area.guides.length, 0);
  const guideLabel = `${STRETCH_AREAS.map(area => area.label).join("・")}のストレッチ${guideCount}種`;
  $("#entry-stretch-status").textContent = stretchCount
    ? `${guideLabel}・登録${stretchCount}件`
    : `${guideLabel}のアニメーション`;

  const exerciseCount = (state.workouts[key] || []).length;
  $("#entry-weight-status").textContent = exerciseCount ? `${exerciseCount}種目 記録済み` : "部位を選んで種目・重量を記録";
  $("#btn-entry-weight").classList.toggle("done", exerciseCount > 0);

  const groupCount = loadMemberships().length;
  $("#entry-group-status").textContent = groupCount ? `${groupCount}つのグループに参加中` : "友だちと毎日の記録を見せ合う";
}

function renderHome() {
  renderHomeEntry();
  // この日の記録をシェアできるか
  $("#btn-share-day").hidden = !buildDaySummary(state, ui.selectedDate).hasContent;
}

function macroBars(tot, tg) {
  const rows = [
    ["kcal", "カロリー", tot.kcal, tg.kcal, "kcal"],
    ["p", "タンパク質", tot.p, tg.p, "g"],
    ["f", "脂質", tot.f, tg.f, "g"],
    ["c", "炭水化物", tot.c, tg.c, "g"],
  ];
  return rows.map(([cls, label, v, t, unit]) => `
    <div class="macro-row"><span>${label}</span>
      <span class="val ${v > t ? "over" : ""}">${Math.round(v * 10) / 10} / ${t} ${unit}</span></div>
    <div class="macro-track"><div class="macro-fill ${cls}" style="width:${Math.min(100, t ? (v / t) * 100 : 0)}%"></div></div>`).join("");
}

/* ---------- 入口：日付 ---------- */
$("#home-date").addEventListener("change", e => {
  const key = e.target.value;
  if (!DATE_KEY_RE.test(key)) { e.target.value = ui.selectedDate; return; }
  selectHomeDate(key);
  renderHome();
});
$("#home-date-prev").addEventListener("click", () => { selectHomeDate(addDays(ui.selectedDate, -1)); renderHome(); });
$("#home-date-next").addEventListener("click", () => { selectHomeDate(addDays(ui.selectedDate, 1)); renderHome(); });
$("#btn-home-today").addEventListener("click", () => { selectHomeDate(todayKey()); renderHome(); });

// 開いたままのアプリを翌日に再表示したときも、今日の日付を自動入力し直す
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (!ui.homeDateFollowsToday || ui.selectedDate === todayKey()) return;
  selectHomeDate(todayKey());
  if (ui.view === "home") renderHome();
});

/* ---------- 入口：ランニング / ストレッチ / ウェイト ---------- */
$("#btn-entry-run").addEventListener("click", () => {
  ui.runDate = ui.selectedDate;
  showView("running");
});
$("#btn-entry-stretch").addEventListener("click", () => showView("stretch"));
$("#btn-entry-kickboxing").addEventListener("click", () => {
  ui.kickboxingDate = ui.selectedDate;
  showView("kickboxing");
});
$("#btn-entry-weight").addEventListener("click", () => {
  ui.pickerDate = ui.selectedDate;
  ui.pickerFrom = "home";
  ui.pickerPart = null;
  showView("parts");
});

$("#btn-copy-workout").addEventListener("click", () => {
  const key = ui.pickerDate;
  const sourceKey = previousWorkoutDate(key);
  if (!sourceKey) { toast("コピーできる過去の記録がありません"); return; }

  const target = state.workouts[key] || [];
  const existingIds = new Set(target.map(en => en.exerciseId));
  const additions = state.workouts[sourceKey]
    .filter(en => !existingIds.has(en.exerciseId))
    .map(en => ({
      exerciseId: en.exerciseId,
      name: en.name,
      part: en.part,
      sets: (en.sets || []).map(s => ({ w: s.w, r: s.r })),
    }));
  if (!additions.length) { toast("前回の種目はすべて追加済みです"); return; }
  state.workouts[key] = [...target, ...additions];
  save();
  ui.workoutDate = key;
  toast(`${sourceKey.replaceAll("-", "/")} のメニューをコピーしました`);
  showView("workout");
});
$("#btn-settings").addEventListener("click", () => showView("settings"));

/* ---------- RM計算機 ---------- */
$("#btn-rm-calc").addEventListener("click", () => {
  const box = openModal(`
    <h3>🏋 RM 計算機</h3>
    <div class="form-row">
      <label>重量 (kg)<input type="number" id="rm-w" class="input" inputmode="decimal" value="60"></label>
      <label>回数 (reps)<input type="number" id="rm-r" class="input" inputmode="numeric" value="10"></label>
    </div>
    <div class="rm-result" id="rm-out">—</div>
    <table class="rm-table"><thead><tr><th>回数</th><th>推定重量</th></tr></thead><tbody id="rm-tbody"></tbody></table>
    <div class="modal-actions"><button class="btn-ghost" id="rm-close">閉じる</button></div>`);
  const update = () => {
    const w = Number(box.querySelector("#rm-w").value);
    const r = Number(box.querySelector("#rm-r").value);
    const rm = estimate1RM(w, r);
    box.querySelector("#rm-out").textContent = rm ? `推定1RM : ${round1(rm).toFixed(1)} kg` : "—";
    box.querySelector("#rm-tbody").innerHTML = rm ? [1, 2, 3, 5, 8, 10, 12, 15].map(n =>
      `<tr><td>${n} 回</td><td>${round1(rm / (1 + 0.025 * n) * (n === 1 ? 1.025 : 1)).toFixed(1)} kg</td></tr>`
    ).join("") : "";
  };
  box.querySelector("#rm-w").addEventListener("input", update);
  box.querySelector("#rm-r").addEventListener("input", update);
  box.querySelector("#rm-close").addEventListener("click", closeModal);
  update();
});

/* ================= 種目選択 ================= */
function lastDoneLabel(part) {
  const keys = Object.keys(state.workouts).sort().reverse();
  for (const k of keys) {
    if ((state.workouts[k] || []).some(en => entryPart(en) === part && en.sets.length)) {
      const diff = Math.floor((parseKey(todayKey()) - parseKey(k)) / 86400000);
      if (diff <= 0) return "たった今";
      if (diff === 1) return "昨日";
      return `${diff}日前`;
    }
  }
  return "";
}

function renderPicker() {
  releasePickerVideos();
  const focusedPart = ui.pickerPart;
  const videoMode = Boolean(focusedPart) && ui.pickerMode === "video";
  $("#picker-date-label").textContent = focusedPart ? `${focusedPart}の種目` : ui.pickerDate.replaceAll("-", "/");
  $("#picker-context").hidden = !focusedPart;
  if (focusedPart) $("#picker-context-date").textContent = `${ui.pickerDate.replaceAll("-", "/")} の記録`;
  renderPickerMode(focusedPart, videoMode);
  $("#picker-toolbar").hidden = videoMode;
  $("#btn-picker-edit").hidden = videoMode;
  $("#btn-picker-edit").textContent = ui.pickerEdit ? "完了" : "Edit";
  $("#btn-copy-workout").disabled = !previousWorkoutDate(ui.pickerDate);
  const wrap = $("#picker-groups");
  wrap.innerHTML = "";
  if (videoMode) {
    renderPickerVideos(focusedPart, wrap);
    return;
  }
  const dayEntries = state.workouts[ui.pickerDate] || [];
  if (focusedPart === CORE_PART) wrap.appendChild(coreMenuEntry());

  for (const part of (focusedPart ? [focusedPart] : state.parts)) {
    const exs = state.exercises.filter(e => e.part === part);
    const last = lastDoneLabel(part);
    const group = el(`<div class="picker-group">
      <div class="picker-group-head"><span>${esc(part)}${last ? ` <small>– ${last}</small>` : ""}</span>
        ${ui.pickerEdit ? `<button class="picker-item-del" data-del-part="${esc(part)}" title="部位を削除">✕</button>` : ""}
      </div>
    </div>`);
    for (const ex of exs) {
      const added = dayEntries.some(en => en.exerciseId === ex.id);
      const previous = lastExerciseEntryBefore(ex.id, ui.pickerDate);
      const hasVideo = Boolean(state.exerciseVideos?.[ex.id]);
      const row = el(`<button class="picker-item">
        <span class="picker-item-main"><span>${esc(ex.name)} ${hasVideo ? '<span class="video-badge">🎥</span>' : ""} ${added ? '<span class="badge">✔ 追加済</span>' : ""}</span>
          ${previous ? `<small>前回 ${previous.entry.sets.map(s => `${Number(s.w) || 0}kg×${Number(s.r) || 0}`).join(" / ")}</small>` : ""}
        </span>
        ${ui.pickerEdit ? '<span class="picker-item-del">🗑</span>' : ""}
      </button>`);
      row.addEventListener("click", () => {
        if (ui.pickerEdit) {
          if (confirm(`「${ex.name}」を種目リストから削除しますか？\n（過去の記録は残ります）`)) {
            state.exercises = state.exercises.filter(e => e.id !== ex.id);
            save(); renderPicker();
          }
          return;
        }
        addExerciseToDay(ex);
      });
      group.appendChild(row);
    }
    const foot = el(`<div class="picker-foot"><button class="add">＋ 種目を追加</button></div>`);
    foot.querySelector(".add").addEventListener("click", () => promptAddExercise(part));
    group.appendChild(foot);

    const delPartBtn = group.querySelector("[data-del-part]");
    if (delPartBtn) delPartBtn.addEventListener("click", e => {
      e.stopPropagation();
      if (exs.length) { toast("種目が残っている部位は削除できません"); return; }
      if (confirm(`部位「${part}」を削除しますか？`)) {
        state.parts = state.parts.filter(p => p !== part);
        save(); renderPicker();
      }
    });
    wrap.appendChild(group);
  }
}

/* ---------- 部位の種目：フォーム動画（ストレッチと同じカード形式） ---------- */
let pickerVideoUrls = [];
let pickerVideoToken = 0;
let pickerVideoTarget = null;

function releasePickerVideos() {
  pickerVideoToken += 1;
  pickerVideoUrls.forEach(url => URL.revokeObjectURL(url));
  pickerVideoUrls = [];
}

function renderPickerMode(part, videoMode) {
  const bar = $("#picker-mode");
  bar.hidden = !part;
  if (!part) return;
  const exs = state.exercises.filter(e => e.part === part);
  const withVideo = exs.filter(e => state.exerciseVideos?.[e.id]).length;
  $("#picker-video-count").textContent = exs.length ? `${withVideo}/${exs.length}` : "";
  bar.querySelectorAll(".picker-mode-tab").forEach(tab => {
    const selected = (tab.dataset.mode === "video") === videoMode;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
}

function renderPickerVideos(part, wrap) {
  const token = pickerVideoToken;
  const exs = state.exercises.filter(e => e.part === part);
  wrap.appendChild(el(`<p class="weight-video-lead">種目ごとにフォーム動画を登録して、トレーニングの前やセットの合間に見返せます。動画はこの端末内だけに保存されます（最大250MB/本）。</p>`));
  if (!exs.length) {
    wrap.appendChild(el(`<div class="empty-note weight-video-empty">この部位にはまだ種目がありません。下の「＋ 種目を追加」から追加しましょう。</div>`));
  }
  exs.forEach((ex, idx) => {
    const card = el(`<article class="stretch-card weight-video-card" data-exercise-id="${esc(ex.id)}">
      <div class="stretch-card-head">
        <span class="stretch-card-no">${idx + 1}</span>
        <h2>${esc(ex.name)}</h2>
      </div>
      <div class="stretch-card-media">${stretchVideoEmpty("読み込み中…")}</div>
      <div class="stretch-card-actions">
        <button type="button" data-act="video">🎥 動画を登録</button>
        <button type="button" data-act="log">この種目を記録</button>
        <button type="button" data-act="remove" class="del" hidden>動画を削除</button>
      </div>
    </article>`);
    card.querySelector('[data-act="video"]').addEventListener("click", () => {
      pickerVideoTarget = ex.id;
      $("#picker-video-file").click();
    });
    card.querySelector('[data-act="log"]').addEventListener("click", () => addExerciseToDay(ex));
    card.querySelector('[data-act="remove"]').addEventListener("click", () => removeExerciseVideo(ex));
    wrap.appendChild(card);
    loadExerciseVideoInto(ex, card, () => token === pickerVideoToken && ui.view === "picker", pickerVideoUrls)
      .then(found => { if (found) card.querySelector('[data-act="remove"]').hidden = false; });
  });
  const foot = el(`<div class="weight-video-foot"><button type="button" class="btn-outline full">＋ 種目を追加</button></div>`);
  foot.querySelector("button").addEventListener("click", () => promptAddExercise(part));
  wrap.appendChild(foot);
}

async function removeExerciseVideo(ex) {
  if (!confirm(`「${ex.name}」のフォーム動画を削除しますか？`)) return;
  try { await deleteExerciseVideo(ex.id); } catch (err) { console.error(err); }
  delete state.exerciseVideos[ex.id];
  save({ source: "device-only", touch: false });
  if (ui.view === "picker") renderPicker();
  toast("フォーム動画を削除しました");
}

document.querySelectorAll("#picker-mode .picker-mode-tab").forEach(tab => {
  tab.addEventListener("click", () => { ui.pickerMode = tab.dataset.mode; renderPicker(); });
  tab.addEventListener("keydown", e => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    ui.pickerMode = ui.pickerMode === "video" ? "log" : "video";
    renderPicker();
    $(`#picker-mode-${ui.pickerMode}`).focus();
  });
});

$("#picker-video-file").addEventListener("change", async e => {
  const file = e.target.files?.[0];
  const id = pickerVideoTarget;
  e.target.value = "";
  pickerVideoTarget = null;
  if (!file || !id) return;
  const error = videoFileError(file);
  if (error) { toast(error); return; }
  const card = [...document.querySelectorAll("#picker-groups .weight-video-card")].find(c => c.dataset.exerciseId === id);
  const media = card?.querySelector(".stretch-card-media");
  if (media) media.innerHTML = stretchVideoEmpty("保存中…");
  try {
    await storeExerciseVideo(id, file);
    toast("フォーム動画を保存しました");
  } catch (err) {
    console.error(err);
    toast("動画を保存できませんでした。端末の空き容量を確認してください");
  }
  if (ui.view === "picker") renderPicker();
});

/* ================= ウェイト：部位選択 ================= */
const CORE_PART = "腹筋";
const PART_HUES = [8, 212, 145, 268, 34, 322, 190, 96];

function partMark(part, index) {
  return { label: part.slice(0, 1), hue: PART_HUES[index % PART_HUES.length] };
}

function openPickerForPart(part) {
  ui.pickerPart = part;
  ui.pickerMode = "log";
  ui.pickerFrom = "parts";
  showView("picker");
}

// 腹筋の種目一覧に差し込む「15分メニュー」の入口
function coreMenuEntry() {
  const entry = el(`<button type="button" class="core-entry" id="btn-core-entry">
    <span class="core-entry-mark" aria-hidden="true">🔥</span>
    <span class="core-entry-copy">
      <strong>腹筋トレーニング</strong>
      <small>全15種目・約15分の高強度メニュー</small>
    </span>
    <span class="core-entry-arrow" aria-hidden="true">›</span>
  </button>`);
  entry.addEventListener("click", () => { ui.coreFrom = "picker"; showViewAndFocus("core", "#core-title"); });
  return entry;
}

function renderParts() {
  const key = ui.pickerDate;
  const entries = state.workouts[key] || [];
  $("#parts-date").textContent = `${fmtDateJP(key)} の記録`;

  // その日の記録サマリ
  const dayWrap = $("#parts-day");
  if (entries.length) {
    const sets = entries.reduce((sum, en) => sum + (en.sets || []).length, 0);
    const volume = entries.reduce(
      (sum, en) => sum + (en.sets || []).reduce((v, s) => v + (Number(s.w) || 0) * (Number(s.r) || 0), 0), 0);
    dayWrap.innerHTML = `<button type="button" class="parts-day-card" id="btn-parts-day">
      <span class="parts-day-label">この日のトレーニング</span>
      <strong>${entries.length}種目 ・ ${sets}セット</strong>
      <small>${Math.round(volume).toLocaleString("ja-JP")} kg の負荷量</small>
      <span class="parts-day-arrow" aria-hidden="true">›</span>
    </button>`;
    $("#btn-parts-day").addEventListener("click", () => { ui.workoutDate = key; showView("workout"); });
  } else {
    dayWrap.innerHTML = "";
  }

  // 部位の分岐
  const list = $("#parts-list");
  list.innerHTML = "";
  state.parts.forEach((part, index) => {
    const exs = state.exercises.filter(e => e.part === part);
    const added = entries.filter(en => entryPart(en) === part).length;
    const last = lastDoneLabel(part);
    const mark = partMark(part, index);
    const meta = [`${exs.length}種目`, added ? `${added}種目を記録済み` : last ? `前回 ${last}` : "まだ記録なし"].join(" ・ ");
    const card = el(`<button type="button" class="part-card">
      <span class="part-mark" style="background:hsl(${mark.hue} 60% 52%)">${esc(mark.label)}</span>
      <span class="part-copy">
        <strong>${esc(part)}${part === CORE_PART ? '<span class="part-badge">15分メニュー</span>' : ""}</strong>
        <small>${esc(meta)}</small>
      </span>
      <span class="part-arrow" aria-hidden="true">›</span>
    </button>`);
    card.addEventListener("click", () => openPickerForPart(part));
    list.appendChild(card);
  });
}

$("#btn-parts-back").addEventListener("click", () => showView("home"));
$("#btn-parts-add").addEventListener("click", () => promptAddPart(renderParts));

function addExerciseToDay(ex) {
  const key = ui.pickerDate;
  if (!state.workouts[key]) state.workouts[key] = [];
  if (!state.workouts[key].some(en => en.exerciseId === ex.id)) {
    state.workouts[key].push({ exerciseId: ex.id, name: ex.name, part: ex.part, sets: [{ w: "", r: "" }] });
    save();
  }
  ui.workoutDate = key;
  showView("workout");
}

function promptAddExercise(part) {
  const box = openModal(`
    <h3>種目を追加（${esc(part)}）</h3>
    <input type="text" id="new-ex-name" class="input" placeholder="種目名（例: インクラインプレス）">
    <div class="modal-actions">
      <button class="btn-ghost" id="cancel">キャンセル</button>
      <button class="btn-primary" id="ok">追加</button>
    </div>`);
  box.querySelector("#cancel").addEventListener("click", closeModal);
  box.querySelector("#ok").addEventListener("click", () => {
    const name = box.querySelector("#new-ex-name").value.trim();
    if (!name) return;
    state.exercises.push({ id: uid(), name, part });
    save(); closeModal(); renderPicker();
    toast(`「${name}」を追加しました`);
  });
  box.querySelector("#new-ex-name").focus();
}

function promptAddPart(onDone = renderPicker) {
  const box = openModal(`
    <h3>部位を追加</h3>
    <input type="text" id="new-part-name" class="input" placeholder="部位名（例: 全身）">
    <div class="modal-actions">
      <button class="btn-ghost" id="cancel">キャンセル</button>
      <button class="btn-primary" id="ok">追加</button>
    </div>`);
  box.querySelector("#cancel").addEventListener("click", closeModal);
  box.querySelector("#ok").addEventListener("click", () => {
    const name = box.querySelector("#new-part-name").value.trim();
    if (!name) return;
    if (state.parts.includes(name)) { toast("同じ部位が既にあります"); return; }
    state.parts.push(name);
    save(); closeModal(); onDone();
  });
}
$("#btn-add-part").addEventListener("click", () => promptAddPart(renderPicker));

$("#btn-picker-back").addEventListener("click", () => showView(ui.pickerPart ? "parts" : ui.pickerFrom));
$("#btn-picker-parts").addEventListener("click", () => { ui.pickerPart = null; showView("parts"); });
$("#btn-picker-edit").addEventListener("click", () => { ui.pickerEdit = !ui.pickerEdit; renderPicker(); });

/* ================= ワークアウト詳細 ================= */
function renderWorkout() {
  const key = ui.workoutDate;
  $("#workout-date-label").textContent = key.replaceAll("-", "/");
  const entries = state.workouts[key] || [];

  // 合計
  const nSets = entries.reduce((a, e) => a + e.sets.length, 0);
  const nReps = entries.reduce((a, e) => a + e.sets.reduce((b, s) => b + (Number(s.r) || 0), 0), 0);
  const vol = dayVolume(key);
  $("#workout-totals").innerHTML = [
    ["合計種目数", entries.length],
    ["合計セット数", nSets],
    ["合計レップ数", nReps],
    ["合計負荷量", Math.round(vol)],
  ].map(([l, n]) => `<div class="wt-box"><div class="lbl">${l}</div><div class="num">${n}</div></div>`).join("");

  const wrap = $("#workout-exercises");
  wrap.innerHTML = "";
  if (!entries.length) {
    wrap.innerHTML = `<div class="empty-note" style="margin:12px">右下の＋から種目を追加してください</div>`;
  }
  entries.forEach((en, idx) => {
    const exercise = state.exercises.find(ex => ex.id === en.exerciseId) || { id: en.exerciseId, name: entryName(en), part: entryPart(en) };
    const previous = lastExerciseEntryBefore(en.exerciseId, key);
    const hasVideo = Boolean(state.exerciseVideos?.[en.exerciseId]);
    const card = el(`<div class="ex-card">
      <div class="ex-card-head">
        <span>${esc(entryName(en))}</span>
        <span class="mv">
          <button data-act="video" title="フォーム動画">${hasVideo ? "▶" : "🎥"}</button>
          <button data-act="up" title="上へ">∧</button>
          <button data-act="down" title="下へ">∨</button>
          <button data-act="del" class="del" title="削除">🗑</button>
        </span>
      </div>
      ${previous ? `<div class="exercise-quickbar">
        <span>前回 ${previous.date.replaceAll("-", "/")}</span>
        <button data-act="copy-previous">重量・回数を反映</button>
      </div>` : ""}
      <div class="set-head"><span>セット</span><span style="text-align:center">重さ(kg)</span><span style="text-align:center">回数</span><span style="text-align:center">RM</span><span></span></div>
    </div>`);

    card.querySelector('[data-act="video"]').addEventListener("click", () => openExerciseVideo(exercise));
    card.querySelector('[data-act="copy-previous"]')?.addEventListener("click", () => {
      const hasValues = en.sets.some(s => s.w !== "" || s.r !== "");
      if (hasValues && !confirm("現在の重量・回数を前回の記録で置き換えますか？")) return;
      en.sets = previous.entry.sets.map(s => ({ w: s.w, r: s.r }));
      save(); renderWorkout();
      toast("前回の重量・回数を反映しました");
    });

    card.querySelector('[data-act="up"]').addEventListener("click", () => {
      if (idx === 0) return;
      [entries[idx - 1], entries[idx]] = [entries[idx], entries[idx - 1]];
      save(); renderWorkout();
    });
    card.querySelector('[data-act="down"]').addEventListener("click", () => {
      if (idx === entries.length - 1) return;
      [entries[idx + 1], entries[idx]] = [entries[idx], entries[idx + 1]];
      save(); renderWorkout();
    });
    card.querySelector('[data-act="del"]').addEventListener("click", () => {
      if (!confirm(`「${entryName(en)}」をこの日の記録から削除しますか？`)) return;
      entries.splice(idx, 1);
      if (!entries.length) delete state.workouts[key];
      save(); renderWorkout();
    });

    en.sets.forEach((s, si) => {
      const row = el(`<div class="set-row">
        <span class="set-no">${si + 1}</span>
        <input type="number" step="0.5" min="0" inputmode="decimal" value="${s.w ?? ""}" placeholder="0">
        <input type="number" step="1" min="0" inputmode="numeric" value="${s.r ?? ""}" placeholder="0">
        <span class="rm"></span>
        <button class="del-btn" title="セット削除">🗑</button>
      </div>`);
      const [wIn, rIn] = row.querySelectorAll("input");
      const rmCell = row.querySelector(".rm");
      const updateRM = () => {
        const rm = estimate1RM(Number(wIn.value), Number(rIn.value));
        rmCell.textContent = rm ? `${round1(rm).toFixed(1)}kg` : "–";
      };
      const onInput = () => {
        s.w = wIn.value === "" ? "" : Number(wIn.value);
        s.r = rIn.value === "" ? "" : Number(rIn.value);
        updateRM(); updateWorkoutTotals(key);
        save();
      };
      wIn.addEventListener("input", onInput);
      rIn.addEventListener("input", onInput);
      [wIn, rIn].forEach(input => input.addEventListener("focus", () => input.select()));
      wIn.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); rIn.focus(); }
      });
      rIn.addEventListener("keydown", e => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const rows = [...card.querySelectorAll(".set-row")];
        const nextWeight = rows[si + 1]?.querySelector("input");
        if (nextWeight) { nextWeight.focus(); return; }
        en.sets.push({ w: wIn.value === "" ? "" : Number(wIn.value), r: rIn.value === "" ? "" : Number(rIn.value) });
        save(); renderWorkout();
        requestAnimationFrame(() => {
          const inputs = [...document.querySelectorAll("#workout-exercises .ex-card")][idx]?.querySelectorAll(".set-row input");
          inputs?.[inputs.length - 2]?.focus();
        });
      });
      row.querySelector(".del-btn").addEventListener("click", () => {
        en.sets.splice(si, 1);
        save(); renderWorkout();
      });
      updateRM();
      card.appendChild(row);
    });

    const addRow = el(`<div class="add-set-row"><button title="セット追加">＋</button></div>`);
    addRow.querySelector("button").addEventListener("click", () => {
      const lastSet = en.sets[en.sets.length - 1];
      en.sets.push({ w: lastSet ? lastSet.w : "", r: lastSet ? lastSet.r : "" });
      save(); renderWorkout();
    });
    card.appendChild(addRow);
    wrap.appendChild(card);
  });
}

function updateWorkoutTotals(key) {
  const entries = state.workouts[key] || [];
  const boxes = $("#workout-totals").querySelectorAll(".num");
  if (boxes.length < 4) return;
  boxes[0].textContent = entries.length;
  boxes[1].textContent = entries.reduce((a, e) => a + e.sets.length, 0);
  boxes[2].textContent = entries.reduce((a, e) => a + e.sets.reduce((b, s) => b + (Number(s.r) || 0), 0), 0);
  boxes[3].textContent = Math.round(dayVolume(key));
}

/* ---------- 動画の保存（種目フォーム・ストレッチ共通） ---------- */
const MAX_VIDEO_BYTES = 250 * 1024 * 1024;

function videoFileError(file) {
  if (!file.type.startsWith("video/")) return "動画ファイルを選択してください";
  if (file.size > MAX_VIDEO_BYTES) return "動画は250MB以下にしてください";
  return "";
}

async function storeExerciseVideo(exerciseId, file) {
  await saveExerciseVideo(exerciseId, file);
  state.exerciseVideos[exerciseId] = { name: file.name, type: file.type, size: file.size, updatedAt: new Date().toISOString() };
  save({ source: "device-only", touch: false });
}

async function openExerciseVideo(exercise) {
  if (activeVideoUrl) {
    URL.revokeObjectURL(activeVideoUrl);
    activeVideoUrl = null;
  }
  const box = openModal(`
    <h3>🎥 ${esc(exercise.name)}のフォーム動画</h3>
    <div class="video-modal-body" id="video-modal-body"><div class="chart-empty">読み込み中…</div></div>
    <input type="file" id="form-video-file" accept="video/*" hidden>
    <p class="hint">動画はこの端末内だけに保存されます。JSONのバックアップには含まれません。</p>
    <div class="modal-actions">
      <button class="btn-ghost" id="video-close">閉じる</button>
      <button class="btn-primary" id="video-choose">動画を選択</button>
    </div>`);
  box.querySelector("#video-close").addEventListener("click", closeModal);
  const input = box.querySelector("#form-video-file");
  box.querySelector("#video-choose").addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    const error = videoFileError(file);
    if (error) { toast(error); return; }
    try {
      box.querySelector("#video-modal-body").innerHTML = '<div class="chart-empty">保存中…</div>';
      await storeExerciseVideo(exercise.id, file);
      toast("フォーム動画を保存しました");
      openExerciseVideo(exercise);
    } catch (err) {
      console.error(err);
      toast("動画を保存できませんでした。端末の空き容量を確認してください");
    }
  });

  try {
    const blob = await getExerciseVideo(exercise.id);
    const body = box.querySelector("#video-modal-body");
    if (!body) return;
    if (!blob) {
      body.innerHTML = `<div class="video-empty"><span>🎬</span><p>フォーム動画は未登録です</p></div>`;
      if (state.exerciseVideos[exercise.id]) {
        delete state.exerciseVideos[exercise.id];
        save({ source: "device-only", touch: false });
      }
      return;
    }
    activeVideoUrl = URL.createObjectURL(blob);
    body.innerHTML = `<video class="form-video" src="${activeVideoUrl}" controls playsinline preload="metadata"></video>
      <button class="video-delete" id="video-delete">動画を削除</button>`;
    body.querySelector("#video-delete").addEventListener("click", async () => {
      if (!confirm("このフォーム動画を削除しますか？")) return;
      await deleteExerciseVideo(exercise.id);
      delete state.exerciseVideos[exercise.id];
      save({ source: "device-only", touch: false }); closeModal(); renderWorkout();
      toast("フォーム動画を削除しました");
    });
  } catch (err) {
    console.error(err);
    box.querySelector("#video-modal-body").innerHTML = '<div class="chart-empty">動画を読み込めませんでした</div>';
  }
}

$("#btn-workout-back").addEventListener("click", () => {
  selectHomeDate(ui.workoutDate);
  showView("home");
});
$("#btn-workout-add").addEventListener("click", () => {
  ui.pickerDate = ui.workoutDate;
  ui.pickerFrom = "workout";
  ui.pickerPart = null;
  showView("picker");
});

/* ================= ストレッチ ================= */
// ストレッチは部位「ストレッチ」の種目として保存し、動画はフォーム動画と同じ端末内ストアを使う
const STRETCH_PART = "ストレッチ";
let stretchVideoUrls = [];
let stretchRenderToken = 0;
let stretchVideoTarget = null;

function stretchList() {
  return state.exercises.filter(ex => ex.part === STRETCH_PART);
}

function releaseStretchVideos() {
  stretchRenderToken += 1;
  stretchVideoUrls.forEach(url => URL.revokeObjectURL(url));
  stretchVideoUrls = [];
  $("#stretch-list").innerHTML = "";
}

function stretchVideoEmpty(message) {
  return `<div class="stretch-video-empty"><span aria-hidden="true">🎬</span><p>${message}</p></div>`;
}

function stretchCard(id) {
  return [...document.querySelectorAll("#stretch-list .stretch-card")].find(card => card.dataset.stretchId === id);
}

function loadStretchArea() {
  try {
    return stretchArea(localStorage.getItem(STRETCH_AREA_KEY)).id;
  } catch {
    return STRETCH_AREAS[0].id;
  }
}

function selectStretchArea(id) {
  ui.stretchArea = stretchArea(id).id;
  try { localStorage.setItem(STRETCH_AREA_KEY, ui.stretchArea); } catch { /* 保存できなくても表示は切り替える */ }
  renderStretchGuide();
}

// 部位の分岐（胸椎・肩）を切り替えて、その部位のアニメーション付きガイドを描く
function renderStretchGuide() {
  const list = $("#stretch-guide-list");
  if (!list) return;
  const area = stretchArea(ui.stretchArea);

  const tabs = $("#stretch-area-tabs");
  tabs.innerHTML = STRETCH_AREAS.map(item => `<button type="button" class="stretch-area-tab" role="tab"
      id="stretch-tab-${item.id}" data-area="${item.id}" aria-controls="stretch-guide-list"
      aria-selected="${item.id === area.id}" tabindex="${item.id === area.id ? 0 : -1}">
      ${esc(item.label)}<small>${item.guides.length}種</small>
    </button>`).join("");
  tabs.querySelectorAll(".stretch-area-tab").forEach(tab => {
    tab.addEventListener("click", () => selectStretchArea(tab.dataset.area));
    tab.addEventListener("keydown", e => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const index = STRETCH_AREAS.findIndex(item => item.id === area.id);
      const next = STRETCH_AREAS[(index + (e.key === "ArrowRight" ? 1 : -1) + STRETCH_AREAS.length) % STRETCH_AREAS.length];
      selectStretchArea(next.id);
      $(`#stretch-tab-${next.id}`)?.focus();
    });
  });
  list.setAttribute("aria-labelledby", `stretch-tab-${area.id}`);

  if (list.dataset.area === area.id) return;
  $("#stretch-guide-kicker").textContent = area.kicker;
  $("#stretch-guide-title").textContent = area.title;
  $("#stretch-guide-lead").textContent = area.lead;
  const source = $("#stretch-guide-source");
  source.hidden = !area.source;
  if (area.source) {
    source.href = area.source.url;
    source.textContent = `${area.source.label} ↗`;
  }
  list.innerHTML = area.guides.map((guide, index) => `<article class="stretch-guide-card" style="animation-delay:${index * 90}ms">
      <div class="stretch-guide-visual">${guide.svg}</div>
      <div class="stretch-guide-body">
        <div class="stretch-guide-title">
          <span class="stretch-guide-no">${String(guide.no).padStart(2, "0")}</span>
          <h3>${esc(guide.name)}</h3>
          <span class="stretch-guide-time">${esc(guideDose(guide))}</span>
        </div>
        <p class="stretch-guide-purpose">${esc(guide.purpose)}</p>
        <p class="stretch-guide-how">${esc(guide.how)}</p>
        <ul class="stretch-guide-points">${guide.points.map(point => `<li>${esc(point)}</li>`).join("")}</ul>
      </div>
    </article>`).join("");
  list.dataset.area = area.id;
  $("#stretch-guide-note").textContent = area.note;
}

function renderStretch() {
  renderStretchGuide();
  releaseStretchVideos();
  const token = stretchRenderToken;
  const wrap = $("#stretch-list");
  const stretches = stretchList();
  if (!stretches.length) {
    wrap.innerHTML = `<div class="empty-note stretch-empty">まだストレッチが登録されていません。<br>「＋ ストレッチを登録」から名前と動画を追加しましょう🧘</div>`;
    return;
  }
  stretches.forEach((stretch, idx) => {
    const card = el(`<article class="stretch-card" data-stretch-id="${esc(stretch.id)}">
      <div class="stretch-card-head">
        <span class="stretch-card-no">${idx + 1}</span>
        <h2>${esc(stretch.name)}</h2>
      </div>
      <div class="stretch-card-media">${stretchVideoEmpty("読み込み中…")}</div>
      <div class="stretch-card-actions">
        <button type="button" data-act="video">🎥 動画を登録</button>
        <button type="button" data-act="del" class="del">削除</button>
      </div>
    </article>`);
    card.querySelector('[data-act="video"]').addEventListener("click", () => {
      stretchVideoTarget = stretch.id;
      $("#stretch-video-file").click();
    });
    card.querySelector('[data-act="del"]').addEventListener("click", () => deleteStretch(stretch));
    wrap.appendChild(card);
    loadStretchVideo(stretch, card, token);
  });
}

// 種目の動画をカードに読み込む（ストレッチとウェイトのフォーム動画で共通）
// isCurrent が false になった（画面を離れた・再描画した）あとは何もしない
async function loadExerciseVideoInto(exercise, card, isCurrent, urls) {
  const media = card.querySelector(".stretch-card-media");
  try {
    const blob = await getExerciseVideo(exercise.id);
    if (!isCurrent()) return false;
    if (!blob) {
      media.innerHTML = stretchVideoEmpty("動画はまだ登録されていません");
      if (state.exerciseVideos[exercise.id]) {
        delete state.exerciseVideos[exercise.id];
        save({ source: "device-only", touch: false });
      }
      return false;
    }
    const url = URL.createObjectURL(blob);
    urls.push(url);
    media.innerHTML = `<video class="form-video" src="${url}" controls playsinline preload="metadata"></video>`;
    card.querySelector('[data-act="video"]').textContent = "🎥 動画を変更";
    return true;
  } catch (err) {
    console.error(err);
    if (isCurrent()) media.innerHTML = stretchVideoEmpty("動画を読み込めませんでした");
    return false;
  }
}

function loadStretchVideo(stretch, card, token) {
  return loadExerciseVideoInto(stretch, card, () => token === stretchRenderToken, stretchVideoUrls);
}

async function deleteStretch(stretch) {
  if (!confirm(`「${stretch.name}」を削除しますか？\nこの端末に保存した動画も削除されます。`)) return;
  state.exercises = state.exercises.filter(ex => ex.id !== stretch.id);
  delete state.exerciseVideos[stretch.id];
  save();
  try { await deleteExerciseVideo(stretch.id); } catch (err) { console.error(err); }
  if (ui.view === "stretch") renderStretch();
  toast("ストレッチを削除しました");
}

function openStretchRegister() {
  const box = openModal(`
    <h3>🧘 ストレッチを登録</h3>
    <label class="field-label">ストレッチ名
      <input type="text" id="new-stretch-name" class="input" maxlength="40" placeholder="例: 前ももストレッチ">
    </label>
    <div class="field-label">動画（あとからでも登録できます）
      <button type="button" class="stretch-file-btn" id="new-stretch-choose">🎥 動画を選択</button>
      <span class="stretch-file-name" id="new-stretch-file-name">未選択</span>
    </div>
    <input type="file" id="new-stretch-file" accept="video/*" hidden>
    <p class="hint">動画はこの端末内だけに保存されます。JSONのバックアップには含まれません。</p>
    <div class="modal-actions">
      <button class="btn-ghost" id="new-stretch-cancel">キャンセル</button>
      <button class="btn-primary" id="new-stretch-ok">登録する</button>
    </div>`);
  let file = null;
  const fileInput = box.querySelector("#new-stretch-file");
  box.querySelector("#new-stretch-choose").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const next = fileInput.files?.[0];
    if (!next) return;
    const error = videoFileError(next);
    if (error) { toast(error); fileInput.value = ""; return; }
    file = next;
    box.querySelector("#new-stretch-file-name").textContent = next.name;
  });
  box.querySelector("#new-stretch-cancel").addEventListener("click", closeModal);
  const ok = box.querySelector("#new-stretch-ok");
  ok.addEventListener("click", async () => {
    const name = box.querySelector("#new-stretch-name").value.trim();
    if (!name) { toast("ストレッチ名を入力してください"); return; }
    if (stretchList().some(s => s.name === name)) { toast("同じ名前のストレッチがあります"); return; }
    ok.disabled = true;
    const stretch = { id: uid(), name, part: STRETCH_PART };
    state.exercises.push(stretch);
    save();
    let message = `「${name}」を登録しました`;
    if (file) {
      ok.textContent = "保存中…";
      try {
        await storeExerciseVideo(stretch.id, file);
      } catch (err) {
        console.error(err);
        message = "登録しましたが、動画を保存できませんでした";
      }
    }
    closeModal();
    if (ui.view === "stretch") renderStretch();
    toast(message);
  });
  box.querySelector("#new-stretch-name").focus();
}

$("#stretch-video-file").addEventListener("change", async e => {
  const file = e.target.files?.[0];
  const id = stretchVideoTarget;
  e.target.value = "";
  stretchVideoTarget = null;
  if (!file || !id) return;
  const error = videoFileError(file);
  if (error) { toast(error); return; }
  const media = stretchCard(id)?.querySelector(".stretch-card-media");
  if (media) media.innerHTML = stretchVideoEmpty("保存中…");
  try {
    await storeExerciseVideo(id, file);
    toast("ストレッチ動画を保存しました");
  } catch (err) {
    console.error(err);
    toast("動画を保存できませんでした。端末の空き容量を確認してください");
  }
  if (ui.view === "stretch") renderStretch();
});
$("#btn-add-stretch").addEventListener("click", openStretchRegister);
$("#btn-stretch-back").addEventListener("click", () => showView("home"));

/* ================= SNSシェア ================= */
function openExternal(url) {
  window.open(url, "_blank", "noopener,noreferrer");
}

function openShareSheet(key) {
  const summary = buildDaySummary(state, key);
  if (!summary.hasContent) { toast("シェアできる記録がありません（重量・回数か距離を入力してください）"); return; }
  const canNativeShare = typeof navigator.share === "function";
  const box = openModal(`
    <h3>📤 記録をシェア</h3>
    <div class="share-preview"><canvas id="share-canvas" role="img" aria-label="${esc(summary.dateLabel)} の記録画像"></canvas></div>
    <label class="field-label">投稿テキスト（編集できます）
      <textarea id="share-text" class="input share-text" rows="7"></textarea>
    </label>
    ${canNativeShare ? '<button type="button" class="btn-primary full share-native" id="share-native" disabled>📱 アプリを選んでシェア</button>' : ""}
    <div class="share-grid">
      <button type="button" class="share-sns x" id="share-x">𝕏 で投稿</button>
      <button type="button" class="share-sns line" id="share-line">LINEで送る</button>
      <button type="button" class="share-sns" id="share-save">画像を保存</button>
      <button type="button" class="share-sns" id="share-copy">テキストをコピー</button>
    </div>
    <p class="hint">画像とテキストはこの端末内で作成され、投稿するまでどこにも送信されません。Instagramは「アプリを選んでシェア」か、画像を保存してから投稿してください。</p>
    <div class="modal-actions"><button type="button" class="btn-ghost" id="share-close">閉じる</button></div>`);
  const textArea = box.querySelector("#share-text");
  textArea.value = formatShareText(summary);
  const filename = `kintore-${key}.png`;
  const canvas = drawShareCard(box.querySelector("#share-canvas"), summary);
  // iOS Safari はタップ直後でないと共有シートを開けないため、画像は先に作っておく
  let file = null;
  const filePromise = canvasToFile(canvas, filename)
    .then(created => { file = created; return created; })
    .catch(err => { console.error(err); return null; });
  const nativeButton = box.querySelector("#share-native");
  filePromise.then(() => { if (nativeButton) nativeButton.disabled = false; });

  box.querySelector("#share-close").addEventListener("click", closeModal);
  nativeButton?.addEventListener("click", async () => {
    const text = textArea.value;
    const data = file && navigator.canShare?.({ files: [file] }) ? { files: [file], text } : { text };
    try {
      await navigator.share(data);
    } catch (err) {
      if (err.name !== "AbortError") { console.error(err); toast("シェアできませんでした"); }
    }
  });
  box.querySelector("#share-x").addEventListener("click", () => openExternal(shareUrls(textArea.value).x));
  box.querySelector("#share-line").addEventListener("click", () => openExternal(shareUrls(textArea.value).line));
  box.querySelector("#share-save").addEventListener("click", async () => {
    const image = file || await filePromise;
    if (!image) { toast("画像を作成できませんでした"); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(image);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  box.querySelector("#share-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(textArea.value);
      toast("テキストをコピーしました");
    } catch {
      textArea.select();
      toast(document.execCommand("copy") ? "テキストをコピーしました" : "コピーできませんでした。テキストを長押ししてコピーしてください");
    }
  });
}

$("#btn-share-day").addEventListener("click", () => openShareSheet(ui.selectedDate));
$("#btn-workout-share").addEventListener("click", () => openShareSheet(ui.workoutDate));
$("#btn-run-share").addEventListener("click", () => openShareSheet(ui.runDate));

/* ================= グループ（ログイン不要・招待コード制） ================= */
let groupRenderToken = 0;
let groupFeed = null;
// 取り消し系のサーバー関数があるか（null は未確認）。無い間はリアクション・取り消し・退出などを出さない
let groupRemovalSupported = null;

async function ensureRemovalSupport() {
  if (groupRemovalSupported !== true) {
    const detected = await detectRemovalSupport();
    if (detected !== null) groupRemovalSupported = detected;
  }
  return groupRemovalSupported === true;
}

function currentMembership() {
  return loadMemberships().find(m => m.memberId === ui.groupMemberId) || null;
}

function groupErrorMessage(err) {
  if (!(err instanceof GroupError)) console.error(err);
  return err instanceof GroupError ? err.message : "グループの処理に失敗しました";
}

function lastDisplayName() {
  const list = loadMemberships();
  return list.length ? list[list.length - 1].displayName : "";
}

function openGroup(memberId) {
  ui.groupMemberId = memberId;
  ui.groupWeek = weekStart(ui.selectedDate);
  groupFeed = null;
  showView("group");
}

function forgetMembership(memberId) {
  saveMemberships(removeMembership(loadMemberships(), memberId));
}

function renderGroups() {
  const list = $("#group-list");
  const memberships = loadMemberships();
  if (!memberships.length) {
    list.innerHTML = `<div class="empty-note group-empty">まだグループに参加していません。<br>グループを作って友だちを招待するか、招待コードで参加しましょう。</div>`;
    return;
  }
  list.innerHTML = "";
  const today = todayKey();
  memberships.forEach(m => {
    const card = el(`<button type="button" class="group-card">
      <span class="group-card-icon" aria-hidden="true">👥</span>
      <span class="group-card-copy">
        <strong>${esc(m.groupName)}</strong>
        <small>${esc(m.displayName)} として参加 · <span class="group-card-status">確認中…</span></small>
      </span>
      <span class="group-card-arrow" aria-hidden="true">›</span>
    </button>`);
    card.addEventListener("click", () => openGroup(m.memberId));
    list.appendChild(card);
    const status = card.querySelector(".group-card-status");
    callGroupRpc("kintore_group_feed", { p_member_id: m.memberId, p_secret: m.secret, p_from: today, p_to: today })
      .then(feed => {
        const posted = new Set(feed.checkins.map(c => c.member_id)).size;
        status.textContent = `今日 ${posted}/${feed.members.length}人が投稿`;
        if (feed.group.name !== m.groupName) {
          saveMemberships(loadMemberships().map(x => (x.memberId === m.memberId ? { ...x, groupName: feed.group.name } : x)));
          card.querySelector("strong").textContent = feed.group.name;
        }
      })
      .catch(err => {
        status.textContent = err.code === "KINTORE_GROUP_AUTH" ? "参加情報が無効です" : "オフライン";
      });
  });
}

async function renderGroup() {
  const membership = currentMembership();
  if (!membership) { showView("groups"); return; }
  $("#group-title").textContent = membership.groupName;
  const body = $("#group-body");
  const token = ++groupRenderToken;
  if (!groupFeed || groupFeed.me.member_id !== membership.memberId) {
    body.innerHTML = '<div class="chart-empty">読み込み中…</div>';
  }
  try {
    const [feed] = await Promise.all([
      callGroupRpc("kintore_group_feed", {
        p_member_id: membership.memberId,
        p_secret: membership.secret,
        p_from: ui.groupWeek,
        p_to: addDays(ui.groupWeek, 6),
      }),
      ensureRemovalSupport(),
    ]);
    if (token !== groupRenderToken) return;
    groupFeed = feed;
    if (feed.group.name !== membership.groupName || feed.me.display_name !== membership.displayName) {
      saveMemberships(loadMemberships().map(m => (m.memberId === membership.memberId
        ? { ...m, groupName: feed.group.name, displayName: feed.me.display_name } : m)));
      $("#group-title").textContent = feed.group.name;
    }
    drawGroup(feed);
  } catch (err) {
    if (token !== groupRenderToken) return;
    groupFeed = null;
    if (err.code === "KINTORE_GROUP_AUTH") {
      body.innerHTML = `<div class="empty-note group-empty">${esc(err.message)}<br><button type="button" class="btn-outline small" id="btn-group-forget">この端末の一覧から外す</button></div>`;
      $("#btn-group-forget").addEventListener("click", () => {
        forgetMembership(membership.memberId);
        toast("一覧から外しました");
        showView("groups");
      });
      return;
    }
    body.innerHTML = `<div class="empty-note group-empty">${esc(groupErrorMessage(err))}<br><button type="button" class="btn-outline small" id="btn-group-retry">再読み込み</button></div>`;
    $("#btn-group-retry").addEventListener("click", renderGroup);
  }
}

function drawGroup(feed) {
  const body = $("#group-body");
  body.innerHTML = "";
  const days = Array.from({ length: 7 }, (_, i) => addDays(ui.groupWeek, i));
  if (days.includes(ui.selectedDate)) {
    body.appendChild(groupCheckinCard(feed));
  } else {
    const back = el(`<button type="button" class="btn-link group-back-week">${esc(fmtDateJP(ui.selectedDate))} の週に戻って投稿する</button>`);
    back.addEventListener("click", () => { ui.groupWeek = weekStart(ui.selectedDate); renderGroup(); });
    body.appendChild(back);
  }
  body.appendChild(groupWeekCard(feed, days));

  const section = el(`<section class="group-feed"><h2 class="section-heading">この週の投稿</h2></section>`);
  if (!feed.checkins.length) {
    section.appendChild(el(`<div class="empty-note">まだ投稿がありません。最初の一人になろう💪</div>`));
  }
  feed.checkins.forEach(checkin => section.appendChild(groupPostCard(checkin, feed)));
  body.appendChild(section);
}

function groupCheckinCard(feed) {
  const key = ui.selectedDate;
  const mine = feed.checkins.find(c => c.member_id === feed.me.member_id && c.day === key);
  const summary = buildDaySummary(state, key);
  const outOfWindow = key > todayKey() || key < addDays(todayKey(), -GROUP_POST_WINDOW_DAYS);
  const card = el(`<section class="card group-checkin">
    <div class="group-checkin-head">
      <h2>${esc(fmtDateJP(key))} の記録を投稿</h2>
      ${mine ? '<span class="group-posted">投稿済み</span>' : ""}
    </div>
    <ul class="group-lines" id="group-checkin-preview"></ul>
    <label class="group-stretch-toggle"><input type="checkbox" id="group-stretch"> 🧘 ストレッチもした</label>
    <input type="text" id="group-note" class="input" maxlength="100" placeholder="ひとこと（任意） 例: 脚の日！">
    <div class="group-checkin-actions">
      <button type="button" class="btn-primary" id="btn-group-post">${mine ? "投稿を更新" : "グループに投稿"}</button>
      ${mine && groupRemovalSupported ? '<button type="button" class="btn-ghost" id="btn-group-unpost">取り消す</button>' : ""}
    </div>
    <p class="group-share-note">${outOfWindow ? "投稿できるのは今日から7日前までの記録です。ホームで日付を選び直してください。" : "共有されるのは種目・重量・回数・ランの要約と一言だけです。"}</p>
  </section>`);
  const stretchInput = card.querySelector("#group-stretch");
  const noteInput = card.querySelector("#group-note");
  const preview = card.querySelector("#group-checkin-preview");
  const postButton = card.querySelector("#btn-group-post");
  stretchInput.checked = mine?.summary?.stretch === true;
  noteInput.value = mine?.note || "";
  postButton.disabled = outOfWindow;

  const updatePreview = () => {
    const lines = checkinLines(checkinPayload(summary, { stretch: stretchInput.checked }));
    preview.innerHTML = lines.length
      ? lines.map(line => `<li class="${line.kind}">${esc(line.text)}</li>`).join("")
      : '<li class="empty">この日の記録はまだありません（ストレッチや一言だけでも投稿できます）</li>';
  };
  stretchInput.addEventListener("change", updatePreview);
  updatePreview();

  postButton.addEventListener("click", async () => {
    const membership = currentMembership();
    if (!membership) return;
    const payload = checkinPayload(summary, { stretch: stretchInput.checked });
    const note = noteInput.value.trim();
    if (!hasCheckinContent(payload, note)) { toast("投稿する記録がありません"); return; }
    postButton.disabled = true;
    try {
      await callGroupRpc("kintore_group_checkin", {
        p_member_id: membership.memberId, p_secret: membership.secret, p_day: key, p_summary: payload, p_note: note,
      });
      toast(mine ? "投稿を更新しました" : "グループに投稿しました");
      renderGroup();
    } catch (err) {
      postButton.disabled = false;
      toast(groupErrorMessage(err));
    }
  });
  card.querySelector("#btn-group-unpost")?.addEventListener("click", async () => {
    const membership = currentMembership();
    if (!membership || !confirm("この日の投稿を取り消しますか？\nリアクションとコメントも消えます。")) return;
    try {
      await callGroupRpc("kintore_group_checkin_delete", { p_member_id: membership.memberId, p_secret: membership.secret, p_day: key });
      toast("投稿を取り消しました");
      renderGroup();
    } catch (err) {
      toast(groupErrorMessage(err));
    }
  });
  return card;
}

function groupWeekCard(feed, days) {
  const posted = new Set(feed.checkins.map(c => `${c.member_id}|${c.day}`));
  const today = todayKey();
  const label = key => { const d = parseKey(key); return `${d.getMonth() + 1}/${d.getDate()}`; };
  const weekday = key => "日月火水木金土"[parseKey(key).getDay()];
  const isCurrentWeek = ui.groupWeek >= weekStart(today);
  const card = el(`<section class="card group-week">
    <div class="group-week-head">
      <button type="button" class="icon-btn dark" id="group-week-prev" aria-label="前の週">‹</button>
      <h2>${label(days[0])}〜${label(days[6])}</h2>
      <button type="button" class="icon-btn dark" id="group-week-next" aria-label="次の週" ${isCurrentWeek ? "disabled" : ""}>›</button>
    </div>
    <div class="group-grid" role="table" aria-label="メンバーごとの投稿状況">
      <div class="group-grid-row head" role="row">
        <span role="columnheader"></span>
        ${days.map(key => `<span role="columnheader" class="${key === today ? "today" : ""}">${weekday(key)}<small>${parseKey(key).getDate()}</small></span>`).join("")}
      </div>
      ${feed.members.map(m => {
        const count = days.filter(key => posted.has(`${m.id}|${key}`)).length;
        return `<div class="group-grid-row" role="row">
          <span role="rowheader" class="group-grid-name">${esc(m.display_name)}${m.id === feed.me.member_id ? "<small>あなた</small>" : ""}<b>${count}/7</b></span>
          ${days.map(key => `<span role="cell" class="group-dot${posted.has(`${m.id}|${key}`) ? " on" : ""}${key === today ? " today" : ""}" aria-label="${posted.has(`${m.id}|${key}`) ? "投稿あり" : "投稿なし"}"></span>`).join("")}
        </div>`;
      }).join("")}
    </div>
  </section>`);
  card.querySelector("#group-week-prev").addEventListener("click", () => { ui.groupWeek = addDays(ui.groupWeek, -7); renderGroup(); });
  card.querySelector("#group-week-next").addEventListener("click", () => { ui.groupWeek = addDays(ui.groupWeek, 7); renderGroup(); });
  return card;
}

function groupPostCard(checkin, feed) {
  const members = new Map(feed.members.map(m => [m.id, m]));
  const myId = feed.me.member_id;
  const isOwner = feed.me.role === "owner";
  const author = members.get(checkin.member_id)?.display_name || "メンバー";
  const lines = checkinLines(checkin.summary);
  const card = el(`<article class="group-post">
    <header class="group-post-head">
      <span class="group-avatar" aria-hidden="true">${esc([...author][0] || "?")}</span>
      <div>
        <strong>${esc(author)}${checkin.member_id === myId ? "<small>（あなた）</small>" : ""}</strong>
        <small>${esc(fmtDateJP(checkin.day))}</small>
      </div>
    </header>
    ${checkin.note ? `<p class="group-post-note">${esc(checkin.note)}</p>` : ""}
    ${lines.length ? `<ul class="group-lines">${lines.map(line => `<li class="${line.kind}">${esc(line.text)}</li>`).join("")}</ul>` : ""}
    ${groupRemovalSupported ? `<div class="group-reactions">
      ${reactionCounts(checkin.reactions, myId).map(r => `<button type="button" class="group-reaction${r.mine ? " mine" : ""}" data-emoji="${r.emoji}" aria-pressed="${r.mine}" aria-label="${r.emoji} ${r.count}件">${r.emoji}<span>${r.count || ""}</span></button>`).join("")}
    </div>` : ""}
    <div class="group-comments">
      ${(checkin.comments || []).map(c => `<p class="group-comment">
        <b>${esc(members.get(c.member_id)?.display_name || "メンバー")}</b> ${esc(c.body)}
        ${groupRemovalSupported && (c.member_id === myId || isOwner) ? `<button type="button" class="group-comment-del" data-comment-id="${esc(c.id)}" aria-label="コメントを削除">×</button>` : ""}
      </p>`).join("")}
    </div>
    <form class="group-comment-form">
      <input type="text" class="input" maxlength="100" placeholder="コメントする" aria-label="コメント">
      <button type="submit">送信</button>
    </form>
  </article>`);

  const run = async (name, params, done) => {
    const membership = currentMembership();
    if (!membership) return;
    try {
      await callGroupRpc(name, { p_member_id: membership.memberId, p_secret: membership.secret, ...params });
      if (done) toast(done);
      renderGroup();
    } catch (err) {
      toast(groupErrorMessage(err));
    }
  };
  card.querySelectorAll(".group-reaction").forEach(button => {
    button.addEventListener("click", () => {
      button.disabled = true;
      run("kintore_group_react", { p_checkin_id: checkin.id, p_emoji: button.dataset.emoji });
    });
  });
  card.querySelectorAll(".group-comment-del").forEach(button => {
    button.addEventListener("click", () => {
      if (!confirm("このコメントを削除しますか？")) return;
      run("kintore_group_comment_delete", { p_comment_id: button.dataset.commentId }, "コメントを削除しました");
    });
  });
  const form = card.querySelector(".group-comment-form");
  form.addEventListener("submit", e => {
    e.preventDefault();
    const input = form.querySelector("input");
    const text = input.value.trim();
    if (!text) return;
    form.querySelector("button").disabled = true;
    run("kintore_group_comment", { p_checkin_id: checkin.id, p_body: text });
  });
  return card;
}

/* ---------- 作成・参加・引き継ぎ ---------- */
function openGroupCreate() {
  const box = openModal(`
    <h3>👥 グループを作る</h3>
    <label class="field-label">グループ名
      <input type="text" id="new-group-name" class="input" maxlength="30" placeholder="例: 朝トレ部">
    </label>
    <label class="field-label">グループで表示するあなたの名前
      <input type="text" id="new-group-display" class="input" maxlength="20" placeholder="例: たかし">
    </label>
    <p class="hint">作成後に招待コードと招待リンクが表示されます。最大12人まで参加できます。</p>
    <div class="modal-actions">
      <button type="button" class="btn-ghost" id="new-group-cancel">キャンセル</button>
      <button type="button" class="btn-primary" id="new-group-ok">作成する</button>
    </div>`);
  box.querySelector("#new-group-display").value = lastDisplayName();
  box.querySelector("#new-group-cancel").addEventListener("click", closeModal);
  const ok = box.querySelector("#new-group-ok");
  ok.addEventListener("click", async () => {
    const name = box.querySelector("#new-group-name").value.trim();
    const displayName = box.querySelector("#new-group-display").value.trim();
    if (!name || !displayName) { toast("グループ名とあなたの名前を入力してください"); return; }
    ok.disabled = true;
    const secret = newMemberSecret();
    try {
      const created = await callGroupRpc("kintore_group_create", { p_name: name, p_display_name: displayName, p_secret: secret });
      const membership = membershipFromResponse(created, secret);
      saveMemberships(upsertMembership(loadMemberships(), membership));
      closeModal();
      toast(`「${created.group_name}」を作りました`);
      openGroup(membership.memberId);
      openGroupSettings();
    } catch (err) {
      ok.disabled = false;
      toast(groupErrorMessage(err));
    }
  });
  box.querySelector("#new-group-name").focus();
}

function openGroupJoin(prefillCode = "") {
  const box = openModal(`
    <h3>🔑 招待コードで参加</h3>
    <label class="field-label">招待コード（8文字）
      <input type="text" id="join-code" class="input group-code-input" maxlength="12" autocapitalize="characters" autocomplete="off" placeholder="例: K7M2QX9A">
    </label>
    <div class="group-join-preview" id="join-preview" aria-live="polite"></div>
    <label class="field-label">グループで表示するあなたの名前
      <input type="text" id="join-display" class="input" maxlength="20" placeholder="例: たかし">
    </label>
    <div class="modal-actions">
      <button type="button" class="btn-ghost" id="join-cancel">キャンセル</button>
      <button type="button" class="btn-primary" id="join-ok" disabled>参加する</button>
    </div>`);
  const codeInput = box.querySelector("#join-code");
  const preview = box.querySelector("#join-preview");
  const ok = box.querySelector("#join-ok");
  box.querySelector("#join-display").value = lastDisplayName();
  box.querySelector("#join-cancel").addEventListener("click", closeModal);
  let previewToken = 0;
  let existing = null;

  const check = async () => {
    const code = normalizeInviteCode(codeInput.value);
    const token = ++previewToken;
    existing = null;
    ok.disabled = true;
    ok.textContent = "参加する";
    if (!INVITE_CODE_RE.test(code)) {
      preview.textContent = code.length >= 8 ? "コードの形式が違います" : "";
      return;
    }
    preview.textContent = "確認中…";
    try {
      const info = await callGroupRpc("kintore_group_preview", { p_code: code });
      if (token !== previewToken) return;
      existing = loadMemberships().find(m => m.groupId === info.group_id) || null;
      preview.innerHTML = `<strong>${esc(info.group_name)}</strong><span>${Number(info.member_count) || 0}/${Number(info.max_members) || 12}人</span>`;
      if (existing) {
        preview.innerHTML += '<small>すでに参加しています</small>';
        ok.textContent = "グループを開く";
        ok.disabled = false;
      } else if (info.locked) {
        preview.innerHTML += '<small>今は新しい参加を止めています</small>';
      } else if (Number(info.member_count) >= Number(info.max_members)) {
        preview.innerHTML += '<small>満員です</small>';
      } else {
        ok.disabled = false;
      }
    } catch (err) {
      if (token === previewToken) preview.textContent = groupErrorMessage(err);
    }
  };
  codeInput.addEventListener("input", check);
  codeInput.value = prefillCode;
  check();

  ok.addEventListener("click", async () => {
    if (existing) { closeModal(); openGroup(existing.memberId); return; }
    const code = normalizeInviteCode(codeInput.value);
    const displayName = box.querySelector("#join-display").value.trim();
    if (!displayName) { toast("あなたの名前を入力してください"); return; }
    ok.disabled = true;
    const secret = newMemberSecret();
    try {
      const joined = await callGroupRpc("kintore_group_join", { p_code: code, p_display_name: displayName, p_secret: secret });
      const membership = membershipFromResponse(joined, secret);
      saveMemberships(upsertMembership(loadMemberships(), membership));
      closeModal();
      toast(`「${joined.group_name}」に参加しました`);
      openGroup(membership.memberId);
    } catch (err) {
      ok.disabled = false;
      toast(groupErrorMessage(err));
    }
  });
  (prefillCode ? box.querySelector("#join-display") : codeInput).focus();
}

function openGroupTransferIn() {
  const box = openModal(`
    <h3>📲 別の端末から引き継ぐ</h3>
    <p class="hint">前の端末のグループ画面「招待・設定」→「この端末の引き継ぎコード」に表示されるコードを貼り付けてください。</p>
    <textarea id="transfer-code" class="input share-text" rows="3" placeholder="KTG1-…"></textarea>
    <div class="modal-actions">
      <button type="button" class="btn-ghost" id="transfer-cancel">キャンセル</button>
      <button type="button" class="btn-primary" id="transfer-ok">引き継ぐ</button>
    </div>`);
  box.querySelector("#transfer-cancel").addEventListener("click", closeModal);
  const ok = box.querySelector("#transfer-ok");
  ok.addEventListener("click", async () => {
    const decoded = decodeTransferCode(box.querySelector("#transfer-code").value);
    if (!decoded) { toast("引き継ぎコードの形式が違います"); return; }
    ok.disabled = true;
    try {
      const today = todayKey();
      const feed = await callGroupRpc("kintore_group_feed", { p_member_id: decoded.memberId, p_secret: decoded.secret, p_from: today, p_to: today });
      const membership = {
        memberId: decoded.memberId,
        secret: decoded.secret,
        groupId: feed.group.id,
        groupName: feed.group.name,
        displayName: feed.me.display_name,
        joinedAt: new Date().toISOString(),
      };
      saveMemberships(upsertMembership(loadMemberships(), membership));
      closeModal();
      toast(`「${feed.group.name}」を引き継ぎました`);
      openGroup(membership.memberId);
    } catch (err) {
      ok.disabled = false;
      toast(groupErrorMessage(err));
    }
  });
  box.querySelector("#transfer-code").focus();
}

/* ---------- 招待・設定 ---------- */
function openGroupInvite(feed) {
  const url = inviteUrl(feed.group.invite_code);
  const text = inviteText(feed.group.name, feed.group.invite_code, url);
  if (typeof navigator.share === "function") {
    navigator.share({ text }).catch(err => {
      if (err.name !== "AbortError") { console.error(err); toast("送れませんでした"); }
    });
    return;
  }
  navigator.clipboard?.writeText(text)
    .then(() => toast("招待メッセージをコピーしました"))
    .catch(() => toast("コピーできませんでした"));
}

// 招待コードやメンバーは他の人が変えることがあるので、開くたびに最新を読み込む
function openGroupSettings() {
  const membership = currentMembership();
  if (!membership) return;
  openModal('<div class="chart-empty" id="group-settings-loading">読み込み中…</div>');
  Promise.all([
    callGroupRpc("kintore_group_feed", {
      p_member_id: membership.memberId, p_secret: membership.secret, p_from: todayKey(), p_to: todayKey(),
    }),
    ensureRemovalSupport(),
  ]).then(([data]) => {
    if (document.querySelector("#group-settings-loading")) drawGroupSettings(data, membership);
  }).catch(err => {
    if (!document.querySelector("#group-settings-loading")) return;
    closeModal();
    toast(groupErrorMessage(err));
  });
}

function drawGroupSettings(feed, membership) {
  const isOwner = feed.me.role === "owner";
  const url = inviteUrl(feed.group.invite_code);
  const box = openModal(`
    <h3>👥 ${esc(feed.group.name)}</h3>
    <div class="group-invite">
      <span>招待コード</span>
      <strong class="group-code">${esc(feed.group.invite_code)}</strong>
      ${feed.group.invite_locked ? '<small class="group-locked">今は新しい参加を止めています</small>' : ""}
      <div class="share-grid">
        <button type="button" class="share-sns" id="group-invite-send">📱 招待を送る</button>
        <button type="button" class="share-sns line" id="group-invite-line">LINEで招待</button>
      </div>
      <small class="group-invite-url">${esc(url)}</small>
    </div>
    <h4 class="group-settings-heading">メンバー（${feed.members.length}/${Number(feed.group.max_members) || 12}人）</h4>
    <ul class="group-member-list">
      ${feed.members.map(m => `<li>
        <span>${esc(m.display_name)}${m.role === "owner" ? '<small class="group-owner">オーナー</small>' : ""}${m.id === feed.me.member_id ? "<small>あなた</small>" : ""}</span>
        ${isOwner && groupRemovalSupported && m.id !== feed.me.member_id ? `<button type="button" class="group-kick" data-member-id="${esc(m.id)}" data-name="${esc(m.display_name)}">外す</button>` : ""}
      </li>`).join("")}
    </ul>
    ${isOwner ? `<div class="group-owner-tools">
      <label class="switch-row">
        <span>新しい参加を受け付ける</span>
        <input type="checkbox" id="group-accepting" ${feed.group.invite_locked ? "" : "checked"}>
        <span class="switch-ui" aria-hidden="true"></span>
      </label>
      <button type="button" class="btn-outline full" id="group-rotate">招待コードを作り直す</button>
    </div>` : ""}
    <div class="btn-col group-settings-actions">
      <button type="button" class="btn-outline full" id="group-transfer-out">📲 この端末の引き継ぎコード</button>
      <button type="button" class="btn-danger full" id="group-leave">${groupRemovalSupported ? "グループを退出" : "この端末の一覧から外す"}</button>
    </div>
    <div class="modal-actions"><button type="button" class="btn-ghost" id="group-settings-close">閉じる</button></div>`);

  const ownerCall = async (name, params, done) => {
    try {
      await callGroupRpc(name, { p_member_id: membership.memberId, p_secret: membership.secret, ...params });
      if (done) toast(done);
      if (ui.view === "group") renderGroup();
      openGroupSettings();
    } catch (err) {
      toast(groupErrorMessage(err));
    }
  };

  box.querySelector("#group-settings-close").addEventListener("click", closeModal);
  box.querySelector("#group-invite-send").addEventListener("click", () => openGroupInvite(feed));
  box.querySelector("#group-invite-line").addEventListener("click", () => {
    openExternal(shareUrls(inviteText(feed.group.name, feed.group.invite_code, url)).line);
  });
  box.querySelectorAll(".group-kick").forEach(button => {
    button.addEventListener("click", () => {
      if (!confirm(`${button.dataset.name} さんをグループから外しますか？\nこの人の投稿とコメントも消えます。`)) return;
      ownerCall("kintore_group_kick", { p_target_member_id: button.dataset.memberId }, "メンバーを外しました");
    });
  });
  box.querySelector("#group-accepting")?.addEventListener("change", e => {
    ownerCall("kintore_group_set_lock", { p_locked: !e.target.checked }, e.target.checked ? "参加の受付を再開しました" : "新しい参加を止めました");
  });
  box.querySelector("#group-rotate")?.addEventListener("click", () => {
    if (!confirm("招待コードを作り直しますか？\n今のコードと招待リンクは使えなくなります（参加中のメンバーはそのままです）。")) return;
    ownerCall("kintore_group_rotate_code", {}, "新しい招待コードにしました");
  });
  box.querySelector("#group-transfer-out").addEventListener("click", () => openGroupTransferOut(membership));
  box.querySelector("#group-leave").addEventListener("click", async () => {
    if (!groupRemovalSupported) {
      if (!confirm("この端末の一覧からグループを外しますか？\nグループ内のあなたの投稿は残ります。引き継ぎコードを控えておけば、あとで戻れます。")) return;
      forgetMembership(membership.memberId);
      groupFeed = null;
      closeModal();
      toast("この端末の一覧から外しました");
      showView("groups");
      return;
    }
    const message = isOwner && feed.members.length > 1
      ? "グループを退出しますか？\nあなたの投稿とコメントは消え、オーナーは次に古いメンバーへ引き継がれます。"
      : isOwner
        ? "グループを退出しますか？\nメンバーがあなただけなので、グループは削除されます。"
        : "グループを退出しますか？\nあなたの投稿とコメントは消えます。";
    if (!confirm(message)) return;
    try {
      await callGroupRpc("kintore_group_leave", { p_member_id: membership.memberId, p_secret: membership.secret });
    } catch (err) {
      if (err.code !== "KINTORE_GROUP_AUTH") { toast(groupErrorMessage(err)); return; }
    }
    forgetMembership(membership.memberId);
    groupFeed = null;
    closeModal();
    toast("グループを退出しました");
    showView("groups");
  });
}

function openGroupTransferOut(membership) {
  const code = encodeTransferCode(membership);
  const box = openModal(`
    <h3>📲 この端末の引き継ぎコード</h3>
    <p class="hint">新しい端末で「グループ」→「別の端末で参加したグループを引き継ぐ」に貼り付けると、同じメンバーとして使えます。</p>
    <textarea class="input share-text group-transfer-code" rows="3" readonly></textarea>
    <p class="group-warning">⚠️ このコードを知っている人は、あなたとして投稿できます。他の人には見せないでください。</p>
    <div class="modal-actions">
      <button type="button" class="btn-ghost" id="transfer-out-close">閉じる</button>
      <button type="button" class="btn-primary" id="transfer-out-copy">コピー</button>
    </div>`);
  const area = box.querySelector("textarea");
  area.value = code;
  box.querySelector("#transfer-out-close").addEventListener("click", closeModal);
  box.querySelector("#transfer-out-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast("引き継ぎコードをコピーしました");
    } catch {
      area.select();
      toast(document.execCommand("copy") ? "引き継ぎコードをコピーしました" : "長押ししてコピーしてください");
    }
  });
}

$("#btn-entry-group").addEventListener("click", () => showView("groups"));
$("#btn-groups-back").addEventListener("click", () => showView("home"));
$("#btn-group-back").addEventListener("click", () => showView("groups"));
$("#btn-group-create").addEventListener("click", openGroupCreate);
$("#btn-group-join").addEventListener("click", () => openGroupJoin());
$("#btn-group-transfer-in").addEventListener("click", openGroupTransferIn);
$("#btn-group-settings").addEventListener("click", openGroupSettings);

// 招待リンク（…/#join=コード）から開いたときは参加画面を出す
function handleJoinLink() {
  const code = parseJoinHash(location.hash);
  if (!code) return;
  history.replaceState(null, "", location.pathname + location.search);
  showView("groups");
  openGroupJoin(code);
}
window.addEventListener("hashchange", handleJoinLink);

/* ================= 履歴 / 分析 ================= */
function renderHistory() {
  const part = ui.historyPart;

  // カレンダーに印を付ける日（部位フィルタを反映）
  const markers = new Set(
    Object.keys(state.workouts).filter(k =>
      (state.workouts[k] || []).some(en => (part === "ALL" || entryPart(en) === part) && en.sets.length))
  );
  if (part === "ALL" || part === "有酸素") {
    Object.keys(state.runs || {}).forEach(k => {
      if (runsForDay(k).length) markers.add(k);
    });
  }
  renderHistoryVolume(markers);

  // 部位タブ
  const tabs = $("#part-tabs");
  tabs.innerHTML = "";
  for (const p of ["ALL", ...state.parts]) {
    const b = el(`<button class="part-tab ${ui.historyPart === p ? "active" : ""}">${esc(p)}</button>`);
    b.addEventListener("click", () => { ui.historyPart = p; renderHistory(); });
    tabs.appendChild(b);
  }

  // モード切替
  document.querySelectorAll(".seg").forEach(s => {
    s.classList.toggle("active", s.dataset.mode === ui.historyMode);
    s.onclick = () => { ui.historyMode = s.dataset.mode; renderHistory(); };
  });
  $("#history-calendar-pane").hidden = ui.historyMode !== "calendar";
  $("#history-graph-pane").hidden = ui.historyMode !== "graph";

  if (ui.historyMode === "calendar") {
    renderHistoryDayDetail();
  } else {
    renderHistoryGraphs();
  }
}

// 履歴タブ上部のカレンダー・負荷量（旧ホームのヒーロー）
function renderHistoryVolume(markers) {
  const m = ui.historyMonth;
  renderCalendar($("#history-calendar"), m, {
    markers,
    selectedKey: ui.historySelected,
    title: `${MONTH_EN[m.getMonth()]} ${m.getFullYear()}`,
    onSelect: key => { ui.historySelected = key; renderHistory(); },
    onMonthChange: d => { ui.historyMonth = new Date(m.getFullYear(), m.getMonth() + d, 1); renderHistory(); },
  });

  const part = ui.historyPart;
  const today = todayKey();
  const v7 = rangeVolume(addDays(today, -6), today, part);
  const v28 = rangeVolume(addDays(today, -27), today, part);
  const vAll = totalVolume(part);
  const fmtT = v => `${(v / 1000).toFixed(1)} t`;
  $("#stat-vol-7d").textContent = fmtT(v7);
  $("#stat-vol-28d").textContent = fmtT(v28);
  $("#stat-vol-all").textContent = fmtT(vAll);
  const [car, bus, plane] = VOLUME_COMPARES;
  $("#stat-cmp-7d").textContent = `${car.icon} × ${(v7 / 1000 / car.tons).toFixed(1)}`;
  $("#stat-cmp-28d").textContent = `${bus.icon} × ${(v28 / 1000 / bus.tons).toFixed(1)}`;
  $("#stat-cmp-all").textContent = `${plane.icon} × ${(vAll / 1000 / plane.tons).toFixed(1)}`;

  // 週バー（今週〜5週前）
  const ws = weekStart(today);
  const weeks = [];
  for (let i = 0; i < 6; i++) {
    const start = addDays(ws, -7 * i);
    weeks.push({ label: i === 0 ? "今週" : `${i}週前`, v: rangeVolume(start, addDays(start, 6), part) });
  }
  const maxW = Math.max(...weeks.map(w => w.v), 1);
  $("#week-bars").innerHTML = weeks.map(w => `
    <div class="week-bar-row">
      <span class="lbl">${w.label}</span>
      <span class="bar-track"><span class="bar" style="width:${Math.round((w.v / maxW) * 100)}%"></span></span>
    </div>`).join("");

  // 実施日数（MONTHLY ARCHIVE）
  const monthPrefix = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`;
  $("#month-days").textContent = [...markers].filter(k => k.startsWith(monthPrefix)).length;
  $("#total-days").textContent = markers.size;
}

function renderHistoryDayDetail() {
  const wrap = $("#history-day-detail");
  wrap.innerHTML = "";
  if (!ui.historySelected) return;
  const entries = (state.workouts[ui.historySelected] || [])
    .filter(en => ui.historyPart === "ALL" || entryPart(en) === ui.historyPart);
  const runs = (ui.historyPart === "ALL" || ui.historyPart === "有酸素") ? runsForDay(ui.historySelected) : [];
  wrap.appendChild(el(`<h2 class="section-heading">${fmtDateJP(ui.historySelected)}</h2>`));
  if (!entries.length && !runs.length) {
    wrap.appendChild(el(`<div class="empty-note">この日の記録はありません</div>`));
    return;
  }
  for (const en of entries) {
    const card = el(`<div class="wo-card">
      <div class="wo-card-head">
        <span class="wo-card-name">${esc(entryName(en))}</span>
        <span class="wo-card-rm">RM : ${round1(bestRM(en)).toFixed(1)}kg</span>
      </div>
      ${en.sets.map((s, i) => `<div class="wo-set-line"><span class="idx">${i + 1}</span> ${Number(s.w) || 0} kg × ${Number(s.r) || 0} reps</div>`).join("")}
    </div>`);
    card.addEventListener("click", () => { ui.workoutDate = ui.historySelected; showView("workout"); });
    wrap.appendChild(card);
  }
  for (const run of runs) {
    const card = el(`<div class="wo-card run-history-card">
      <div class="wo-card-head">
        <span class="wo-card-name">🏃 ランニング ${round1(run.distance)} km</span>
        <span class="wo-card-rm">${formatPace(run.paceSec)} /km</span>
      </div>
      <div class="wo-set-line">所要時間 ${formatDuration(run.durationSec)}${run.memo ? ` · ${esc(run.memo)}` : ""}</div>
    </div>`);
    card.addEventListener("click", () => { ui.runDate = ui.historySelected; showView("running"); });
    wrap.appendChild(card);
  }
}

function renderHistoryGraphs() {
  // 週別負荷量（直近12週）
  const today = todayKey();
  const ws = weekStart(today);
  const bars = [];
  for (let i = 11; i >= 0; i--) {
    const start = addDays(ws, -7 * i);
    let v = 0;
    for (let d = 0; d < 7; d++) {
      v += dayVolume(addDays(start, d), ui.historyPart);
    }
    const sd = parseKey(start);
    bars.push({ label: `${sd.getMonth() + 1}/${sd.getDate()}`, value: v });
  }
  barChart($("#chart-volume"), bars, { unit: "kg" });

  const runBars = [];
  for (let i = 11; i >= 0; i--) {
    const start = addDays(ws, -7 * i);
    let distance = 0;
    for (let d = 0; d < 7; d++) distance += runDistance(addDays(start, d));
    const sd = parseKey(start);
    runBars.push({ label: `${sd.getMonth() + 1}/${sd.getDate()}`, value: round1(distance) });
  }
  barChart($("#chart-run-distance"), runBars, { unit: "km", color: "#2e9e5b" });

  // 種目別 推定1RM
  const sel = $("#chart-exercise-select");
  const exs = state.exercises.filter(e => ui.historyPart === "ALL" ? e.part !== STRETCH_PART : e.part === ui.historyPart);
  sel.innerHTML = exs.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join("");
  if (!sel.dataset.bound) {
    sel.dataset.bound = "1";
    sel.addEventListener("change", () => renderRMChart(sel.value));
  }
  if (exs.length) {
    if (![...sel.options].some(o => o.value === sel.value)) sel.value = exs[0].id;
    renderRMChart(sel.value);
  } else {
    $("#chart-rm").innerHTML = '<div class="chart-empty">種目がありません</div>';
  }
}

function renderRMChart(exerciseId) {
  const points = [];
  for (const key of Object.keys(state.workouts).sort()) {
    for (const en of state.workouts[key]) {
      if (en.exerciseId !== exerciseId) continue;
      const rm = bestRM(en);
      if (rm > 0) {
        const d = parseKey(key);
        points.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, value: round1(rm) });
      }
    }
  }
  lineChart($("#chart-rm"), points.slice(-20), { unit: "kg" });
}

/* ================= ランニング ================= */
function currentRunInput() {
  const distance = Number($("#run-distance").value) || 0;
  const hours = Math.max(0, Number($("#run-hours").value) || 0);
  const minutes = Math.min(59, Math.max(0, Number($("#run-minutes").value) || 0));
  const seconds = Math.min(59, Math.max(0, Number($("#run-seconds").value) || 0));
  const durationSec = hours * 3600 + minutes * 60 + seconds;
  return { distance, durationSec, paceSec: distance ? durationSec / distance : 0 };
}

function currentRunDraft() {
  return {
    distance: $("#run-distance").value,
    hours: $("#run-hours").value,
    minutes: $("#run-minutes").value,
    seconds: $("#run-seconds").value,
    memo: $("#run-memo").value,
  };
}

function rememberRunDraft() {
  const draft = currentRunDraft();
  if (Object.values(draft).some(value => value !== "")) ui.runDrafts[ui.runDate] = draft;
  else delete ui.runDrafts[ui.runDate];
}

function contextualRunningTip(run) {
  const distance = Number(run?.distance) || 0;
  const durationSec = Number(run?.durationSec) || 0;
  const paceSec = Number(run?.paceSec) || 0;
  if (distance >= 10 || durationSec >= 3600) {
    return { kind: "豆知識", text: "長めの距離では前半を少し抑える。後半に姿勢と呼吸を保ちやすくなる。" };
  }
  if (paceSec > 0 && paceSec <= 330) {
    return { kind: "フォーム", text: "速いペースほど肩と手に力が入りやすい。息を吐くたびに上半身をゆるめる。" };
  }
  if (paceSec >= 420) {
    return { kind: "フォーム", text: "ゆっくり走る日は歩幅を欲張らず、会話できる呼吸と静かな着地を保つ。" };
  }
  if (paceSec > 0) {
    return { kind: "フォーム", text: "足を前へ伸ばすより、体の真下に近い位置へ置く意識を優先する。" };
  }
  return null;
}

function runningTipSeed(key) {
  return [...key].reduce((seed, char) => ((seed * 31) + char.charCodeAt(0)) >>> 0, 0);
}

function updateRunTip() {
  const badge = $("#run-tip-badge");
  const text = $("#run-tip-text");
  if (!badge || !text) return;

  const input = currentRunInput();
  const hasCompleteInput = input.distance > 0 && input.durationSec > 0;
  const dayRuns = runsForDay(ui.runDate);
  const latestRun = dayRuns.length ? dayRuns[dayRuns.length - 1] : null;
  const contextualTip = contextualRunningTip(hasCompleteInput ? input : latestRun);

  let tip = null;
  if (contextualTip && ui.runTipOffset === 0) {
    tip = contextualTip;
  } else {
    const adjustment = contextualTip ? Math.max(0, ui.runTipOffset - 1) : ui.runTipOffset;
    const index = (runningTipSeed(ui.runDate) + adjustment) % RUNNING_TIPS.length;
    tip = RUNNING_TIPS[index];
  }

  badge.textContent = tip.kind;
  badge.classList.toggle("trivia", tip.kind === "豆知識");
  text.textContent = tip.text;
}

function updateRunPacePreview() {
  const { distance, durationSec, paceSec } = currentRunInput();
  $("#run-pace-preview").textContent = distance > 0 && durationSec > 0
    ? `平均ペース ${formatPace(paceSec)} /km`
    : "平均ペース — /km";
  updateRunTip();
}

function renderRunRow(key, run, { showDate = false } = {}) {
  const row = el(`<div class="run-log-row">
    <div class="run-log-main">
      ${showDate ? `<span class="run-log-date">${fmtDateJP(key)}</span>` : ""}
      <strong>${formatDistance(run.distance)} km</strong>
      <span>${formatDuration(run.durationSec)} · ${formatPace(run.paceSec)} /km</span>
      ${run.memo ? `<small>${esc(run.memo)}</small>` : ""}
    </div>
    <button class="del-btn" title="削除">✕</button>
  </div>`);
  row.querySelector(".del-btn").addEventListener("click", () => {
    if (!confirm(`${fmtDateJP(key)} のランニング記録を削除しますか？`)) return;
    const records = runsForDay(key);
    const index = records.findIndex(item => item.id === run.id);
    if (index >= 0) records.splice(index, 1);
    if (!records.length) delete state.runs[key];
    save(); renderRunning();
    toast("ランニング記録を削除しました");
  });
  return row;
}

function renderRunning() {
  const draft = ui.runDrafts[ui.runDate] || {};
  $("#run-date-label").textContent = fmtDateJP(ui.runDate);
  $("#run-distance").value = draft.distance || "";
  $("#run-hours").value = draft.hours || "";
  $("#run-minutes").value = draft.minutes || "";
  $("#run-seconds").value = draft.seconds || "";
  $("#run-memo").value = draft.memo || "";
  updateRunPacePreview();

  const week = weekStart(ui.runDate);
  let weekDistance = 0;
  for (let i = 0; i < 7; i++) weekDistance += runDistance(addDays(week, i));
  const monthPrefix = ui.runDate.slice(0, 7);
  const monthDistance = Object.keys(state.runs || {})
    .filter(key => key.startsWith(monthPrefix))
    .reduce((sum, key) => sum + runDistance(key), 0);
  $("#run-stats").innerHTML = `
    <div class="run-stat"><span>今週</span><strong>${round1(weekDistance)} km</strong></div>
    <div class="run-stat"><span>今月</span><strong>${round1(monthDistance)} km</strong></div>`;

  const dayList = $("#run-day-list");
  dayList.innerHTML = "";
  const dayRuns = runsForDay(ui.runDate);
  if (!dayRuns.length) dayList.innerHTML = '<div class="chart-empty">この日の記録はありません</div>';
  dayRuns.forEach(run => dayList.appendChild(renderRunRow(ui.runDate, run)));
  $("#btn-run-share").hidden = !dayRuns.length;

  const history = Object.keys(state.runs || {}).sort().reverse()
    .flatMap(key => runsForDay(key).slice().reverse().map(run => ({ key, run })))
    .filter(item => item.key !== ui.runDate || !dayRuns.some(run => run.id === item.run.id))
    .slice(0, 20);
  const historyList = $("#run-history-list");
  historyList.innerHTML = "";
  if (!history.length) historyList.innerHTML = '<div class="chart-empty">過去の記録はありません</div>';
  history.forEach(({ key, run }) => historyList.appendChild(renderRunRow(key, run, { showDate: true })));
}

["#run-distance", "#run-hours", "#run-minutes", "#run-seconds"].forEach(selector => {
  $(selector).addEventListener("input", () => {
    rememberRunDraft();
    updateRunPacePreview();
  });
  $(selector).addEventListener("focus", e => e.target.select());
});
$("#run-memo").addEventListener("input", rememberRunDraft);
$("#btn-next-run-tip").addEventListener("click", () => {
  ui.runTipOffset += 1;
  updateRunTip();
});
$("#btn-running-guide").addEventListener("click", () => {
  rememberRunDraft();
  showViewAndFocus("running-guide", "#running-guide-title");
});
$("#btn-running-guide-back").addEventListener("click", () => showViewAndFocus("running", "#btn-running-guide"));
$("#btn-running-guide-done").addEventListener("click", () => showViewAndFocus("running", "#btn-running-guide"));
/* ================= 腹筋トレーニング（15種目・15分） ================= */
const CORE_STEPS = coreSessionSteps();
let coreSession = null; // { step, remain, endsAt, running, timerId }

function coreCardHTML(exercise) {
  return `<article class="core-card">
    <span class="core-card-no" aria-hidden="true">${String(exercise.no).padStart(2, "0")}</span>
    <div class="core-card-head">
      <h3>${esc(exercise.name)}</h3>
      <span class="core-tag">${esc(coreTargetsLabel(exercise))}</span>
    </div>
    <div class="core-card-fig" aria-hidden="true">${CORE_PATTERNS[exercise.pattern]}</div>
    <p class="core-card-how">${esc(exercise.how)}</p>
    <p class="core-card-point"><span>コツ</span>${esc(exercise.point)}</p>
  </article>`;
}

function renderCore() {
  $("#core-lead").textContent = CORE_GUIDE.lead;
  const cautions = $("#core-cautions");
  if (!cautions.childElementCount) {
    cautions.innerHTML = CORE_GUIDE.cautions.map(text => `<li>${esc(text)}</li>`).join("");
  }
  $("#core-filters").innerHTML = ["ALL", ...CORE_TARGETS].map(target => `
    <button type="button" class="core-filter" data-target="${esc(target)}" aria-pressed="${target === ui.coreFilter}">
      ${esc(coreTargetLabel(target))}
    </button>`).join("");
  const items = coreMenuForTarget(ui.coreFilter);
  $("#core-count").textContent = `${items.length}種目を表示 / 全${CORE_MENU.length}種目`;
  $("#core-list").innerHTML = items.map(coreCardHTML).join("");
  if (coreSession) renderCoreSession();
}

function coreRemainingSec() {
  if (!coreSession) return coreSessionTotalSec();
  return CORE_STEPS.slice(coreSession.step)
    .reduce((sum, step, offset) => sum + (offset === 0 ? coreSession.remain : step.seconds), 0);
}

function renderCoreSession() {
  if (!coreSession) return;
  const step = CORE_STEPS[coreSession.step];
  const exercise = CORE_MENU[step.index];
  const next = CORE_MENU[step.index + 1];
  $("#core-session").hidden = false;
  $("#core-session-remaining").textContent = coreClock(coreRemainingSec());
  $("#core-timer-value").textContent = String(coreSession.remain);
  const phase = $("#core-session-phase");
  phase.textContent = step.kind === "work" ? "実施" : "休憩";
  phase.classList.toggle("rest", step.kind === "rest");
  $("#core-session-no").textContent = String(exercise.no).padStart(2, "0");
  $("#core-session-name").textContent = exercise.name;
  $("#core-session-target").textContent = coreTargetsLabel(exercise);
  $("#core-session-how").textContent = step.kind === "work"
    ? exercise.how
    : next
      ? `休憩。次は「${next.name}」`
      : "最後の休憩です。ここまでできたら完了を押しましょう。";
  $("#core-session-count").textContent = `種目 ${exercise.no} / ${CORE_MENU.length}`;
  $("#core-progress-fill").style.width = `${((coreSession.step + 1) / CORE_STEPS.length) * 100}%`;
  $("#btn-core-session-toggle").textContent = coreSession.running ? "一時停止" : "再開";
  const workLeft = CORE_STEPS.slice(coreSession.step + 1).some(item => item.kind === "work");
  $("#btn-core-session-next").textContent = workLeft ? "次の種目へ ›" : "完了";
  $("#btn-core-session-prev").disabled = step.index === 0;
}

function coreTimerStart() {
  if (!coreSession) return;
  clearInterval(coreSession.timerId);
  coreSession.timerId = setInterval(coreSessionTick, 250);
}

function coreTimerStop() {
  if (!coreSession) return;
  clearInterval(coreSession.timerId);
  coreSession.timerId = null;
}

function startCoreSession() {
  stopCoreSession({ silent: true });
  coreSession = {
    step: 0,
    remain: CORE_STEPS[0].seconds,
    endsAt: Date.now() + CORE_STEPS[0].seconds * 1000,
    running: true,
    timerId: null,
  };
  renderCoreSession();
  coreTimerStart();
  $("#core-session").scrollIntoView({ block: "start", behavior: "smooth" });
  $("#btn-core-session-toggle").focus({ preventScroll: true });
}

function stopCoreSession({ silent = false } = {}) {
  if (!coreSession) return;
  coreTimerStop();
  coreSession = null;
  const panel = $("#core-session");
  if (panel) panel.hidden = true;
  if (!silent) toast("ガイドを終了しました");
}

function toggleCoreSession() {
  if (!coreSession) return;
  if (coreSession.running) {
    coreSession.remain = Math.max(1, Math.ceil((coreSession.endsAt - Date.now()) / 1000));
    coreSession.running = false;
    coreTimerStop();
  } else {
    coreSession.running = true;
    coreSession.endsAt = Date.now() + coreSession.remain * 1000;
    coreTimerStart();
  }
  renderCoreSession();
}

function coreSessionTick() {
  if (!coreSession?.running) return;
  const remain = Math.ceil((coreSession.endsAt - Date.now()) / 1000);
  if (remain > 0) {
    if (remain !== coreSession.remain) {
      coreSession.remain = remain;
      renderCoreSession();
    }
    return;
  }
  // 実施 → 休憩 → 次の種目。最後の種目が終わったら完了
  if (coreSession.step >= CORE_STEPS.length - 1) {
    finishCoreSession();
    return;
  }
  coreSession.step += 1;
  coreSession.remain = CORE_STEPS[coreSession.step].seconds;
  coreSession.endsAt = Date.now() + coreSession.remain * 1000;
  renderCoreSession();
}

function nextCoreExercise() {
  if (!coreSession) return;
  let next = coreSession.step + 1;
  // 休憩は自動で進むため、「次の種目へ」は休憩を飛ばして実施から始める
  while (next < CORE_STEPS.length && CORE_STEPS[next].kind === "rest") next += 1;
  if (next >= CORE_STEPS.length) {
    finishCoreSession();
    return;
  }
  coreSession.step = next;
  coreSession.remain = CORE_STEPS[next].seconds;
  coreSession.endsAt = Date.now() + coreSession.remain * 1000;
  coreSession.running = true;
  coreTimerStart();
  renderCoreSession();
}

// 指定ステップの先頭へ移動する（実施フェーズは40秒、休憩は20秒から）
function jumpCoreStep(step, { run = true } = {}) {
  if (!coreSession) return;
  coreSession.step = step;
  coreSession.remain = CORE_STEPS[step].seconds;
  coreSession.endsAt = Date.now() + coreSession.remain * 1000;
  coreSession.running = run;
  if (run) coreTimerStart();
  else coreTimerStop();
  renderCoreSession();
}

// 前の種目の実施フェーズ先頭へ戻る（種目1のときは何もしない）
function prevCoreExercise() {
  if (!coreSession) return;
  const current = CORE_STEPS[coreSession.step];
  if (current.index === 0) return;
  jumpCoreStep((current.index - 1) * 2);
}

// タイマーを最初（種目1・残り15:00・実施フェーズ先頭）へ戻して一時停止する
function restartCoreSession() {
  if (!coreSession) return;
  jumpCoreStep(0, { run: false });
  toast("最初から 15:00 に戻しました");
}

function finishCoreSession() {
  stopCoreSession({ silent: true });
  toast("15種目 完了！おつかれさまでした");
  $("#core-list").scrollIntoView({ block: "start", behavior: "smooth" });
}

$("#btn-core-back").addEventListener("click", () => showViewAndFocus(ui.coreFrom === "picker" ? "picker" : "home", ui.coreFrom === "picker" ? "#picker-date-label" : "#btn-entry-weight"));
$("#btn-core-start").addEventListener("click", startCoreSession);
$("#btn-core-session-close").addEventListener("click", () => stopCoreSession());
$("#btn-core-session-restart").addEventListener("click", restartCoreSession);
$("#btn-core-session-prev").addEventListener("click", prevCoreExercise);
$("#btn-core-session-toggle").addEventListener("click", toggleCoreSession);
$("#btn-core-session-next").addEventListener("click", nextCoreExercise);
$("#core-filters").addEventListener("click", event => {
  const button = event.target.closest("[data-target]");
  if (!button) return;
  ui.coreFilter = button.dataset.target;
  renderCore();
  $(`#core-filters [data-target="${ui.coreFilter}"]`)?.focus({ preventScroll: true });
});
$("#run-prev").addEventListener("click", () => {
  ui.runDate = addDays(ui.runDate, -1);
  ui.runTipOffset = 0;
  renderRunning();
});
$("#run-next").addEventListener("click", () => {
  ui.runDate = addDays(ui.runDate, 1);
  ui.runTipOffset = 0;
  renderRunning();
});
$("#btn-save-run").addEventListener("click", () => {
  const { distance, durationSec, paceSec } = currentRunInput();
  if (distance <= 0) { toast("距離を入力してください"); return; }
  if (durationSec <= 0) { toast("所要時間を入力してください"); return; }
  if (!state.runs[ui.runDate]) state.runs[ui.runDate] = [];
  state.runs[ui.runDate].push({
    id: uid(),
    distance: Math.round(distance * 100) / 100,
    durationSec,
    paceSec,
    memo: $("#run-memo").value.trim(),
  });
  save();
  delete ui.runDrafts[ui.runDate];
  ui.runTipOffset = 0;
  renderRunning();
  toast("ランニングを記録しました");
});

/* ================= キックボクシング ================= */
function renderKickboxing() {
  $("#kickboxing-date").textContent = fmtDateJP(ui.kickboxingDate);
  const list = $("#kickboxing-list");
  list.replaceChildren();
  const entries = state.kickboxing[ui.kickboxingDate] || [];
  if (!entries.length) list.append(el('<p class="chart-empty">この日の練習記録はありません</p>'));
  entries.forEach((entry, i) => {
    const card = el(`<article class="card">
      <h3 class="card-title">練習 ${i + 1}</h3>
      ${entry.practice ? `<p class="kickboxing-note">${esc(entry.practice)}</p>` : ""}
      ${entry.feedback ? `<p class="kickboxing-note"><strong>フィードバック</strong><br>${esc(entry.feedback)}</p>` : ""}
      <button type="button" class="btn-outline">${entry.videoName ? "動画・記録を開く" : "記録を編集"}</button>
    </article>`);
    card.querySelector("button").addEventListener("click", () => openKickboxingRecord(entry));
    list.append(card);
  });
}

for (const [button, offset] of [["#kickboxing-prev", -1], ["#kickboxing-next", 1]]) {
  $(button).addEventListener("click", () => {
    ui.kickboxingDate = addDays(ui.kickboxingDate, offset);
    renderKickboxing();
  });
}
$("#btn-add-kickboxing").addEventListener("click", () => openKickboxingRecord());

async function openKickboxingRecord(entry) {
  const date = ui.kickboxingDate;
  const originalState = state;
  const form = el(`<form>
    <h3>キックボクシング · ${fmtDateJP(date)}</h3>
    <div id="kickboxing-preview"></div>
    <label>練習動画（任意・250MBまで）
      <input class="input" name="video" type="file" accept="video/*">
    </label>
    <label>練習内容
      <textarea class="input" name="practice" rows="3" maxlength="4000" placeholder="ミット打ち、スパーリングなど">${esc(entry?.practice || "")}</textarea>
    </label>
    <label>フィードバック・次回の課題
      <textarea class="input" name="feedback" rows="4" maxlength="4000" placeholder="コーチからの助言、自分で気づいた点など">${esc(entry?.feedback || "")}</textarea>
    </label>
    <div class="modal-actions">
      <button type="button" class="btn-ghost">閉じる</button>
      <button type="submit" class="btn-primary">保存する</button>
    </div>
  </form>`);
  openModal("").append(form);
  const isOpen = () => form.isConnected && !$("#modal-backdrop").hidden;
  form.querySelector(".btn-ghost").addEventListener("click", closeModal);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (state !== originalState) {
      toast("記録が更新されました。開き直してください");
      return;
    }
    const file = form.elements.video.files[0];
    const practice = form.elements.practice.value.trim();
    const feedback = form.elements.feedback.value.trim();
    if (!file && !entry?.videoKey && !practice && !feedback) {
      toast("動画かメモを追加してください");
      return;
    }
    const error = file && videoFileError(file);
    if (error) { toast(error); return; }
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    const videoKey = file ? `kickboxing-${uid()}` : entry?.videoKey;
    try {
      if (file) await saveExerciseVideo(videoKey, file);
      if (!isOpen() || state !== originalState) {
        if (file) await deleteExerciseVideo(videoKey);
        if (isOpen()) toast("記録が更新されました。開き直してください");
        return;
      }
      const previous = state.kickboxing[date];
      const record = { id: entry?.id || uid(), practice, feedback };
      if (videoKey) Object.assign(record, { videoKey, videoName: file?.name || entry.videoName });
      state.kickboxing[date] = entry
        ? (previous || []).map(item => item.id === entry.id ? record : item)
        : [...(previous || []), record];
      if (!save()) {
        if (previous) state.kickboxing[date] = previous;
        else delete state.kickboxing[date];
        if (file) await deleteExerciseVideo(videoKey);
        toast("保存できませんでした。端末の空き容量を確認してください");
        return;
      }
      if (file && entry?.videoKey) deleteExerciseVideo(entry.videoKey).catch(console.warn);
      closeModal();
      renderKickboxing();
      toast("練習記録を保存しました");
    } catch (error) {
      console.warn(error);
      toast("動画を保存できませんでした。端末の空き容量を確認してください");
    } finally {
      button.disabled = false;
    }
  });
  if (entry?.videoKey) {
    const preview = form.querySelector("#kickboxing-preview");
    try {
      const video = await getExerciseVideo(entry.videoKey);
      if (!isOpen()) return;
      if (video) {
        activeVideoUrl = URL.createObjectURL(video);
        preview.append(el(`<video class="form-video" src="${activeVideoUrl}" controls playsinline preload="metadata"></video>`));
      } else {
        preview.textContent = "登録した動画は保存元の端末で再生できます";
      }
    } catch {
      if (isOpen()) preview.textContent = "動画を読み込めませんでした";
    }
  }
}

/* ================= 食事 ================= */
const SMOOTHIE = {
  name: "朝のスムージー",
  note: "バナナ 1本\nベリー 2〜3g\nアーモンドミルク（量は任意で入力）\nクレアチン スプーン山盛り1杯",
};
const MALATANG = { name: "マーラータン（麻辣湯）", note: "" };
const STEAK = { name: "ステーキ", note: "" };
function renderMeals() {
  $("#meal-date-label").textContent = fmtDateJP(ui.mealDate);

  const tot = mealDayTotals(ui.mealDate);
  const tg = state.targets;
  $("#meal-totals").innerHTML = `
    <div class="kcal-line" style="font-size:1.15rem;font-weight:800;margin-bottom:8px">
      ${Math.round(tot.kcal)} kcal <small style="font-weight:400;color:#888">/ ${tg.kcal} kcal（残り ${Math.max(0, Math.round(tg.kcal - tot.kcal))} kcal）</small>
    </div>
    ${macroBars(tot, tg)}`;

  const wrap = $("#meal-sections");
  wrap.innerHTML = "";
  const day = state.meals[ui.mealDate] || {};
  for (const mt of MEAL_TYPES) {
    const items = day[mt.key] || [];
    const kcal = items.reduce((a, i) => a + i.kcal, 0);
    const sec = el(`<div class="meal-section">
      <div class="meal-section-head"><span>${mt.icon} ${mt.label}</span><span class="kcal">${Math.round(kcal)} kcal</span></div>
    </div>`);
    items.forEach((item, i) => {
      const row = el(`<div class="meal-item">
        <span class="m-name">${esc(item.name)}${item.grams ? ` <small style="color:#999">${item.grams}g</small>` : ""}${item.note ? `<small class="meal-item-note">${esc(item.note)}</small>` : ""}</span>
        <span class="m-detail">${item.nutritionUnknown ? "栄養値未入力" : `${Math.round(item.kcal)}kcal P${round1(item.p)} F${round1(item.f)} C${round1(item.c)}`}</span>
        <button class="del-btn" title="削除">✕</button>
      </div>`);
      row.querySelector(".del-btn").addEventListener("click", () => {
        items.splice(i, 1);
        if (!items.length) delete day[mt.key];
        if (!Object.keys(day).length) delete state.meals[ui.mealDate];
        save(); renderMeals();
      });
      sec.appendChild(row);
    });
    const presets = el('<div class="meal-preset-actions"></div>');
    for (const preset of mt.key === "breakfast" ? [SMOOTHIE, MALATANG, STEAK] : [MALATANG, STEAK]) {
      const button = el(`<button type="button" class="btn-outline">＋ ${esc(preset.name)}</button>`);
      button.addEventListener("click", () => openManualFoodModal(mt, preset));
      presets.append(button);
    }
    sec.appendChild(presets);
    const addRow = el(`<div class="meal-add-row"><button>＋ 食品を追加</button></div>`);
    addRow.querySelector("button").addEventListener("click", () => openFoodModal(mt));
    sec.appendChild(addRow);
    wrap.appendChild(sec);
  }
}

$("#meal-prev").addEventListener("click", () => { ui.mealDate = addDays(ui.mealDate, -1); renderMeals(); });
$("#meal-next").addEventListener("click", () => { ui.mealDate = addDays(ui.mealDate, 1); renderMeals(); });

function allFoods() {
  return [...state.customFoods, ...FOOD_DB];
}

function openFoodModal(mt) {
  const box = openModal(`
    <h3>${mt.icon} ${mt.label}に追加</h3>
    <input type="text" id="food-search" class="input" placeholder="食品を検索（例: 鶏むね）">
    <div class="food-search-list" id="food-list"></div>
    <div class="modal-actions">
      <button class="btn-ghost" id="food-cancel">キャンセル</button>
      <button class="btn-primary" id="food-manual">手入力で追加</button>
    </div>`);
  const listEl = box.querySelector("#food-list");
  const renderList = q => {
    const foods = allFoods().filter(f => !q || f.name.toLowerCase().includes(q.toLowerCase()));
    listEl.innerHTML = "";
    if (!foods.length) { listEl.innerHTML = '<div class="chart-empty">見つかりません</div>'; return; }
    foods.slice(0, 60).forEach(f => {
      const row = el(`<button class="food-row">
        <span>${esc(f.name)}</span>
        <span class="f-detail">${Math.round(f.kcal * f.unit / 100)}kcal / ${f.unit}g</span>
      </button>`);
      row.addEventListener("click", () => openPortionModal(mt, f));
      listEl.appendChild(row);
    });
  };
  box.querySelector("#food-search").addEventListener("input", e => renderList(e.target.value.trim()));
  box.querySelector("#food-cancel").addEventListener("click", closeModal);
  box.querySelector("#food-manual").addEventListener("click", () => openManualFoodModal(mt));
  renderList("");
  box.querySelector("#food-search").focus();
}

function openPortionModal(mt, food) {
  const box = openModal(`
    <h3>${esc(food.name)}</h3>
    <div class="form-row">
      <label>量 (g)<input type="number" id="portion-g" class="input" inputmode="decimal" value="${food.unit}" min="0"></label>
    </div>
    <div class="rm-result" id="portion-out"></div>
    <p class="hint">100gあたり: ${food.kcal}kcal / P${food.p} F${food.f} C${food.c}</p>
    <div class="modal-actions">
      <button class="btn-ghost" id="portion-cancel">戻る</button>
      <button class="btn-primary" id="portion-ok">追加する</button>
    </div>`);
  const gIn = box.querySelector("#portion-g");
  const calc = () => {
    const g = Number(gIn.value) || 0;
    const k = g / 100;
    return { kcal: food.kcal * k, p: food.p * k, f: food.f * k, c: food.c * k, g };
  };
  const update = () => {
    const v = calc();
    box.querySelector("#portion-out").innerHTML =
      `${Math.round(v.kcal)} kcal <span style="font-size:.9rem;color:#666">P ${round1(v.p)}g / F ${round1(v.f)}g / C ${round1(v.c)}g</span>`;
  };
  gIn.addEventListener("input", update);
  box.querySelector("#portion-cancel").addEventListener("click", () => openFoodModal(mt));
  box.querySelector("#portion-ok").addEventListener("click", () => {
    const v = calc();
    if (!v.g) { toast("量を入力してください"); return; }
    addMealItem(mt.key, {
      id: uid(), name: food.name, grams: v.g,
      kcal: round1(v.kcal), p: round1(v.p), f: round1(v.f), c: round1(v.c),
    });
    closeModal();
  });
  update();
  gIn.select();
}

function openManualFoodModal(mt, preset = null) {
  const box = openModal(`
    <h3>手入力で追加（${mt.label}）</h3>
    <div class="form-row wrap">
      <label style="flex-basis:100%">名前<input type="text" id="mf-name" class="input" placeholder="例: コンビニ弁当"></label>
      ${preset ? '<label style="flex-basis:100%">材料・量のメモ<textarea id="mf-note" class="input" rows="4" placeholder="部位・具材など"></textarea></label>' : ""}
      <label>カロリー (kcal)<input type="number" id="mf-kcal" class="input" inputmode="decimal"></label>
      <label>タンパク質 (g)<input type="number" id="mf-p" class="input" inputmode="decimal"></label>
      <label>脂質 (g)<input type="number" id="mf-f" class="input" inputmode="decimal"></label>
      <label>炭水化物 (g)<input type="number" id="mf-c" class="input" inputmode="decimal"></label>
      <label>量 (g・任意)<input type="number" id="mf-g" class="input" inputmode="decimal"></label>
    </div>
    ${preset ? '<p class="hint">栄養値はわかる分だけ入力できます。空欄は集計に含めません。</p>' : `<label style="font-size:.85rem;display:flex;gap:6px;align-items:center">
      <input type="checkbox" id="mf-save"> 食品リストに保存する（量gの入力が必要）
    </label>`}
    <div class="modal-actions">
      <button class="btn-ghost" id="mf-cancel">戻る</button>
      <button class="btn-primary" id="mf-ok">追加する</button>
    </div>`);
  if (preset) {
    box.querySelector("#mf-name").value = preset.name;
    box.querySelector("#mf-note").value = preset.note;
  }
  box.querySelector("#mf-cancel").addEventListener("click", () => preset ? closeModal() : openFoodModal(mt));
  box.querySelector("#mf-ok").addEventListener("click", () => {
    const name = box.querySelector("#mf-name").value.trim();
    const kcal = Number(box.querySelector("#mf-kcal").value) || 0;
    const p = Number(box.querySelector("#mf-p").value) || 0;
    const f = Number(box.querySelector("#mf-f").value) || 0;
    const c = Number(box.querySelector("#mf-c").value) || 0;
    const g = Number(box.querySelector("#mf-g").value) || 0;
    if (!name) { toast("名前を入力してください"); return; }
    const item = { id: uid(), name, grams: g || null, kcal, p, f, c };
    if (preset) {
      item.note = box.querySelector("#mf-note").value.trim();
      item.nutritionUnknown = ["#mf-kcal", "#mf-p", "#mf-f", "#mf-c"]
        .every(id => box.querySelector(id).value === "");
    }
    addMealItem(mt.key, item);
    if (box.querySelector("#mf-save")?.checked && g > 0) {
      const k = 100 / g;
      state.customFoods.unshift({
        name, kcal: round1(kcal * k), p: round1(p * k), f: round1(f * k), c: round1(c * k), unit: g,
      });
      save();
      toast("食品リストに保存しました");
    }
    closeModal();
  });
}

function addMealItem(typeKey, item) {
  if (!state.meals[ui.mealDate]) state.meals[ui.mealDate] = {};
  if (!state.meals[ui.mealDate][typeKey]) state.meals[ui.mealDate][typeKey] = [];
  state.meals[ui.mealDate][typeKey].push(item);
  save();
  renderMeals();
  toast(`${item.name} を追加しました`);
}

/* ================= 体組成 ================= */
function renderBody() {
  const today = todayKey();
  const rec = state.body[today];
  const keys = Object.keys(state.body).sort();
  const lastRec = keys.length ? state.body[keys[keys.length - 1]] : null;
  $("#body-weight").value = rec?.weight ?? lastRec?.weight ?? "";
  $("#body-fat").value = rec?.fat ?? "";

  const wPoints = keys.slice(-30).filter(k => state.body[k].weight != null).map(k => {
    const d = parseKey(k);
    return { label: `${d.getMonth() + 1}/${d.getDate()}`, value: state.body[k].weight };
  });
  lineChart($("#chart-weight"), wPoints, { color: "#e8332a", unit: "kg" });

  const fPoints = keys.slice(-30).filter(k => state.body[k].fat != null).map(k => {
    const d = parseKey(k);
    return { label: `${d.getMonth() + 1}/${d.getDate()}`, value: state.body[k].fat };
  });
  lineChart($("#chart-fat"), fPoints, { color: "#3f51b5", unit: "%" });

  const list = $("#body-log-list");
  list.innerHTML = "";
  const recent = keys.slice(-14).reverse();
  if (!recent.length) list.innerHTML = '<div class="chart-empty">記録がありません</div>';
  for (const k of recent) {
    const r = state.body[k];
    const row = el(`<div class="body-log-row">
      <span class="d">${fmtDateJP(k)}</span>
      <span>${r.weight != null ? r.weight + " kg" : "–"} / ${r.fat != null ? r.fat + " %" : "–"}</span>
      <button class="del-btn">✕</button>
    </div>`);
    row.querySelector(".del-btn").addEventListener("click", () => {
      if (!confirm(`${fmtDateJP(k)} の記録を削除しますか？`)) return;
      delete state.body[k];
      save(); renderBody();
    });
    list.appendChild(row);
  }
}

$("#btn-save-body").addEventListener("click", () => {
  const w = $("#body-weight").value;
  const f = $("#body-fat").value;
  if (w === "" && f === "") { toast("体重か体脂肪率を入力してください"); return; }
  state.body[todayKey()] = {
    weight: w === "" ? null : Number(w),
    fat: f === "" ? null : Number(f),
  };
  save(); renderBody();
  toast("体組成を記録しました");
});

/* ================= 設定 ================= */
let cloudStatus = getCloudStatus();

function updateCloudUI(nextStatus = getCloudStatus()) {
  cloudStatus = nextStatus;
  const badge = $("#cloud-badge");
  const statusText = $("#cloud-status");
  const login = $("#cloud-login");
  const connected = $("#cloud-connected");
  if (!badge || !statusText || !login || !connected) return;

  badge.textContent = nextStatus.phase === "conflict"
    ? "要確認"
    : nextStatus.phase === "pending"
      ? "同期待ち"
      : nextStatus.phase === "error"
        ? "同期失敗"
        : nextStatus.connected
          ? nextStatus.busy ? "同期中" : "同期済み"
          : nextStatus.available ? "未ログイン" : "利用不可";
  badge.classList.toggle("connected", nextStatus.connected);
  badge.classList.toggle("error", !nextStatus.available || nextStatus.phase === "conflict");
  statusText.textContent = nextStatus.message || "";
  statusText.classList.toggle("error", /失敗|できません|正しくありません|選択してください/.test(nextStatus.message || ""));
  login.hidden = nextStatus.connected;
  connected.hidden = !nextStatus.connected;
  $("#cloud-account").textContent = nextStatus.connected
    ? `${nextStatus.email} で接続中`
    : "";

  const lastAdvice = nextStatus.lastAdvice;
  $("#last-advice").textContent = lastAdvice?.advice_date
    ? `前回の自動送信：${lastAdvice.advice_date}（履歴分析）`
    : "自動送信の履歴はまだありません";

  const lastSync = $("#last-sync");
  if (lastSync) {
    const synced = nextStatus.lastSyncedAt ? new Date(nextStatus.lastSyncedAt) : null;
    lastSync.textContent = synced && !Number.isNaN(synced.getTime())
      ? `最終同期：${synced.toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" })}`
      : "最終同期：まだありません";
  }

  const aiState = $("#ai-storage-state");
  if (aiState) {
    aiState.textContent = nextStatus.connected
      ? "クラウド接続済み。保存した履歴をAIが読み取れます。"
      : "端末内だけに保存中です。下のログインを1回行うと、AIから読み取れるようになります。";
    aiState.classList.toggle("ready", nextStatus.connected);
  }

  ["#btn-cloud-connect", "#btn-cloud-sync", "#btn-ai-sync", "#btn-test-advice", "#btn-cloud-disconnect", "#btn-save-advice"]
    .forEach(selector => {
      const button = $(selector);
      if (button) button.disabled = !!nextStatus.busy || !nextStatus.available;
    });
}

function renderSettings() {
  $("#target-kcal").value = state.targets.kcal;
  $("#target-p").value = state.targets.p;
  $("#target-f").value = state.targets.f;
  $("#target-c").value = state.targets.c;
  $("#advice-weaknesses").value = state.advice?.weaknesses || "";
  $("#advice-time").value = state.advice?.notificationTime || "08:00";
  $("#advice-enabled").checked = state.advice?.notificationEnabled !== false;
  $("#cloud-email").value = state.advice?.accountEmail || "";
  updateCloudUI(cloudStatus);
}

$("#btn-settings-back").addEventListener("click", () => showView("home"));

$("#btn-save-targets").addEventListener("click", () => {
  state.targets = {
    kcal: Number($("#target-kcal").value) || 0,
    p: Number($("#target-p").value) || 0,
    f: Number($("#target-f").value) || 0,
    c: Number($("#target-c").value) || 0,
  };
  save();
  toast("目標を保存しました");
});

$("#btn-ai-sync").addEventListener("click", async () => {
  if (!cloudStatus.connected) {
    toast("先に下のログインからクラウドへ接続してください");
    $("#cloud-email").focus();
    return;
  }
  try {
    await syncCloudNow(state);
    toast("AIが読める最新状態に更新しました");
  } catch (error) {
    console.error(error);
    toast("更新に失敗しました。記録は端末に残っています");
  }
});

$("#btn-ai-copy").addEventListener("click", async () => {
  const text = formatAIContext(state);
  try {
    await navigator.clipboard.writeText(text);
    toast("直近180日分のAI用データをコピーしました");
  } catch (error) {
    console.error(error);
    const blob = new Blob([text], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `kintore-ai-${todayKey()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast("AI用データを保存しました");
  }
});

function saveAdviceForm() {
  state.advice = {
    ...(state.advice || {}),
    goals: ["国づくり", "居心地のいいコミュニティ作り", "健康の最適化"],
    weaknesses: $("#advice-weaknesses").value.trim(),
    notificationEnabled: $("#advice-enabled").checked,
    notificationTime: $("#advice-time").value || "08:00",
    accountEmail: $("#cloud-email").value.trim(),
  };
  save();
}

$("#btn-save-advice").addEventListener("click", async () => {
  saveAdviceForm();
  try {
    if (cloudStatus.connected) {
      await syncCloudNow(state);
      toast("設定を保存・同期しました");
    } else {
      toast("設定を端末に保存しました");
    }
  } catch (error) {
    console.error(error);
    toast("端末には保存しましたが、同期に失敗しました");
  }
});

$("#btn-cloud-connect").addEventListener("click", async () => {
  const email = $("#cloud-email").value.trim();
  const password = $("#cloud-password").value;
  try {
    const result = await connectCloud({ email, password });
    state.advice = { ...(state.advice || {}), accountEmail: email };
    save({ source: "device-only", touch: false });
    $("#cloud-password").value = "";
    if (result.reconciliation?.action === "pulled") {
      toast("クラウドの記録を復元しました");
    } else if (result.reconciliation?.action === "conflict") {
      toast("同期する記録を選択してください");
    } else {
      toast("ログインして自動保存を開始しました");
    }
  } catch (error) {
    console.error(error);
    toast(error.message || "接続に失敗しました");
  }
});

$("#btn-cloud-sync").addEventListener("click", async () => {
  saveAdviceForm();
  try {
    await syncCloudNow(state);
    toast("最新の履歴を同期しました");
  } catch (error) {
    console.error(error);
    toast("同期に失敗しました");
  }
});

$("#btn-test-advice").addEventListener("click", async () => {
  if (!confirm("全力エステ予約通知用LINEへ、テストメッセージを1通送ります。よろしいですか？")) return;
  saveAdviceForm();
  try {
    await sendTestAdvice(state);
    toast("LINEへテスト送信しました");
  } catch (error) {
    console.error(error);
    toast(error.message || "テスト送信に失敗しました");
  }
});

$("#btn-cloud-disconnect").addEventListener("click", async () => {
  try {
    await disconnectCloud();
    toast("ログアウトしました");
  } catch (error) {
    console.error(error);
    toast("ログアウトに失敗しました");
  }
});

$("#btn-export").addEventListener("click", () => {
  const blob = new Blob([exportJSON()], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `kintore-memo-${todayKey()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$("#btn-import").addEventListener("click", () => $("#import-file").click());
$("#import-file").addEventListener("change", async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    importJSON(await file.text());
    toast("インポートしました");
    showView("home");
  } catch (err) {
    console.error(err);
    toast("インポートに失敗しました（不正なファイル）");
  }
  e.target.value = "";
});

$("#btn-reset").addEventListener("click", async () => {
  if (!confirm("すべてのデータを削除します。よろしいですか？")) return;
  if (!confirm("本当に削除しますか？この操作は取り消せません。")) return;
  resetAll();
  try { await clearExerciseVideos(); } catch (err) { console.error(err); }
  toast("データを削除しました");
  showView("home");
});

/* ================= 起動 ================= */
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

initCloudSync({
  getState: () => state,
  onStatus: updateCloudUI,
  applyState: remoteState => {
    replaceStateFromCloud(remoteState);
    showView(ui.view);
  },
  onConflict: info => {
    const describe = summary => summary
      ? `筋トレ ${summary.workoutDays}日・食事 ${summary.mealDays}日・体組成 ${summary.bodyDays}日・ラン ${summary.runDays}日・キックボクシング ${summary.kickboxingDays}日${summary.latestDate ? `（最終 ${summary.latestDate}）` : ""}`
      : "保存データなし";

    if (!info.remoteExists) {
      return confirm(
        `この端末には別アカウントの記録があります。\n\nこの端末：${describe(info.local)}\n\nこの記録を現在のアカウントへ保存しますか？`
      ) ? "local" : "cancel";
    }

    const useCloud = confirm(
      `この端末とクラウドの両方に別の記録があります。\n\nクラウド：${describe(info.remote)}\nこの端末：${describe(info.local)}\n\n「OK」：クラウドの記録をこの端末へ復元\n「キャンセル」：次の確認へ進む`
    );
    if (useCloud) return "cloud";
    return confirm(
      "この端末の記録でクラウドを置き換えますか？\nクラウド側の現在の記録は復旧用バックアップを作成してから置き換えます。"
    ) ? "local" : "cancel";
  },
}).catch(error => {
  console.error("cloud sync initialization failed", error);
});

showView("home");
handleJoinLink();
