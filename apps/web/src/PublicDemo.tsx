import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Maximize2, Palette, Play } from "lucide-react";
import { FullscreenModal } from "./FullscreenModal";

const options = [
  { label: "A", title: "标准头肩", caption: "双耳完整，脸部居中。", image: "a" },
  { label: "B", title: "稍近取景", caption: "脸部占比更大，突出眼神。", image: "b" },
  { label: "C", title: "稍松取景", caption: "露出更多胸前的毛和原照里的领带。", image: "c" },
] as const;

type Candidate = (typeof options)[number];
const photo = (name: string) => `/demo-media/terrier/${name}.webp`;
const recording = "/demo-media/workbench-walkthrough.mp4";

export function PublicDemo() {
  const [active, setActive] = useState<Candidate | null>(null);
  return (
    <main className="public-sample">
      <header>
        <Link className="brand" to="/">
          <Palette /> PetStudio
        </Link>
        <Link className="button" to="/">
          登录工作台 <ArrowUpRight size={16} />
        </Link>
      </header>
      <section className="sample-story" aria-labelledby="sample-title">
        <h1 id="sample-title">从顾客来照，到发出构图</h1>
        <p>
          我创办 Uncle Pet Museum
          定制宠物艺术工作室后，发现最费时的是和顾客定构图。客服要整理订单、下载并清晰化照片、翻译要求，交给画家构图，再核稿、复制回复、发邮件。按我的工作经验，一单约需点击{" "}
          <strong>50–200 次</strong>。
        </p>
        <p>
          我开发了
          PetStudio，自动归集订单、照片和要求，为每幅画生成三款构图。客服选一张，按需编辑回复，再点发送。现在通常只需{" "}
          <strong>1–3 次点击</strong>，就能把构图发回原邮件，请顾客确认。
        </p>
        <a href="#walkthrough">
          <Play size={15} aria-hidden="true" /> 观看工作台录屏
        </a>
      </section>
      <section className="sample-reference" aria-labelledby="sample-brief">
        <figure>
          <img
            src={photo("reference")}
            alt="顾客提供的原照，棕白色小狗系着领带，面向镜头坐着"
            width="864"
            height="1152"
          />
          <figcaption>顾客原照</figcaption>
        </figure>
        <div>
          <h2 id="sample-brief">这幅画的订单与要求</h2>
          <p>
            <strong>订单规格</strong>
            <br />
            20 × 20 cm（8 × 8 in） · 单宠 · 纯白底 · 无装饰
          </p>
          <p>
            <strong>顾客要求</strong>
            <br />
            <span lang="en">“Here are a few pictures.”</span>
            <br />
            顾客发来了几张照片，没有提出额外的构图要求。
          </p>
          <p>
            <strong>工作室处理</strong>
            <br />
            用同一张主照制作三种头肩取景，保留双耳、棕白花纹和原有神态。
          </p>
        </div>
      </section>
      <section aria-labelledby="sample-results">
        <div className="sample-section-title">
          <h2 id="sample-results">同一张原照，三款构图</h2>
          <span>点图对照原照</span>
        </div>
        <div className="sample-candidates">
          {options.map((o) => (
            <figure key={o.label}>
              <button
                type="button"
                aria-label={`放大并对照候选 ${o.label}`}
                onClick={() => setActive(o)}
              >
                <img
                  src={photo(o.image)}
                  width="1152"
                  height="1152"
                  alt={`候选 ${o.label}，${o.title}的棕白色小狗`}
                />
                <Maximize2 size={17} aria-hidden="true" />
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
      </section>
      <section className="sample-recording" id="walkthrough" aria-labelledby="recording-title">
        <h2 id="recording-title">工作台操作录屏</h2>
        <video
          aria-label="同一笔订单的实际操作录屏"
          controls
          playsInline
          preload="metadata"
          poster="/demo-media/terrier/workbench.webp"
          width="1192"
          height="844"
        >
          <source src={recording} type="video/mp4" />
        </video>
        <a href={recording}>
          单独打开录屏 <ArrowUpRight size={15} />
        </a>
      </section>
      <footer>
        <a href="https://github.com/22036845d/petstudio">GitHub 源代码 ↗</a>
        <Link to="/">登录工作台 ↗</Link>
      </footer>
      <FullscreenModal open={active !== null} onClose={() => setActive(null)}>
        {active && (
          <div className="compare-grid">
            <figure>
              <img src={photo("reference")} alt="顾客原照" />
              <figcaption>顾客原照</figcaption>
            </figure>
            <figure>
              <img src={photo(active.image)} alt={`候选 ${active.label}`} />
              <figcaption>
                {active.label} · {active.title}
              </figcaption>
            </figure>
          </div>
        )}
      </FullscreenModal>
    </main>
  );
}
