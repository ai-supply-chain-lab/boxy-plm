import { useState, useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown, Bookmark, RotateCcw, Columns3 } from "lucide-react";

/**
 * Shared data table: sortable headers, sticky header, drag-to-resize columns.
 * columns: TanStack column defs. Add meta: { num: true } to right-align a column.
 * Click a header to sort; click again to reverse; a third click restores the original order.
 */
const load = (key) => {
  try {
    return JSON.parse(localStorage.getItem("lp-view-" + key) || "null");
  } catch {
    return null;
  }
};
// Above this many rows, only the rows on screen are drawn.
export const VIRTUAL_FROM = 150;
// Row heights in px (compact is the default density; roomy is the opt-out).
const ROW_COMPACT = 44;
const ROW_ROOMY = 52;

/** One-line cell: ellipsis on overflow, full text on hover. Use meta: { truncate: true }. */
function Trunc({ title, children }) {
  return (
    <span className="dt-trunc" title={typeof title === "string" ? title : undefined}>
      {children}
    </span>
  );
}

export function DataTable({
  columns,
  data,
  getRowId,
  label,
  empty,
  viewKey,
  sortable = true,
  rowProps,
  toolbar = true,
  inline = false,
  footer,
}) {
  const saved = viewKey ? load(viewKey) : null;
  const [sorting, setSorting] = useState(saved?.sorting || []);
  const [columnSizing, setColumnSizing] = useState(saved?.sizing || {});
  const [columnVisibility, setColumnVisibility] = useState(saved?.hidden || {});
  const [justSaved, setJustSaved] = useState(false);
  const table = useReactTable({
    data,
    columns,
    getRowId,
    state: { sorting, columnSizing, columnVisibility },
    onSortingChange: setSorting,
    onColumnSizingChange: setColumnSizing,
    onColumnVisibilityChange: setColumnVisibility,
    enableSorting: sortable,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    enableColumnResizing: true,
    columnResizeMode: "onChange",
    defaultColumn: { minSize: 70, size: 150 },
  });
  const scroller = useRef(null);
  const allRows = table.getRowModel().rows;
  const windowed = !inline && allRows.length > VIRTUAL_FROM;
  const virtual = useVirtualizer({
    count: windowed ? allRows.length : 0,
    getScrollElement: () => scroller.current,
    estimateSize: () =>
      document.querySelector(".studio.dense") ? ROW_COMPACT : ROW_ROOMY,
    overscan: 12,
  });
  const items = windowed ? virtual.getVirtualItems() : [];
  const rowsToDraw = windowed ? items.map((v) => allRows[v.index]) : allRows;
  const padTop = windowed && items.length ? items[0].start : 0;
  const padBottom = windowed && items.length ? virtual.getTotalSize() - items[items.length - 1].end : 0;
  useEffect(() => {
    if (!justSaved) return;
    const t = setTimeout(() => setJustSaved(false), 1800);
    return () => clearTimeout(t);
  }, [justSaved]);
  const changed =
    sorting.length > 0 ||
    Object.keys(columnSizing).length > 0 ||
    Object.values(columnVisibility).some((v) => v === false);
  const save = () => {
    localStorage.setItem(
      "lp-view-" + viewKey,
      JSON.stringify({
        sorting,
        sizing: columnSizing,
        hidden: columnVisibility,
      }),
    );
    setJustSaved(true);
  };
  const reset = () => {
    localStorage.removeItem("lp-view-" + viewKey);
    setSorting([]);
    setColumnSizing({});
    setColumnVisibility({});
  };
  return (
    <>
      {viewKey && toolbar && (
        <div className="dt-tools" role="toolbar" aria-label={(label || "Table") + " view"}>
          <details className="dt-cols">
            <summary>
              <Columns3 size={16} /> Columns
            </summary>
            <div className="dt-colmenu">
              {table.getAllLeafColumns().map((c) => (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    checked={c.getIsVisible()}
                    onChange={c.getToggleVisibilityHandler()}
                  />
                  {typeof c.columnDef.header === "string"
                    ? c.columnDef.header
                    : c.id}
                </label>
              ))}
            </div>
          </details>
          <button type="button" className="ghost small" onClick={save} disabled={!changed && !saved}>
            <Bookmark size={16} /> {justSaved ? "View saved" : "Save view"}
          </button>
          {(changed || saved) && (
            <button type="button" className="plain small" onClick={reset}>
              <RotateCcw size={16} /> Reset view
            </button>
          )}
        </div>
      )}
    <div ref={scroller} className={"card flush dt-scroll" + (inline ? " dt-inline" : "")}>
      <table
        data-view={viewKey}
        className="dt"
        aria-label={label}
        style={{ minWidth: Math.max(720, table.getTotalSize()) }}
      >
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((h, idx) => {
                const sorted = h.column.getIsSorted();
                const can = h.column.getCanSort();
                const sticky = h.column.columnDef.meta?.sticky ?? idx === 0;
                return (
                  <th
                    key={h.id}
                    style={{ width: h.getSize() }}
                    className={[
                      h.column.columnDef.meta?.num ? "num" : "",
                      sticky ? "dt-sticky" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    aria-sort={
                      sorted === "asc"
                        ? "ascending"
                        : sorted === "desc"
                          ? "descending"
                          : "none"
                    }
                  >
                    {can ? (
                      <button
                        type="button"
                        className="dt-sort"
                        onClick={h.column.getToggleSortingHandler()}
                      >
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {sorted === "asc" ? (
                          <ArrowUp size={16} />
                        ) : sorted === "desc" ? (
                          <ArrowDown size={16} />
                        ) : (
                          <ChevronsUpDown size={16} className="dt-idle" />
                        )}
                      </button>
                    ) : (
                      flexRender(h.column.columnDef.header, h.getContext())
                    )}
                    {h.column.getCanResize() && (
                      <span
                        className={
                          "dt-resize" + (h.column.getIsResizing() ? " on" : "")
                        }
                        onMouseDown={h.getResizeHandler()}
                        onTouchStart={h.getResizeHandler()}
                        onDoubleClick={() => h.column.resetSize()}
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={"Resize column"}
                      />
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {padTop > 0 && (
            <tr aria-hidden="true" className="dt-pad" style={{ height: padTop }}>
              <td colSpan={columns.length} />
            </tr>
          )}
          {rowsToDraw.map((row) => (
            <tr
              key={row.id}
              {...(windowed ? { "data-index": allRows.indexOf(row), ref: virtual.measureElement } : {})}
              {...(rowProps ? rowProps(row.original) : {})}
            >
              {row.getVisibleCells().map((cell, idx) => {
                const sticky = cell.column.columnDef.meta?.sticky ?? idx === 0;
                return (
                <td
                  key={cell.id}
                  data-l={cell.column.id==="number"?"Part number":typeof cell.column.columnDef.header==="string"?cell.column.columnDef.header:cell.column.id}
                  className={[
                    cell.column.columnDef.meta?.num ? "num" : "",
                    cell.column.columnDef.meta?.truncate ? "dt-clip" : "",
                    sticky ? "dt-sticky" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {cell.column.columnDef.meta?.truncate ? (
                    <Trunc title={cell.getValue()}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</Trunc>
                  ) : (
                    flexRender(cell.column.columnDef.cell, cell.getContext())
                  )}
                </td>
                );
              })}
            </tr>
          ))}
          {padBottom > 0 && (
            <tr aria-hidden="true" className="dt-pad" style={{ height: padBottom }}>
              <td colSpan={columns.length} />
            </tr>
          )}
          {!allRows.length && (
            <tr>
              <td colSpan={columns.length} className="dt-empty">
                {empty || "Nothing matches. Clear a filter to see more."}
              </td>
            </tr>
          )}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
    </>
  );
}
