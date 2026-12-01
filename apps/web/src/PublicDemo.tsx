import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Maximize2, Palette } from "lucide-react";
import { FullscreenModal } from "./FullscreenModal";

const options = [
  { label: "A", title: "平衡构图", caption: "两只狗居中，头部和前爪之间留有间距。" },
  { label: "B", title: "紧凑构图", caption: "两只狗靠得更近，主体占据画布中央。" },
  { label: "C", title: "舒展构图", caption: "主体缩小，四周留出更多浅色空间。" },
] as const;
const photo = (label: string) => "/demo-media/" + label.toLowerCase() + ".webp";
export function PublicDemo() {
  const [active, setActive] = useState<string | null>(null);
  return (
    <main className="public-sample">
      <header>
        <Link className="brand" to="/">
          <Palette />
          PetStudio
        </Link>
        <Link className="button" to="/">
          登录工作台 <ArrowUpRight size={16} />
        </Link>
      </header>
      <h1>两只狗，一幅方形肖像</h1>
      <p className="sample-spec">8 × 8 英寸 · 两只宠物 · 三张 AI 构图</p>
      <div className="sample-candidates">
        {options.map((o) => (
          <figure key={o.label}>
            <button
              type="button"
              aria-label={`放大并对照候选 ${o.label}`}
              onClick={() => setActive(o.label)}
            >
              <img src={photo(o.label)} width="960" height="960" alt={o.title + "中的两只浅色狗"} />
              <Maximize2 size={17} />
            </button>
            <figcaption>
              <strong>
                {o.label} · {o.title}
              </strong>
              <p>{o.caption}</p>
            </figcaption>
          </figure>
        ))}
      </div>
      <section className="sample-reference">
        <img src={photo("reference")} alt="两只浅色狗坐在湖边的原始参考照" width="180" />
        <div>
          <h2>顾客要求</h2>
          <p>保留原照片中两只宠物在一起的姿态，去掉户外背景。</p>
          <p>三个版本使用同一张参考照和购买规格，变化集中在主体间距与留白。</p>
        </div>
      </section>
      <footer>
        <a href="/demo-media/public-gallery.webm">观看 30 秒对照录屏 ↗</a>
        <a href="https://github.com/22036845d/petstudio">GitHub 源代码 ↗</a>
      </footer>
      <FullscreenModal open={active !== null} onClose={() => setActive(null)}>
        {active && (
          <div className="compare-grid">
            <figure>
              <img src={photo("reference")} alt="参考照片" />
              <figcaption>参考照片</figcaption>
            </figure>
            <figure>
              <img src={photo(active)} alt={`候选 ${active}`} />
              <figcaption>候选 {active}</figcaption>
            </figure>
          </div>
        )}
      </FullscreenModal>
    </main>
  );
}
