import { useRef, useState } from "react";
import type { Id } from "@petstudio/backend/dataModel";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@petstudio/backend/api";
import { THEMES, THEME_NAMES, type DesignTheme } from "@petstudio/domain";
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
      <p>按加购主题上传原设计。生成时会从该主题中按主体配色选一款，三个版本共用。</p>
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
}: {
  id: Id<"designs">;
  name: string;
  active: boolean;
  onToggle: () => void;
  disabled: boolean;
}) {
  return (
    <figure>
      <PrivateImage designId={id} alt={name} />
      <figcaption>{name}</figcaption>
      <button disabled={disabled} onClick={onToggle}>
        {active ? "停用" : "重新启用"}
      </button>
    </figure>
  );
}
