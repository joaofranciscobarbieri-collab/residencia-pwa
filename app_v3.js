// ===================== CONFIG =====================
const API_BASE =
  "https://script.google.com/macros/s/AKfycby-engHuoLRHgIvW1j3OLVLl-FZ3BWJjzWD26Du0rheZVnguwH1CXe29ylwXaGuRbKrcQ/exec";

const STORAGE_KEY = "residenciaProgressV1";
const SESSION_KEY = "residenciaLastSessionV1";

const AVOID_REPEAT_DAYS = 10;

// ===================== UTIL =====================
function $(id) {
  return document.getElementById(id);
}

function forceReloadToHome() {
  // força recarregar e evita bfcache
  window.location.replace("index.html?fresh=" + Date.now());
}

function loadProgress() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveProgress(progress) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
}

function saveSession(session) {
  session.savedAt = Date.now();
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
  } catch {
    return null;
  }
}

function daysToMs(d) {
  return d * 24 * 60 * 60 * 1000;
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// ===================== JSONP (evita CORS) =====================
function jsonp(urlObj) {
  return new Promise((resolve, reject) => {
    const cbName = "cb_" + Math.random().toString(16).slice(2);
    urlObj.searchParams.set("callback", cbName);

    window[cbName] = (data) => {
      delete window[cbName];
      script.remove();
      resolve(data);
    };

    const script = document.createElement("script");
    script.src = urlObj.toString();
    script.onerror = () => {
      delete window[cbName];
      script.remove();
      reject(new Error("Falha ao carregar JSONP: " + script.src));
    };
    document.body.appendChild(script);
  });
}

function buildUrl(params) {
  const u = new URL(API_BASE);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== null && v !== undefined && v !== "") u.searchParams.set(k, v);
  });
  return u;
}

// ===================== PARSER (enunciado + alternativas) =====================
// Aceita:
// - alternativas na mesma linha: "... a) ... b) ... c) ..."
// - alternativas com "|"
// - enunciado com " | " (vira bullet) e remove pipes soltos
function cleanPipesForDisplay(text) {
  // "a | b | c" -> "a • b • c"
  return (text || "")
    .replace(/\s*\|\s*/g, " • ")
    .replace(/\s+•\s+/g, " • ")
    .trim();
}

function cleanChoiceText(text) {
  return (text || "")
    .replace(/\r/g, "")
    .replace(/^\s*\|\s*/g, "")   // pipe no começo
    .replace(/\s*\|\s*$/g, "")   // pipe no fim
    .replace(/\s*\|\s*/g, " ")   // pipes internos viram espaço (não bullet)
    .replace(/\s+/g, " ")
    .trim();
}

function parseQuestion(questionText) {
  const raw = (questionText || "").trim();

  const idx = raw.search(/\ba\)\s*/i);
  const stemRaw = (idx >= 0 ? raw.slice(0, idx) : raw).trim();
  const altBlock = (idx >= 0 ? raw.slice(idx) : "").trim();

  const stem = cleanPipesForDisplay(stemRaw);
  const choices = [];
  if (!altBlock) return { stem, choices };

  const text = altBlock.replace(/\r/g, "");
  const re = /([a-eA-E])\)\s*/g;
  const matches = [...text.matchAll(re)];
  if (!matches.length) return { stem, choices };

  for (let i = 0; i < matches.length; i++) {
    const key = matches[i][1].toLowerCase();
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;

    let chunk = text.slice(start, end).trim();
    chunk = cleanChoiceText(chunk);

    if (key && chunk) choices.push({ key, text: chunk });
  }

  return { stem, choices };
}

// ===================== SELEÇÃO INTELIGENTE =====================
function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function pickTen(items, mode) {
  const progress = loadProgress();
  const now = Date.now();
  const avoidMs = daysToMs(AVOID_REPEAT_DAYS);

  // =====================================================
  // TREINO DO DIA
  // Sorteio totalmente aleatório de toda a base.
  // Não considera erros, acertos, revisões ou última vez vista.
  // =====================================================
  if (mode === "daily") {
    const randomPool = [...items];

    // Fisher-Yates: embaralhamento realmente uniforme
    shuffleInPlace(randomPool);

    // Até 10 questões, sem repetição dentro do mesmo bloco
    return randomPool.slice(0, 10);
  }

  // =====================================================
  // REVISÕES
  // Mantém a lógica de revisão espaçada.
  // =====================================================

  const due = items.filter((q) => {
    const p = progress[q.id];
    return p && p.nextReviewAt && p.nextReviewAt <= now;
  });

  const wrong = items.filter((q) => {
    const p = progress[q.id];
    return p && p.lastResult === "wrong";
  });

  const fresh = items.filter((q) => {
    const p = progress[q.id];

    if (!p || !p.lastSeenAt) {
      return true;
    }

    return now - p.lastSeenAt > avoidMs;
  });

  // Embaralha também os grupos para não favorecer
  // a ordem das linhas da planilha
  shuffleInPlace(due);
  shuffleInPlace(wrong);
  shuffleInPlace(fresh);

  const picked = [];

  function pushUnique(arr) {
    for (const q of arr) {
      if (picked.length >= 10) break;

      if (!picked.some((x) => x.id === q.id)) {
        picked.push(q);
      }
    }
  }

  // Revisões programadas
  if (mode === "reviews") {
    pushUnique(due);

    if (picked.length < 10) {
      pushUnique(wrong);
    }

    if (picked.length < 10) {
      pushUnique(fresh);
    }
  }

  // Caderno de erros
  else if (mode === "wrong") {
    pushUnique(wrong);

    if (picked.length < 10) {
      pushUnique(due);
    }

    if (picked.length < 10) {
      pushUnique(fresh);
    }
  }

  // Estudo por Sistema / Cenário
  else if (mode === "filter") {
    // Como a API já filtrou o pool,
    // basta sortear aleatoriamente dentro do filtro.
    const randomPool = [...items];
    shuffleInPlace(randomPool);

    return randomPool.slice(0, 10);
  }

  // Segurança caso apareça algum modo desconhecido
  if (picked.length < 10) {
    const remaining = items.filter(
      (q) => !picked.some((x) => x.id === q.id)
    );

    shuffleInPlace(remaining);
    pushUnique(remaining);
  }

  return picked.slice(0, 10);
}

// ===================== REVISÃO ESPAÇADA =====================
function computeNextReview(isCorrect, certainty) {
  const now = Date.now();
  if (!isCorrect) return now + daysToMs(1);
  if (certainty === "low") return now + daysToMs(7);
  if (certainty === "mid") return now + daysToMs(14);
  return now + daysToMs(30);
}

// ===================== HOME =====================
async function initHome() {
  const metaStatus = $("metaStatus");

// DEV: desregistrar qualquer service worker antigo (evita pegadinhas)
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => {
    regs.forEach((r) => r.unregister());
  });
}

  try {
    // Evita Service Worker em dev local
    const isLocal =
      location.hostname === "127.0.0.1" || location.hostname === "localhost";
    if ("serviceWorker" in navigator && !isLocal) {
      navigator.serviceWorker.register("service-worker.js");
    }

    const meta = await jsonp(buildUrl({ action: "meta" }));
    if (!meta.ok) throw new Error(meta.error || "meta.ok=false");

    $("statTotal").textContent = meta.totals.rows;
    $("statSystems").textContent = meta.totals.systems;
    $("statScenarios").textContent = meta.totals.scenarios;

    const sysSel = $("systemSelect");
    const scnSel = $("scenarioSelect");

    sysSel.innerHTML =
      `<option value="">— selecionar —</option>` +
      meta.systems
        .map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`)
        .join("");

    scnSel.innerHTML =
      `<option value="">— selecionar —</option>` +
      meta.scenarios
        .map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`)
        .join("");

    metaStatus.textContent = "Conectado ✅";

    $("btnDaily").onclick = () => gotoQuiz({ mode: "daily" });
    $("btnReviews").onclick = () => gotoQuiz({ mode: "reviews" });
    $("btnErrors").onclick = () => gotoQuiz({ mode: "wrong" });

    $("btnBySystem").onclick = () => {
      if (!sysSel.value) return alert("Selecione um Sistema/Especialidade.");
      gotoQuiz({ mode: "filter", system: sysSel.value });
    };

    $("btnByScenario").onclick = () => {
      if (!scnSel.value) return alert("Selecione um Cenário.");
      gotoQuiz({ mode: "filter", scenario: scnSel.value });
    };

    $("btnByBoth").onclick = () => {
      if (!sysSel.value || !scnSel.value)
        return alert("Selecione Sistema e Cenário.");
      gotoQuiz({ mode: "filter", system: sysSel.value, scenario: scnSel.value });
    };
  } catch (e) {
    console.error(e);
    metaStatus.textContent = "Falha ao conectar ❌";
    alert("Erro ao conectar na API. Confira se a URL /exec está correta e publicada.");
  }
}

function gotoQuiz(params) {
  const u = new URL("quiz.html", location.href);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  location.href = u.toString();
}

// ===================== QUIZ =====================
async function initQuiz() {
  try {
    const params = new URLSearchParams(location.search);
    const mode = params.get("mode") || "daily";
    const system = params.get("system") || "";
    const scenario = params.get("scenario") || "";

    $("quizSubtitle").textContent = buildSubtitle(mode, system, scenario);

    // Chips iniciais (no daily vão ser atualizados por questão)
    $("chipSystem").textContent = "Sistema: " + (system || "—");
    $("chipScenario").textContent = "Cenário: " + (scenario || "—");

    // 1) Buscar POOL leve
    const poolParams = {
      action: "questions",
      fields: "pool",
      onlyComplete: "true",
      limit: "5000",
    };

    if (mode === "filter") {
      if (system) poolParams.system = system;
      if (scenario) poolParams.scenario = scenario;
    }

    const poolData = await jsonp(buildUrl(poolParams));
    if (!poolData.ok) throw new Error(poolData.error || "pool.ok=false");

    const pool = (poolData.items || []).filter((q) => q.id);
    if (!pool.length) {
      alert("Não encontrei questões para esse filtro. Tente outro Sistema/Cenário.");
      location.href = "index.html";
      return;
    }

    // 2) Selecionar (até) 10 — opção 2b: se tiver menos, fica menos
    const pickedPool = pickTen(pool, mode);
    const pickedIds = pickedPool.map((q) => q.id);

    // 3) Buscar detalhes apenas dessas selecionadas
    const detailData = await jsonp(
      buildUrl({
        action: "questions",
        ids: pickedIds.join(","),
        onlyComplete: "true",
        limit: "50",
      })
    );
    if (!detailData.ok) throw new Error(detailData.error || "details.ok=false");

    const byId = new Map((detailData.items || []).map((q) => [q.id, q]));
    const picked = pickedIds.map((id) => byId.get(id)).filter(Boolean);

    const usable = picked.filter((q) => q.id && q.questionText && q.correctAnswer);

    if (!usable.length) {
      throw new Error("Não retornou questões utilizáveis (ids). Verifique planilha/API.");
    }

    // Título com número real
    $("quizTitle").textContent = `Quiz (${usable.length} questões)`;

    // Sessão
    const session = {
      mode,
      system,
      scenario,
      list: usable.map((q) => q.id),
      hits: 0,
      miss: 0,
      answers: {},
    };
    saveSession(session);

    runQuiz(usable, session);
  } catch (e) {
    console.error("initQuiz error:", e);
    alert("Erro no quiz: " + (e && e.message ? e.message : String(e)));
    location.href = "index.html";
  }
}

function buildSubtitle(mode, system, scenario) {
  if (mode === "reviews") return "Revisões vencidas + complementos";
  if (mode === "wrong") return "Caderno de erros";
  if (mode === "filter") return `Filtro: ${system || "—"} / ${scenario || "—"}`;
  return "Treino do dia (mistura inteligente)";
}

function runQuiz(list, session) {
  let idx = 0;

  const after = $("afterAnswer");
  const feedback = $("feedback");
  const choicesDiv = $("choices");
  const btnNext = $("btnNext");
  const btnStar = $("btnStar");
  const certaintyButtons = document.querySelectorAll("[data-certainty]");

  function render() {
    const q = list[idx];

    // Chips dinâmicos por questão (principalmente no daily)
    $("chipSystem").textContent = "Sistema: " + (q.system || "—");
    $("chipScenario").textContent = "Cenário: " + (q.scenario || "—");

    $("progressText").textContent = `${idx + 1}/${list.length}`;

    after.classList.add("hidden");
    feedback.className = "feedback";

    const parsed = parseQuestion(q.questionText);

    // Enunciado com bullets (sem pipes feios)
    $("qStem").textContent = parsed.stem || "—";

    choicesDiv.innerHTML = "";

    if (!parsed.choices.length) {
      choicesDiv.innerHTML = `
        <div class="item">
          Não consegui separar alternativas automaticamente.<br/>
          Dica: garanta que a questão tenha "a) ... b) ... c) ... d) ... e) ...".
        </div>`;
      fillLearningCard(q);
      return;
    }

    // Render alternativas no layout bonito (badge A/B/C/D/E + texto)
    parsed.choices.forEach((ch) => {
      const btn = document.createElement("button");
      btn.className = "choice";
      btn.type = "button";
      btn.dataset.key = ch.key;

      btn.innerHTML = `
        <span class="k">${ch.key.toUpperCase()}</span>
        <span class="t">${escapeHtml(ch.text)}</span>
      `;

      btn.onclick = () => onAnswer(q, ch.key);
      choicesDiv.appendChild(btn);
    });

    fillLearningCard(q);

    btnStar.onclick = () => toggleStar(q.id);

    certaintyButtons.forEach((b) => {
      b.onclick = () => onCertainty(q.id, b.dataset.certainty);
    });
  }

  function onAnswer(q, selected) {
    const correct = (q.correctAnswer || "").toLowerCase();
    const isCorrect = selected === correct;

    [...choicesDiv.querySelectorAll(".choice")].forEach((el) => {
      const key = el.dataset.key;
      if (key === correct) el.classList.add("correct");
      if (key === selected && !isCorrect) el.classList.add("wrong");
      el.disabled = true;
    });

    after.classList.remove("hidden");

    // Feedback mais limpo
    feedback.textContent = isCorrect
      ? "✅ Acertou"
      : `❌ Errou — correta: ${correct.toUpperCase()}`;

    feedback.classList.add(isCorrect ? "good" : "bad");

    if (isCorrect) session.hits++;
    else session.miss++;

    session.answers[q.id] = { selected, correct, certainty: null };
    saveSession(session);

    const prog = loadProgress();
    prog[q.id] = prog[q.id] || {};
    prog[q.id].lastSeenAt = Date.now();
    prog[q.id].lastResult = isCorrect ? "right" : "wrong";
    prog[q.id].nextReviewAt = computeNextReview(isCorrect, "mid");
    saveProgress(prog);
  }

  function onCertainty(qid, certainty) {
    const prog = loadProgress();
    if (!prog[qid]) return;

    const isCorrect = prog[qid].lastResult === "right";
    prog[qid].certainty = certainty;
    prog[qid].nextReviewAt = computeNextReview(isCorrect, certainty);
    saveProgress(prog);

    if (session.answers[qid]) {
      session.answers[qid].certainty = certainty;
      saveSession(session);
    }
  }

  function toggleStar(qid) {
    const prog = loadProgress();
    prog[qid] = prog[qid] || {};
    prog[qid].starred = !prog[qid].starred;
    saveProgress(prog);
    alert(prog[qid].starred ? "Marcada ✅" : "Desmarcada");
  }

  btnNext.onclick = () => {
    idx++;
    if (idx >= list.length) {
      saveSession(session);
      location.href = "result.html";
      return;
    }
    render();
  };

  render();
}

function fillLearningCard(q) {
  $("lDiagnosis").textContent = q.diagnosis || "—";
  $("lPresentation").textContent = q.presentation || "—";
  $("lDifferentials").textContent = q.differentials || "—";
  $("lRedFlags").textContent = q.redFlags || "—";

  $("lInitialExam").textContent = q.initialExam || "—";
  $("lFirstLine").textContent = q.firstLine || "—";
  $("lSecondLine").textContent = q.secondLine || "—";
  $("lAdmission").textContent = q.admissionCriteria || "—";

  $("lGuideline").textContent = q.guidelineSource || "—";
}

// ===================== RESULT =====================
function initResult() {
  const session = loadSession();
  if (!session) {
    $("resSubtitle").textContent = "Nenhuma sessão encontrada.";
    return;
  }

  const total = (session.list || []).length || 10;
  const hits = session.hits || 0;
  const miss = session.miss || 0;
  const pct = total ? Math.round((hits / total) * 100) : 0;

  $("resSubtitle").textContent = buildSubtitle(session.mode, session.system, session.scenario);
  $("resHits").textContent = String(hits);
  $("resMiss").textContent = String(miss);
  $("resPct").textContent = pct + "%";

  const resList = $("resList");
  resList.innerHTML = "";

  const wrongIds = Object.entries(session.answers || {})
    .filter(([, a]) => a.selected && a.correct && a.selected !== a.correct)
    .map(([id]) => id);

  if (!wrongIds.length) {
    resList.innerHTML = `<div class="item">Nenhuma errada 🎉</div>`;
  } else {
    wrongIds.slice(0, 50).forEach((id) => {
      const div = document.createElement("div");
      div.className = "item";
      div.textContent = `Questão ${id}`;
      resList.appendChild(div);
    });
  }
}

// ===================== ROUTER =====================
(function () {
  const page = location.pathname.split("/").pop();
  if (page === "" || page === "index.html") initHome();
  else if (page === "quiz.html") initQuiz();
  else if (page === "result.html") initResult();
})();
// No quiz/result, faz o botão Home recarregar a página (sem cache)
if (page === "quiz.html" || page === "result.html") {
  const hl = document.getElementById("homeLink");
  if (hl) {
    hl.addEventListener("click", (ev) => {
      ev.preventDefault();
      forceReloadToHome();
    });
  }
}