/* =====================================================================
   nkys-stream.js — ストリーム取得モジュール
   - NKDLP API（主力）: /api/v1/stream/{id}
   - 提供JS（Innertube player）: 代替。失敗時のみ使用
   window.NKStream = { primary, resolve, usable, nkdlpFetch, nkdlpApi }
   ===================================================================== */
(function (root) {
  "use strict";

  /* ---------------- Innertube（提供JS）---------------- */
  var hosts = [
    "https://youtubei.googleapis.com",
    "https://www.googleapis.com"
  ];

  /* 試行順（バンドルの playerChain に準拠）。params "2AMB" は先頭4クライアントのみ */
  var clients = [
    { id: "ANDROID", params: "2AMB", ctx: { clientName: "ANDROID", clientVersion: "21.26.364", androidSdkVersion: 30, osName: "Android", osVersion: "11" } },
    { id: "ANDROID_OLD", params: "2AMB", ctx: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 30, osName: "Android", osVersion: "11" } },
    { id: "ANDROID_SDKLESS", params: "2AMB", ctx: { clientName: "ANDROID", clientVersion: "20.10.38", osName: "Android", osVersion: "11" } },
    { id: "IOS", params: "2AMB", ctx: { clientName: "IOS", clientVersion: "21.26.3", deviceMake: "Apple", deviceModel: "iPhone17,5", osName: "iOS", osVersion: "26.0.0.23A344" } },
    { id: "GAPI_ANDROID", params: null, ctx: { clientName: "ANDROID", clientVersion: "20.03.35", androidSdkVersion: 34, osName: "Android", osVersion: "14" } },
    { id: "GAPI_IOS", params: null, ctx: { clientName: "IOS", clientVersion: "20.03.02", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.2.1.22C161" } },
    { id: "ANDROID_FALLBACK", params: null, ctx: { clientName: "ANDROID", clientVersion: "21.26.364", androidSdkVersion: 30, osName: "Android", osVersion: "11" } }
  ];

  function aborted(signal) {
    if (signal && signal.aborted) throw new DOMException("動画取得を中断しました", "AbortError");
  }

  /* 再生に使えるか（映像付きの formatStreams / adaptiveFormats / hlsUrl のいずれか） */
  function usable(v) {
    if (!v) return false;
    if (v.hlsUrl) return true;
    if ((v.formatStreams || []).some(function (f) { return f.url && /^video\//.test(f.type || "video/mp4"); })) return true;
    var a = v.adaptiveFormats || [];
    return a.some(function (f) { return f.url && /^video\//.test(f.type || ""); }) &&
      a.some(function (f) { return f.url && /^audio\//.test(f.type || ""); });
  }

  /* 提供JSの取得は sandbox 化した iframe 経由（オリジンを分離）。
     許可するのは googleapis のプレイヤー API のみ。デシファー等は行わない */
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
          if (u.protocol !== "https:" || ["www.googleapis.com", "youtubei.googleapis.com"].indexOf(u.hostname) < 0 || u.pathname !== "/youtubei/v1/player" || u.username || u.password) throw new Error("取得先が許可されていません");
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
        var timer;
        function finish(error, result) {
          clearTimeout(timer); pending.delete(id);
          if (signal) signal.removeEventListener("abort", cancel);
          if (error) reject(error); else resolve(result);
        }
        function cancel() { finish(new DOMException("動画取得を中断しました", "AbortError")); }
        timer = setTimeout(function () { finish(new Error("動画取得がタイムアウトしました")); }, timeout);
        pending.set(id, function (d) {
          if (!d.ok) { finish(new Error("提供JSの取得先から動画を取得できませんでした")); return; }
          try { finish(null, JSON.parse(d.text)); }
          catch (_) { finish(new Error("動画の応答を読み取れませんでした")); }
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
      root.removeEventListener("message", receive);
      frame.remove();
    };
    return request;
  }

  /* 提供JS: クライアントを順に試し、最初に再生可能な応答を返す */
  async function primary(id, signal, normalize, suppliedTransport) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(id || ""))) throw new Error("動画IDが正しくありません");
    aborted(signal);
    var transport = suppliedTransport || createTransport();
    var deadline = Date.now() + 18000;
    try {
      for (var i = 0; i < clients.length; i++) {
        var c = clients[i];
        var stop = false;
        for (var j = 0; j < hosts.length; j++) {
          aborted(signal);
          var remaining = deadline - Date.now();
          if (remaining <= 0) throw new Error("提供JSでの動画取得がタイムアウトしました");
          var body = {
            context: { client: Object.assign({}, c.ctx, { hl: "ja", gl: "JP" }) },
            videoId: id,
            contentCheckOk: true,
            racyCheckOk: true
          };
          if (c.params) body.params = c.params;
          try {
            var p = await transport(hosts[j] + "/youtubei/v1/player?prettyPrint=false", JSON.stringify(body), signal, Math.min(2500, remaining));
            aborted(signal);
            if (!p || !p.streamingData) {
              /* 再生不可かつ streamingData なし → 以降のクライアントも無意味なので打ち切る */
              if (p && p.playabilityStatus && p.playabilityStatus.status === "UNPLAYABLE") { stop = true; break; }
              continue;
            }
            var v = normalize(p, id);
            if (usable(v)) { v.__src = "innertube"; v.__client = c.id; return v; }
          } catch (e) { aborted(signal); }
        }
        if (stop) break;
      }
      throw new Error("提供JSから再生できるストリームが取得できませんでした");
    } finally {
      if (!suppliedTransport) transport.dispose();
    }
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

  /* ---------------- NKDLP（主力）: /api/v1/stream/{id} の生の応答を返す ---------------- */
  var NKDLP_API = "https://nkdlp-api.hayabo1123.workers.dev";
  var NKDLP_TIMEOUT = 45000;

  function nkFailure(stage, reason, extra, retryable) {
    var e = new Error(reason);
    e.stage = stage;
    e.extra = extra || "";
    e.retryable = !!retryable;
    return e;
  }
  function nkAbort() {
    return new DOMException("動画取得を中断しました", "AbortError");
  }

  /* 1 回分の取得。カスタムヘッダーは付けない（CORS のプリフライトを避ける） */
  async function nkdlpOnce(id, signal) {
    var ctl = new AbortController();
    var timedOut = false;
    var timer = setTimeout(function () { timedOut = true; ctl.abort(); }, NKDLP_TIMEOUT);
    var onAbort = function () { ctl.abort(); };
    if (signal) {
      if (signal.aborted) { clearTimeout(timer); throw nkAbort(); }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      var res;
      try {
        res = await fetch(NKDLP_API + "/api/v1/stream/" + encodeURIComponent(id), {
          method: "GET", mode: "cors", credentials: "omit", cache: "no-store",
          referrerPolicy: "no-referrer", signal: ctl.signal
        });
      } catch (e) {
        if (signal && signal.aborted) throw nkAbort();
        if (timedOut) throw nkFailure("timeout", "NKDLP の応答がタイムアウトしました（45秒）", "", true);
        throw nkFailure("network", "NKDLP に接続できません（通信エラー）", String(e && e.message || e), true);
      }
      var text = await res.text();
      if (!res.ok) {
        var em = "";
        try { var ej = JSON.parse(text); em = ej.error || ej.message || ""; }
        catch (_) { em = text.slice(0, 120); }
        throw nkFailure("http", "NKDLP が HTTP " + res.status + " を返しました", String(em), res.status >= 500);
      }
      var body = null;
      try {
        body = JSON.parse(text);
        if (typeof body === "string") body = JSON.parse(body); // 二重エンコード対策
      } catch (_) {
        throw nkFailure("json", "NKDLP の応答が JSON ではありません", text.slice(0, 120), true);
      }
      if (!body || typeof body !== "object")
        throw nkFailure("json", "NKDLP の応答が空です", "", true);
      root.__nkdlpRaw = body; // デバッグ用（コンソールで確認可能）
      return body;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  /* 失敗時は 1 回だけ再試行する */
  async function nkdlpFetch(id, signal) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(id || "")))
      throw nkFailure("input", "動画IDが正しくありません", "", false);
    var last = null;
    for (var attempt = 0; attempt < 2; attempt++) {
      if (signal && signal.aborted) throw nkAbort();
      try { return await nkdlpOnce(id, signal); }
      catch (e) {
        if (e && e.name === "AbortError") throw e;
        last = e;
        if (!e.retryable) break;
        if (attempt === 0) await new Promise(function (r) { setTimeout(r, 1000); });
      }
    }
    throw last || nkFailure("unknown", "NKDLP の取得に失敗しました", "", false);
  }

  root.NKStream = {
    primary: primary,
    resolve: resolve,
    usable: usable,
    nkdlpFetch: nkdlpFetch,
    nkdlpApi: NKDLP_API
  };
})(globalThis);
