import { chooseTransport, openLinks, randomID } from "./links.js";
import { isKey, MAX_FRAME, MAX_MASK, MAX_STATE, SEATS, parse, validMenu } from "./wire.js";

const RELEASE_AFTER = 700, RECLAIM_AFTER = 2000, EXPIRE_AFTER = 15000;
const VIDEO_GRACE = 3000;

function validInvite({ room, key, transport }) {
  return isKey(room) && isKey(key) && (transport === "peer" || transport === "socket");
}

export function readInvite(url = globalThis.location?.href) {
  try {
    const fragment = new URLSearchParams(new URL(url, globalThis.location?.href).hash.slice(1));
    const invite = { room: fragment.get("room"), key: fragment.get("key"), transport: fragment.get("transport") };
    return validInvite(invite) ? invite : null;
  } catch {
    return null;
  }
}

// Each path is reliable and ordered, but a release on a newly opened channel
// can overtake a press on the old path. Replay recent transitions on handoff.
// The host discards previously applied sequence numbers.
function controlSender(link, getChannel) {
  let lastPath, lastMask = 0;
  const recent = [];
  return message => {
    const now = performance.now();
    const pad = message.t === "pad";
    function deliver(path) {
      const write = packet => path === link ? link.send(packet) : path.send(JSON.stringify(packet));
      if (pad && path !== lastPath) {
        for (const entry of recent) if (now - entry.time < 350) write(entry.packet);
      }
      write(message);
      if (pad) lastPath = path;
    }
    const channel = getChannel();
    if (channel?.readyState === "open" && channel.bufferedAmount < 4096) {
      try { deliver(channel); }
      catch { deliver(link); } // RTC closed between the state check and send.
    } else deliver(link);
    if (pad && message.mask !== lastMask) {
      lastMask = message.mask;
      if (recent.length === 4) recent.shift();
      recent.push({ time: now, packet: message });
    }
  };
}

function paintMenu(track) {
  track?.requestFrame?.();
  // Chrome only captures on a paint, even when a frame was requested. A static
  // menu may already be complete before signaling finishes. Repaint one pixel
  // without changing it, regardless of any transform on the drawing context.
  const canvas = track?.canvas;
  if (canvas?.width && canvas.height) {
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.save();
      ctx.resetTransform();
      ctx.globalAlpha = 0;
      ctx.globalCompositeOperation = "source-over";
      ctx.fillRect(0, 0, 1, 1);
      ctx.restore();
    }
  }
}

// The Mac host already renders and encodes the arena. Prefer its native
// H.264 video path for the additional WebRTC encode. Keep the complete
// list so a guest that needs another codec can still negotiate video.
function preferMacVideo(pc, sender) {
  try {
    const video = pc.getTransceivers().find(t => t.sender === sender);
    const codecs = RTCRtpSender.getCapabilities("video")?.codecs;
    const h264 = codec => codec.mimeType.toLowerCase() === "video/h264";
    if (!video?.setCodecPreferences || !codecs?.some(h264)) return;
    video.setCodecPreferences([...codecs.filter(h264), ...codecs.filter(c => !h264(c))]);
  } catch {
    // A browser may expose capabilities but reject custom preferences.
    // Proceed with its default offer, leaving the controller link intact.
  }
}

// One offer per seat. The host sends game media, never microphone/camera requests.
// Keep button transitions ordered and separate from large HUD updates.
function media(link, { stream, menuTracks, preferH264, onStream, onControl, onFailure }) {
  let pc, channel, videoSender, audioSender, failed = false, chain = Promise.resolve();
  let burst = [];
  function primeVideo() {
    burst.forEach(clearTimeout);
    const track = videoSender?.track;
    if (!menuTracks?.has(track)) return track?.requestFrame?.();
    // Encoders can drop the first frames while estimating available bandwidth.
    paintMenu(track);
    burst = [60, 120, 180, 240, 300].map(delay => setTimeout(() => paintMenu(track), delay));
  }
  const candidates = [];
  const close = () => {
    failed = true;
    burst.forEach(clearTimeout);
    channel?.close();
    pc?.close();
  };
  const fail = () => {
    if (failed) return;
    close();
    onFailure();
  };
  function attach(data) {
    channel = data;
    data.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > 256) return;
      const message = parse(data);
      if (message) onControl(message);
    };
  }
  async function negotiate({ t, sdp, candidate }) {
    if (failed) return;
    if (t === "ice") {
      if (!pc.remoteDescription) candidates.push(candidate);
      else await pc.addIceCandidate(candidate);
      return;
    }
    if (t !== (stream ? "answer" : "offer") || pc.remoteDescription) return;
    await pc.setRemoteDescription({ type: t, sdp });
    for (const pending of candidates.splice(0)) await pc.addIceCandidate(pending);
    if (!stream) {
      await pc.setLocalDescription(await pc.createAnswer());
      link.send({ t: "answer", sdp: pc.localDescription.sdp });
    }
  }
  try {
    pc = new RTCPeerConnection({ iceServers: link.iceServers });
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && !failed) link.send({ t: "ice", candidate });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") fail();
      if (pc.connectionState === "connected") primeVideo();
    };
    if (stream) {
      for (const track of stream.getTracks()) {
        const sender = pc.addTrack(track, stream);
        if (track.kind === "video") videoSender = sender;
        if (track.kind === "audio") audioSender = sender;
      }
      if (preferH264 && videoSender) preferMacVideo(pc, videoSender);
      // A guest can start in a silent menu and later hear the game without a
      // second offer. Keep the same remote stream and the same input channel.
      if (menuTracks && !audioSender) {
        audioSender = pc.addTransceiver("audio", { direction: "sendonly", streams: [stream] }).sender;
      }
      videoSender?.track?.requestFrame?.();
      attach(pc.createDataChannel("pad", { ordered: true }));
      chain = pc.createOffer().then(offer => pc.setLocalDescription(offer)).then(() => {
        if (!failed) link.send({ t: "offer", sdp: pc.localDescription.sdp });
      }).catch(fail);
    } else {
      pc.ontrack = event => onStream(event.streams[0]);
      pc.ondatachannel = event => attach(event.channel);
    }
  } catch {
    queueMicrotask(fail);
  }
  return {
    receive(message) { chain = chain.then(() => negotiate(message)).catch(fail); },
    replace(next) {
      // Serialize quick menu changes with negotiation and earlier replacements.
      chain = chain.then(async () => {
        if (failed) return;
        if (!next) return fail();
        const video = next.getVideoTracks()[0], audio = next.getAudioTracks()[0] ?? null;
        const replacements = [];
        if (videoSender.track !== video) replacements.push(videoSender.replaceTrack(video));
        if (audioSender.track !== audio) replacements.push(audioSender.replaceTrack(audio));
        await Promise.all(replacements);
        stream = next;
        if (!failed) primeVideo();
      }).catch(fail);
      return chain;
    },
    control: controlSender(link, () => !failed && pc?.connectionState === "connected" ? channel : null),
    close,
  };
}

function jpegRelay(canvas, send, active) {
  let busy = false, stopped = false;
  const scaled = document.createElement("canvas");
  const timer = setInterval(() => {
    if (busy || !active() || !canvas.width || !canvas.height) return;
    const ratio = Math.min(1, 960 / canvas.width, 540 / canvas.height);
    const width = Math.round(canvas.width * ratio), height = Math.round(canvas.height * ratio);
    if (scaled.width !== width || scaled.height !== height) {
      scaled.width = width;
      scaled.height = height;
    }
    scaled.getContext("2d").drawImage(canvas, 0, 0, width, height);
    busy = true;
    scaled.toBlob(blob => {
      busy = false;
      if (!stopped && blob && blob.size <= MAX_FRAME && active()) send(blob);
    }, "image/jpeg", 0.68);
  }, 80);
  return () => { stopped = true; clearInterval(timer); };
}

export async function createRoom({
  canvas, stream, audioTrack, blockedMask = 0, transport = "auto", baseURL = location.href,
  iceServers, peerOptions, preferH264 = false, sourceForSeat, onMenu, onPad, onSeats, onStatus, onClose,
}) {
  const url = new URL(baseURL, location.href);
  if (transport === "auto") transport = await chooseTransport(url);
  const invite = { room: randomID(), key: randomID(), transport };
  if (!validInvite(invite)) throw Error("Unknown room transport.");
  if (transport === "socket" && url.origin !== location.origin) throw Error("Hosted rooms need the host page origin.");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw Error("Invalid guest URL.");
  url.search = "";
  url.hash = new URLSearchParams(invite);
  if (transport === "socket" && !canvas) throw Error("Hosted rooms need a game canvas for fallback video.");
  const owned = !stream && canvas?.captureStream?.(60);
  const tracks = (stream || owned)?.getTracks() || [];
  if (audioTrack && !tracks.includes(audioTrack)) tracks.push(audioTrack);
  const game = tracks.some(track => track.kind === "video") ? new MediaStream(tracks) : null;
  if (!game && !canvas) throw Error("WebRTC game capture is unavailable.");
  const shared = { stream: game };

  const players = new Map(), pending = new Set();
  let closed = false, latest, endpoint;
  function seats() {
    const list = Array.from(players, ([seat, player]) => ({ seat, route: player.route }));
    list.sort((a, b) => a.seat - b.seat);
    onSeats?.(list.reduce((mask, { seat }) => mask | (1 << seat), 0), list);
  }
  function incoming(link) {
    if (closed || pending.size >= 6) return link.close();
    pending.add(link);
    const timeout = setTimeout(() => remove(), 7000);
    let seat, rtc, reclaimTimer, removed = false, lastSeq = -1;
    const player = { link, mask: 0, route: "direct" };
    let source, stopMenu, switching, canCapture = !!game;
    const captures = new Set();
    function releaseVideo(track) {
      if (captures.delete(track)) track.stop();
    }
    function stopCapture() {
      canCapture = false;
      for (const track of captures) releaseVideo(track);
    }
    function readSource() {
      const menu = sourceForSeat?.(seat);
      if (menu == null) return shared;
      const { canvas, audioTrack } = menu;
      if (!canvas) throw Error("Missing private menu canvas.");
      const same = canvas === source?.canvas;
      if (same && audioTrack === source.audioTrack) return source;
      const video = canCapture && (same ? source.video : canvas.captureStream?.(30)?.getVideoTracks()[0]);
      if (video && !same) {
        captures.add(video);
        // Favor readable text while the connection ramps up.
        video.contentHint = "detail";
      }
      const stream = video ? new MediaStream(audioTrack ? [video, audioTrack] : [video]) : null;
      return { canvas, audioTrack, video, stream };
    }
    function refresh() {
      if (removed) return;
      let next;
      try { next = readSource(); }
      catch {
        onStatus?.("Could not capture a private menu.");
        return remove();
      }
      if (next === source) return switching;
      const previous = source;
      source = next;
      player.personal = next !== shared;
      if (previous?.canvas !== next.canvas) {
        stopMenu?.();
        stopMenu = next.canvas && jpegRelay(next.canvas, blob => endpoint.frame(blob, [link]),
          () => !removed && player.route === "relay");
      }
      if (!previous) {
        const noMedia = () => { stopCapture(); link.send({ t: "noMedia" }); };
        if (next.stream) {
          rtc = media(link, {
            stream: next.stream, menuTracks: sourceForSeat && captures, preferH264, onControl: control, onFailure: noMedia,
          });
        } else noMedia();
      } else if (rtc) {
        switching = rtc.replace(next.stream).finally(() => {
          if (previous.video !== next.video) releaseVideo(previous.video);
        });
      }
      return switching;
    }
    function remove(replaced = false, dropped = false) {
      if (removed) return;
      removed = true;
      clearTimeout(timeout);
      clearTimeout(reclaimTimer);
      pending.delete(link);
      rtc?.close();
      stopMenu?.();
      stopCapture();
      link.close();
      if (seat !== undefined) {
        players.delete(seat);
        // Keep the draft and controller assignment during a short outage,
        // but hold no old link, track or input. Only the same ticket can
        // reclaim this slot. An explicit leave still releases it immediately.
        if (dropped && player.reconnect && !closed) {
          const held = {
            route: "rejoining", resume: player.resume, until: performance.now() + EXPIRE_AFTER,
            remove(replaced) {
              if (players.get(seat) !== held) return;
              players.delete(seat);
              if (!replaced) seats();
            },
          };
          players.set(seat, held);
        }
        onPad?.(seat, 0);
        if (!replaced) seats();
      }
    }
    player.remove = remove;
    link.onclose = () => remove(false, true);
    function control(message) {
      if (removed) return;
      if (message.t === "menu") {
        if (Object.keys(message).length === 2 && validMenu(message.event)) {
          player.lastSeen = performance.now();
          onMenu?.(seat, message.event);
        }
        return;
      }
      if (message.t === "ping" && Number.isFinite(message.time)) {
        player.lastSeen = performance.now();
        const reply = { t: "pong", time: message.time };
        if (rtc) rtc.control(reply);
        else link.send(reply);
      }
      if (message.t !== "pad" || !Number.isSafeInteger(message.seq) || message.seq <= lastSeq ||
          !Number.isInteger(message.mask) || message.mask < 0 || message.mask > MAX_MASK) return;
      lastSeq = message.seq;
      player.lastInput = player.lastSeen = performance.now();
      if (player.mask === message.mask) return;
      player.mask = message.mask;
      onPad?.(seat, message.mask);
    }
    function reject(reason) {
      link.send({ t: "reject", reason });
      link.onmessage = null;
      setTimeout(remove, 100);
    }
    function admit(next) {
      seat = next;
      player.lastSeen = performance.now();
      player.resume = randomID();
      players.set(seat, player);
      clearTimeout(timeout);
      pending.delete(link);
      link.send({ t: "welcome", seat, resume: player.resume });
      if (latest) link.send(latest);
      // Give the host a chance to allocate this seat's canvas before capture.
      seats();
      player.refresh = refresh;
      refresh();
    }
    function join({ preferred, resume, reconnect }) {
      player.reconnect = reconnect === true;
      if (!SEATS.includes(preferred) || !isKey(resume)) {
        const available = SEATS.filter(n => !(blockedMask & (1 << n)) && !players.has(n));
        if (!available.length) return reject("Room full.");
        return admit(available.includes(preferred) ? preferred : available[0]);
      }
      // A reload can arrive before its old link disappears. Wait only for the
      // rest of the silence window, and never give a resume request a second seat.
      if (blockedMask & (1 << preferred)) return reject("blocked");
      const owner = players.get(preferred);
      if (!owner) return admit(preferred);
      if (resume !== owner.resume) return reject("occupied");
      if (owner.route === "rejoining") return admit(preferred);
      const seen = owner.lastSeen;
      const remaining = RECLAIM_AFTER - (performance.now() - seen);
      function reclaim() {
        reclaimTimer = undefined;
        if (removed || closed) return;
        if (blockedMask & (1 << preferred)) return reject("blocked");
        const current = players.get(preferred);
        if (current && current.resume !== resume) return reject("occupied");
        if (current && current.route !== "rejoining" &&
            (current !== owner || current.lastSeen !== seen)) return reject("occupied");
        current?.remove(true);
        admit(preferred);
      }
      if (remaining > 0) reclaimTimer = setTimeout(reclaim, Math.ceil(remaining));
      else reclaim();
    }
    link.onmessage = message => {
      if (removed) return;
      if (seat === undefined) {
        if (reclaimTimer !== undefined) return;
        if (message.t !== "hello" || message.key !== invite.key) return remove();
        return join(message);
      }
      switch (message.t) {
        case "leave": return remove();
        case "ice": case "answer": return rtc?.receive(message);
        case "route":
          if (["relay", "direct"].includes(message.route) &&
              player.route !== message.route) {
            player.route = message.route;
            seats();
          }
          return;
        default: control(message);
      }
    };
  }
  const releaseCapture = () => { if (owned) owned.getTracks().forEach(track => track.stop()); };
  try {
    endpoint = await openLinks({ ...invite, incoming, iceServers, peerOptions, onStatus });
  } catch (error) {
    releaseCapture();
    throw error;
  }
  const sharedRelay = player => player.route === "relay" && !player.personal;
  const stopRelay = canvas && jpegRelay(canvas, blob => {
    const current = Array.from(players.values());
    // Keep one encode and upload for the shared game, even in a mixed lobby.
    if (transport === "peer" || current.some(player => player.personal)) endpoint.frame(blob, current.filter(sharedRelay).map(p => p.link));
    else endpoint.frame(blob);
  }, () => !closed && Array.from(players.values()).some(sharedRelay));
  const watchdog = setInterval(() => {
    const now = performance.now();
    for (const [seat, player] of players) {
      if (player.route === "rejoining") {
        if (now >= player.until) player.remove();
      } else if (now - player.lastSeen > EXPIRE_AFTER) {
        player.link.send({ t: "expired" });
        player.remove();
      } else if (player.mask && now - player.lastInput > RELEASE_AFTER) {
        player.mask = 0;
        onPad?.(seat, 0);
      }
    }
  }, 100);
  function close(reason = "Room closed.") {
    if (closed) return;
    closed = true;
    window.removeEventListener("pagehide", leave);
    clearInterval(watchdog);
    if (stopRelay) stopRelay();
    for (const { link, remove } of players.values()) {
      link?.send({ t: "ended" });
      remove();
    }
    for (const link of pending) link.onclose();
    endpoint.close();
    releaseCapture();
    onClose?.(reason);
  }
  function leave() { close(); }
  endpoint.onclose = close;
  window.addEventListener("pagehide", leave);
  onStatus?.("Private room ready.");
  return {
    transport, url: url.href, close,
    setBlocked(mask) { blockedMask = mask; },
    async refreshSources() {
      await Promise.all(Array.from(players.values(), player => player.refresh?.()));
    },
    broadcast(state) {
      const serialized = JSON.stringify(state);
      if (typeof serialized !== "string" || new TextEncoder().encode(serialized).length > MAX_STATE) {
        throw RangeError("Room status must fit in 64 KiB of JSON.");
      }
      latest = { t: "state", state: JSON.parse(serialized) };
      for (const player of players.values()) player.link?.send(latest);
    },
  };
}

// Keep the input handlers mounted across a dropped connection. No attacks
// queued while disconnected can leak through on the new link.
export async function joinRoom(options) {
  if (!options.reconnect) return connectGuest(options);
  const ticket = {};
  let current, timer, stopped = false, attempts = 0;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener("pagehide", stop);
  };
  const end = reason => {
    if (stopped) return;
    stop();
    options.onClose?.(reason);
  };
  function retry(reason) {
    if (stopped) return;
    const delay = [400, 1200, 2500, 4500][attempts++];
    if (!delay || !ticket.resume) return end(reason);
    options.onReconnect?.(attempts);
    timer = setTimeout(async () => {
      try {
        const session = await open();
        if (stopped) return session.close();
        current = session;
        attempts = 0;
        options.onReconnect?.(0);
      } catch (error) {
        if (error.denied) end(error.message);
        else retry(error.message);
      }
    }, delay);
  }
  const open = () => connectGuest({
    ...options, ticket,
    onClose(reason, dropped) {
      current = null;
      if (dropped) retry(reason);
      else end(reason);
    },
  });
  current = await open();
  window.addEventListener("pagehide", stop);
  return {
    seat: current.seat,
    send(mask) { current?.send(mask); },
    menu(event) { return current?.menu(event) ?? false; },
    close() { current ? current.close() : end("Left room."); },
  };
}

async function connectGuest({
  video, canvas, invite = location.href, iceServers, peerOptions,
  onSeat, onState, onRoute, onStatus, onLatency, onClose, ticket,
}) {
  const parsed = invite && validInvite(invite) ? invite : readInvite(invite);
  if (!parsed) throw Error("Use the full private invite including its fragment.");
  const socket = parsed.transport === "socket";
  if (!video || (socket && !canvas)) throw Error("Missing guest video or fallback canvas.");
  video.autoplay = video.playsInline = video.muted = true;
  video.hidden = true;
  if (canvas) canvas.hidden = true;
  onStatus?.("Connecting to host…");
  const link = await openLinks({ ...parsed, iceServers, peerOptions, onStatus });
  const storageKey = "rumble-seat:" + parsed.room;
  let preferred, resume, seat, route, rtc, heartbeat, ping, startup, stall;
  let seq = 0, held = 0, closed = false, decoding = false, relayRequested = false, lastPong;
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    preferred = SEATS.includes(saved) ? saved : saved?.seat;
    if (isKey(saved?.resume)) resume = saved.resume;
  } catch { /* storage disabled */ }
  // An in-memory ticket also works in file tabs that block storage.
  if (ticket?.resume) ({ preferred, resume } = ticket);

  function setRoute(next) {
    if (closed || next === route) return;
    route = next;
    clearTimeout(startup);
    clearTimeout(stall);
    video.hidden = next !== "direct";
    if (canvas) canvas.hidden = next !== "relay";
    if (next === "direct" && (socket || relayRequested)) {
      relayRequested = false;
      link.send({ t: "route", route });
    }
    onRoute?.(route);
  }
  function fallback() {
    if (closed || relayRequested) return;
    if (!canvas) return close("Video connection failed. Try a hosted room.");
    // No JPEG leaves the host until a guest asks for fallback. Keep trying
    // WebRTC in parallel and switch the display only on a decoded picture.
    clearTimeout(startup);
    clearTimeout(stall);
    relayRequested = true;
    route = null;
    link.send({ t: "route", route: "relay" });
    startup = setTimeout(() => close("No fallback video received."), 10000);
  }
  function playing() {
    clearTimeout(stall);
    if (video.videoWidth && video.readyState >= 2) setRoute("direct");
  }
  function waiting() {
    if (route !== "direct") return;
    clearTimeout(stall);
    stall = setTimeout(fallback, VIDEO_GRACE);
  }
  function onStream(stream) {
    if (!stream || closed || video.srcObject === stream) return;
    video.srcObject = stream;
    video.play().catch(fallback);
  }

  function control(message) {
    if (message.t === "pong" && Number.isFinite(message.time)) {
      lastPong = performance.now();
      onLatency?.(Math.max(0, Math.round(lastPong - message.time)));
    }
  }
  function send(mask) {
    if (!Number.isInteger(mask) || mask < 0 || mask > MAX_MASK) throw RangeError("Invalid controller mask.");
    if (closed || seat === undefined) return;
    held = mask;
    rtc.control({ t: "pad", seq: ++seq, mask });
  }
  function menu(event) {
    if (closed || seat === undefined || !validMenu(event)) return false;
    // Keep searches, taps and page changes on one ordered connection, even
    // while the low-latency gamepad channel is connecting or reconnecting.
    link.send({ t: "menu", event });
    return true;
  }
  function release() { send(0); }
  function visibility() { if (document.hidden) release(); }
  function leave() { close("Left room.", !!ticket); }
  function close(reason = "Left room.", dropped = false, denied = false) {
    if (closed) return;
    closed = true;
    clearTimeout(startup);
    clearTimeout(stall);
    clearInterval(heartbeat);
    clearInterval(ping);
    window.removeEventListener("pagehide", leave);
    window.removeEventListener("blur", release);
    document.removeEventListener("visibilitychange", visibility);
    video.removeEventListener("playing", playing);
    video.removeEventListener("waiting", waiting);
    if (seat !== undefined && !dropped) link.send({ t: "leave" });
    rtc?.close();
    link.close();
    video.srcObject = null;
    video.hidden = true;
    if (canvas) canvas.hidden = true;
    if (seat === undefined) rejectAdmission(Object.assign(Error(reason), { denied }));
    else onClose?.(reason, dropped);
  }
  let rejectAdmission;
  const ready = new Promise((resolve, reject) => {
    rejectAdmission = reject;
    startup = setTimeout(() => close("The host did not accept the invite."), 10000);
    link.onclose = reason => close(reason, reason !== "Host ended the room.");
    link.onframe = async blob => {
      if (!relayRequested || closed || decoding || seat === undefined) return;
      decoding = true;
      let frame;
      try {
        frame = await createImageBitmap(blob);
        if (closed || !relayRequested) return;
        if (canvas.width !== frame.width || canvas.height !== frame.height) {
          canvas.width = frame.width;
          canvas.height = frame.height;
        }
        canvas.getContext("2d").drawImage(frame, 0, 0);
        setRoute("relay");
      } catch { /* A dropped JPEG will be replaced by the next frame. */ }
      finally {
        frame?.close();
        decoding = false;
      }
    };
    link.onmessage = message => {
      if (closed) return;
      if (seat === undefined) {
        if (message.t === "reject") {
          if (ticket?.resume) return close("Your seat is no longer available.", false, true);
          if (message.reason === "occupied") return close("Your previous seat is in use. Close your other tab or wait a moment, then try again.");
          if (message.reason === "blocked") return close("Your previous seat is closed for this round. Try again between battles.");
          return close("Room full.");
        }
        if (message.t !== "welcome" || !SEATS.includes(message.seat)) return close("Invalid host response.");
        seat = message.seat;
        if (ticket && isKey(message.resume)) Object.assign(ticket, { preferred: seat, resume: message.resume });
        clearTimeout(startup);
        startup = canvas ? setTimeout(fallback, socket ? VIDEO_GRACE : 5000)
          : setTimeout(() => close("No video received from the host."), 20000);
        try {
          sessionStorage.setItem(storageKey, JSON.stringify({ seat, resume: message.resume }));
        } catch { /* storage disabled */ }
        video.addEventListener("playing", playing);
        video.addEventListener("waiting", waiting);
        window.addEventListener("blur", release);
        window.addEventListener("pagehide", leave);
        document.addEventListener("visibilitychange", visibility);
        rtc = media(link, { onStream, onControl: control, onFailure: fallback });
        heartbeat = setInterval(() => send(held), 120);
        lastPong = performance.now();
        const probe = () => {
          const time = performance.now();
          if (ticket && !document.hidden && time - lastPong > 7000) return close("Host stopped responding.", true);
          rtc.control({ t: "ping", time });
        };
        ping = setInterval(probe, 1000);
        probe();
        onSeat?.(seat);
        resolve({ seat, send, menu, close });
        return;
      }
      switch (message.t) {
        case "ice": case "offer": return rtc.receive(message);
        case "state": return onState?.(message.state);
        case "noMedia": return fallback();
        case "ended": return close("Host ended the room.");
        case "expired": return close("Controller disconnected. Reopen the invite to rejoin.", true);
        default: control(message);
      }
    };
    link.send({ t: "hello", key: parsed.key, preferred, resume, reconnect: !!ticket });
  });
  return ready;
}
