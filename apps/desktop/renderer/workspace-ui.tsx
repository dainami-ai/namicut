import React, { useEffect, useRef, useState } from "react";
import { Motion } from "../../../packages/project-core/index";

export function Splitter({
  label,
  value,
  min,
  max,
  onChange,
  vertical = false,
  reverse = false,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  vertical?: boolean;
  reverse?: boolean;
}) {
  const cleanup = useRef<(() => void) | null>(null);
  const adjust = (v: number) => onChange(Math.max(min, Math.min(max, v)));
  useEffect(() => () => cleanup.current?.(), []);
  function start(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    cleanup.current?.();
    const origin = vertical ? e.clientY : e.clientX;
    function update(event: MouseEvent) {
      adjust(
        value +
          ((vertical ? event.clientY : event.clientX) - origin) *
            (reverse ? -1 : 1),
      );
    }
    function clear() {
      window.removeEventListener("mousemove", update, true);
      window.removeEventListener("mouseup", finish, true);
      window.removeEventListener("blur", clear);
      cleanup.current = null;
    }
    function finish(event: MouseEvent) {
      update(event);
      clear();
    }
    cleanup.current = clear;
    window.addEventListener("mousemove", update, true);
    window.addEventListener("mouseup", finish, true);
    window.addEventListener("blur", clear);
  }
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={vertical ? "horizontal" : "vertical"}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={`panel-splitter ${vertical ? "horizontal" : ""}`}
      onMouseDown={start}
      onKeyDown={(e) => {
        if (
          ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
        ) {
          e.preventDefault();
          adjust(
            value +
              (["ArrowLeft", "ArrowUp"].includes(e.key) ? -10 : 10) *
                (reverse ? -1 : 1),
          );
        }
      }}
    />
  );
}
const peaksCache = new Map<string, Promise<number[]>>();
export function Waveform({
  assetId,
  sourceDuration,
  start,
  duration,
}: {
  assetId: string;
  sourceDuration: number;
  start: number;
  duration: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [width, setWidth] = useState(0);
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    if (!peaksCache.has(assetId))
      peaksCache.set(assetId, window.nami.call("waveform", { assetId }));
    setFailure("");
    peaksCache
      .get(assetId)!
      .then((v) => {
        if (active) setPeaks(v);
      })
      .catch((e) => {
        peaksCache.delete(assetId);
        if (active) setFailure(String(e));
      });
    return () => {
      active = false;
    };
  }, [assetId, attempt]);
  useEffect(() => {
    if (!canvas.current) return;
    const o = new ResizeObserver(([v]) => setWidth(v.contentRect.width));
    o.observe(canvas.current);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !width) return;
    const ratio = devicePixelRatio || 1;
    c.width = Math.ceil(width * ratio);
    c.height = 38 * ratio;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.clearRect(0, 0, width, 38);
    ctx.fillStyle = "#f0e4d7";
    const maximum = peaks.reduce((m, p) => Math.max(m, p), 0.001);
    for (let x = 0; x < width; x += 2) {
      const from = Math.max(
        0,
        Math.floor(
          ((start + (duration * x) / width) / sourceDuration) * peaks.length,
        ),
      );
      const to = Math.min(
        peaks.length,
        Math.ceil(
          ((start + (duration * (x + 2)) / width) / sourceDuration) *
            peaks.length,
        ),
      );
      let peak = 0;
      for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i]);
      const h = Math.pow(peak / maximum, 0.65) * 35;
      ctx.fillRect(x, 19 - h / 2, 1.4, Math.max(peaks.length ? 0.5 : 0, h));
    }
  }, [width, peaks, start, duration, sourceDuration]);
  return (
    <>
      <canvas
        ref={canvas}
        className="real-waveform"
        aria-label={
          failure
            ? "Waveform unavailable"
            : peaks.length
              ? "Audio waveform"
              : "Analysing audio"
        }
      />
      {failure && (
        <button
          className="waveform-retry"
          title={failure}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setAttempt((v) => v + 1)}
        >
          Retry waveform
        </button>
      )}
      {!peaks.length && !failure && (
        <small className="waveform-status">Reading audio…</small>
      )}
    </>
  );
}
export function AgentSetup({
  enabled,
  workspace,
  send,
}: {
  enabled: boolean;
  workspace: string;
  send: (m: string, a?: any) => Promise<any>;
}) {
  const [client, setClient] = useState("claude"),
    [config, setConfig] = useState(""),
    [copied, setCopied] = useState(false);
  useEffect(() => {
    setCopied(false);
    if (enabled)
      void send("agentConfig", { client }).then((v) => setConfig(v || ""));
    else setConfig("");
  }, [client, enabled]);
  return (
    <div className="agent-setup">
      <h3>Connect your agent</h3>
      <p>Let your agent edit this workspace.</p>
      <label className="form-label">
        Agent
        <select value={client} onChange={(e) => setClient(e.target.value)}>
          <option value="claude">Claude Code</option>
          <option value="codex">Codex</option>
          <option value="json">Other local MCP client</option>
        </select>
      </label>
      {!enabled ? (
        <button
          className="primary"
          disabled={!workspace}
          onClick={() => send("mcp", { enabled: true })}
        >
          Enable agent access
        </button>
      ) : (
        <>
          <div className="connection-status">
            <span className="status-dot" /> Access enabled
          </div>
          <p>
            {client === "json"
              ? "Add this entry to your agent’s MCP configuration."
              : "Copy this command and run it in Terminal. Then reopen your agent."}
          </p>
          <pre className="connection-code">{config}</pre>
          <button
            className="primary copy-config"
            onClick={async () => {
              if (await send("agentConfig", { client, copy: true }))
                setCopied(true);
            }}
          >
            {copied
              ? "Copied"
              : "Copy " +
                (client === "json" ? "configuration" : "setup command")}
          </button>
          <button onClick={() => send("mcp", { enabled: false })}>
            Turn off access
          </button>
        </>
      )}
      <details>
        <summary>Connection details</summary>
        <p>
          Keep Nami Editor open. Setup requires Node.js and a local agent that
          supports MCP. Hosted ChatGPT and Grok chats cannot use this local
          connection directly.
        </p>
        <p>
          Your agent can create, edit and export projects in the selected
          workspace. Enabling access does not mean an agent has connected.
        </p>
      </details>
    </div>
  );
}
export function TemplateCard({
  template,
  disabled,
  onAdd,
}: {
  template: { id: string; name: string; description: string };
  disabled: boolean;
  onAdd: () => void;
}) {
  const [motion, setMotion] = useState<Motion | null>(null),
    [error, setError] = useState("");
  const ref = useRef<HTMLIFrameElement>(null);
  const [hover, setHover] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    window.nami
      .call("templatePreview", { id: template.id })
      .then((m) => {
        if (active) setMotion(m);
      })
      .catch(() => {
        if (active) setError("Preview unavailable");
      });
    return () => {
      active = false;
    };
  }, [template.id]);
  useEffect(() => {
    if (!motion || !ready) return;
    const start = performance.now();
    const seek = () =>
      ref.current?.contentWindow?.postMessage(
        {
          kind: "nami:seek",
          time: hover
            ? ((performance.now() - start) / 1000) % (motion.duration / 1e6)
            : 1,
          parameters: motion.parameters,
        },
        "*",
      );
    seek();
    if (!hover) return;
    const timer = setInterval(seek, 33);
    return () => clearInterval(timer);
  }, [motion, ready, hover]);
  return (
    <article
      className="template-card real-template"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div className="template-visual">
        {motion ? (
          <iframe
            ref={ref}
            src={`nami-motion://composition/${motion.id}?revision=1`}
            sandbox="allow-scripts"
            title={`${template.name} preview`}
            onLoad={() => setReady(true)}
          />
        ) : (
          <span>{error || "Loading preview…"}</span>
        )}
      </div>
      <div className="template-caption">
        <strong>{template.name}</strong>
        <button disabled={disabled || !!error} onClick={onAdd}>
          Add
        </button>
      </div>
    </article>
  );
}
export function CapturePreview({
  enabled,
  config,
  onReady,
  region,
  regionRect,
  setRegion,
  dimensions,
}: {
  enabled: boolean;
  config: any;
  onReady: (v: boolean) => void;
  region: boolean;
  regionRect: { x: number; y: number; width: number; height: number };
  setRegion: (v: any) => void;
  dimensions: { width: number; height: number };
}) {
  const [screen, setScreen] = useState(""),
    [camera, setCamera] = useState(""),
    [level, setLevel] = useState(0),
    [systemLevel, setSystemLevel] = useState(0),
    [retry, setRetry] = useState(0),
    [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ x: number; y: number } | null>(null);
  const key = JSON.stringify(config);
  useEffect(() => {
    let active = true;
    setScreen("");
    setCamera("");
    setError("");
    setLevel(0);
    setSystemLevel(0);
    onReady(false);
    if (!enabled || !config.sourceId) return;
    const unsub = window.nami.subscribe((e) => {
      if (!active || e.type !== "preview") return;
      if (e.event === "frame") {
        if (e.channel === "screen") {
          setScreen(e.image);
          onReady(true);
        } else setCamera(e.image);
      }
      if (e.event === "level") {
        if (e.channel === "system") setSystemLevel(e.level);
        else setLevel(e.level);
      }
      if (e.event === "error") {
        setError(e.message);
        onReady(false);
      }
    });
    void window.nami.call("preview", config).catch((e) => {
      if (active) setError(String(e));
    });
    return () => {
      active = false;
      unsub();
      void window.nami.call("previewStop");
    };
  }, [key, enabled, retry]);
  function coordinate(e: React.PointerEvent) {
    const b = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(
        0,
        Math.min(
          dimensions.width - 16,
          Math.round(((e.clientX - b.left) / b.width) * dimensions.width),
        ),
      ),
      y: Math.max(
        0,
        Math.min(
          dimensions.height - 16,
          Math.round(((e.clientY - b.top) / b.height) * dimensions.height),
        ),
      ),
    };
  }

  return (
    <div className={`capture-preview-column ${config.cameraId ? "has-camera" : ""}`}>
      {error && (
        <div className="error">
          <span>{error}</span>
          <button onClick={() => setRetry((v) => v + 1)}>Retry preview</button>
        </div>
      )}
      <div
        className="capture-live"
        ref={box}
        style={{ aspectRatio: `${dimensions.width}/${dimensions.height}`, width:`min(100%, calc(38vh * ${dimensions.width/dimensions.height}))` }}
        onPointerDown={(e) => {
          if (!region) return;
          anchor.current = coordinate(e);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!anchor.current) return;
          const p = coordinate(e),
            a = anchor.current;
          setRegion({
            x: Math.min(a.x, p.x),
            y: Math.min(a.y, p.y),
            width: Math.max(16, Math.abs(p.x - a.x)),
            height: Math.max(16, Math.abs(p.y - a.y)),
          });
        }}
        onPointerUp={() => (anchor.current = null)}
        onPointerCancel={() => (anchor.current = null)}
      >
        {screen ? (
          <img src={screen} alt="Selected screen live preview" />
        ) : (
          <span>
            {error || (enabled ? "Opening preview…" : "Preview paused")}
          </span>
        )}
        {region && screen && (
          <div
            className="capture-region"
            style={{
              left: `${(regionRect.x / dimensions.width) * 100}%`,
              top: `${(regionRect.y / dimensions.height) * 100}%`,
              width: `${(regionRect.width / dimensions.width) * 100}%`,
              height: `${(regionRect.height / dimensions.height) * 100}%`,
            }}
          />
        )}
      </div>
      <div className="capture-preview-label">
        <span>
          {region ? "Drag on the preview to select an area" : "Live preview"}
        </span>
        <span>
          {region
            ? `${regionRect.width} × ${regionRect.height}`
            : `${dimensions.width} × ${dimensions.height}`}
        </span>
      </div>
      {config.cameraId && (
        <div className="camera-preview">
          {camera ? (
            <img src={camera} alt="Camera live preview" />
          ) : (
            <span>Opening camera…</span>
          )}
        </div>
      )}
      {config.systemAudio && (
        <div className="mic-monitor">
          <span>System audio</span>
          <meter
            aria-label="System audio input level"
            min="0"
            max="1"
            value={systemLevel}
          />
          <span>{systemLevel > 0.001 ? "Receiving audio" : "Silent"}</span>
        </div>
      )}
      {config.microphone && (
        <div className="mic-monitor">
          <span>Microphone</span>
          <meter
            aria-label="Microphone input level"
            min="0"
            max="1"
            value={level}
          />
        </div>
      )}
    </div>
  );
}
