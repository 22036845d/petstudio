import { useState, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useMutation, useAction } from "convex/react";
import { api } from "@petstudio/backend/api";
import type { Id, Doc } from "@petstudio/backend/dataModel";
import { studioText } from "./orderDisplay";
import { DesignLibrary } from "./DesignLibrary";
import {
  orderLabels,
  sendLabels,
  DEFAULT_REPLY,
  THEME_NAMES,
  HEAD_LABELS,
  isHeadPortraitVersion,
  photoSelectionReason,
  COMPOSE_PROMPT,
} from "@petstudio/domain";
import { RefreshCw, Check, Send, Maximize2, Sparkles, Image, ChevronRight } from "lucide-react";
import { OrderNavigation, OrderSummary, type OrderList } from "./WorkbenchHeader";
import { OrderCover, PrivateImage, ImageCompare, useTask } from "./ui";
export function Orders() {
  const data = useQuery(api.pipeline.list, { includeCovers: true }),
    sync = useMutation(api.sync.request),
    run = useQuery(api.sync.latest),
    connections = useQuery(api.connections.list),
    task = useTask();
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">PORTRAIT STUDIO</span>
          <h1>今天，画一点美好。</h1>
          <p>照片齐备后自动生成三个版本。选图后，回复由你发出。</p>
        </div>
        <button
          className="primary"
          disabled={task.busy || run?.state === "running"}
          onClick={() => void task.run(() => sync({}))}
        >
          <RefreshCw size={16} />
          {run?.state === "running" ? "同步处理中…" : "同步订单"}
        </button>
      </div>
      {task.error && (
        <p className="error" role="alert">
          {task.error}
        </p>
      )}
      {run?.error && <div className="notice error">{run.error}</div>}
      {connections && (!connections.modelConfigured || connections.connections.length < 2) && (
        <div className="notice">
          连接尚未齐备。已导入资料会保留，真实生成及邮件发送需要独立服务授权。
          <Link to="/settings">查看连接状态 →</Link>
        </div>
      )}
      <div className="stats">
        <div>
          <b>{data?.length ?? "—"}</b>
          <span>当前订单</span>
        </div>
        <div>
          <b>
            {data?.flatMap((x) => x.artworks).filter((a) => a.status === "ready").length ?? "—"}
          </b>
          <span>可选构图</span>
        </div>
        <div>
          <b>
            {data
              ?.flatMap((x) => x.artworks)
              .filter((a) => a.status === "generating" || a.status === "arranging").length ?? "—"}
          </b>
          <span>处理中</span>
        </div>
        <div>
          <b>
            {data?.flatMap((x) => x.artworks).filter((a) => a.status === "submitted").length ?? "—"}
          </b>
          <span>已提交回复</span>
        </div>
      </div>
      <div className="section-heading">
        <h2>构图订单</h2>
        <small>最近 100 笔 · 每幅画单独处理</small>
      </div>
      {data === undefined ? (
        <p>加载中…</p>
      ) : !data.length ? (
        <div className="empty">
          <Image size={38} />
          <h2>等待第一份照片</h2>
          <p>
            连接商店与工作区邮箱后，点击同步订单。
            <br />
            系统会自动整理资料并开始三图生成。
          </p>
          <Link to="/settings" className="button">
            连接工作室
          </Link>
        </div>
      ) : (
        <div className="order-list">
          {data.flatMap(({ order, artworks }) =>
            artworks.map((a) => (
              <Link key={a._id} to="/artworks/$id" params={{ id: a._id }} className="order-row">
                <OrderCover
                  candidateId={a.coverCandidateId}
                  alt={studioText(order.number) + " 的构图"}
                  pending={a.status === "arranging" || a.status === "generating"}
                />
                <div>
                  <strong>
                    {studioText(order.number)} <span>· 画作 {a.unitIndex + 1}</span>
                  </strong>
                  <p>
                    {a.spec
                      ? `${a.spec.width} × ${a.spec.height} ${a.spec.unit} · ${a.spec.pets} 只宠物 / ${a.spec.people} 位人物`
                      : "规格待识别"}
                  </p>
                  <small>{order.customerEmail}</small>
                </div>
                <span className={`badge ${a.status}`}>{orderLabels[a.status]}</span>
                <ChevronRight size={18} />
              </Link>
            )),
          )}
        </div>
      )}
    </div>
  );
}
export function Workbench({ id }: { id: Id<"artworks"> }) {
  const data = useQuery(api.pipeline.detail, { artworkId: id }),
    settings = useQuery(api.settings.get),
    target = useQuery(api.mail.target, { artworkId: id }),
    viewer = useQuery(api.members.me),
    list = useQuery(api.pipeline.list, {});
  if (!data || !settings || target === undefined || !viewer || !list)
    return <div className="loading">加载构图工作台…</div>;
  return (
    <WorkbenchLoaded
      key={viewer.subject + id}
      data={data}
      list={list}
      settings={settings}
      target={target}
      draftKey={["petstudio.reply", viewer.subject, data.artwork.workspace, id].join(":")}
    />
  );
}
type Detail = NonNullable<ReturnType<typeof useQuery<typeof api.pipeline.detail>>>;
type Target = NonNullable<ReturnType<typeof useQuery<typeof api.mail.target>>>;
function localDraft(key: string) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function storeDraft(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    /* The open editor still holds the draft. */
  }
}
function WorkbenchLoaded({
  data,
  settings,
  target: latestTarget,
  draftKey,
  list,
}: {
  list: OrderList;
  draftKey: string;
  data: Detail;
  settings: { defaultReply: string };
  target: Target | null;
}) {
  const [body, setBody] = useState(
      () => localDraft(draftKey) ?? (settings.defaultReply || DEFAULT_REPLY),
    ),
    [notes, setNotes] = useState<string | null>(null),
    [zoom, setZoom] = useState<Id<"candidates"> | null>(null),
    [batchId, setBatchId] = useState<Id<"batches"> | null>(null),
    [saved, setSaved] = useState(false);
  const task = useTask(),
    select = useMutation(api.pipeline.select),
    retry = useMutation(api.jobs.retry),
    regenerate = useMutation(api.pipeline.regenerate),
    send = useMutation(api.mail.request),
    save = useMutation(api.settings.save),
    check = useMutation(api.mail.check),
    retrySend = useMutation(api.mail.retry);
  const sending = useRef(false);
  const currentBatch = batchId ?? data.artwork.latestBatch,
    candidates = data.candidates
      .filter((c) => c.batchId === currentBatch)
      .sort((a, b) => a.label.localeCompare(b.label));
  const historical = useQuery(
    api.pipeline.batchSnapshot,
    batchId && batchId !== data.artwork.latestBatch ? { batchId } : "skip",
  );
  const viewingHistory = batchId !== null && batchId !== data.artwork.latestBatch;
  const oldTarget = useQuery(
    api.mail.target,
    viewingHistory ? { artworkId: data.artwork._id, batchId } : "skip",
  );
  const target = viewingHistory ? oldTarget : latestTarget;
  const snapshot = viewingHistory ? historical : data.snapshot;
  const batchAssets = snapshot
    ? data.assets.filter((a) => snapshot.assetIds.includes(a._id))
    : data.assets;
  const head = isHeadPortraitVersion(snapshot?.studioRuleVersion);
  const primary = head ? snapshot?.arrangement?.subjects[0] : null;
  const selected = candidates.find((c) => c._id === data.artwork.selectedCandidate);
  const existing = data.sends.find(
    (s) => s.batchId === currentBatch && s.sourceMessageId === target?.sourceMessageId,
  );
  const unavailable = !target?.mailboxConnected || !body.trim() || task.busy || Boolean(existing);
  function submit(candidateId: Id<"candidates">, selectAndSend = false) {
    if (!target || unavailable || sending.current) return;
    sending.current = true;
    const request = {
      artworkId: data.artwork._id,
      candidateId,
      sourceMessageId: target.sourceMessageId,
      body,
      intentKey: crypto.randomUUID(),
      selectAndSend,
    };
    void task.run(async () => {
      try {
        await send(request);
        // Keep newer text if the operator continued typing while the server accepted the click.
        if (localDraft(draftKey) === request.body) storeDraft(draftKey, null);
      } finally {
        sending.current = false;
      }
    });
  }
  const regenerating = useRef(false);
  const latestRunning =
    data.batches.find((b) => b._id === data.artwork.latestBatch)?.state === "arranging" ||
    data.candidates.some(
      (c) =>
        c.batchId === data.artwork.latestBatch &&
        (c.status === "queued" || c.status === "generating"),
    );
  const items = list.find((o) => o.order._id === data.order._id)?.artworks ?? [];
  function newBatch() {
    if (regenerating.current || latestRunning || task.busy) return;
    regenerating.current = true;
    void task.run(async () => {
      try {
        const result = await regenerate({
          artworkId: data.artwork._id,
          notes: notes ?? data.artwork.operatorNotes ?? "",
          requestKey: crypto.randomUUID(),
        });
        if (result) setBatchId(null);
      } finally {
        regenerating.current = false;
      }
    });
  }
  return (
    <div className="page workbench">
      <div className="work-surface">
        <OrderNavigation list={list} orderId={data.order._id} paused={Boolean(zoom) || task.busy} />
        <OrderSummary
          key={snapshot?._id ?? currentBatch}
          order={data.order}
          artwork={data.artwork}
          snapshot={snapshot}
          messages={data.messages}
          assets={data.assets}
          itemLabel={
            items.length > 1
              ? "画作 " +
                (items.findIndex((a) => a._id === data.artwork._id) + 1) +
                "/" +
                items.length
              : undefined
          }
        />
        <div className="section-heading">
          <button
            className="regenerate"
            onClick={newBatch}
            disabled={task.busy || latestRunning || !data.assets.length || !data.artwork.spec}
          >
            <RefreshCw size={15} />
            {latestRunning ? "正在生成三个版本…" : "再生成三个版本"}
          </button>
          {data.batches.length > 1 && (
            <select
              aria-label="生成批次"
              value={currentBatch}
              onChange={(e) => setBatchId(e.target.value as Id<"batches">)}
            >
              {data.batches.map((b, i) => (
                <option key={b._id} value={b._id}>
                  批次 {data.batches.length - i} · {new Date(b.createdAt).toLocaleString()}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="candidates">
          {(["A", "B", "C"] as const).map((label) => {
            const c = candidates.find((x) => x.label === label);
            return (
              <article
                key={label}
                className={`candidate ${c && selected?._id === c._id ? "selected" : ""}`}
              >
                <div className="candidate-image">
                  {c?.status === "completed" ? (
                    <PrivateImage
                      thumbnail
                      key={c._id}
                      candidateId={c._id}
                      alt={`候选 ${label}`}
                      onClick={() => setZoom(c._id)}
                    />
                  ) : (
                    <div className="image-placeholder">
                      <Sparkles size={30} />
                      <strong>
                        {c?.status === "failed"
                          ? "本张生成失败"
                          : c?.status === "generating"
                            ? "正在构图…"
                            : data.artwork.status === "waiting"
                              ? "等待可用照片"
                              : "排队处理中"}
                      </strong>
                      <small>{c?.error ?? "照片齐备后自动开始"}</small>
                    </div>
                  )}
                  <span className="candidate-letter">{label}</span>
                  {c?.status === "completed" && (
                    <button
                      className="zoom"
                      aria-label={`放大候选 ${label}`}
                      onClick={() => setZoom(c._id)}
                    >
                      <Maximize2 size={17} />
                    </button>
                  )}
                </div>
                <div className="candidate-caption">
                  <div>
                    <strong>
                      {head
                        ? HEAD_LABELS[label]
                        : label === "A"
                          ? "平衡布局"
                          : label === "B"
                            ? "紧凑布局"
                            : "舒展布局"}
                    </strong>
                    <small>
                      {c?.status === "completed"
                        ? c.delivery
                          ? "高清 · " + c.delivery.width + " × " + c.delivery.height
                          : "已生成 · 点击图片对照"
                        : "独立任务 · 保留其他结果"}
                    </small>
                  </div>
                  {c?.status === "completed" ? (
                    <div className="candidate-actions">
                      <button
                        className="quick-send"
                        disabled={unavailable}
                        title={
                          existing
                            ? "本批已有回复记录"
                            : !target?.mailboxConnected
                              ? "尚无可回复的已连接邮箱"
                              : "将此图与当前英文正文回复到下方原邮件"
                        }
                        onClick={() => submit(c._id, true)}
                      >
                        <Send size={13} />
                        选择并发送
                      </button>
                      <button
                        aria-pressed={selected?._id === c._id}
                        className={selected?._id === c._id ? "selected-button" : ""}
                        disabled={task.busy}
                        onClick={() => void task.run(() => select({ candidateId: c._id }))}
                      >
                        {selected?._id === c._id ? (
                          <>
                            <Check size={14} /> 已选
                          </>
                        ) : (
                          "选择"
                        )}
                      </button>
                    </div>
                  ) : c?.status === "failed" ? (
                    <button
                      disabled={task.busy}
                      onClick={() => void task.run(() => retry({ candidateId: c._id }))}
                    >
                      重试本张
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
        <section className="reply-panel">
          <div className="reply-layout">
            <div className="send-context">
              {selected && (
                <div className="selected-preview">
                  <PrivateImage thumbnail key={selected._id} candidateId={selected._id} />
                </div>
              )}
              <div className="reply-address">
                <h2>回复原邮件</h2>
                <dl>
                  <dt>收件人</dt>
                  <dd>
                    {target?.gmailTest && <span className="test-mail">工作室副本 · </span>}
                    {target?.recipients.join(", ") ??
                      (data.order.origin === "studioSample"
                        ? "工作室画作，未关联顾客来信"
                        : "无可回复顾客来信")}
                  </dd>
                  <dt>主题</dt>
                  <dd>
                    {target
                      ? target.gmailTest
                        ? studioText(target.subject)
                        : target.subject
                      : "—"}
                  </dd>
                  <dt>附件</dt>
                  <dd>
                    {selected ? "候选 " + selected.label : "待选构图"} ·{" "}
                    {studioText(data.order.number)} · 画作 {data.artwork.unitIndex + 1}
                  </dd>
                </dl>
                {target && !target.mailboxConnected && (
                  <small className="error">邮箱尚未接通</small>
                )}
              </div>
            </div>
            <div>
              <label htmlFor="reply">英文回复正文</label>
              <textarea
                id="reply"
                className="reply-text"
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  storeDraft(draftKey, e.target.value);
                  setSaved(false);
                }}
              />
              <div className="reply-actions">
                <button
                  className="text-button"
                  onClick={() =>
                    void task.run(async () => {
                      await save({ defaultReply: body });
                      setSaved(true);
                    })
                  }
                >
                  {saved ? "已保存，供未来新回复使用" : "保存为默认回复"}
                </button>
                <button
                  className="primary"
                  disabled={!selected || unavailable}
                  onClick={() => selected && submit(selected._id)}
                >
                  <Send size={16} />
                  {existing ? sendLabels[existing.status] : "发送回复与所选图片"}
                </button>
              </div>
            </div>
          </div>
          {task.error && (
            <p className="error" role="alert">
              {task.error}
            </p>
          )}
        </section>
      </div>
      <section className="source-panel">
        <div className="section-heading">
          <div>
            <span className="eyebrow">BEHIND THE COMPOSITION</span>
            <h2>系统采用的资料与依据</h2>
          </div>
          <span className="badge">自动整理</span>
        </div>
        <div className="source-grid">
          <div>
            <h3>{data.order.origin === "studioSample" ? "工作室规格" : "已购买规格"}</h3>
            <p>{studioText(data.artwork.rawOptions)}</p>
            {head && <p>20 × 20 cm 单宠头肩肖像 · A 标准 / B 稍近 / C 稍松</p>}
            {primary && (
              <figure className="selected-design">
                <PrivateImage
                  assetId={primary.primaryAssetId as Id<"assets">}
                  alt="本批宠物主照片"
                />
                <figcaption>
                  <strong>
                    主照片 · {data.assets.find((a) => a._id === primary.primaryAssetId)?.name}
                  </strong>
                  <p>
                    {studioText(
                      photoSelectionReason(primary.reason, snapshot?.notes, data.messages),
                    )}
                  </p>
                </figcaption>
              </figure>
            )}
            <h3>要求整理</h3>
            <p>
              {(snapshot?.arrangement?.summaryZh && studioText(snapshot.arrangement.summaryZh)) ??
                data.artwork.error ??
                "正在读取照片及要求，无需人工确认即可开始生成。"}
            </p>
            {snapshot?.notes && <p>订单或工作室补充要求 · {studioText(snapshot.notes)}</p>}
            {snapshot?.studioRuleVersion && <p>本批采用纯白底构图规则。</p>}
            {snapshot?.arrangement?.designSelections?.map((choice) => {
              const d = snapshot.designLibrary?.find((row) => row.designId === choice.designId);
              return (
                d && (
                  <figure key={d.designId} className="selected-design">
                    <PrivateImage designId={d.designId} alt={d.name} />
                    <figcaption>
                      <strong>
                        {THEME_NAMES[d.theme]} · {d.name}
                      </strong>
                      <p>{studioText(choice.reasonZh)}</p>
                    </figcaption>
                  </figure>
                )
              );
            })}
            <h3>采用的解释与假设</h3>
            <ul>
              {snapshot?.arrangement?.assumptions.map((s, i) => (
                <li key={i}>{studioText(s)}</li>
              ))}
            </ul>
            {Boolean(snapshot?.arrangement?.upgrades.length) && (
              <div className="notice">
                待另行处理的升级要求：{snapshot?.arrangement?.upgrades.join("；")}
                。本批仍按已购买规格生成。
              </div>
            )}
            <h3>补充或修正要求</h3>
            <textarea
              aria-label="补充要求"
              value={notes ?? studioText(data.artwork.operatorNotes ?? "")}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="例如：保持左边宠物的位置，稍微增加留白。"
            />
          </div>
          <div>
            <h3>参考照片与对应主体</h3>
            <div className="references">
              {batchAssets.map((a) => (
                <figure key={a._id}>
                  <PrivateImage assetId={a._id} alt={a.name} />
                  <figcaption>
                    {a.name}
                    <small>
                      {snapshot?.arrangement?.subjects
                        .filter((s) => s.assetIds.includes(a._id))
                        .map((s) =>
                          studioText(
                            `${s.description} · ${photoSelectionReason(s.reason, snapshot?.notes, data.messages)}`,
                          ),
                        )
                        .join("；") ||
                        snapshot?.arrangement?.exclusions.find((x) => x.assetId === a._id)
                          ?.reason ||
                        "正在自动识别对应关系"}
                    </small>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </div>
        <details>
          <summary>顾客原文、时间与来源</summary>
          {data.messages.map((m) => (
            <article key={m._id} className="source-message">
              <strong>{m.originalOutlookId ? studioText(m.subject) : m.subject}</strong>
              <small>
                {new Date(m.receivedAt).toLocaleString()} ·{" "}
                {m.relevant ? "构图相关" : "保留上下文，不触发重新生成"}
              </small>
              <p className="prewrap">{m.text}</p>
              <small>来源 ID：{m.externalId}</small>
            </article>
          ))}
        </details>
      </section>
      <section className="history">
        <h2>发送记录</h2>
        {!data.sends.length ? (
          <p>尚未提交回复。选图不会生成发送记录。</p>
        ) : (
          data.sends.map((s) => (
            <article key={s._id}>
              <div className="section-heading">
                <strong>{sendLabels[s.status]}</strong>
                <small>{new Date(s.createdAt).toLocaleString()}</small>
              </div>
              <p>
                {s.recipients.join(", ")} · 候选图片 {s.imageHash.slice(0, 10)}
              </p>
              <p className="prewrap">{s.body}</p>
              {s.error && <p className="error">{s.error}</p>}
              {["accepted", "unknown"].includes(s.status) && (
                <button onClick={() => void task.run(() => check({ attemptId: s._id }))}>
                  核实已发送记录
                </button>
              )}
              {s.status === "failed" && (
                <button onClick={() => void task.run(() => retrySend({ attemptId: s._id }))}>
                  重试这次发送
                </button>
              )}
              <small>不代表顾客已收到、阅读或确认。</small>
            </article>
          ))
        )}
      </section>
      {zoom && (
        <ImageCompare
          candidateId={zoom}
          delivery={data.candidates.find((c) => c._id === zoom)?.delivery}
          assets={batchAssets}
          initialReference={
            snapshot?.arrangement?.subjects[0]?.primaryAssetId as Id<"assets"> | undefined
          }
          onClose={() => setZoom(null)}
        />
      )}
    </div>
  );
}
export function SettingsPage() {
  const settings = useQuery(api.settings.get),
    connections = useQuery(api.connections.list);
  if (!settings || !connections) return <div className="loading">加载设置…</div>;
  return <SettingsLoaded settings={settings} connections={connections} />;
}
function SettingsLoaded({
  settings,
  connections,
}: {
  settings: Omit<Doc<"settings">, "_id" | "_creationTime">;
  connections: NonNullable<ReturnType<typeof useQuery<typeof api.connections.list>>>;
}) {
  const [reply, setReply] = useState(settings.defaultReply),
    [arrange, setArrange] = useState(settings.arrangePrompt),
    [compose, setCompose] = useState(
      settings.composePrompt === COMPOSE_PROMPT ? "" : settings.composePrompt,
    ),
    [enabled, setEnabled] = useState(settings.syncEnabled),
    [saved, setSaved] = useState(false),
    task = useTask(),
    lastSync = useQuery(api.sync.latest),
    save = useMutation(api.settings.save),
    connect = useAction(api.connections.beginMicrosoft);
  return (
    <div className="page settings">
      <span className="eyebrow">STUDIO SETTINGS</span>
      <h1>设置与连接</h1>
      <p>应用登录与外部账号授权分别管理。</p>
      <section>
        <h2>服务连接</h2>
        {[
          "shopify",
          ...(connections.connections.some((c) => c.provider === "gmail") ? ["gmail"] : []),
          "microsoft",
        ].map((provider) => {
          const c = connections.connections.find((x) => x.provider === provider);
          return (
            <div className="connection-row" key={provider}>
              <div>
                <strong>
                  {provider === "shopify"
                    ? "Shopify 订单"
                    : provider === "gmail"
                      ? "Gmail 邮箱"
                      : "Outlook 邮箱"}
                </strong>
                <small>{c?.account ?? "尚未授权"}</small>
                {c?.lastError && <small className="error">{c.lastError}</small>}
              </div>
              <span className={`badge ${c?.enabled ? "ready" : "waiting"}`}>
                {c?.lastError ? "需检查授权" : c?.enabled ? "已连接" : "未连接"}
              </span>
            </div>
          );
        })}
        <div className="connection-row">
          <strong>AI 参考图编辑</strong>
          <span className={`badge ${connections.modelConfigured ? "ready" : "waiting"}`}>
            {connections.modelConfigured ? "已配置，待实际调用验证" : "未配置模型密钥"}
          </span>
        </div>
        {(connections.microsoftConfigured || !connections.gmailTestWorkspace) && (
          <button
            disabled={!connections.microsoftConfigured || task.busy}
            onClick={() =>
              void task.run(async () => {
                window.location.assign(await connect({}));
              })
            }
          >
            授权 Outlook 邮箱
          </button>
        )}
        <p className="muted">
          {connections.gmailTestWorkspace
            ? "自动读取新来信并匹配 Shopify 订单。工作室副本会回复画面所列的工作室邮箱。"
            : "Shopify 只读取订单。Outlook 支持个人账号授权。"}
        </p>
        <label className="checkbox">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />{" "}
          自动收件与构图 · 每 5 分钟在云端检查一次
        </label>
        <small>
          {settings.syncEnabled ? "后台已开启" : "后台未开启"}
          {lastSync?.finishedAt
            ? " · 最近检查 " + new Date(lastSync.finishedAt).toLocaleString()
            : ""}
        </small>
      </section>
      <DesignLibrary />
      <section>
        <h2>默认英文回复</h2>
        <textarea value={reply} onChange={(e) => setReply(e.target.value)} />
        <small>保存后用于未来新打开的回复，不覆盖正在编辑的内容。</small>
      </section>
      <section>
        <h2>需求整理提示词</h2>
        <textarea value={arrange} onChange={(e) => setArrange(e.target.value)} />
        <h2>构图规则</h2>
        <p>
          固定规则：纯白底。仅使用已购主题的装饰。20 × 20
          厘米单宠采用标准、稍近、稍松三种头肩构图，单人采用三种半身构图。构图完成后按购买比例导出高清图，轻微增强已有边缘。
        </p>
        <label htmlFor="compose-rules">工作室补充说明</label>
        <textarea id="compose-rules" value={compose} onChange={(e) => setCompose(e.target.value)} />
        <small>当前版本 v{settings.promptVersion} · 修改只作用于之后创建的批次，旧快照保留。</small>
      </section>
      {task.error && (
        <p className="error" role="alert">
          {task.error}
        </p>
      )}
      <button
        className="primary"
        disabled={task.busy}
        onClick={() =>
          void task.run(async () => {
            await save({
              defaultReply: reply,
              arrangePrompt: arrange,
              composePrompt: compose.trim() ? compose : COMPOSE_PROMPT,
              syncEnabled: enabled,
            });
            setSaved(true);
          })
        }
      >
        {saved ? "已保存设置" : "保存设置"}
      </button>
    </div>
  );
}
