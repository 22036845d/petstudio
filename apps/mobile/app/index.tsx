import { ScrollView, Text, View, Pressable } from "react-native";
import { router } from "expo-router";
import { useQuery, useMutation } from "convex/react";
import { api } from "@petstudio/backend/api";
import { orderLabels } from "@petstudio/domain";
import { Button, s, useTask } from "../src/ui";
import { authClient } from "../src/auth";
export default function Orders() {
  const orders = useQuery(api.pipeline.list, {}),
    sync = useMutation(api.sync.request),
    run = useQuery(api.sync.latest),
    settings = useQuery(api.settings.get),
    task = useTask();
  return (
    <ScrollView contentContainerStyle={s.page}>
      <Text style={s.tag}>PORTRAIT STUDIO</Text>
      <Text style={s.title}>每张画，都独一无二。</Text>
      <Text style={s.body}>照片齐备后自动生成 A / B / C。选择图片不会发送邮件。</Text>
      {settings?.mode === "test" && (
        <Text style={s.error}>测试工作区 · 图片和邮件记录均为合成测试数据</Text>
      )}
      <Button
        primary
        disabled={task.busy || run?.state === "running"}
        onPress={() => void task.run(() => sync({}))}
      >
        {run?.state === "running" ? "同步处理中…" : "同步订单"}
      </Button>
      {!!(task.error || run?.error) && <Text style={s.error}>{task.error || run?.error}</Text>}
      {orders?.flatMap(({ order, artworks }) =>
        artworks.map((a) => (
          <Pressable
            key={a._id}
            accessibilityRole="button"
            onPress={() => router.push(`/artwork/${a._id}`)}
            style={s.card}
          >
            <View style={s.row}>
              <Text style={s.subtitle}>{order.number}</Text>
              <Text style={s.meta}>{orderLabels[a.status]}</Text>
            </View>
            <Text style={s.body}>
              {a.spec
                ? `${a.spec.width} × ${a.spec.height} ${a.spec.unit} · ${a.spec.pets} 只宠物 / ${a.spec.people} 位人物`
                : "规格待识别"}
            </Text>
            <Text style={s.meta}>
              {order.customerEmail} · 画作 {a.unitIndex + 1}
            </Text>
          </Pressable>
        )),
      )}
      {orders?.length === 0 && (
        <View style={s.card}>
          <Text style={s.subtitle}>等待第一份照片</Text>
          <Text style={s.body}>在网页端连接商店和工作区邮箱后，即可同步订单。</Text>
        </View>
      )}
      <Button onPress={() => void authClient.signOut()}>退出登录</Button>
    </ScrollView>
  );
}
