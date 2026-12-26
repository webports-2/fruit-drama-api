// Read-aloud for the manga reader: finds the text on each page (OCR), then speaks it.
(() => {
  const synth = window.speechSynthesis;
  const bar = document.querySelector("#rClose")?.closest(".rbar")?.lastElementChild;
  if (!synth || !bar) return;

  const STYLES = { hero: ["Hero", 1.15, 1.08], girl: ["Cheerful", 1.6, 1.05], calm: ["Calm", 1, .92], villain: ["Villain", .6, .9] };
  const pick = Object.assign(document.createElement("select"), { id: "vVoice" });
  pick.setAttribute("aria-label", "Voice style");
  pick.append(...Object.entries(STYLES).map(([v, s]) => new Option(s[0], v)));
  const btn = Object.assign(document.createElement("button"), { id: "vPlay", className: "mb", type: "button", textContent: "Read to me" });
  bar.append(pick, btn);

  let run = 0, worker, current;
  let audioCtx, playing; // Web Audio plays the bytes directly, with no audio URL involved
  // add the VocalLab anime voices, or remember why that failed
  let problem = "Anime voices are still loading";
  fetch("/api/voices").then(async (r) => {
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error(j?.error?.message || j?.message || "/api/voices answered " + r.status);
    const all = (Array.isArray(j) ? j : [j.voices, j.data, j.items, j.data?.voices, j.results].find(Array.isArray) || [])
      .map((v) => ({ anime: /anime|animat|character|gaming/i.test(JSON.stringify(v)), id: v.id || v._id || v.voice_id, name: String(v.name || v.title || "") })).filter((v) => v.id);
    if (!all.length) throw new Error("VocalLab sent no voices (got: " + Object.keys(j).join(", ") + ")");
    const named = ["yuki", "hana", "mia", "ren", "kenji", "avery"].map((n) => all.find((v) => v.name.toLowerCase().split(" ")[0] === n)).filter(Boolean);
    const tagged = all.filter((v) => v.anime);
    const found = (named.length ? named : tagged.length ? tagged : all).slice(0, 6);
    pick.prepend(...found.map((v) => new Option(v.name.split(/ voice| for /i)[0].slice(0, 30) + (named.length || tagged.length ? " (anime)" : ""), "vl:" + v.id)));
    pick.value = "vl:" + found[0].id;
    problem = "";
  }).catch((e) => { problem = "Anime voices off: " + e.message; });
  async function animeSay(text, id) {
    for (const part of text.match(/[\s\S]{1,500}(\s|$)|[\s\S]{1,500}/g) || []) {
      if (id !== run) return;
      const res = await fetch("/api/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: part, voice: pick.value.slice(3) }) });
      if (!res.ok || !/^audio/.test(res.headers.get("content-type") || "")) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error?.message || "VocalLab error " + res.status);
      }
      const bytes = await res.arrayBuffer();
      const start = String.fromCharCode(...new Uint8Array(bytes.slice(0, 4))).replace(/[^ -~]/g, ".");
      const info = bytes.byteLength + " bytes, " + res.headers.get("content-type") + ", starts " + start;
      const sound = await audioCtx.decodeAudioData(bytes).catch(() => { throw new Error("v5 can't decode: " + info); });
      if (id !== run) return;
      await audioCtx.resume();
      await new Promise((done) => {
        playing = Object.assign(audioCtx.createBufferSource(), { buffer: sound, onended: done });
        playing.connect(audioCtx.destination);
        playing.start();
      });
    }
  }
  const note = document.body.appendChild(document.createElement("div"));
  note.style.cssText = "position:fixed;left:50%;bottom:70px;transform:translateX(-50%);z-index:9999;max-width:90vw;background:#000d;color:#fff;border-radius:10px;padding:8px 14px;font:14px system-ui;pointer-events:none";
  note.hidden = true;
  const status = (t) => { note.textContent = t; note.hidden = !t; };
  const label = (t) => { btn.textContent = t; };
  const stop = () => { run++; synth.cancel(); playing?.stop(); playing = null; label("Read to me"); status(""); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function ocr() {
    if (!window.Tesseract) await new Promise((ok, no) => document.head.append(Object.assign(document.createElement("script"), {
      src: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js", onload: ok, onerror: no })));
    return worker ||= await Tesseract.createWorker("eng");
  }
  async function textOf(img) {
    let res = await fetch(img.src).catch(() => null);
    if (!res?.ok) res = await fetch("/api/image?u=" + encodeURIComponent(img.src));
    if (!res.ok) throw new Error("image");
    const bmp = await createImageBitmap(await res.blob());
    const k = Math.min(2.5, Math.max(1, 1800 / bmp.width), 8000 / bmp.height);
    const c = Object.assign(document.createElement("canvas"), { width: bmp.width * k, height: bmp.height * k });
    const g = c.getContext("2d");
    g.filter = "grayscale(1) contrast(1.4)";
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const { data } = await (await ocr()).recognize(c);
    return data.lines.map((line) => {
      const words = line.words.filter((w) => w.confidence > 65)
        .map((w) => w.text.replace(/[^a-z0-9.,!?'\-]/gi, ""))
        .filter((w) => /^(a|i)\W*$/i.test(w) || (/[a-z]{2}/i.test(w) && /[aeiouy]/i.test(w)) || /^\d+\W*$/.test(w));
      // drop lines that are mostly noise, and tiny scraps picked out of the artwork
      return words.length >= 2 && words.length >= line.words.length * .6 ? words.join(" ") : "";
    }).filter(Boolean).join(" ").replace(/- /g, "").toLowerCase();
  }
  async function say(text, id) {
    if (pick.value.startsWith("vl:")) {
      try { return await animeSay(text, id); }
      catch (e) { status("Anime voice failed (v5: " + e.message + "), using your device voice"); }
    }
    const [, pitch, rate] = STYLES[pick.value] || STYLES.hero;
    const voice = synth.getVoices().find((v) => v.lang.startsWith("en") && v.localService) || synth.getVoices().find((v) => v.lang.startsWith("en"));
    return (text.match(/[^.!?]+[.!?]*/g) || []).reduce((p, part) => p.then(() => new Promise((done) => {
      if (id !== run) return done();
      const u = new SpeechSynthesisUtterance(part);
      Object.assign(u, { pitch, rate, lang: "en-US" });
      if (voice) u.voice = voice;
      current = u; // Chrome can drop an utterance nobody holds on to
      const late = setTimeout(() => status("No sound started. Check volume, silent mode, or try another browser."), 4000);
      u.onstart = () => clearTimeout(late);
      u.onend = () => { clearTimeout(late); done(); };
      u.onerror = (e) => { clearTimeout(late); status("Speech error: " + e.error); done(); };
      synth.resume();
      synth.speak(u);
    })), Promise.resolve());
  }

  async function read() {
    const id = ++run;
    synth.cancel();
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume(); // on the tap, so sound is allowed later
    current = Object.assign(new SpeechSynthesisUtterance(" "), { volume: 0 }); // silent, just unlocks sound
    synth.speak(current);
    let empty = 0;
    label("Pause");
    const imgs = () => [...document.querySelectorAll("#rPages img:not(.ic)")];
    let img = imgs().find((i) => i.getBoundingClientRect().bottom > innerHeight / 2) || imgs()[0];
    try {
      while (img && id === run) {
        img.loading = "eager";
        img.scrollIntoView({ block: "start", behavior: "smooth" });
        status(problem || "Looking for words…");
        const text = await textOf(img);
        if (id !== run) return;
        status(problem || (text ? "Reading: " + text.slice(0, 80) : "No words found on this page"));
        empty = text ? 0 : empty + 1;
        if (empty >= 3) {
          await say("I can't find words on these pages, so I stopped.", id);
          break;
        }
        if (text) await say(text, id);
        else await wait(1500);
        if (id !== run) return;
        const all = imgs(), next = all[all.indexOf(img) + 1];
        if (next) { img = next; continue; }
        const turn = document.querySelector("#rNp"), old = img.src;
        if (!turn || turn.disabled || !turn.offsetParent) break;
        turn.click();
        await wait(1200);
        img = imgs().find((i) => i.src !== old);
      }
    } catch (e) {
      console.error(e);
      if (id === run) { status("Couldn't read this page: " + e.message); await say("Sorry, I couldn't read this page.", id); await wait(4000); }
    }
    if (id === run) stop();
  }

  // "Pause" stops; pressing again starts from the page on screen
  btn.onclick = () => (btn.textContent.trim() === "Pause" ? stop() : read());
  pick.addEventListener("change", () => { if (btn.textContent.trim() === "Pause") { stop(); read(); } });
  document.querySelector("#rClose").addEventListener("click", stop);
  addEventListener("hashchange", () => { if (!location.hash.startsWith("#/read")) stop(); });
  addEventListener("pagehide", stop);
})();
