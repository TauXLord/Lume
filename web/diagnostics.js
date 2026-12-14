import { $, el, panel, toast } from './view.js';
import { prefs } from './settings.js';

const round = (x) =>
  Number.isFinite(x) ? Math.round(x * 1000) / 1000 : undefined;
const safeCodec = (s) =>
  /^(audio|video)\/[a-zA-Z0-9.-]{1,20}$/.test(s) ? s : undefined;
const sum = (rows, k) =>
  rows.some((r) => Number.isFinite(r[k]))
    ? rows.reduce((a, r) => a + (r[k] || 0), 0)
    : undefined;
// Only fields selected here can leave getStats. Candidate addresses, device
// labels, SDP, track identifiers and free-form error strings are never copied.
export function summarize(stats, previous) {
  const rows = [...stats.values()];
  const pair =
    stats.get(
      rows.find((r) => r.type === 'transport')?.selectedCandidatePairId,
    ) ||
    rows.find(
      (r) =>
        r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded',
    );
  const candidates = [
    stats.get(pair?.localCandidateId),
    stats.get(pair?.remoteCandidateId),
  ];
  const relay = candidates.some((c) => c?.candidateType === 'relay');
  const report = {
    route: relay
      ? 'TURN'
      : candidates.every((c) => c?.candidateType)
        ? 'P2P'
        : undefined,
    rttMs: round(pair?.currentRoundTripTime * 1000),
    availableMbps: round(pair?.availableOutgoingBitrate / 1e6),
  };
  const samples = {};
  report.tracks = rows
    .filter((r) => ['inbound-rtp', 'outbound-rtp'].includes(r.type))
    .map((r) => {
      const up = r.type === 'outbound-rtp',
        last = previous?.[r.id],
        bytes = up ? r.bytesSent : r.bytesReceived;
      samples[r.id] = { bytes, at: r.timestamp };
      const delta =
        last && r.timestamp > last.at && bytes >= last.bytes
          ? (bytes - last.bytes) / (r.timestamp - last.at)
          : undefined;
      const ref = up ? stats.get(r.remoteId) : r;
      const total = ref?.packetsLost + ref?.packetsReceived;
      return {
        direction: up ? 'up' : 'down',
        kind: r.kind,
        codec: safeCodec(stats.get(r.codecId)?.mimeType),
        width: r.frameWidth,
        height: r.frameHeight,
        fps: r.framesPerSecond,
        captureFps: up ? stats.get(r.mediaSourceId)?.framesPerSecond : undefined,
        limit: up ? r.qualityLimitationReason : undefined,
        framesDropped: r.framesDropped,
        jitterMs: round(ref?.jitter * 1000),
        lostPackets: ref?.packetsLost,
        lossPercent: round(
          100 *
            (ref?.fractionLost ?? (total > 0 ? ref.packetsLost / total : NaN)),
        ),
        encodeMs: round((1000 * r.totalEncodeTime) / r.framesEncoded),
        decodeMs: round((1000 * r.totalDecodeTime) / r.framesDecoded),
        jitterBufferMs: round(
          (1000 * r.jitterBufferDelay) / r.jitterBufferEmittedCount,
        ),
        powerEfficient: up ? r.powerEfficientEncoder : r.powerEfficientDecoder,
        MB: round(bytes / 1e6),
        Mbps: round(delta * 0.008),
        MBps: round(delta * 0.001),
      };
    });
  for (const dir of ['up', 'down']) {
    const tracks = report.tracks.filter((t) => t.direction === dir);
    report[dir] = {
      Mbps: round(sum(tracks, 'Mbps')),
      MB: round(sum(tracks, 'MB')),
    };
  }
  return { report, samples };
}
export const warnings = [];
export function warning(kind) {
  warnings.push({ second: Math.round(performance.now() / 1000), kind });
  if (warnings.length > 15) warnings.shift();
}
export function diagnostics(getMesh) {
  let timer,
    last,
    reading = false;
  const history = [],
    cache = new WeakMap();
  async function tick() {
    if (reading || !$('dialog').open || $('diagnosis').hidden) return;
    reading = true;
    try {
      const mesh = getMesh(),
        peers = [];
      for (const p of mesh?.peers.values() || []) {
        try {
          const { report, samples } = summarize(
            await p.pc.getStats(),
            cache.get(p),
          );
          cache.set(p, samples);
          peers.push({ peer: p.id, state: p.pc.connectionState, ...report });
        } catch {
          warning('stats');
        }
      }
      const system = await window.lume?.metrics().catch(() => undefined);
      last = {
        version: system?.version || '2.0.0-beta.10',
        uptimeSeconds: Math.floor(performance.now() / 1000),
        system,
        transport: navigator.connection?.type,
        requested: {
          height: prefs.height || 'native',
          fps: prefs.fps,
          capMbps: prefs.bitrate || 'auto',
        },
        streams: mesh?.users.reduce(
          (a, u) => a + Number(u.screen) + Number(u.camera),
          0,
        ),
        peers,
        warnings,
      };
      const up = round(
          sum(
            peers.map((p) => p.up),
            'Mbps',
          ),
        ),
        down = round(
          sum(
            peers.map((p) => p.down),
            'Mbps',
          ),
        );
      history.push({ s: last.uptimeSeconds, up, down });
      if (history.length > 60) history.shift();
      $('throughput').textContent =
        '↑ ' + (up ?? '—') + '   ↓ ' + (down ?? '—') + ' Mbps';
      const ctx = $('history').getContext('2d');
      ctx.clearRect(0, 0, 480, 100);
      const peak = Math.max(
        0.01,
        ...history.flatMap((h) => [h.up || 0, h.down || 0]),
      );
      for (const [k, color] of [
        ['up', '#75f1cf'],
        ['down', '#81a9ff'],
      ]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        let gap = true;
        history.forEach((h, i) => {
          if (h[k] == null) {
            gap = true;
            return;
          }
          ctx[gap ? 'moveTo' : 'lineTo'](i * 8, 98 - (h[k] / peak) * 94);
          gap = false;
        });
        ctx.stroke();
      }
      const list = $('peerMetrics');
      list.replaceChildren();
      for (const p of peers) {
        const row = el('div', 'contact');
        row.append(
          el(
            'strong',
            '',
            'Par ' +
              p.peer +
              ' · ' +
              (p.route || p.state) +
              ' · RTT ' +
              (p.rttMs ?? '—') +
              ' ms',
          ),
        );
        for (const t of p.tracks)
          row.append(
            el(
              'p',
              'fine',
              [
                t.direction === 'up' ? '↑' : '↓',
                t.codec || t.kind,
                t.width ? t.width + '×' + t.height : '',
                t.fps != null ? t.fps + ' fps' : '',
                t.captureFps != null ? 'captura ' + Math.round(t.captureFps) + ' fps' : '',
                t.limit && t.limit !== 'none'
                  ? 'limite: ' + ({ cpu: 'processador', bandwidth: 'internet' }[t.limit] || t.limit)
                  : t.captureFps != null && t.captureFps < (Number(prefs.fps) || 30) * 0.5
                    ? 'limite: placa de vídeo ocupada'
                    : '',
                t.Mbps != null ? t.Mbps + ' Mbps' : '',
                t.MBps != null ? t.MBps + ' MB/s' : '',
                t.MB != null ? t.MB + ' MB' : '',
              ]
                .filter(Boolean)
                .join(' · '),
            ),
          );
        list.append(row);
      }
      $('rawStats').textContent = JSON.stringify(last, null, 2);
    } finally {
      reading = false;
    }
  }
  $('diagnose').onclick = () => {
    panel('diagnosis');
    tick();
    clearInterval(timer);
    timer = setInterval(tick, 2000);
  };
  $('dialog').addEventListener('close', () => {
    clearInterval(timer);
    history.length = 0;
    last = null;
  });
  $('copyReport').onclick = async () => {
    if (!last) return;
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ ...last, history }, null, 2),
      );
      $('copyReport').textContent = 'Copiado';
    } catch {
      toast('Área de transferência indisponível.');
    }
  };
}
