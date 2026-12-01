import { useRef, useState } from "react";
import type { Id } from "@petstudio/backend/dataModel";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@petstudio/backend/api";
import {
  THEMES,
  THEME_NAMES,
  CANVASES,
  CANVAS_NAMES,
  type CanvasFormat,
  type DesignLayout,
  type DesignTheme,
} from "@petstudio/domain";
import { PrivateImage, useTask } from "./ui";

export function DesignLibrary() {
  const designs = useQuery(api.designs.list),
    add = useAction(api.designUpload.add),
    setActive = useMutation(api.designs.setActive);
  const [theme, setTheme] = useState<DesignTheme>("garden"),
    [files, setFiles] = useState<File[]>([]),
    [name, setName] = useState(""),
    [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState<Partial<Record<DesignTheme, boolean>>>({});
  const input = useRef<HTMLInputElement>(null),
    task = useTask();
  return (
    <section className="design-library">
      <h2>装饰参考图库</h2>
      <p>
        20 × 20 cm
        单宠头肩照优先使用顾客点名款，其次使用该主题的方形默认款。三个版本共用同一份原素材。
      </p>
      <div className="design-upload">
        <label>
          装饰主题
          <select value={theme} onChange={(e) => setTheme(e.target.value as DesignTheme)}>
            {THEMES.map((t) => (
              <option key={t} value={t}>
                {THEME_NAMES[t]}
              </option>
            ))}
          </select>
        </label>
        <label>
          设计文件
          <input
            ref={input}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              setFiles(Array.from(e.target.files ?? []));
              setNotice("");
            }}
          />
        </label>
        {files.length === 1 && (
          <label>
            款式名称
            <input
              value={name}
              placeholder={files[0]?.name}
              onChange={(e) => setName(e.target.value)}
              maxLength={150}
            />
          </label>
        )}
        <button
          disabled={!files.length || task.busy}
          onClick={() =>
            void task.run(async () => {
              let added = 0,
                duplicates = 0;
              for (const file of files) {
                if (file.size > 8 * 1024 * 1024) throw Error(file.name + " 超过 8 MiB");
                const result = await add({
                  theme,
                  name: files.length === 1 && name.trim() ? name.trim() : file.name,
                  bytes: await file.arrayBuffer(),
                  fileName: file.name,
                });
                if (result.created) added++;
                else duplicates++;
                setNotice("已添加 " + added + " 款，重复 " + duplicates + " 款");
              }
              if (input.current) input.current.value = "";
              setFiles([]);
              setName("");
            })
          }
        >
          {task.busy ? "处理中…" : "上传到图库"}
        </button>
      </div>
      <small>每张最多 8 MiB，支持 PNG、JPEG 和 WebP。</small>
      {notice && <p role="status">{notice}</p>}
      {task.error && (
        <p role="alert" className="error">
          {task.error}
        </p>
      )}
      {THEMES.map((t) => {
        const rows = designs?.filter((d) => d.theme === t) ?? [];
        return (
          <details
            key={t}
            className="design-group"
            onToggle={(e) => {
              const open = e.currentTarget.open;
              setExpanded((old) => (old[t] === open ? old : { ...old, [t]: open }));
            }}
          >
            <summary>
              {THEME_NAMES[t]} · {rows.filter((d) => d.active).length} 款启用
            </summary>
            {!expanded[t] ? null : !rows.length ? (
              <p>尚未添加该主题的设计。</p>
            ) : (
              <div className="design-grid">
                {rows.map((d) => (
                  <DesignCard
                    key={d._id}
                    name={d.name}
                    id={d._id}
                    active={d.active}
                    design={d}
                    onToggle={() =>
                      void task.run(async () => {
                        await setActive({ id: d._id, active: !d.active });
                      })
                    }
                    disabled={task.busy}
                  />
                ))}
              </div>
            )}
          </details>
        );
      })}
    </section>
  );
}
function DesignCard({
  id,
  name,
  active,
  onToggle,
  disabled,
  design,
}: {
  id: Id<"designs">;
  name: string;
  active: boolean;
  onToggle: () => void;
  disabled: boolean;
  design: {
    theme: DesignTheme;
    canvases: CanvasFormat[];
    layout: DesignLayout;
    defaultFor: CanvasFormat[];
    fileName?: string;
    width?: number;
    height?: number;
  };
}) {
  const update = useMutation(api.designs.configure),
    makeDefault = useMutation(api.designs.setDefault),
    read = useAction(api.files.read),
    task = useTask();
  const [formats, setFormats] = useState<CanvasFormat[] | null>(null),
    [layout, setLayout] = useState<DesignLayout | null>(null);
  const selected = formats ?? design.canvases,
    currentLayout = layout ?? design.layout;
  const isDefault = design.defaultFor.includes("square");

  return (
    <figure>
      <PrivateImage designId={id} alt={name} />
      <figcaption>{name}</figcaption>
      <button
        disabled={
          disabled || task.busy || isDefault || !active || !design.canvases.includes("square")
        }
        onClick={() => void task.run(() => makeDefault({ id, canvas: "square" }))}
      >
        {isDefault ? "方形默认款 ✓" : "设为方形默认款"}
      </button>
      <details className="design-info">
        <summary>模板资料与画幅</summary>
        <small>
          模板 ID <code>{id}</code>
        </small>
        {design.width && design.height && (
          <p>
            {design.width} × {design.height} px
          </p>
        )}
        <fieldset>
          <legend>适用画幅</legend>
          {CANVASES.map((f) => (
            <label key={f}>
              <input
                type="checkbox"
                checked={selected.includes(f)}
                onChange={(e) =>
                  setFormats(e.target.checked ? [...selected, f] : selected.filter((x) => x !== f))
                }
              />
              {CANVAS_NAMES[f]}
            </label>
          ))}
        </fieldset>
        {design.theme === "christmas" && (
          <label>
            方形排版
            <select
              value={currentLayout}
              onChange={(e) => setLayout(e.target.value as DesignLayout)}
            >
              <option value="original">等比保留原排版</option>
              <option value="topCorners">左上、右上独立靠角</option>
            </select>
          </label>
        )}
        <button
          disabled={task.busy || !selected.length || (formats === null && layout === null)}
          onClick={() =>
            void task.run(async () => {
              await update({ id, canvases: selected, layout: currentLayout });
              setFormats(null);
              setLayout(null);
            })
          }
        >
          保存模板设置
        </button>
        <button
          disabled={task.busy}
          onClick={() =>
            void task.run(async () => {
              const f = await read({ designId: id, original: true });
              const url = URL.createObjectURL(new Blob([f.bytes], { type: f.contentType }));
              const a = document.createElement("a");
              a.href = url;
              a.download = design.fileName ?? name;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 30000);
            })
          }
        >
          下载原素材
        </button>
      </details>
      {task.error && (
        <p role="alert" className="error">
          {task.error}
        </p>
      )}
      <button disabled={disabled} onClick={onToggle}>
        {active ? "停用" : "重新启用"}
      </button>
    </figure>
  );
}
