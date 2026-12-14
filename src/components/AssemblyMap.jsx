import { useState, useEffect, useRef } from "react";
import {
  ReactFlow,
  Handle,
  Position,
  Background,
  Controls,
} from "@xyflow/react";
import { graphlib, layout } from "@dagrejs/dagre";
import {
  ArrowUpRight,
  ChevronRight,
  Boxes,
  Box,
  ChevronLeft,
} from "lucide-react";
import { Button } from "./kit/button";
import { Badge } from "./kit/badge";
import { isPurchased, sourcingFlags, lineWarning } from "../lib/rules.js";
import { useStore } from "../lib/store.jsx";

function PartNode({ data, stacked = false }) {
  const { n, root, open, warn, match, bought } = data;
  const Icon = n.children.length ? Boxes : Box;
  return (
    <div
      className={
        "part-node" +
        (root ? " map-root" : "") +
        (match ? " map-hit" : "") +
        (!root && warn ? " map-risk" : !root && bought ? " map-buy" : !root ? " map-make" : "")
      }
    >
      {!stacked && !root && <Handle type="target" position={Position.Left} />}
      <div className="part-id">
        <Icon size={16} />
        <a href={"#item-" + n.item.id} className="nodrag">
          {n.item.number}
          <ArrowUpRight size={13} />
        </a>
        <small>Rev {n.rev?.rev}</small>
      </div>
      <div className="part-desc" title={n.rev?.description}>
        {n.rev?.description}
      </div>
      <div className="part-meta">
        <span>
          {root
            ? "Per build × " + n.extQty
            : "Qty " + n.qty + " · Total " + n.extQty}
        </span>
        {warn ? (
          <Badge variant="outline" className="risk-tag" title={warn}>
            {warn === "Manufacturer EOL"
              ? "EOL"
              : warn === "No approved source"
                ? "No source"
                : warn}
          </Badge>
        ) : (
          <span>{bought ? "Buy" : "Make"}</span>
        )}
        {open && (
          <button
            className="nodrag"
            aria-label={"Explore " + n.item.number}
            onClick={open}
          >
            {n.children.length}
            <ChevronRight size={14} />
          </button>
        )}
      </div>
      {!stacked && root && <Handle type="source" position={Position.Right} />}
    </div>
  );
}
const nodeTypes = { part: PartNode };
export function AssemblyMap({ rows, query }) {
  const { s } = useStore();
  const match = query ? rows.find((r) => r.hit) : null;
  const parent = match?.path.split(".").slice(0, -1).join(".") || "0";
  const [focus, setFocus] = useState(parent),
    [page, setPage] = useState(0);
  const wrap = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!wrap.current) return;
    const obs = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry.contentRect.width)),
    );
    obs.observe(wrap.current);
    return () => obs.disconnect();
  }, [!!rows.length]);
  const select = (id) => {
    setFocus(id);
    setPage(0);
  };
  const root = rows.find((r) => r.path === focus) || rows[0];
  if (!root)
    return (
      <div className="emptystate">
        No matching parts. Clear search to see the assembly.
      </div>
    );
  const parents = rows.filter(
    (r) => focus.startsWith(r.path + ".") || r.path === focus,
  );
  const children = rows.filter(
    (r) => r.path.split(".").slice(0, -1).join(".") === focus,
  );
  if (query) children.sort((a, b) => Number(b.hit) - Number(a.hit));
  const size = 4,
    pages = Math.ceil(children.length / size);
  const visible = [root, ...children.slice(page * size, (page + 1) * size)];
  const graph = new graphlib.Graph()
    .setGraph({ rankdir: "LR", ranksep: 112, nodesep: 22 })
    .setDefaultEdgeLabel(() => ({}));
  for (const { path } of visible)
    graph.setNode(path, { width: 276, height: 112 });
  const edges = visible.slice(1).map(({ path, n }) => {
    graph.setEdge(focus, path);
    return {
      id: "edge-" + path,
      source: focus,
      target: path,
      type: "smoothstep",
      label: "× " + n.qty,
      labelStyle: { fill: "var(--ink2)", fontWeight: 600, fontSize: 12 },
      labelBgStyle: { fill: "var(--panel)" },
      style: { stroke: "var(--chart-cyan)", strokeWidth: 1.6 },
    };
  });
  layout(graph);
  const nodes = visible.map(({ path, n, parentRev, hit }, i) => {
    const { x, y } = graph.node(path);
    const flags = sourcingFlags(s, n.item.id);
    const warn =
      lineWarning(parentRev, n.rev)?.text ||
      flags.find((f) => f.level === "error")?.text ||
      flags.find((f) => f.level === "warn")?.text;
    return {
      id: path,
      type: "part",
      position: { x: x - 138, y: y - 56 },
      data: {
        n,
        root: i === 0,
        bought: isPurchased(s, n.item.id),
        warn,
        match: query && hit,
        open:
          i > 0 && rows.some((r) => r.path.startsWith(path + "."))
            ? () => select(path)
            : null,
      },
    };
  });
  return (
    <section className="map-shell" aria-label="Assembly map">
      <div className="map-bar">
        <nav aria-label="Assembly path">
          {parents.map(({ n, path }) => (
            <Button
              key={path}
              size="sm"
              variant="ghost"
              disabled={path === focus}
              onClick={() => select(path)}
            >
              {n.item.number}
              {path !== focus && <ChevronRight size={14} />}
            </Button>
          ))}
        </nav>
        <div className="map-pages">
          <span aria-live="polite">
            {children.length
              ? page * size +
                1 +
                "–" +
                Math.min((page + 1) * size, children.length) +
                " of " +
                children.length +
                " lines"
              : "No matching child lines"}
          </span>
          {pages > 1 && (
            <>
              <Button
                size="icon"
                variant="outline"
                aria-label="Previous lines"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon"
                variant="outline"
                aria-label="Next lines"
                disabled={page + 1 >= pages}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="flow-wrap" ref={wrap}>
        {width < 680 ? (
          <div className="map-stack">
            {nodes.map((node) => (
              <PartNode key={node.id} data={node.data} stacked />
            ))}
          </div>
        ) : (
          <ReactFlow
            key={focus + "-" + page + "-" + width}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: 0.14, maxZoom: 1.1 }}
            onInit={(f) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() =>
                  f.fitView({ padding: 0.14, maxZoom: 1.1 }),
                ),
              )
            }
            minZoom={0.25}
            maxZoom={2}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            zoomOnScroll={false}
            preventScrolling={false}
            deleteKeyCode={null}
          >
            <Background color="var(--line)" gap={20} size={1.4} />
            <Controls showInteractive={false} />
          </ReactFlow>
        )}
      </div>
      <ul className="map-legend" aria-label="Legend">
        <li><i className="k-make" /> Make: built in-house</li>
        <li><i className="k-buy" /> Buy: purchased part</li>
        <li><i className="k-risk" /> Needs attention (end of life, no source)</li>
      </ul>
      <p>
        Choose a part number to open its record or a child count to explore its
        components. Totals are per finished unit. The engineering map includes
        purchased kit contents.
      </p>
    </section>
  );
}
