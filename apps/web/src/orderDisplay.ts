export function studioText(value: string) {
  return value
    .replace(/\[PetStudio (?:试跑|测试|Test|Replay)\]\s*/gi, "")
    .replace(/私有试构图/g, "工作室画作")
    .replace(/工作室试跑/g, "工作室")
    .replace(/本次试跑/g, "本批")
    .replace(/试构图/g, "构图")
    .replace(/Gmail 测试/g, "Gmail 工作室")
    .replace(/测试订单/g, "工作室订单");
}

export async function copyOrderText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const field = document.createElement("textarea");
    const previous = document.activeElement;
    field.value = text;
    field.style.cssText = "position:fixed;left:-10000px;top:0";
    document.body.append(field);
    try {
      field.select();
      if (!document.execCommand("copy")) throw Error("请选中订单资料后复制。");
    } finally {
      field.remove();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    }
  }
}
