import { createRoot } from "react-dom/client";
import { useState } from "react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  Outlet,
  Link,
} from "@tanstack/react-router";
import { useConvexAuth, useQuery, useConvexConnectionState } from "convex/react";
import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import { api } from "@petstudio/backend/api";
import type { Id } from "@petstudio/backend/dataModel";
import { Palette, Grid2X2, Settings, LogOut } from "lucide-react";
import { authClient, convex } from "./session";
import { useTask } from "./ui";
import { Orders, Workbench, SettingsPage } from "./studio";
import { PublicDemo } from "./PublicDemo";
import "./style.css";
function Login() {
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [name, setName] = useState(""),
    [signup, setSignup] = useState(false),
    task = useTask();
  return (
    <main className="login">
      <section>
        <div className="brand">
          <Palette /> PetStudio
        </div>
        <span className="eyebrow">UNCLE PET MUSEUM</span>
        <h1>
          每一张构图，
          <br />
          都有它的故事。
        </h1>
        <p>
          自动整理照片与要求，生成三种构图。
          <br />
          选好你喜欢的一张，写下建议，回复顾客。
        </p>
        <Link to="/demo" className="login-sample">
          <img
            src="/demo-media/terrier/b.webp"
            alt="棕白色小狗的头肩肖像示例"
            width="150"
            height="150"
          />
          <span>查看三张真实构图 ↗</span>
        </Link>
        <small>构图建议由 AI 辅助生成，发送由你决定。</small>
      </section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void task.run(async () => {
            const r = signup
              ? await authClient.signUp.email({ email, password, name })
              : await authClient.signIn.email({ email, password });
            if (r.error) throw Error(r.error.message ?? "登录失败");
          });
        }}
      >
        <span className="eyebrow">你的工作室</span>
        <h2>{signup ? "创建账号" : "欢迎回来"}</h2>
        {signup && (
          <label>
            姓名
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
        )}
        <label>
          工作邮箱
          <input
            autoComplete="username"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label>
          密码
          <input
            type="password"
            autoComplete={signup ? "new-password" : "current-password"}
            minLength={signup ? 12 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {task.error && (
          <p className="error" role="alert">
            {task.error}
          </p>
        )}
        <button className="primary" disabled={task.busy}>
          {task.busy ? "连接中…" : signup ? "创建账号" : "登录工作台 →"}
        </button>
        <button type="button" className="text-button" onClick={() => setSignup(!signup)}>
          {signup ? "返回登录" : "新成员注册"}
        </button>
        <small>注册不自动授予订单或照片访问权限。</small>
      </form>
    </main>
  );
}
function TestBanner() {
  const settings = useQuery(api.settings.get);
  return settings?.mode === "test" ? (
    <div className="notice test-banner" style={{ margin: "8px 24px", padding: "5px 12px" }}>
      本地示例工作区 · 使用合成素材，邮件仅用于模拟。
    </div>
  ) : null;
}
function Workspace() {
  const user = useQuery(api.members.me),
    connection = useConvexConnectionState();
  if (!user) return <div className="loading">正在加载工作室…</div>;
  if (!user.workspace)
    return (
      <div className="empty">
        <h1>等待工作区授权</h1>
        <p>请由管理员核对并授权账号 ID：</p>
        <code>{user.subject}</code>
        <button onClick={() => void authClient.signOut()}>退出</button>
      </div>
    );
  return (
    <div className="shell">
      <aside className="sidebar">
        <Link to="/" className="brand">
          <Palette /> PetStudio
        </Link>
        <small>UNCLE PET MUSEUM</small>
        <nav>
          <Link to="/" activeOptions={{ exact: true }}>
            <Grid2X2 size={18} /> 构图工作台
          </Link>
          <Link to="/settings">
            <Settings size={18} /> 设置与连接
          </Link>
        </nav>
        <div className="sidebar-bottom">
          <span className="avatar">{user.name.slice(0, 1)}</span>
          <span>
            {user.name}
            <small>宠物画工作室</small>
          </span>
          <button aria-label="退出登录" onClick={() => void authClient.signOut()}>
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <span>从照片，到值得珍藏的画</span>
          <span className="status-dot">
            {connection.isWebSocketConnected ? "实时同步" : "重新连接中"}
          </span>
        </header>
        <TestBanner />
        <Outlet />
      </main>
    </div>
  );
}
function Shell() {
  const auth = useConvexAuth();
  return auth.isLoading ? (
    <div className="loading">正在连接 PetStudio…</div>
  ) : auth.isAuthenticated ? (
    <Workspace />
  ) : (
    <Login />
  );
}
const root = createRootRoute({ component: Outlet });
const workspace = createRoute({ getParentRoute: () => root, id: "workspace", component: Shell });
const demo = createRoute({ getParentRoute: () => root, path: "/demo", component: PublicDemo });
const index = createRoute({ getParentRoute: () => workspace, path: "/", component: Orders });
const detail = createRoute({
  getParentRoute: () => workspace,
  path: "/artworks/$id",
  component: () => (
    <Workbench key={detail.useParams().id} id={detail.useParams().id as Id<"artworks">} />
  ),
});
const settings = createRoute({
  getParentRoute: () => workspace,
  path: "/settings",
  component: SettingsPage,
});
const router = createRouter({
  routeTree: root.addChildren([demo, workspace.addChildren([index, detail, settings])]),
});
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
createRoot(document.getElementById("root")!).render(
  <ConvexBetterAuthProvider client={convex} authClient={authClient}>
    <RouterProvider router={router} />
  </ConvexBetterAuthProvider>,
);
