import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useRef, useState, useEffect, useMemo } from "react";
import { parseSTL } from "../lib/mesh.js";
import { useStore } from "../lib/store.jsx";
export function Mesh({ file }) {
  const ref = useRef(),
    drag = useRef(),
    [rotation, setRotation] = useState([0.55, -0.55]),
    [zoom, setZoom] = useState(1),
    [edges, toggle] = useState(false);
  const mesh = useMemo(() => {
    try {
      return parseSTL(
        Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0)).buffer,
      );
    } catch (e) {
      return { error: e.message };
    }
  }, [file]);
  useEffect(() => {
    if (mesh.error) return;
    const frame = requestAnimationFrame(() => {
      const ctx = ref.current.getContext("2d"),
        [a, b] = rotation,
        c = Math.cos(a),
        d = Math.sin(a),
        e = Math.cos(b),
        f = Math.sin(b),
        scale = 275 * zoom,
        triangles = [];
      const p = mesh.points;
      for (let i = 0; i < p.length; i += 9) {
        const pts = [];
        for (let j = i; j < i + 9; j += 3) {
          const X = c * p[j] + d * p[j + 2],
            Z = c * p[j + 2] - d * p[j],
            Y = e * p[j + 1] - f * Z;
          pts.push([540 + X * scale, 310 - Y * scale, e * Z + f * p[j + 1]]);
        }
        const [A, B, C] = pts;
        const v = B.map((x, k) => x - A[k]),
          w = C.map((x, k) => x - A[k]);
        const nx = (v[1] * w[2] - v[2] * w[1]) * scale,
          ny = (v[2] * w[0] - v[0] * w[2]) * scale,
          nz = v[0] * w[1] - v[1] * w[0];
        const light = Math.abs(
          (-0.34 * nx - 0.55 * ny + 0.75 * nz) / (Math.hypot(nx, ny, nz) || 1),
        );
        triangles.push({ pts, depth: A[2] + B[2] + C[2], light });
      }
      ctx.fillStyle = "#152b39";
      ctx.fillRect(0, 0, 1080, 620);
      triangles.sort((a, b) => a.depth - b.depth);
      for (const { pts, light } of triangles) {
        ctx.beginPath();
        for (const v of pts) ctx.lineTo(v[0], v[1]);
        ctx.closePath();
        ctx.fillStyle = "hsl(174 34% " + (30 + light * 46) + "%)";
        ctx.fill();
        ctx.strokeStyle = edges ? "#132c38" : ctx.fillStyle;
        ctx.stroke();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [rotation, zoom, edges, mesh]);
  if (mesh.error)
    return <p role="alert">{mesh.error} Download the original to inspect.</p>;
  return (
    <>
      <canvas
        ref={ref}
        aria-label="STL mesh inspection. Drag to turn or use the rotation controls."
        width="1080"
        height="620"
        style={{
          width: "100%",
          touchAction: "none",
          cursor: "grab",
          borderRadius: 8,
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = [e.clientX, e.clientY, ...rotation];
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const [x, y, u, v] = drag.current;
          setRotation([u + (e.clientX - x) / 90, v + (e.clientY - y) / 90]);
        }}
        onLostPointerCapture={() => (drag.current = null)}
      />
      <p>
        Drag to rotate · {mesh.points.length / 9} triangles · X × Y × Z{" "}
        {mesh.size.map((x) => +x.toFixed(4)).join(" × ")} model units
      </p>
      <div className="inline">
        {["Turn", "Tilt"].map((t, i) => (
          <label key={t}>
            {t}
            <input
              type="range"
              min="-3.15"
              max="3.15"
              step=".01"
              value={rotation[i]}
              onChange={(e) =>
                setRotation(
                  rotation.map((x, k) => (i === k ? +e.target.value : x)),
                )
              }
            />
          </label>
        ))}
        <label>
          Zoom
          <input
            type="range"
            min=".4"
            max="4"
            step=".1"
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          />
        </label>
        <Button variant="outline" size="sm"
          type="button"
          className="ghost small"
          aria-pressed={edges}
          onClick={() => toggle(!edges)}
        >
          Edges {edges ? "on" : "off"}
        </Button>
        <Button variant="outline" size="sm"
          type="button"
          className="ghost small"
          onClick={() => {
            setRotation([0.55, -0.55]);
            setZoom(1);
          }}
        >
          Reset view
        </Button>
      </div>
    </>
  );
}
export function Markup({ file }) {
  const { s, run } = useStore(),
    [point, set] = useState(null);
  const notes = (s.records || []).filter(
    (x) => x.type === "Note" && x.file === file.id && x.pin,
  );
  return (
    <>
      <p>
        Click a drawing location to pin a note, or use the coordinate controls
        below.
      </p>
      <div style={{ position: "relative" }}>
        <img
          style={{ width: "100%", display: "block", cursor: "crosshair" }}
          alt={file.name}
          src={"data:" + file.type + ";base64," + file.data}
          onClick={(e) => {
            const b = e.target.getBoundingClientRect();
            set([
              Math.round(((e.clientX - b.left) * 100) / b.width),
              Math.round(((e.clientY - b.top) * 100) / b.height),
            ]);
          }}
        />
        {[...notes, ...(point ? [{ pin: point }] : [])].map((x, i) => (
          <span
            key={i}
            title={x.title}
            style={{
              position: "absolute",
              left: x.pin[0] + "%",
              top: x.pin[1] + "%",
              transform: "translate(-50%,-50%)",
              borderRadius: "50%",
              background: x.id ? "#17675f" : "#993520",
              border: "2px solid white",
              color: "white",
              padding: "1px 7px",
            }}
          >
            {x.id ? notes.length - i : "+"}
          </span>
        ))}
      </div>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (
            run("operation", {
              kind: "record",
              fields: {
                type: "Note",
                file: file.id,
                pin: point || [50, 50],
                title: e.target.note.value,
              },
            })
          ) {
            e.target.reset();
            set(null);
          }
        }}
      >
        {["X %", "Y %"].map((label, i) => (
          <label key={i}>
            {label}{" "}
            <Input
              type="number"
              min="0"
              max="100"
              style={{ width: 72 }}
              value={point?.[i] ?? 50}
              onChange={(e) =>
                set(
                  (point || [50, 50]).map((v, k) =>
                    k === i ? +e.target.value : v,
                  ),
                )
              }
            />
          </label>
        ))}
        <Input
          name="note"
          placeholder="Drawing note"
          aria-label="Drawing note"
          required
        />
        <Button>Pin note</Button>
      </form>
      {notes.map((x, i) => (
        <p key={x.id}>
          {notes.length - i} · {x.by} · {x.title}
        </p>
      ))}
    </>
  );
}
