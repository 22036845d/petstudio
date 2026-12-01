import {
  THEME_NAMES,
  HEAD_LABELS,
  isHeadPortraitVersion,
  photoSelectionReason,
} from "@petstudio/domain";
import { useRef, useState } from "react";
import { ScrollView, Text, TextInput, View, Modal, Pressable } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useQuery, useMutation } from "convex/react";
import { api } from "@petstudio/backend/api";
import type { Id } from "@petstudio/backend/dataModel";
import { sendLabels, DEFAULT_REPLY, orderLabels } from "@petstudio/domain";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, s, PrivateImage, useTask } from "../../src/ui";
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const detail = useQuery(api.pipeline.detail, { artworkId: id as Id<"artworks"> }),
    settings = useQuery(api.settings.get),
    target = useQuery(api.mail.target, { artworkId: id as Id<"artworks"> });
  if (!detail || !settings || target === undefined)
    return <Text style={s.body}>正在加载构图…</Text>;
  return <Editor key={id} data={detail} initial={settings.defaultReply} target={target} />;
}
type Detail = NonNullable<ReturnType<typeof useQuery<typeof api.pipeline.detail>>>;
type Target = NonNullable<ReturnType<typeof useQuery<typeof api.mail.target>>>;
function Editor({
  data,
  initial,
  target,
}: {
  data: Detail;
  initial: string;
  target: Target | null;
}) {
  const [body, setBody] = useState(initial || DEFAULT_REPLY),
    [zoom, setZoom] = useState<Id<"candidates"> | null>(null),
    task = useTask(),
    select = useMutation(api.pipeline.select),
    send = useMutation(api.mail.request),
    save = useMutation(api.settings.save),
    retry = useMutation(api.jobs.retry),
    check = useMutation(api.mail.check),
    [saved, setSaved] = useState(false);
  const sending = useRef(false),
    key = useRef<string | null>(null);
  const chosen = data.candidates.find(
      (c) => c.batchId === data.artwork.latestBatch && c._id === data.artwork.selectedCandidate,
    ),
    candidates = data.candidates
      .filter((c) => c.batchId === data.artwork.latestBatch)
      .sort((a, b) => a.label.localeCompare(b.label)),
    existing = chosen
      ? data.sends.find(
          (x) => x.batchId === chosen.batchId && x.sourceMessageId === target?.sourceMessageId,
        )
      : undefined;
  return (
    <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <Text style={s.tag}>{orderLabels[data.artwork.status]}</Text>
      <Text style={s.title}>{data.order.number} · 三种构图</Text>
      {candidates.map((c) => (
        <View key={c._id} style={[s.card, chosen?._id === c._id && s.selected]}>
          <View style={s.row}>
            <Text style={s.subtitle}>候选 {c.label}</Text>
            <Text style={s.meta}>
              {isHeadPortraitVersion(data.snapshot?.studioRuleVersion)
                ? HEAD_LABELS[c.label]
                : c.label === "A"
                  ? "平衡"
                  : c.label === "B"
                    ? "紧凑"
                    : "舒展"}
            </Text>
          </View>
          {c.status === "completed" ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`放大候选 ${c.label}`}
                onPress={() => setZoom(c._id)}
              >
                <PrivateImage thumbnail key={c._id} candidateId={c._id} />
              </Pressable>
              {c.delivery && (
                <Text style={s.meta}>
                  高清 · {c.delivery.width} × {c.delivery.height}
                </Text>
              )}
              <Button
                testID={`candidate-${c.label}-${chosen?._id === c._id ? "selected" : "choose"}`}
                disabled={task.busy}
                primary={chosen?._id === c._id}
                onPress={() => void task.run(() => select({ candidateId: c._id }))}
              >
                {chosen?._id === c._id ? "✓ 已选构图" : "选择这张"}
              </Button>
            </>
          ) : (
            <>
              <Text style={s.body}>
                {c.status === "generating"
                  ? "正在生成…"
                  : c.status === "failed"
                    ? "生成失败"
                    : "排队处理中"}
              </Text>
              {c.error && <Text style={s.error}>{c.error}</Text>}
              {c.status === "failed" && (
                <Button onPress={() => void task.run(() => retry({ candidateId: c._id }))}>
                  重试本张
                </Button>
              )}
            </>
          )}
        </View>
      ))}
      <View style={s.card}>
        <Text style={s.subtitle}>回复顾客</Text>
        <Text style={s.meta}>
          订单：{data.order.number} · 画作 {data.artwork.unitIndex + 1}
        </Text>
        <Text style={s.body}>
          {target?.gmailTest ? "Gmail 测试收件人" : "收件人"}：
          {target?.recipients.join(", ") ??
            (data.order.origin === "studioSample"
              ? "私有试构图，未关联顾客原邮件"
              : "未关联顾客来信")}
        </Text>
        {target && !target.mailboxConnected && (
          <Text style={s.meta}>邮箱尚未接通，可先选图并编辑回复。</Text>
        )}
        <Text style={s.meta}>原主题：{target?.subject ?? "—"}</Text>
        <Text style={s.body}>所选图片：{chosen ? `候选 ${chosen.label}` : "请先选图"}</Text>
        {chosen && <PrivateImage thumbnail key={chosen._id} candidateId={chosen._id} />}
        <TextInput
          accessibilityLabel="英文回复正文"
          testID="reply-body"
          multiline
          style={[s.input, { minHeight: 170 }]}
          value={body}
          onChangeText={setBody}
        />
        <Button
          testID="send-reply"
          disabled={
            task.busy || !chosen || !target?.mailboxConnected || !body.trim() || Boolean(existing)
          }
          primary
          onPress={() => {
            if (!chosen || !target || sending.current) return;
            sending.current = true;
            key.current ??= `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            void task.run(async () => {
              try {
                await send({
                  artworkId: data.artwork._id,
                  candidateId: chosen._id,
                  sourceMessageId: target.sourceMessageId,
                  body,
                  intentKey: key.current!,
                });
              } finally {
                sending.current = false;
              }
            });
          }}
        >
          {existing ? sendLabels[existing.status] : "发送回复与所选图片"}
        </Button>
        <Button
          onPress={() =>
            void task.run(async () => {
              await save({ defaultReply: body });
              setSaved(true);
            })
          }
        >
          {saved ? "已保存为未来回复默认文字" : "保存为默认回复"}
        </Button>
        <Text style={s.meta}>点击发送后直接提交，不会再弹出确认。顾客确认状态仍为待确认。</Text>
      </View>
      {!!task.error && <Text style={s.error}>{task.error}</Text>}
      <View style={s.card}>
        <Text style={s.subtitle}>自动整理的资料</Text>
        <Text style={s.body}>
          {data.snapshot?.arrangement?.summaryZh ?? data.artwork.error ?? "正在自动整理…"}
        </Text>
        {isHeadPortraitVersion(data.snapshot?.studioRuleVersion) &&
          data.snapshot?.arrangement?.subjects[0] && (
            <View>
              <Text style={s.meta}>
                本批主照片 ·{" "}
                {
                  data.assets.find(
                    (a) => a._id === data.snapshot?.arrangement?.subjects[0]?.primaryAssetId,
                  )?.name
                }
              </Text>
              <Text style={s.body}>
                {photoSelectionReason(
                  data.snapshot.arrangement.subjects[0].reason,
                  data.snapshot.notes,
                  data.messages,
                )}
              </Text>
            </View>
          )}
        {data.snapshot?.notes && <Text style={s.meta}>{data.snapshot.notes}</Text>}
        {data.snapshot?.studioRuleVersion && <Text style={s.meta}>本批采用纯白底构图规则。</Text>}
        {data.snapshot?.arrangement?.designSelections?.map((choice) => {
          const d = data.snapshot?.designLibrary?.find((x) => x.designId === choice.designId);
          return (
            d && (
              <View key={d.designId}>
                <PrivateImage designId={d.designId} />
                <Text style={s.body}>
                  {THEME_NAMES[d.theme]} · {d.name} · {choice.reasonZh}
                </Text>
              </View>
            )
          );
        })}
        {data.snapshot?.arrangement?.assumptions.map((a, i) => (
          <Text key={i} style={s.meta}>
            • {a}
          </Text>
        ))}
        {data.assets.map((a) => (
          <View key={a._id}>
            <PrivateImage assetId={a._id} />
            <Text style={s.meta}>{a.name}</Text>
          </View>
        ))}
      </View>
      <View style={s.card}>
        <Text style={s.subtitle}>发送记录</Text>
        {data.sends.map((a) => (
          <View key={a._id}>
            <Text style={s.body}>{sendLabels[a.status]}</Text>
            <Text style={s.meta}>{a.body}</Text>
            {a.error && <Text style={s.error}>{a.error}</Text>}
            {["unknown", "accepted"].includes(a.status) && (
              <Button onPress={() => void task.run(() => check({ attemptId: a._id }))}>
                核实发送记录
              </Button>
            )}
          </View>
        ))}
      </View>
      <Modal visible={Boolean(zoom)} animationType="fade" onRequestClose={() => setZoom(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: "#f6f7f0" }}>
          <ScrollView contentContainerStyle={s.page}>
            <Button onPress={() => setZoom(null)}>关闭对照</Button>
            {zoom && (
              <PrivateImage
                key={data.candidates.find((c) => c._id === zoom)?.delivery?.hash ?? zoom}
                candidateId={zoom}
              />
            )}
            <Text style={s.subtitle}>参考照片</Text>
            {data.assets.map((a) => (
              <PrivateImage key={a._id} assetId={a._id} />
            ))}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </ScrollView>
  );
}
