import { useLayoutEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import type { useQuery } from "convex/react";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import type { api } from "@petstudio/backend/api";
import type { Doc, Id } from "@petstudio/backend/dataModel";
import { orderLabels, paidThemes, supportedBrief, THEME_NAMES } from "@petstudio/domain";

export type OrderList = NonNullable<ReturnType<typeof useQuery<typeof api.pipeline.list>>>;
export function OrderNavigation({
  orderId,
  paused,
  list,
}: {
  orderId: Id<"orders">;
  paused: boolean;
  list: OrderList;
}) {
  const navigate = useNavigate();
  const orders = list?.filter((o) => o.artworks.length) ?? [];
  const i = orders.findIndex((o) => o.order._id === orderId);
  const prev = i > 0 ? orders[i - 1]?.artworks[0]?._id : undefined;
  const next = i >= 0 ? orders[i + 1]?.artworks[0]?._id : undefined;
  useLayoutEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        paused ||
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.shiftKey ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable ||
            event.target.closest(
              'input, textarea, select, [role="textbox"], [role="combobox"], [role="dialog"]',
            )))
      )
        return;
      const id = event.key === "ArrowLeft" ? prev : event.key === "ArrowRight" ? next : undefined;
      if (!id) return;
      event.preventDefault();
      void navigate({ to: "/artworks/$id", params: { id }, resetScroll: true });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, prev, next, paused]);
  return (
    <nav className="order-navigation" aria-label="切换订单">
      <Link to="/" className="back">
        <ArrowLeft size={14} />
        订单列表
      </Link>
      <div>
        <button
          disabled={!prev || paused}
          aria-keyshortcuts="ArrowLeft"
          title="上一个订单（←）"
          onClick={() =>
            prev && void navigate({ to: "/artworks/$id", params: { id: prev }, resetScroll: true })
          }
        >
          <ChevronLeft size={16} />
          上一个订单
        </button>
        {i >= 0 && (
          <span className="order-position">
            {i + 1} / {orders.length}
          </span>
        )}
        <button
          disabled={!next || paused}
          aria-keyshortcuts="ArrowRight"
          title="下一个订单（→）"
          onClick={() =>
            next && void navigate({ to: "/artworks/$id", params: { id: next }, resetScroll: true })
          }
        >
          下一个订单
          <ChevronRight size={16} />
        </button>
      </div>
    </nav>
  );
}

export function OrderSummary({
  order,
  artwork,
  snapshot,
  messages,
}: {
  order: Doc<"orders">;
  artwork: Doc<"artworks">;
  snapshot: Doc<"snapshots"> | undefined | null;
  messages: Doc<"messages">[];
}) {
  const [expanded, setExpanded] = useState(false);
  const spec = snapshot?.spec ?? artwork.spec;
  const themes = spec ? paidThemes(spec) : [];
  const arranged = snapshot?.arrangement;
  const sample = order.origin === "studioSample";
  const points = sample
    ? snapshot?.notes
      ? [{ textZh: snapshot.notes, quote: "" }]
      : []
    : (arranged?.customerBrief ??
      supportedBrief(
        (arranged?.requirements ?? []).map((r) => ({
          textZh: r.text,
          quote: r.text,
          sourceMessageId: r.sourceMessageId,
        })),
        messages.map((m) => ({ id: m._id, text: m.text })),
      ));
  const size = !spec
    ? "规格待识别"
    : spec.unit === "in" && spec.width === 8 && spec.height === 8
      ? "20 × 20 cm（8 × 8 in）"
      : spec.width + " × " + spec.height + " " + spec.unit;
  const more = points.length > 2 || points.some((p) => p.textZh.length > 35 || Boolean(p.quote));
  return (
    <header className="order-summary">
      <div className="order-identity">
        <div>
          <h1>{order.number}</h1>
          <span className={`badge ${artwork.status}`}>{orderLabels[artwork.status]}</span>
        </div>
        <p className="order-spec">
          <span>{size}</span>
          {spec && (
            <>
              {spec.pets > 0 && <span>{spec.pets} 只宠物</span>}
              {spec.people > 0 && <span>{spec.people} 位人物</span>}
              <span>
                {themes.length
                  ? themes
                      .map((t) => (t === "christmas" ? "Glass Christmas" : THEME_NAMES[t]))
                      .join(" + ")
                  : "纯白底 · 无装饰"}
              </span>
            </>
          )}
        </p>
      </div>
      <div className={`customer-brief ${expanded ? "expanded" : ""}`}>
        <div className="brief-title">
          <h2>{sample ? "工作室要求" : "顾客要求"}</h2>
          {more && (
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
              {expanded ? "收起" : points.length > 2 ? "查看全部" : sample ? "展开" : "查看原文"}
            </button>
          )}
        </div>
        {points.length ? (
          <ul>
            {(expanded ? points : points.slice(0, 2)).map((point, i) => (
              <li key={i} title={point.quote || point.textZh}>
                {point.textZh}
                {expanded && point.quote && point.quote !== point.textZh && (
                  <small lang="en">{point.quote}</small>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {!arranged
              ? "正在整理订单资料…"
              : sample
                ? "按工作室试构图规格生成。"
                : "来信中暂无可核实的额外构图要求。"}
          </p>
        )}
      </div>
    </header>
  );
}
