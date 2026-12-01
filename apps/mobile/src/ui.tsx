import { useState, useEffect } from "react";
import { StyleSheet, Text, Pressable, Image, View } from "react-native";
import { useAction } from "convex/react";
import { fromByteArray } from "base64-js";
import { api } from "@petstudio/backend/api";
import type { Id } from "@petstudio/backend/dataModel";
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
        setError(e instanceof Error ? e.message : "操作失败");
      } finally {
        setBusy(false);
      }
    },
  };
}
export function Button({
  children,
  onPress,
  disabled = false,
  primary = false,
  testID,
}: {
  children: React.ReactNode;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[s.button, primary && s.primary, disabled && { opacity: 0.45 }]}
    >
      <Text style={[s.buttonText, primary && { color: "white" }]}>{children}</Text>
    </Pressable>
  );
}
export function PrivateImage({
  assetId,
  candidateId,
  designId,
  thumbnail,
}: {
  assetId?: Id<"assets">;
  candidateId?: Id<"candidates">;
  designId?: Id<"designs">;
  thumbnail?: boolean;
}) {
  const read = useAction(api.files.read),
    id = assetId ?? candidateId ?? designId;
  const [loaded, setLoaded] = useState<{ id: typeof id; uri?: string; error?: string }>();
  const current = loaded?.id === id ? loaded : undefined;
  useEffect(() => {
    let active = true;
    void read({ assetId, candidateId, designId, thumbnail })
      .then((r) => {
        if (active)
          setLoaded({
            id,
            uri: `data:${r.contentType};base64,${fromByteArray(new Uint8Array(r.bytes))}`,
          });
      })
      .catch((error: unknown) => {
        if (active)
          setLoaded({ id, error: error instanceof Error ? error.message : "图片暂时无法读取" });
      });
    return () => {
      active = false;
    };
  }, [assetId, candidateId, designId, id, read, thumbnail]);
  return current?.uri ? (
    <Image source={{ uri: current.uri }} style={s.image} resizeMode="contain" />
  ) : (
    <View style={[s.image, s.center]}>
      <Text>{current?.error ?? "正在加载图片…"}</Text>
    </View>
  );
}
export const s = StyleSheet.create({
  page: { padding: 22, gap: 18, backgroundColor: "#f6f7f0", flexGrow: 1 },
  title: { fontSize: 29, fontWeight: "700", color: "#2f513b", marginVertical: 10 },
  subtitle: { fontSize: 19, fontWeight: "600", color: "#3b573d", marginBottom: 10 },
  body: { fontSize: 14, lineHeight: 23, color: "#566650" },
  meta: { fontSize: 12, lineHeight: 19, color: "#839177" },
  tag: { fontSize: 10, letterSpacing: 2, color: "#78896b", fontWeight: "700" },
  card: {
    padding: 18,
    borderWidth: 1,
    borderColor: "#dfe5d4",
    borderRadius: 14,
    backgroundColor: "#fffef9",
    gap: 12,
  },
  input: {
    padding: 13,
    borderWidth: 1,
    borderColor: "#d8e0d0",
    borderRadius: 9,
    backgroundColor: "#fff",
    fontSize: 15,
    color: "#30492f",
    textAlignVertical: "top",
  },
  button: {
    paddingVertical: 13,
    paddingHorizontal: 17,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: "#cdd9c0",
    backgroundColor: "#f6f8ef",
    alignItems: "center",
  },
  primary: { backgroundColor: "#375d42", borderColor: "#375d42" },
  buttonText: { fontSize: 14, fontWeight: "600", color: "#3a5a35" },
  error: { fontSize: 13, color: "#b05f45", lineHeight: 21 },
  image: { width: "100%", height: 290, backgroundColor: "#eef0e0", borderRadius: 10 },
  center: { alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  selected: { borderColor: "#749358", borderWidth: 2 },
});
