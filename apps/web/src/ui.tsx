import { useState, useEffect } from "react";
import { FullscreenModal } from "./FullscreenModal";
import { useAction } from "convex/react";
import { api } from "@petstudio/backend/api";
import type { Id } from "@petstudio/backend/dataModel";
export function errorText(e: unknown) {
  if (e && typeof e === "object" && "data" in e) {
    const d = e.data;
    if (d && typeof d === "object" && "message" in d) return String(d.message);
  }
  return e instanceof Error ? e.message : "操作失败，请重试";
}
export function useTask() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return {
    busy,
    error,
    run: async (fn: () => Promise<unknown>) => {
      setBusy(true);
      setError("");
      try {
        await fn();
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
  };
}
export function PrivateImage({
  assetId,
  candidateId,
  designId,
  alt = "构图",
  onClick,
}: {
  assetId?: Id<"assets">;
  candidateId?: Id<"candidates">;
  designId?: Id<"designs">;
  alt?: string;
  onClick?: () => void;
}) {
  const read = useAction(api.files.read);
  const id = assetId ?? candidateId ?? designId;
  const [loaded, setLoaded] = useState<{ id: typeof id; src?: string; error?: string }>();
  const src = loaded?.id === id ? loaded?.src : undefined,
    error = loaded?.id === id ? loaded?.error : undefined;
  useEffect(() => {
    let active = true,
      url = "";
    void read({ assetId, candidateId, designId })
      .then((data) => {
        url = URL.createObjectURL(new Blob([data.bytes], { type: data.contentType }));
        if (active) setLoaded({ id, src: url });
        else URL.revokeObjectURL(url);
      })
      .catch((e) => {
        if (active) setLoaded({ id, error: errorText(e) });
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [assetId, candidateId, designId, id, read]);
  return error ? (
    <div className="image-placeholder error">{error}</div>
  ) : src ? (
    <img src={src} alt={alt} onClick={onClick} />
  ) : (
    <div className="image-placeholder pulse">加载图片…</div>
  );
}
// ImageViewer interaction adapted from mikecann/decorate-with-convex (MIT).
// PetStudio adds authenticated reads, reference selection, and accessible dialog close.
export function ImageCompare({
  candidateId,
  assets,
  onClose,
}: {
  candidateId: Id<"candidates">;
  assets: { _id: Id<"assets">; name: string }[];
  onClose: () => void;
}) {
  const [reference, setReference] = useState(assets[0]?._id);
  return (
    <FullscreenModal open onClose={onClose}>
      <section className="compare-modal" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>构图与参考照片</h2>
          <button autoFocus onClick={onClose}>
            关闭 ×
          </button>
        </header>
        <div className="compare-grid">
          <figure>
            <PrivateImage candidateId={candidateId} />
            <figcaption>生成构图</figcaption>
          </figure>
          <figure>
            {reference && <PrivateImage assetId={reference} />}
            <figcaption>
              <select
                aria-label="参考照片"
                value={reference}
                onChange={(e) => setReference(e.target.value as Id<"assets">)}
              >
                {assets.map((a) => (
                  <option key={a._id} value={a._id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </figcaption>
          </figure>
        </div>
      </section>
    </FullscreenModal>
  );
}
