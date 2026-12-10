/* Adapted from the supplied choco-yt Innertube client; no second UI is mounted. */
(function (root) {
  "use strict";
  var hosts = ["https://www.googleapis.com", "https://youtubei.googleapis.com"];
  var clients = [
    { clientName: "ANDROID", clientVersion: "21.26.364", androidSdkVersion: 30, osName: "Android", osVersion: "11" },
    { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 30, osName: "Android", osVersion: "11" },
    { clientName: "ANDROID", clientVersion: "20.10.38", osName: "Android", osVersion: "11" },
    { clientName: "IOS", clientVersion: "21.26.3", deviceMake: "Apple", deviceModel: "iPhone17,5", osName: "iOS", osVersion: "26.0.0.23A344" },
    { clientName: "ANDROID", clientVersion: "20.03.35", androidSdkVersion: 34, osName: "Android", osVersion: "14" },
    { clientName: "IOS", clientVersion: "20.03.02", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.2.1.22C161" },
    { clientName: "ANDROID", clientVersion: "21.26.364", androidSdkVersion: 30, osName: "Android", osVersion: "11" }
  ];
  function aborted(signal) {
    if (signal && signal.aborted) throw new DOMException("動画取得を中断しました", "AbortError");
  }
  function usable(v) {
    if (!v) return false;
    if (v.hlsUrl) return true;
    if ((v.formatStreams || []).some(function (f) { return f.url && /^video\//.test(f.type || "video/mp4"); })) return true;
    var a = v.adaptiveFormats || [];
    return a.some(function (f) { return f.url && /^video\//.test(f.type || ""); }) && a.some(function (f) { return f.url && /^audio\//.test(f.type || ""); });
  }
  // Like the supplied client, isolate the request origin with a sandboxed bridge.
  // It does not bypass server access restrictions or decipher protected streams.
  function createTransport() {
    var frame = document.createElement("iframe"), pending = new Map(), counter = 0;
    frame.hidden = true;
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    var readyResolve;
    var ready = new Promise(function (resolve) { readyResolve = resolve; });
    function receive(e) {
      if (e.source !== frame.contentWindow || !e.data) return;
      if (e.data.type === "NK_PRIMARY_READY") { readyResolve(); return; }
      if (e.data.type !== "NK_PRIMARY_RESULT") return;
      var job = pending.get(e.data.id);
      if (!job) return;
      job(e.data);
    }
    root.addEventListener("message", receive);
    frame.srcdoc = '<!doctype html><meta name="referrer" content="no-referrer"><script>(' + function () {
      window.addEventListener("message", async function (ev) {
        var d = ev.data;
        if (ev.source !== parent || !d || d.type !== "NK_PRIMARY_FETCH") return;
        try {
          var u = new URL(d.url);
          if (u.protocol !== "https:" || !["www.googleapis.com", "youtubei.googleapis.com"].includes(u.hostname) || u.pathname !== "/youtubei/v1/player" || u.username || u.password) throw new Error("取得先が許可されていません");
          var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, d.timeout);
          try {
            var r = await fetch(u.href, { method: "POST", mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: d.body, signal: ctl.signal });
            var text = await r.text();
            parent.postMessage({ type: "NK_PRIMARY_RESULT", id: d.id, ok: r.ok, text: text }, "*");
          } finally { clearTimeout(timer); }
        } catch (_) { parent.postMessage({ type: "NK_PRIMARY_RESULT", id: d.id, ok: false }, "*"); }
      });
      parent.postMessage({ type: "NK_PRIMARY_READY" }, "*");
    }.toString() + ')();<\/script>';
    document.body.appendChild(frame);
    function request(url, body, signal, timeout) {
      return new Promise(function (resolve, reject) {
        var id = ++counter;
        function finish(error, result) {
          clearTimeout(timer); pending.delete(id);
          if (signal) signal.removeEventListener("abort", cancel);
          if (error) reject(error); else resolve(result);
        }
        function cancel() { finish(new DOMException("動画取得を中断しました", "AbortError")); }
        var timer = setTimeout(function () { finish(new Error("動画取得がタイムアウトしました")); }, timeout);
        pending.set(id, function (d) {
          if (!d.ok) { finish(new Error("提供JSの取得先から動画を取得できませんでした")); return; }
          try { finish(null, JSON.parse(d.text)); } catch (_) { finish(new Error("動画の応答を読み取れませんでした")); }
        });
        if (signal) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) { cancel(); return; }
        }
        ready.then(function () {
          if (pending.has(id) && frame.contentWindow) frame.contentWindow.postMessage({ type: "NK_PRIMARY_FETCH", id: id, url: url, body: body, timeout: timeout }, "*");
        });
      });
    }
    request.dispose = function () {
      pending.forEach(function (job) { job({ ok: false }); });
      root.removeEventListener("message", receive); frame.remove();
    };
    return request;
  }
  async function primary(id, signal, normalize, suppliedTransport) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(id || ""))) throw new Error("動画IDが正しくありません");
    aborted(signal);
    var transport = suppliedTransport || createTransport(), deadline = Date.now() + 18000;
    try {
      for (var i = 0; i < clients.length; i++) {
        for (var j = 0; j < hosts.length; j++) {
          aborted(signal);
          var remaining = deadline - Date.now();
          if (remaining <= 0) throw new Error("提供JSでの動画取得がタイムアウトしました");
          var body = { context: { client: Object.assign({}, clients[i], { hl: "ja", gl: "JP" }) }, videoId: id, contentCheckOk: true, racyCheckOk: true };
          if (i < 4) body.params = "2AMB";
          try {
            var p = await transport(hosts[j] + "/youtubei/v1/player?prettyPrint=false", JSON.stringify(body), signal, Math.min(2500, remaining));
            aborted(signal);
            var v = normalize(p, id);
            if (usable(v)) { v.__src = "innertube"; return v; }
          } catch (e) { aborted(signal); }
        }
      }
      throw new Error("提供JSから再生できるストリームが取得できませんでした");
    } finally { if (!suppliedTransport) transport.dispose(); }
  }
  async function resolve(id, signal, first, fallback) {
    aborted(signal);
    try {
      var v = await first(id, signal);
      aborted(signal);
      if (!usable(v)) throw new Error("再生できるストリームがありません");
      return v;
    } catch (e) {
      aborted(signal);
      if (e && e.name === "AbortError") throw e;
      var alternative = await fallback(id, signal);
      aborted(signal);
      if (!usable(alternative)) throw new Error("NKDLPでも再生できるストリームが取得できませんでした");
      return alternative;
    }
  }
  root.NKStream = { primary: primary, resolve: resolve, usable: usable };
})(globalThis);
