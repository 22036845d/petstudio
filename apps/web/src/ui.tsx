import { useState, useEffect, useRef } from "react";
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
  downloadName,
  thumbnail,
  fullSize,
  orderCover,
  onClick,
}: {
  assetId?: Id<"assets">;
  candidateId?: Id<"candidates">;
  designId?: Id<"designs">;
  alt?: string;
  downloadName?: string;
  thumbnail?: boolean;
  fullSize?: boolean;
  orderCover?: boolean;
  onClick?: () => void;
}) {
  const read = useAction(api.files.read);
  const cover = useAction(api.highDefinition.orderThumbnail);
  const id = assetId ?? candidateId ?? designId;
  const [loaded, setLoaded] = useState<{ id: typeof id; src?: string; error?: string }>();
  const src = loaded?.id === id ? loaded?.src : undefined,
    error = loaded?.id === id ? loaded?.error : undefined;
  useEffect(() => {
    let active = true,
      url = "";
    const request =
      orderCover && candidateId
        ? cover({ candidateId })
        : read({ assetId, candidateId, designId, thumbnail });
    void request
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
  }, [assetId, candidateId, designId, id, read, thumbnail, orderCover, cover]);
  return error ? (
    <div className="image-placeholder error">{error}</div>
  ) : src ? (
    <>
      {fullSize ? (
        <div className="hd-pixels">
          <img src={src} alt={alt} />
        </div>
      ) : (
        <img src={src} alt={alt} onClick={onClick} />
      )}
      {downloadName && (
        <a className="hd-download" href={src} download={downloadName}>
          下载高清图
        </a>
      )}
    </>
  ) : (
    <div className="image-placeholder pulse">加载图片…</div>
  );
}
export function OrderCover({
  candidateId,
  alt,
  pending,
}: {
  candidateId?: Id<"candidates">;
  alt: string;
  pending: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible]);
  return (
    <div ref={ref} className="order-cover">
      {candidateId ? (
        visible && <PrivateImage key={candidateId} candidateId={candidateId} orderCover alt={alt} />
      ) : (
        <span>{pending ? "生成中" : "暂无构图"}</span>
      )}
    </div>
  );
}
// ImageViewer interaction adapted from mikecann/decorate-with-convex (MIT).
// PetStudio adds authenticated reads, reference selection, and accessible dialog close.
export function ImageCompare({
  candidateId,
  assets,
  delivery,
  initialReference,
  onClose,
}: {
  candidateId: Id<"candidates">;
  assets: { _id: Id<"assets">; name: string }[];
  initialReference?: Id<"assets">;
  delivery?: { width: number; height: number; hash: string };
  onClose: () => void;
}) {
  const [reference, setReference] = useState(
    assets.find((a) => a._id === initialReference)?._id ?? assets[0]?._id,
  );
  const [full, setFull] = useState(false);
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
            <PrivateImage
              fullSize={full}
              key={delivery?.hash ?? candidateId}
              candidateId={candidateId}
              alt="生成构图"
              downloadName={
                delivery ? "PetStudio-" + delivery.hash.slice(0, 12) + ".jpg" : undefined
              }
            />
            <figcaption>
              {delivery ? (
                <>
                  高清 · {delivery.width} × {delivery.height} 像素{" "}
                  <button aria-pressed={full} onClick={() => setFull((v) => !v)}>
                    {full ? "适应窗口" : "查看原尺寸"}
                  </button>
                </>
              ) : (
                "生成构图"
              )}
            </figcaption>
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
