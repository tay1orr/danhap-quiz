/* 단합대회 퀴즈: 여러 기기를 잇는 부분. 화면 시안(3판부터)의 스크립트 뒤에 붙는다.
 *
 * 주소의 ?view= 로 구실이 갈린다.
 *   tv       큰 화면. 시안의 진행 코드를 그대로 돌리는 「엔진」이다. 문제 은행은 서버에서 진행 암호로 받는다.
 *   student  학생 휴대폰. 서버에서 받은 것을 그리고, 한 일을 서버에 쌓는다.
 *   host     선생님 리모컨. 서버에서 받은 것을 그리고, 한 일을 서버에 쌓는다.
 * 서버 주소와 공개 키는 페이지에 없다. QR · 진행 링크의 # 뒤로 받아 이 기기에 적어 둔다(window.PARTY).
 *
 * 시안에서 쓰는 이름(바뀌면 여기를 고친다):
 *   g · fresh() · self(id) · player(id) · group(t) · p() · paint() · expire() · simulate() · remember()
 *   studentAction(name, value, id) · hostAction(name, value) · demoAction(name, value) · moveMatch(id, move) · blankMatch()
 *   renderStudent(pub, me) · renderHost(pub, host) · setHTML(id, html) · el(id) · notice(msg) · clockFaces() · clone(o)
 *   DATA.bank · draft · panel · historyLog · auto · viewer · cue(type) · cue.ctx
 * 시안에 끼운 갈고리(build.py): window.__now · partyGrace · partyClip · partyWin · partyQR · partyNotice · PARTY_TOTAL
 */
(() => {
  const CFG = window.PARTY;
  const role = new URLSearchParams(location.search).get("view");
  if (!["tv", "student", "host"].includes(role)) return;
  // 「net」이 붙기 전에는 build.py 가 화면을 가린다(시안의 가짜 진행이 비치지 않게). 보여 줄 준비가 되면 붙인다.
  document.body.classList.add("net-" + role);
  const reveal = () => document.body.classList.add("net");
  auto = false;

  const stopAll = (title, sub) => {
    paint = expire = simulate = function () {};
    document.body.innerHTML = `<div class="netWait netFull"><h2>${title}</h2><p>${sub}</p></div>`;
    reveal();
  };
  if (!CFG || typeof supabase === "undefined") {
    return stopAll(
      role === "student" ? "QR 코드로 들어와 주세요" : "진행 링크로 열어 주세요",
      role === "student" ? "큰 화면의 QR 코드를 휴대폰 카메라로 찍으면 들어올 수 있어요." : "선생님 PC의 진행 링크 파일에서 열어 주세요.",
    );
  }

  const { url, key, room } = CFG;
  const sb = supabase.createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const store = (k, v) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch {
      return null;
    }
  };

  // 서버 시계와 이 기기 시계의 차이(이 기기 − 서버). 왕복이 가장 짧았던 표본을 믿고, 30초가 지나면 새 표본으로 바꾼다.
  const clock = { off: null, rtt: Infinity, at: 0 };
  // 답 없이 매달린 요청이 진행을 막지 않게 시간 제한을 둔다(엔진 8초 · 나머지 6초).
  const rpc = async (fn, args = {}) => {
    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), fn.startsWith("party_engine") ? 8000 : 6000);
    let res;
    try {
      res = await sb.rpc(fn, { p_room: room, ...args }).abortSignal(ac.signal);
    } finally {
      clearTimeout(timer);
    }
    const { data, error } = res;
    const t1 = Date.now();
    if (error) throw new Error(fn + ": " + error.message);
    if (data && typeof data === "object" && typeof data.now === "number") {
      const rtt = t1 - t0;
      if (rtt <= clock.rtt || t1 - clock.at > 30000) Object.assign(clock, { off: (t0 + t1) / 2 - data.now, rtt, at: t1 });
    }
    return data;
  };
  // 엔진 시계로 적힌 시작 · 마감 시각을 이 기기 시계로 옮긴다.
  const localize = (pub) => {
    if (!pub) return pub;
    if (pub.offE != null && clock.off != null)
      for (const k of ["start", "end", "zero"]) if (typeof pub[k] === "number" && pub[k] > 1e11) pub[k] = pub[k] - pub.offE + clock.off;
    delete pub.offE;
    return pub;
  };

  // 장면 도장: 단계와 그 단계가 시작된 엔진 시각. 엔진 쪽과 받은 쪽(시계를 옮기기 전 값)이 같다.
  const stampOf = (v) => (v ? v.phase + ":" + (v.start ?? "") : "");
  const ch = sb.channel("room-" + room, { config: { broadcast: { self: false } } });
  const poke = (payload) => ch.send({ type: "broadcast", event: "poke", payload }).catch(() => {});

  const keepInputs = (draw) => {
    const a = document.activeElement;
    const focus = a && a.id;
    const caret = a && a.selectionStart;
    draw();
    for (const k of Object.keys(draft)) {
      const input = el(k);
      if (!input) continue;
      if (draft[k] != null && input.value !== draft[k]) input.value = draft[k];
      if (focus === k && input !== document.activeElement) {
        input.focus({ preventScroll: true });
        try { input.setSelectionRange(caret, caret); } catch {}
      }
    }
  };
  const keepAwake = () => {
    const on = () => navigator.wakeLock?.request("screen").catch(() => {});
    document.addEventListener("click", on, { once: true });
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && on());
  };
  const say = (m) => (typeof notice === "function" ? notice(m) : alert(m));

  /* ───────────────────────── 큰 화면(엔진) ───────────────────────── */
  if (role === "tv") {
    const secret = store("danhap-secret-" + room) || "";
    let after = 0;
    let busy = false;
    let again = false;
    let lastPub = "";
    let lastHost = "";
    let ready = false;
    let published = false;
    let stopped = false;
    // 큰 화면이 둘 열리면 나중에 연 것이 넘겨받는다(같은 퀴즈를 두 창이 함께 돌리면 엉킨다).
    const engineId = Math.random().toString(36).slice(2, 10);
    const yieldTo = () => {
      stopped = true;
      stopAll("다른 창에서 큰 화면을 열었어요", "이 창은 멈췄어요. 새로 연 큰 화면 창을 쓰세요.");
    };
    let toastN = 0;
    let noticeTo = null;
    const lastMine = {};
    const toasts = {};
    const idOfPid = {};
    const pidOfId = {};

    // 학생 · 리모컨이 한 일에서 나온 안내 글은 큰 화면 대신 그 기기로 보낸다.
    window.partyNotice = (msg) => {
      if (noticeTo == null) return false;
      toastN++;
      if (noticeTo === "host") g.netHostToast = { msg, n: toastN };
      else toasts[noticeTo] = { msg, n: toastN };
      return true;
    };
    // 마감 직전에 서버에 닿은 누르기 · 고르기를 받으려고, 엔진만 마감을 조금 늦게 처리한다(보이는 마감은 그대로).
    window.partyGrace = (phase) => (["pick", "rps", "bell", "tie"].includes(phase) ? 700 : 0);

    const publish = (() => {
      let running = false;
      let dirty = false;
      return async () => {
        if (!ready || stopped) return;
        dirty = true;
        if (running) return;
        running = true;
        try {
          while (dirty) {
            dirty = false;
            const { pub, ...host } = g;
            const pubJson = JSON.stringify(pub);
            const hostJson = JSON.stringify({ ...host, historyCount: historyLog.length });
            const mine = {};
            for (const u of pub.people || []) {
              const pid = pidOfId[u.id];
              if (!pid) continue;
              const m = JSON.stringify({ ...self(u.id), toast: toasts[u.id] || null });
              if (lastMine[pid] !== m) {
                lastMine[pid] = m;
                mine[pid] = JSON.parse(m);
              }
            }
            const pids = Object.keys(mine);
            const pubChanged = pubJson !== lastPub;
            if (!pubChanged && hostJson === lastHost && !pids.length) continue;
            lastPub = pubJson;
            lastHost = hostJson;
            await rpc("party_engine_publish", {
              p_secret: secret,
              p_pub: { ...JSON.parse(pubJson), offE: clock.off },
              p_host: JSON.parse(hostJson),
              p_mine: pids.length ? mine : null,
            });
            published = true;
            // 모두의 것이 바뀌면 모두에게, 아니면 바뀐 학생과 리모컨에게만 알린다.
            poke(pubChanged ? { to: "all" } : { to: "some", pids });
          }
        } catch (e) {
          console.error(e);
          lastPub = lastHost = "";
          setTimeout(publish, 800);
        } finally {
          running = false;
        }
      };
    })();

    // 서버의 학생 목록(학번 · 닉네임 · 접속)을 엔진의 사람 목록에 맞춘다.
    const syncPlayers = (players, tries) => {
      let changed = false;
      for (const s of players) {
        const id = g.roster[s.no];
        if (id == null) continue;
        idOfPid[s.pid] = id;
        pidOfId[id] = s.pid;
        let u = player(id);
        if (!u) {
          if (!s.held) continue;
          let team = null;
          if (p().phase !== "lobby" && p().scene !== 1) {
            const sizes = [0, 1, 2, 3, 4].map((t) => group(t).length);
            if (sizes.some(Boolean)) team = sizes.indexOf(Math.min(...sizes));
          }
          p().people.push((u = { id, name: s.nick, team, online: true }));
          cue("join");
          changed = true;
        }
        if (u.name !== s.nick) (u.name = s.nick), (changed = true);
        if (u.online !== !!s.on) (u.online = !!s.on), (changed = true);
      }
      for (const t of tries || []) {
        if (t.ms <= (g.netLastTry || 0)) continue;
        g.netLastTry = t.ms;
        g.records.unshift({ no: String(t.no), name: "다른 기기", time: new Date(t.ms).toLocaleTimeString("ko-KR") });
        changed = true;
      }
      return changed;
    };

    const applyHost = (name, value) => {
      if (name === "clear") {
        rpc("party_host_kick", { p_secret: secret, p_no: +value, p_remove: p().phase === "lobby" }).catch(console.error);
        const id = g.roster[value];
        if (pidOfId[id]) delete idOfPid[pidOfId[id]], delete pidOfId[id];
      }
      hostAction(name, value);
    };

    const pump = async () => {
      if (stopped) return;
      if (busy) return void (again = true);
      busy = true;
      try {
        do {
          again = false;
          const t = await rpc("party_engine_take", { p_secret: secret, p_after: after });
          if (!t) throw new Error("진행 암호가 맞지 않습니다");
          if (published && t.engine && t.engine !== engineId) return yieldTo();
          let changed = syncPlayers(t.players, t.tries);
          for (const it of t.intents) {
            after = g.netAfter = it.seq;
            changed = true;
            try {
              // 누를 때 보던 장면(at)이 지금 장면과 다르면 두 번 누른 것으로 보고 무시한다.
              let value = it.value;
              if (value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, "__at")) {
                if (value.__at !== stampOf(p())) continue;
                value = value.__v;
              }
              if (it.host) {
                noticeTo = "host";
                applyHost(it.name, value);
              } else if (idOfPid[it.pid] != null) {
                noticeTo = idOfPid[it.pid];
                // 학생이 한 일은 서버에 닿은 시각으로 처리한다(누른 차례 · 고른 빠르기 · 마감).
                window.__now = clock.off != null ? it.ms + clock.off : 0;
                studentAction(it.name, value, noticeTo);
              }
            } catch (e) {
              console.error("처리하지 못한 일", it.name, e);
            } finally {
              noticeTo = null;
              window.__now = 0;
            }
          }
          if (changed) paint();
        } while (again);
      } catch (e) {
        console.error(e);
      } finally {
        busy = false;
      }
    };

    /* 들어오기 QR · 소리 · 음원 */
    let qrFor = "";
    let qrSvg = "";
    window.partyQR = (v) => {
      const link = location.origin + location.pathname + "#p=" + CFG.p + "&k=" + key + "&r=" + room + "&c=" + (v.code || "");
      if (link !== qrFor && typeof qrcode === "function") {
        const q = qrcode(0, "M");
        q.addData(link);
        q.make();
        qrFor = link;
        qrSvg = q.createSvgTag({ cellSize: 1, margin: 2, scalable: true });
      }
      return qrSvg;
    };

    const clips = {};
    let audio = null;
    let audioKind = "";
    const stopAudio = () => {
      if (audio) audio.pause();
      audio = null;
      audioKind = "";
    };
    const playFile = (name, kind) => {
      const src = clips[name];
      if (!src) return false;
      stopAudio();
      audio = new Audio(src);
      audioKind = kind;
      audio.play().catch(() => {});
      return true;
    };
    window.partyClip = (q, stage) => !!(q && q.clip) && playFile(q.clip + "_" + [1, 3, 5][stage], "clip");
    window.partyWin = (q) => {
      if (!(q && q.clip && clips[q.clip + "_c"])) return;
      setTimeout(() => p().phase === "correct" && playFile(q.clip + "_c", "win"), 1100);
    };
    let lastPhase = "";
    const watchAudio = (pub) => {
      if (pub.phase !== lastPhase) {
        // 누군가 벨을 누르면 노래를 멈추고, 정답 화면을 떠나면 후렴도 멈춘다.
        if (audioKind === "clip" && pub.phase !== "bell") stopAudio();
        if (audioKind === "win" && pub.phase !== "correct") stopAudio();
        lastPhase = pub.phase;
      }
    };

    const tools = document.createElement("div");
    tools.className = "netTools";
    tools.innerHTML = '<button type="button">음원 폴더 고르기</button><span></span>';
    document.body.appendChild(tools);
    const clipCount = () => {
      const names = Object.keys(clips);
      const songs = new Set(names.map((n) => n.split("_")[0]));
      tools.querySelector("span").textContent = names.length ? `음원 ${songs.size}곡 준비됨` : "음원 없음 · 음악 문제는 신호음으로 나가요";
    };
    clipCount();
    tools.querySelector("button").onclick = () => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.multiple = true;
      inp.webkitdirectory = true;
      inp.onchange = () => {
        for (const f of inp.files) {
          const m = f.name.match(/^([a-z0-9]+)_(1|3|5|c)\.(mp3|m4a|ogg|wav)$/i);
          if (m) clips[m[1] + "_" + m[2]] = URL.createObjectURL(f);
        }
        clipCount();
      };
      inp.click();
    };
    let hideTools;
    const showTools = () => {
      tools.classList.add("show");
      clearTimeout(hideTools);
      hideTools = setTimeout(() => tools.classList.remove("show"), 4000);
    };
    document.addEventListener("mousemove", showTools);

    const unlock = document.createElement("button");
    unlock.type = "button";
    unlock.className = "netUnlock";
    unlock.textContent = "화면을 한 번 눌러 소리를 켜 주세요";
    if (!navigator.userActivation?.hasBeenActive) document.body.appendChild(unlock);
    document.addEventListener("pointerdown", () => {
      unlock.remove();
      try {
        cue.ctx?.resume();
      } catch {}
    });

    const boot = async () => {
      if (!secret) return stopAll("진행 암호가 없어요", "선생님 PC의 진행 링크 파일에서 다시 열어 주세요.");
      const info = await rpc("party_host_info", { p_secret: secret });
      if (!info) return stopAll("진행 암호가 맞지 않아요", "진행 링크 파일을 새로 만들었다면 새 링크로 열어 주세요.");
      window.PARTY_TOTAL = info.allowed.length;
      const bank = await rpc("party_host_bank", { p_secret: secret });
      DATA.bank = (bank && bank.bank) || {};
      if (!Object.keys(DATA.bank).length) say("문제 은행이 비어 있어요. 선생님 PC에서 문제 은행을 올려 주세요.");
      const saved = await rpc("party_host_pull", { p_secret: secret });
      if (saved.ok && saved.pub && saved.pub.people && saved.host && saved.host.roster) {
        const { historyCount, ...host } = saved.host;
        g = { pub: localize(saved.pub), ...host };
        after = g.netAfter || 0;
      } else {
        g = fresh();
        g.pub.people = [];
        g.roster = Object.fromEntries(info.allowed.map((no, i) => [no, i]));
        g.records = [];
        const t = await rpc("party_engine_take", { p_secret: secret, p_after: 0 });
        after = g.netAfter = t.intents.length ? t.intents[t.intents.length - 1].seq : 0;
      }
      g.pub.code = info.joinCode;
      g.netEngine = engineId;
      historyLog = [];
      ready = true;
      window.onPaint = (pub) => {
        watchAudio(pub);
        publish();
      };
      ch.on("broadcast", { event: "poke" }, ({ payload }) => payload.to === "engine" && pump()).subscribe();
      setInterval(pump, 900);
      await pump();
      paint();
      reveal();
    };
    boot().catch((e) => stopAll("서버에 닿지 못했어요", "인터넷 연결을 확인하고 새로고침해 주세요. (" + e.message + ")"));
    return;
  }

  /* ───────────────── 학생 · 리모컨(받아서 그리기만) ───────────────── */
  // 이 기기에서는 진행 코드를 돌리지 않는다.
  expire = simulate = remember = function () {};
  let seq = -1;
  let pub = null;
  let extra = null;
  let seen = "";
  let seenStamp = "";
  let lastToast = null;
  let fresh_ = true; // 새로 받았거나 화면 안에서 바뀐 것이 있을 때만 다시 그린다(시안의 시계가 paint 를 자주 부른다)
  let draw = () => {};
  const waitBox = (title, sub) => `<div class="netWait"><h2>${title}</h2><p>${sub}</p></div>`;
  paint = function () {
    if (!fresh_) return void (pub && pub.people && clockFaces());
    fresh_ = false;
    if (!pub || !pub.people) return setHTML(role, waitBox("아직 시작 전이에요", "잠시만 기다려 주세요."));
    keepInputs(draw);
    clockFaces();
  };
  const redraw = () => {
    fresh_ = true;
    paint();
  };
  // 새로 받은 것을 넣는다. 같은 내용이면 다시 그리지 않는다.
  const take = (rawPub, me, toastOf) => {
    const now_ = JSON.stringify([{ ...rawPub, offE: 0 }, me]);
    if (now_ === seen) return;
    seen = now_;
    seenStamp = stampOf(rawPub);
    pub = localize(rawPub);
    extra = me;
    const t = toastOf(me);
    if (t && lastToast != null && t.n !== lastToast) say(t.msg);
    if (t) lastToast = t.n;
    else if (lastToast == null) lastToast = 0;
    redraw();
  };

  if (role === "student") {
    const tk = "danhap-token-" + room + (new URLSearchParams(location.search).get("t") || "");
    let token = store(tk);
    if (!token) store(tk, (token = crypto.randomUUID() + crypto.randomUUID()));
    try {
      const code = sessionStorage.getItem("danhap-code");
      if (code) draft.code = code;
    } catch {}
    const WHY = {
      code: "큰 화면의 입장 번호를 확인해 주세요.",
      no: "우리 반 학번(다섯 자리)을 입력해 주세요.",
      nick: "닉네임은 1~8자로 입력해 주세요.",
      dup: "이미 있는 닉네임이에요.",
      taken: "이미 들어온 학번이에요. 선생님께 알려 주세요.",
      other: "이 휴대폰은 이미 다른 학번으로 들어와 있어요.",
      token: "다시 열어 주세요.",
    };
    let joined = false;
    let myPid = null;
    let boardKey = null; // 성냥 판은 문제마다 새로 시작한다
    let picked = null; // 방금 고른 것(서버가 알려 주기 전까지 내 화면에 먼저 보인다)
    let lastDrag = 0;
    const stamp = (v) => (v.key || "") + ":" + (v.index ?? "") + ":" + v.phase + ":" + (v.start || 0);

    draw = () => {
      const id = extra ? extra.id : -1;
      const question = (pub.key || "") + ":" + (pub.index ?? "");
      const boards = g && g.boards && boardKey === question ? g.boards : {};
      boardKey = question;
      g = { pub, boards, replies: {}, replyMs: {}, friends: {}, called: null };
      viewer = id;
      if (joined && !extra) return setHTML("student", waitBox("들어가는 중이에요", "잠시만 기다려 주세요."));
      let me = extra || { id: -1, friends: [], board: null };
      if (extra && pub.match) {
        if (!(id in boards)) boards[id] = extra.board || blankMatch();
        me = { ...me, board: clone(boards[id]) };
      }
      if (extra && me.reply == null && picked && picked.at === stamp(pub)) me = { ...me, reply: picked.value };
      if (me.reply != null) g.replies[id] = me.reply;
      setHTML("student", renderStudent(pub, me));
    };

    const pull = async (force) => {
      try {
        const d = await rpc("party_pull", { p_token: token, p_seq: force ? -1 : seq });
        if (!d.ok) {
          // 아직 들어오지 않은 휴대폰: 모두가 보는 것만 받아 들어오기 화면을 그린다.
          if (joined) (joined = false), (extra = null), (seen = "");
          const r = await rpc("party_peek");
          if (r && r.pub) take(r.pub, null, () => null);
          return;
        }
        joined = true;
        myPid = d.pid || myPid;
        if (!d.pub) return;
        seq = d.seq;
        if (!d.me) setTimeout(() => pull(true), 700);
        take(d.pub, d.me, (me) => me && me.toast);
      } catch (e) {
        console.error(e);
      }
    };

    const send = async (name, value) => {
      if (["food", "corner", "theme"].includes(name)) value = { __v: value, __at: seenStamp };
      const r = await rpc("party_send", { p_token: token, p_name: name, p_value: value });
      if (!r.ok) return say("연결이 끊겼어요. 다시 들어와 주세요.");
      poke({ to: "engine" });
    };

    dispatch = async function (name, value = "") {
      try {
        if (["dice", "sound", "zoom"].includes(name)) return demoAction(name, value);
        if (name === "join") {
          const r = await rpc("party_join", { p_code: (value.code || "").trim(), p_no: +value.no || 0, p_nick: (value.name || "").trim(), p_token: token });
          if (!r.ok) return say(WHY[r.why] || "들어오지 못했어요.");
          draft = {};
          poke({ to: "engine" });
          return pull(true);
        }
        if (!extra) return;
        if (name === "moveMatch") {
          // 내 화면에서는 바로 움직인다. 끄는 동안의 자리는 내가 발표자일 때만 보낸다.
          moveMatch(viewer, value);
          redraw();
          if (value && typeof value === "object") {
            if (pub.first !== viewer || Date.now() - lastDrag < 110) return;
            lastDrag = Date.now();
          }
          return send(name, value);
        }
        if (name === "vote") {
          picked = { at: stamp(pub), value: +value };
          redraw();
        }
        await send(name, value);
      } catch (e) {
        console.error(e);
        say("잠깐 연결이 안 됐어요. 다시 눌러 주세요.");
      }
    };

    ch.on("broadcast", { event: "poke" }, ({ payload }) => {
      if (payload.to === "all" || (payload.to === "some" && payload.pids && payload.pids.includes(myPid))) pull();
    }).subscribe();
    setInterval(pull, 2500);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && pull(true));
    keepAwake();
    redraw();
    reveal();
    pull(true);
    return;
  }

  if (role === "host") {
    const secret = store("danhap-secret-" + room) || "";
    if (!secret) return stopAll("진행 암호가 없어요", "선생님 PC의 진행 링크 파일에서 다시 열어 주세요.");
    draw = () => {
      g = { pub, ...extra };
      if (extra.roster) window.PARTY_TOTAL = Object.keys(extra.roster).length;
      setHTML("host", renderHost(pub, { ...extra, panel }));
    };
    const pull = async (force) => {
      try {
        const d = await rpc("party_host_pull", { p_secret: secret, p_seq: force ? -1 : seq });
        if (!d.ok) return stopAll("진행 암호가 맞지 않아요", "진행 링크 파일을 새로 만들었다면 새 링크로 열어 주세요.");
        if (!d.pub) return;
        seq = d.seq;
        take(d.pub, d.host || {}, (h) => h && h.netHostToast);
      } catch (e) {
        console.error(e);
      }
    };
    dispatch = async function (name, value = "") {
      try {
        if (["seat", "leaders", "register", "records", "manual", "close", "sound", "zoom"].includes(name)) {
          demoAction(name, value);
          return redraw();
        }
        const r = await rpc("party_host_send", { p_secret: secret, p_name: name, p_value: { __v: value, __at: seenStamp } });
        if (!r.ok) return say("진행 암호가 맞지 않아요.");
        poke({ to: "engine" });
      } catch (e) {
        console.error(e);
        say("잠깐 연결이 안 됐어요. 다시 눌러 주세요.");
      }
    };
    ch.on("broadcast", { event: "poke" }, ({ payload }) => payload.to !== "engine" && pull()).subscribe();
    setInterval(pull, 2000);
    keepAwake();
    redraw();
    reveal();
    pull(true);
  }
})();
