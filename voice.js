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
  // Kokoro: free open-source voices (Apache 2.0) that run in the visitor's own browser
  const FREE = { af_bella: "Bella", af_heart: "Heart", am_puck: "Puck", am_fenrir: "Fenrir", bf_emma: "Emma" };
  pick.prepend(...Object.entries(FREE).map(([v, name]) => new Option(name + " (free AI)", "kk:" + v)));
  pick.value = "kk:af_bella";
  let kokoro;
  const loadKokoro = () => (kokoro ||= import("https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm")
    .then(({ KokoroTTS }) => KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", {
      dtype: "q8", device: "wasm",
      progress_callback: (p) => { if (p.status === "progress" && /onnx$/.test(p.file)) status("Downloading the voice (first time only): " + Math.round(p.progress) + "%"); },
    }))
    .catch((e) => { kokoro = null; throw e; }));
  async function kokoroSay(text, id) {
    const tts = await loadKokoro();
    for (const part of text.match(/[^.!?]{1,250}[.!?]*(\s|$)|[^.!?]{1,250}[.!?]*/g) || []) {
      if (id !== run) return;
      status("Making the voice: " + part.slice(0, 70));
      await wait(50); // let the message show before the heavy work starts
      const out = await tts.generate(part, { voice: pick.value.slice(3) });
      if (id !== run) return;
      const sound = audioCtx.createBuffer(1, out.audio.length, out.sampling_rate);
      sound.getChannelData(0).set(out.audio);
      status("Reading: " + part.slice(0, 80));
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
    if (pick.value.startsWith("kk:")) {
      try { return await kokoroSay(text, id); }
      catch (e) { status("Free AI voice failed (" + e.message + "), using your device voice"); }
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
        status("Looking for words…");
        const text = await textOf(img);
        if (id !== run) return;
        status(text ? "Reading: " + text.slice(0, 80) : "No words found on this page");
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
