/* 단합대회 퀴즈: 여러 기기를 잇는 부분. 화면 시안(3판부터)의 스크립트 뒤에 붙는다.
 *
 * 주소의 ?view= 로 구실이 갈린다.
 *   tv       큰 화면. 시안의 진행 코드를 그대로 돌리는 「엔진」이다. 문제 은행은 서버에서 진행 암호로 받는다.
 *   student  학생 휴대폰. 서버에서 받은 것을 그리고, 한 일을 서버에 쌓는다.
 *   host     선생님 리모컨. 서버에서 받은 것을 그리고, 한 일을 서버에 쌓는다.
 *   (예행용) 큰 화면 주소에 &bots=<방 이름> 을 붙이면 가상 학생이 큰 화면 창 안에서 함께 돈다(그 방일 때만).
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

  // 시안의 화면은 지우지 않고 숨긴 채 위에 덮는다(시안의 크기 감지가 사라진 화면을 찾다 오류를 내지 않게).
  const cover = (html) => {
    for (const node of [...document.body.children]) if (!node.dataset.netCover) node.style.display = "none";
    const box = document.createElement("div");
    box.dataset.netCover = "1";
    box.innerHTML = html;
    document.body.appendChild(box);
    return box;
  };
  let halted = false; // 멈춘 창에서는 가상 학생도 멈춘다
  const stopAll = (title, sub) => {
    halted = true;
    paint = expire = simulate = function () {};
    cover(`<div class="netWait netFull"><h2>${title}</h2><p>${sub}</p></div>`);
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

  /* ───────────────────── 가상 학생(예행용) ───────────────────── */
  // 기기가 없을 때 예행하려고 쓴다. 예행 링크의 큰 화면(?bots=<방 이름>)에서만 켜진다. 맨 끝 학번 하나(10731)는 비워 둔다 —
  // 선생님이 그 자리로 들어오시면 그날과 똑같은 수(가상 학생 23명 + 선생님 = 24명)가 된다(12-16 말씀).
  // 실제 휴대폰과 같은 길(들어오기 · 한 일 쌓기)로 여러 명을 흉내 낸다. 큰 화면 창 안에서 돌아서
  // 따로 띄운 창처럼 가려지거나 오래 두어도 브라우저가 느리게 돌리지 않는다.
  const startBots = (secret, info, want, nudge) => {
    const rnd = (a, b) => a + Math.random() * (b - a);
    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
    const later = (ms, fn) => setTimeout(() => halted || Promise.resolve(fn()).catch(console.error), ms);
    const bots = [];
    const done = { 들어옴: 0, 친구신청: 0, 조장: 0, 벨: 0, 고르기: 0, 메뉴코너: 0, 동점대결: 0 };
    let pub = null;
    let scene = "";
    let paused = false;
    const mine = info.allowed[info.allowed.length - 1]; // 선생님 자리
    window.__bots = { bots, done }; // 시험에서 읽는다
    const chip = document.createElement("div");
    chip.className = "netBots";
    chip.onclick = (e) => {
      if (e.target.tagName !== "BUTTON") return;
      paused = !paused;
      if (!paused) scene = ""; // 지금 장면을 다시 보고 할 일을 정한다
      render();
      sync();
    };
    document.body.appendChild(chip);
    let shown = "";
    const render = () => {
      const joined = bots.filter((b) => b.pid).length;
      const early = !pub || pub.phase === "lobby";
      // 첫 장면은 아래쪽이 학생 카드로 차 있어서 띠를 QR 아래 빈 곳으로 올린다.
      chip.classList.toggle("up", early);
      // 띠가 flex 라서 글을 span 하나로 묶는다(안 묶으면 낱말 사이가 벌어진다).
      const html =
        `<span>가상 학생 <b>${joined}</b>명` +
        (early && !pub?.people?.some((u) => u.id === g.roster[mine]) ? ` · 선생님이 들어올 학번 <b>${mine}</b>` : "") +
        (paused ? " · <b>멈춤</b>" : "") +
        `</span><button type="button">${paused ? "다시 움직이기" : "잠깐 멈추기"}</button>`;
      if (html !== shown) chip.innerHTML = shown = html; // 같으면 그대로 둔다(누르는 중에 단추가 바뀌지 않게)
    };
    const note = (key) => key && done[key]++;
    const send = async (b, name, value = "", at) => {
      if (at !== undefined) value = { __v: value, __at: at };
      const r = await rpc("party_send", { p_token: b.token, p_name: name, p_value: value });
      if (r && r.ok) nudge();
    };
    const ready = () => bots.filter((b) => b.pid && b.id != null);
    const teamOf = (b) => pub && pub.people.find((u) => u.id === b.id)?.team;
    const isLeader = (b) => {
      const t = teamOf(b);
      return t != null && pub.leaders && pub.leaders[t] === b.id;
    };
    // 마감 전에 끝나도록 기다릴 시간을 줄인다.
    const within = (lo, hi) => {
      const left = pub && pub.end ? pub.end - Date.now() - 450 : hi;
      return Math.max(150, Math.min(rnd(lo, hi), left));
    };

    function onScene() {
      const stamp = stampOf(pub);
      if (!pub || stamp === scene || paused) return;
      scene = stamp;
      const still = () => stamp === scene && !paused;
      const v = pub;
      const list = ready();
      const ph = v.phase;
      if (ph === "friends") {
        // 셋에 하나꼴은 둘이 서로, 절반쯤은 아무나 한 명을, 나머지는 「누구든 좋아요」를 낸다.
        const order = [...list].sort(() => Math.random() - 0.5);
        order.forEach((b, i) => {
          const mate = order[i % 2 ? i - 1 : i + 1];
          const r = i % 2 ? b.luck : (b.luck = Math.random());
          if (mate && !(i % 2)) mate.luck = b.luck;
          const f = r < 0.33 && mate ? mate : Math.random() < 0.75 ? pickOne(list.filter((x) => x !== b)) : null;
          later(rnd(800, 7000), () => still() && (note("친구신청"), send(b, "sendFriends", f ? [String(f.no)] : [])));
        });
      } else if (ph === "leaders") {
        // 같은 조 친구 한 명에게 투표한다(나 자신은 안 됨).
        for (const b of list) {
          const mates = pub.people.filter((u) => u.team === teamOf(b) && u.id !== b.id && u.online);
          if (mates.length) later(rnd(1200, 6500), () => still() && pub.leaders[teamOf(b)] == null && (note("조장"), send(b, "voteLeader", pickOne(mates).id)));
        }
      } else if (ph === "bell") {
        if (v.first != null) return;
        const elig = list.filter((b) => {
          const t = teamOf(b);
          return t != null && b.id !== v.rest && t !== v.skip && !(v.locks || []).includes(t) && (!v.captainOnly || isLeader(b));
        });
        if (!elig.length) return;
        const sure = pickOne(elig); // 한 명은 꼭 누르고, 나머지는 넷에 하나꼴로 누른다
        for (const b of elig) {
          if (b !== sure && Math.random() > 0.25) continue;
          later(within(b === sure ? 3000 : 1500, b === sure ? 6500 : 7000), () => still() && pub.first == null && (note("벨"), send(b, "buzz")));
        }
      } else if (ph === "pick") {
        const n = (v.options || []).length;
        if (!n) return;
        const fav = {};
        for (const b of list) {
          const t = teamOf(b);
          if (t == null || (v.captainOnly && !isLeader(b))) continue;
          if (fav[t] == null) fav[t] = Math.floor(Math.random() * n);
          // 이심전심은 조마다 셋 중 둘쯤이 같은 자세를 고른다.
          const choice = v.pose && Math.random() < 0.65 ? fav[t] : Math.floor(Math.random() * n);
          later(within(600, 5500), () => still() && (note("고르기"), send(b, "vote", String(choice))));
        }
      } else if (ph === "rps") {
        for (const b of list) later(within(700, 4500), () => still() && (note("고르기"), send(b, "vote", String(Math.floor(Math.random() * 3)))));
      } else if (["corner", "era", "chicken", "pizza", "bonus", "dessert"].includes(ph)) {
        const leader = list.find((b) => teamOf(b) === v.turn && isLeader(b));
        if (!leader) return;
        later(rnd(2200, 4200), () => {
          if (!still()) return;
          if (ph === "corner") {
            const left = cards.filter((c) => !usedCard(pub, c));
            if (!left.length) return;
            note("메뉴코너");
            return send(leader, "corner", pickOne(left).id, stamp);
          }
          if (ph === "era") {
            note("메뉴코너");
            const eras = DATA.themes.map((_, i) => i).filter((i) => !(pub.played || []).includes("music" + i));
            return eras.length ? send(leader, "theme", pickOne(eras), stamp) : undefined;
          }
          const left = DATA[ph].map((_, i) => i).filter((i) => !pub.orders.some((o) => o[ph] === i));
          if (!left.length) return;
          note("메뉴코너");
          return send(leader, "food", pickOne(left), stamp);
        });
      } else if (ph === "stop") {
        // 10초 맞히기: 10초 안팎(대개 0.2 ~ 1.5초 차이)에 누른다.
        for (const b of list) {
          const wait = 10000 + (Math.random() < 0.5 ? -1 : 1) * rnd(40, 1700);
          later(Math.max(300, v.zero + wait - Date.now()), () => still() && (note("고르기"), send(b, "stopTime", Date.now() - v.zero)));
        }
      } else if (ph === "tie") {
        for (const b of list) {
          const t = teamOf(b);
          if ((v.tied || []).includes(t) && isLeader(b)) later(Math.max(300, v.zero + v.target * 1000 + rnd(-1500, 1500) - Date.now()), () => still() && (note("동점대결"), send(b, "stopTie", Date.now() - v.zero)));
        }
      }
    }
    const sync = () => {
      if (halted) return;
      const v = p();
      if (!v || !v.people) return;
      pub = v;
      onScene();
      render();
    };

    const boot = async () => {
      const hp = await rpc("party_host_players", { p_secret: secret });
      const players = (hp && hp.players) || [];
      const held = new Set(players.filter((x) => x.held).map((x) => x.no));
      const names = new Set(players.map((x) => x.nick));
      const tokenOf = (no) => store("danhap-bot-" + room + "-" + no);
      // 이미 다른 기기가 잡은 학번은 건너뛴다(큰 화면을 새로 열면 가상 학생은 자기 학번으로 다시 들어온다).
      const open = info.allowed.filter((no) => no !== mine && (!held.has(no) || tokenOf(no)));
      const count = Math.min(want, open.length);
      const pool = DATA.names.filter((n) => !names.has(n));
      open.slice(0, count).forEach((no, i) => {
        let token = tokenOf(no);
        if (!token) store("danhap-bot-" + room + "-" + no, (token = crypto.randomUUID() + crypto.randomUUID()));
        bots.push({ no, token, nick: pool[i] || "가상" + (no % 100), pid: null, id: null });
      });
      render();
      setInterval(sync, 300);
      for (const b of bots) {
        if (halted) return;
        let r = await rpc("party_join", { p_code: info.joinCode, p_no: b.no, p_nick: b.nick, p_token: b.token });
        if (!r.ok && r.why === "dup") {
          b.nick = (b.nick + (b.no % 100)).slice(0, 8);
          r = await rpc("party_join", { p_code: info.joinCode, p_no: b.no, p_nick: b.nick, p_token: b.token });
        }
        if (!r.ok) {
          console.warn("가상 학생이 들어오지 못함", b.no, r.why);
          continue;
        }
        b.pid = r.pid;
        b.id = g.roster[b.no]; // 큰 화면이 학번마다 정해 둔 번호
        note("들어옴");
        nudge();
        render();
        await new Promise((ok) => setTimeout(ok, 250));
      }
      scene = ""; // 들어오는 사이에 장면이 바뀌었으면 다 들어온 뒤 한꺼번에 따라간다
      sync();
      // 접속 중으로 보이게 10초마다 알린다.
      setInterval(() => {
        bots.forEach((b, i) => b.pid && later((i * 9000) / Math.max(1, bots.length), () => rpc("party_beat", { p_token: b.token }).catch(() => {})));
      }, 10000);
    };
    boot().catch((e) => console.error("가상 학생을 켜지 못함", e));
  };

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

    // 조 뽑기 직전 화면의 번호 · 이름 판. 명단은 진행 링크의 # 뒤로만 받아 이 창(sessionStorage)에만 둔다.
    window.partyNames = () => {
      try {
        const raw = sessionStorage.getItem("danhap-names");
        return raw ? JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))) : null;
      } catch {
        return null;
      }
    };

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
            const hostJson = JSON.stringify({ ...host, historyCount: historyLog.length, deck: deckInfo() }); // 다음 문제 · 예비 수는 리모컨에만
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
            const sizes = teams.map((t) => group(t).length);
            if (sizes.some(Boolean)) team = sizes.indexOf(Math.min(...sizes));
          }
          p().people.push((u = { id, name: s.nick, team, online: true }));
          cue("join");
          changed = true;
        }
        if (u.name !== s.nick) (u.name = s.nick), (changed = true);
        if (u.online !== !!s.on) {
          u.online = !!s.on;
          changed = true;
          if (u.online && p().scene) toastN++, (g.netHostToast = { msg: u.name + " 님이 다시 연결됐어요", n: toastN });
        }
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
          // 조장 투표 중에 접속이 바뀌면 투표 수를 다시 세고, 남은 조원이 모두 투표한 조는 정한다.
          if (changed && p().phase === "leaders" && g.leaderVotes) {
            countLeaderVotes();
            for (const t of teams) if (p().leaders[t] == null && active(t).length && active(t).every((u) => has(g.leaderVotes, u.id))) resolveLeader(t);
          }
          for (const it of t.intents) {
            after = g.netAfter = it.seq;
            changed = true;
            try {
              // 누를 때 보던 장면(at)이 지금 장면과 다르면 두 번 누른 것으로 보고 무시한다.
              let value = it.value;
              if (value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, "__at")) {
                // QR 과 자리 비우기는 장면과 상관없고 두 번 눌려도 탈이 없어 그대로 받는다.
                if (value.__at !== stampOf(p()) && !["toggleQr", "clear"].includes(it.name)) continue;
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
          if (changed && p().phase === "friends") wishNums(); // 늦게 들어온 학생의 번호도 고를 수 있게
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
    // 문제를 준비할 때 그 노래의 조각(1 · 3 · 5초와 후렴)을 미리 불러 둔다. 첫 조각이 0.2초라 늦게 나면 티가 나서(12-16).
    const ahead = {};
    let aheadFor = "";
    const loadAhead = (q) => {
      if (!q || !q.clip || q.clip === aheadFor) return;
      aheadFor = q.clip;
      for (const k of Object.keys(ahead)) delete ahead[k];
      for (const s of ["1", "3", "5", "c"]) {
        const src = clips[q.clip + "_" + s];
        if (!src) continue;
        const a = new Audio(src);
        a.preload = "auto";
        a.load();
        ahead[q.clip + "_" + s] = a;
      }
    };
    const playFile = (name, kind) => {
      const src = clips[name];
      if (!src) return false;
      stopAudio();
      audio = ahead[name] || new Audio(src);
      // 아직 안 튼 조각에 「처음으로」를 걸면, PC 가 바쁠 때 0.2초 조각이 두 번 나기도 해서(12-16) 튼 적 있을 때만 되감는다.
      if (audio.currentTime) audio.currentTime = 0;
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
      loadAhead(g.current);
      if (pub.phase !== lastPhase) {
        // 누군가 벨을 누르면 노래를 멈추고, 정답 화면을 떠나면 후렴도 멈춘다.
        if (audioKind === "clip" && pub.phase !== "bell") stopAudio();
        if (audioKind === "win" && pub.phase !== "correct") stopAudio();
        lastPhase = pub.phase;
      }
    };

    const tools = document.createElement("div");
    tools.className = "netTools";
    tools.innerHTML = '<button type="button">음원 폴더 고르기</button><span></span><button type="button" class="qr">QR 보이기</button>';
    document.body.appendChild(tools);
    // 시작한 뒤에도 QR 을 띄울 수 있게(리모컨의 「QR 보이기」 또는 여기 단추). 장면을 다시 그리지 않게 위에 따로 덮는다.
    const qrBox = document.createElement("div");
    qrBox.className = "netQr";
    qrBox.hidden = true;
    document.body.appendChild(qrBox);
    const paintQr = (pub) => {
      const on = !!(pub.qr && pub.scene);
      if (on && qrBox.hidden)
        qrBox.innerHTML = `<section>${window.partyQR(pub)}<div><h2>다시 들어오기</h2><p>휴대폰 카메라로 찍고<br><em>같은 학번과 처음 쓴 닉네임</em>을 적으면<br>하던 곳에서 이어서 해요.</p><small>입장 번호 <b>${pub.code || ""}</b></small></div></section>`;
      qrBox.hidden = !on;
      tools.querySelector(".qr").textContent = on ? "QR 닫기" : "QR 보이기";
    };
    tools.querySelector(".qr").onclick = () => {
      if (!ready || !p().scene) return;
      hostAction("toggleQr");
      paint();
    };
    // 1초 듣기는 음원이 있는 노래만 낸다. 못 받은 노래는 건너뛰고 예비가 앞으로 온다(폴더를 안 골랐으면 그대로).
    let allMusic = null;
    const readySongs = () => {
      allMusic = allMusic || DATA.bank.music;
      if (!allMusic) return 0;
      DATA.bank.music = allMusic.map((row) => row.filter((q) => clips[q.clip + "_1"]));
      return allMusic.flat().length - DATA.bank.music.flat().length;
    };
    const clipCount = () => {
      const names = Object.keys(clips);
      const songs = new Set(names.map((n) => n.split("_")[0]));
      const skipped = names.length ? readySongs() : 0;
      tools.querySelector("span").textContent = names.length
        ? `음원 ${songs.size}곡 준비됨` + (skipped ? ` · 1초 듣기에서 없는 ${skipped}곡은 건너뛰어요` : "")
        : "음원 없음 · 음악 문제는 신호음으로 나가요";
    };
    clipCount();
    const addClips = (entries) => {
      for (const [name, file] of entries) {
        const m = name.match(/^([a-z0-9]+)_(1|3|5|c)\.(mp3|m4a|ogg|wav)$/i);
        if (m) clips[m[1] + "_" + m[2]] = URL.createObjectURL(file);
      }
      clipCount();
      aheadFor = ""; // 음원이 새로 들어오면 지금 문제의 조각도 다시 불러 둔다
      // 첫 노래가 늦게 나오지 않게, 조각 하나를 소리 없이 잠깐 돌려 둔다.
      const one = Object.values(clips)[0];
      if (one) {
        const warm = new Audio(one);
        warm.muted = true;
        warm.play().then(() => setTimeout(() => warm.pause(), 300)).catch(() => {});
      }
    };
    tools.querySelector("button").onclick = () => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.multiple = true;
      inp.webkitdirectory = true;
      inp.onchange = () => addClips([...inp.files].map((f) => [f.name, f]));
      inp.click();
    };
    // 진행 링크 파일에서 연 창이면, 그 파일 안에 든 음원을 창끼리 건네받는다(폴더를 고르지 않아도 됨 · 인터넷에 올리지 않음 · 12-16).
    if (window.opener) {
      window.addEventListener("message", (e) => {
        if (e.source === window.opener && e.data && e.data.danhapClips) addClips(Object.entries(e.data.danhapClips));
      });
      window.opener.postMessage("danhap-clips?", "*");
    }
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
      allMusic = null; // 음원이 먼저 와 있었으면 방금 받은 문제로 다시 고른다
      clipCount();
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
        paintQr(pub);
        publish();
      };
      ch.on("broadcast", { event: "poke" }, ({ payload }) => payload.to === "engine" && pump()).subscribe();
      setInterval(pump, 900);
      // 큰 화면 창이 가려지거나 최소화되면 브라우저가 시계를 늦춰 진행이 늦어진다. 리모컨에 알린다.
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden || halted) return;
        toastN++;
        g.netHostToast = { msg: "큰 화면 창이 가려졌거나 최소화됐어요. 그대로 두면 진행이 늦어질 수 있으니 큰 화면 창을 앞에 두세요.", n: toastN };
        publish();
      });
      await pump();
      paint();
      reveal();
      // 가상 학생은 주소의 bots 가 지금 방 이름과 같을 때만 켠다. 예행 창을 나중에 새로고침했는데
      // 그사이 이 PC 에서 다른 방(당일 방)을 열어 방이 바뀌었으면 켜지 않는다(실제 방에 들어가 학번을 차지하지 않게).
      if (new URLSearchParams(location.search).get("bots") === room) startBots(secret, info, 40, () => pump());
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
    // 다시 들어올 때 손이 덜 가게, 이 휴대폰에서 썼던 학번과 닉네임을 채워 둔다.
    const meKey = tk.replace("token", "me");
    const prefill = () => {
      try {
        const m = JSON.parse(store(meKey) || "null");
        if (m) Object.assign(draft, { no: m.no, nickname: m.name });
        const code = sessionStorage.getItem("danhap-code");
        if (code) draft.code = code;
      } catch {}
    };
    prefill();
    let joinNote = "";
    // 연결 상태를 화면 위에 잠깐 알린다(끊김 → 다시 잇는 중 → 다시 연결됨).
    const link = document.createElement("div");
    link.className = "netLink";
    document.body.appendChild(link);
    let fails = 0;
    let lost = false;
    let hideLink;
    const linkShow = (text, ok) => {
      lost = !ok;
      link.textContent = text;
      link.className = "netLink show" + (ok ? " ok" : "");
      clearTimeout(hideLink);
      if (ok) hideLink = setTimeout(() => link.classList.remove("show"), 2500);
    };
    const linkTo = (ok) => {
      if (!ok) return void ((++fails >= 2 || !navigator.onLine) && linkShow("연결이 끊겼어요 · 다시 잇는 중", false));
      fails = 0;
      if (lost) linkShow("다시 연결됐어요!", true);
    };
    const WHY = {
      code: "큰 화면의 입장 번호를 확인해 주세요.",
      no: "우리 반 학번(다섯 자리)을 입력해 주세요.",
      nick: "닉네임은 1~8자로 입력해 주세요.",
      dup: "이미 있는 닉네임이에요.",
      taken: "이미 들어온 학번이에요. 처음에 쓴 닉네임을 그대로 적어 주세요.",
      other: "이 휴대폰은 이미 다른 학번으로 들어와 있어요.",
      token: "다시 열어 주세요.",
    };
    let joined = false;
    let myPid = null;
    let boardKey = null; // 성냥 판은 문제마다 새로 시작한다
    let picked = null; // 방금 고른 것(서버가 알려 주기 전까지 내 화면에 먼저 보인다)
    let stoppedAt = null; // 10초 맞히기에서 방금 누른 장면(두 번 눌러도 처음 것만)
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
      let me = extra || { id: -1, friends: [], board: null, note: joinNote };
      if (extra && pub.match) {
        if (!(id in boards)) boards[id] = extra.board || blankMatch();
        me = { ...me, board: clone(boards[id]) };
      }
      // 가위바위보는 시간이 남으면 바꿀 수 있어서, 방금 누른 손을 서버 답보다 먼저 보여 준다.
      if (extra && picked && picked.at === stamp(pub) && (me.reply == null || pub.phase === "rps")) me = { ...me, reply: picked.value };
      if (me.reply != null) g.replies[id] = me.reply;
      if (pub.phase === "stop" && !me.stop && stoppedAt === stamp(pub)) me = { ...me, stop: { pending: true } };
      setHTML("student", renderStudent(pub, me));
    };

    const pull = async (force) => {
      try {
        const d = await rpc("party_pull", { p_token: token, p_seq: force ? -1 : seq });
        linkTo(true);
        if (!d.ok) {
          // 아직 들어오지 않은 휴대폰: 모두가 보는 것만 받아 들어오기 화면을 그린다.
          if (joined) {
            (joined = false), (extra = null), (seen = "");
            joinNote = "다른 창에서 이어서 하고 있거나 연결이 풀렸어요. 여기서 하려면 학번과 닉네임을 확인하고 눌러 주세요.";
            prefill();
          }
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
        linkTo(false);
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
          if (!r.ok) {
            joinNote = r.why === "taken" ? "이미 들어온 학번이에요. 이어서 하려면 처음에 쓴 닉네임을 그대로 적어 주세요. 잊었으면 선생님께 여쭤보세요." : "";
            if (pub) redraw();
            return joinNote && pub ? undefined : say(WHY[r.why] || "들어오지 못했어요.");
          }
          store(meKey, JSON.stringify({ no: String(value.no).trim(), name: r.nick }));
          joinNote = "";
          if (r.back) linkShow("다시 연결됐어요! 하던 곳에서 이어서 해요.", true);
          draft = {};
          poke({ to: "engine" });
          return pull(true);
        }
        if (!extra) return;
        // 친구 고르기: 번호는 제출할 때까지 이 휴대폰에만 둔다.
        if (name === "pickFriend") return void ((draft.f1 = String(value)), redraw());
        if (name === "sendFriends" && !Array.isArray(value)) value = value === "any" ? [] : [draft.f1];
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
        // 누른 순간을 이 휴대폰에서 잰다(서버까지 가는 시간이 섞이지 않게).
        if (name === "stopTime" || name === "stopTie") {
          const here = stamp(pub);
          if (stoppedAt === here) return;
          value = Date.now() - (pub.zero || Date.now());
          stoppedAt = here;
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
    window.addEventListener("offline", () => linkTo(false));
    window.addEventListener("online", () => pull(true));
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return void (hiddenAt = Date.now());
      if (joined && hiddenAt && Date.now() - hiddenAt > 10000) linkShow("다시 잇는 중이에요", false);
      pull(true);
    });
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
