/* quiet-salad Worker のチャンネル応答を NKYS の表示形式へ変換する。 */
(function (root) {
  "use strict";

  function number(value) {
    if (typeof value === "number") return isFinite(value) ? value : 0;
    var source = String(value == null ? "" : value).replace(/[,\s]/g, "");
    var match = source.match(/([\d.]+)(億|万|[KkMmBb])?/);
    if (!match) return 0;
    var unit = match[2] || "";
    var multiplier = unit === "億" ? 1e8 : unit === "万" ? 1e4 :
      /[Kk]/.test(unit) ? 1e3 : /[Mm]/.test(unit) ? 1e6 : /[Bb]/.test(unit) ? 1e9 : 1;
    return Math.round(parseFloat(match[1]) * multiplier) || 0;
  }

  function duration(value) {
    if (typeof value === "number") return Math.max(0, value);
    var text = String(value || "").trim();
    if (!text) return 0;
    if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
    var parts = text.split(":").map(function (part) { return parseInt(part, 10) || 0; });
    if (parts.length < 2 || parts.length > 3) return 0;
    return parts.reduce(function (total, part) { return total * 60 + part; }, 0);
  }

  function images(value) {
    if (!value) return [];
    var list = Array.isArray(value) ? value : [value];
    return list.map(function (item) {
      if (!item) return null;
      if (typeof item === "string") return { url: item };
      return item.url ? item : null;
    }).filter(Boolean);
  }

  function list(data, tab) {
    if (!data || typeof data !== "object") return [];
    var keys = tab === "playlists" ? ["playlists"] :
      tab === "shorts" ? ["shorts"] :
      tab === "live" ? ["live", "streams"] : ["videos", "latestVideos"];
    for (var i = 0; i < keys.length; i++) {
      if (Array.isArray(data[keys[i]])) return data[keys[i]];
    }
    if (!tab) {
      var fallback = ["shorts", "live", "streams", "contents", "items", "results"];
      for (var j = 0; j < fallback.length; j++) {
        if (Array.isArray(data[fallback[j]])) return data[fallback[j]];
      }
    }
    return [];
  }

  function video(item, channel, tab) {
    if (!item || typeof item !== "object") return null;
    var id = item.videoId || item.id;
    if (!/^[\w-]{11}$/.test(String(id || ""))) return null;
    if (/^(playlist|channel|mix)$/i.test(String(item.type || ""))) return null;
    var thumbnails = images(item.videoThumbnails || item.thumbnails || item.thumbnail);
    var itemAuthor = String(item.channelName || item.author || "");
    if (/回視聴|views?/i.test(itemAuthor)) itemAuthor = "";
    var short = tab === "shorts" || !!item.isShort || /short/i.test(String(item.type || ""));
    return {
      type: "video",
      videoId: String(id),
      title: item.title || "",
      author: itemAuthor || (channel && (channel.author || channel.title)) || "",
      authorId: item.authorId || item.channelId || (channel && (channel.authorId || channel.channelId)) || "",
      authorThumbnails: images(item.authorThumbnails || (channel && (channel.authorThumbnails || channel.avatar))),
      lengthSeconds: number(item.lengthSeconds || item.duration) || duration(item.lengthText),
      viewCount: number(item.viewCount != null ? item.viewCount : item.views) || number(item.viewCountText),
      viewCountText: item.viewCountText || "",
      published: number(item.published),
      publishedText: item.publishedText || item.uploadedDate || "",
      isShort: short,
      liveNow: !!(item.liveNow || item.isLiveNow || item.isLive || item.live),
      __thumb: thumbnails.length ? thumbnails[thumbnails.length - 1].url : "",
      __src: "worker"
    };
  }

  function videos(data, tab) {
    return list(data, tab).map(function (item) { return video(item, data, tab); }).filter(Boolean);
  }

  function channel(data, requestedId) {
    if (!data || typeof data !== "object") return null;
    var avatars = images(data.authorThumbnails || data.avatar || data.avatars || data.thumbnails);
    var banners = images(data.authorBanners || data.banner || data.banners);
    return {
      author: data.author || data.title || data.name || "",
      authorId: data.authorId || data.channelId || requestedId || "",
      authorHandle: data.authorHandle || data.handle || "",
      subscriberText: data.subscriberText || "",
      subCount: number(data.subCount != null ? data.subCount : data.subscriberCount) || number(data.subscriberText),
      videoCountText: data.videoCountText || "",
      videoCount: number(data.videoCount) || number(data.videoCountText),
      description: data.description || "",
      authorVerified: !!(data.authorVerified || data.verified),
      authorThumbnails: avatars,
      authorBanners: banners,
      channelUrl: data.channelUrl || data.vanityUrl || ""
    };
  }

  function playlist(item, channelData) {
    if (!item || typeof item !== "object") return null;
    var id = item.playlistId || item.id;
    if (!id) return null;
    var thumbnails = images(item.thumbnails || item.thumbnail);
    return {
      playlistId: id,
      title: item.title || "再生リスト",
      videoCount: number(item.videoCount),
      author: item.author || (channelData && (channelData.author || channelData.title)) || "",
      authorId: item.authorId || (channelData && (channelData.authorId || channelData.channelId)) || "",
      thumbnail: item.thumbnail || "",
      thumbnails: thumbnails,
      videos: []
    };
  }

  function hasMore(data, tab, itemCount) {
    var key = tab === "playlists" ? "playlistsHasMore" : tab === "shorts" ? "shortsHasMore" : tab === "live" ? "liveHasMore" : "videosHasMore";
    if (data && typeof data[key] === "boolean") return data[key];
    return !!itemCount;
  }

  root.NKChannel = { number: number, duration: duration, images: images, list: list, video: video, videos: videos, channel: channel, playlist: playlist, hasMore: hasMore };
})(typeof globalThis !== "undefined" ? globalThis : window);
