import { useState } from "react";
import { Stack } from "expo-router";
import { Text, TextInput, ScrollView } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { ConvexReactClient, useConvexAuth, useQuery } from "convex/react";
import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import { StatusBar } from "expo-status-bar";
import { api } from "@petstudio/backend/api";
import { authClient } from "../src/auth";
import { Button, s, useTask } from "../src/ui";
const url = process.env.EXPO_PUBLIC_CONVEX_URL,
  client = url
    ? new ConvexReactClient(url, { expectAuth: true, unsavedChangesWarning: false })
    : null;
function Login() {
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    task = useTask();
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <Text style={s.tag}>UNCLE PET MUSEUM</Text>
        <Text style={s.title}>PetStudio</Text>
        <Text style={s.body}>随时查看三种构图，选图后编辑并回复顾客。</Text>
        <Text>工作邮箱</Text>
        <TextInput
          style={s.input}
          accessibilityLabel="工作邮箱"
          testID="login-email"
          autoCapitalize="none"
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
        />
        <Text>密码</Text>
        <TextInput
          style={s.input}
          accessibilityLabel="密码"
          testID="login-password"
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />
        {!!task.error && <Text style={s.error}>{task.error}</Text>}
        <Button
          testID="login-submit"
          primary
          disabled={task.busy || !email || !password}
          onPress={() =>
            void task.run(async () => {
              const r = await authClient.signIn.email({ email, password });
              if (r.error) throw Error(r.error.message ?? "登录失败");
            })
          }
        >
          登录工作台
        </Button>
        <Text style={s.meta}>使用与网页端相同的工作室账号。</Text>
      </ScrollView>
    </SafeAreaView>
  );
}
function MemberGate() {
  const me = useQuery(api.members.me);
  if (me === undefined) return <Text style={s.body}>加载工作室…</Text>;
  if (!me?.workspace)
    return (
      <SafeAreaView style={s.page}>
        <Text style={s.title}>等待工作区授权</Text>
        <Text selectable>{me?.subject}</Text>
        <Button onPress={() => void authClient.signOut()}>退出登录</Button>
      </SafeAreaView>
    );
  return (
    <Stack
      screenOptions={{
        headerTintColor: "#365b3e",
        headerStyle: { backgroundColor: "#f6f7f0" },
        contentStyle: { backgroundColor: "#f6f7f0" },
      }}
    >
      <Stack.Screen name="index" options={{ title: "PetStudio · 构图工作台" }} />
      <Stack.Screen name="artwork/[id]" options={{ title: "构图与回复" }} />
    </Stack>
  );
}
function Gate() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  return isLoading ? (
    <Text style={s.body}>正在连接…</Text>
  ) : isAuthenticated ? (
    <MemberGate />
  ) : (
    <Login />
  );
}
export default function Layout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {client ? (
        <ConvexBetterAuthProvider client={client} authClient={authClient}>
          <Gate />
        </ConvexBetterAuthProvider>
      ) : (
        <SafeAreaView style={s.page}>
          <Text>请配置手机可访问的 Convex 地址。</Text>
        </SafeAreaView>
      )}
    </SafeAreaProvider>
  );
}
