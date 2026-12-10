/**
 * 快捷键配置。
 *
 * 分两类：
 *  - app（应用内）：窗口聚焦时生效，改完立即生效，存 localStorage
 *  - global（全局）：窗口最小化/游戏全屏时也生效，由 Rust 侧注册，
 *                    改完必须重启应用才生效
 *
 * 手机上不显示这一块 —— 没有物理键盘。
 */

export type ActionId = "toggle" | "next" | "prev" | "mute";

export interface KeyBinding {
  /** 主键，用 KeyboardEvent.code，例如 "Space" / "ArrowRight" / "KeyM" */
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

export interface ActionMeta {
  id: ActionId;
  label: string;
  /** 全局快捷键在 Rust 侧注册，改完要重启 */
  global: boolean;
}

export const ACTIONS: ActionMeta[] = [
  { id: "toggle", label: "播放 / 暂停", global: true },
  { id: "next", label: "下一首", global: true },
  { id: "prev", label: "上一首", global: true },
  { id: "mute", label: "静音", global: false },
];

/** 默认值：应用内 */
export const DEFAULT_APP_KEYS: Record<ActionId, KeyBinding> = {
  toggle: { code: "Space", ctrl: false, alt: false, shift: false, meta: false },
  next: { code: "ArrowRight", ctrl: true, alt: false, shift: false, meta: false },
  prev: { code: "ArrowLeft", ctrl: true, alt: false, shift: false, meta: false },
  mute: { code: "KeyM", ctrl: false, alt: false, shift: false, meta: false },
};

/**
 * 默认值：全局。
 *
 * 与 Rust 侧 src-tauri/src/lib.rs 的 setup_shortcuts 保持一致，
 * 那边是首次启动的默认注册值。用户改过之后由前端通过
 * set_global_shortcuts 命令下发给 Rust。
 */
export const DEFAULT_GLOBAL_KEYS: Record<ActionId, KeyBinding> = {
  toggle: { code: "Space", ctrl: true, alt: true, shift: false, meta: false },
  next: { code: "ArrowRight", ctrl: true, alt: true, shift: false, meta: false },
  prev: { code: "ArrowLeft", ctrl: true, alt: true, shift: false, meta: false },
  mute: { code: "", ctrl: false, alt: false, shift: false, meta: false },
};

/** 不能用来做快捷键的键（会和系统/浏览器行为冲突） */
const BLOCKED_CODES = new Set([
  "Tab",
  "Escape",
  "F5",
  "F11",
  "F12",
  "MetaLeft",
  "MetaRight",
  "AltLeft",
  "AltRight",
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "CapsLock",
]);

/** 这个键能不能当快捷键 */
export function isBindable(code: string): boolean {
  return !!code && !BLOCKED_CODES.has(code);
}

const CODE_LABELS: Record<string, string> = {
  Space: "空格",
  ArrowRight: "→",
  ArrowLeft: "←",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Enter: "回车",
  Backspace: "退格",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
};

/** 把 code 变成人能读的键名 */
export function codeLabel(code: string): string {
  if (!code) return "未设置";
  if (CODE_LABELS[code]) return CODE_LABELS[code];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return `小键盘${code.slice(6)}`;
  if (/^F\d{1,2}$/.test(code)) return code;
  return code;
}

/** 完整组合键文本，例如 "Ctrl + Alt + 空格" */
export function bindingLabel(b: KeyBinding): string {
  if (!b.code) return "未设置";
  const parts: string[] = [];
  if (b.ctrl) parts.push("Ctrl");
  if (b.alt) parts.push("Alt");
  if (b.shift) parts.push("Shift");
  if (b.meta) parts.push("Win");
  parts.push(codeLabel(b.code));
  return parts.join(" + ");
}

/** 从键盘事件读出绑定 */
export function bindingFromEvent(e: KeyboardEvent | React.KeyboardEvent): KeyBinding | null {
  if (!isBindable(e.code)) return null;
  return {
    code: e.code,
    ctrl: e.ctrlKey,
    alt: e.altKey,
    shift: e.shiftKey,
    meta: e.metaKey,
  };
}

/** 两个绑定是否冲突 */
export function sameBinding(a: KeyBinding, b: KeyBinding): boolean {
  return (
    a.code === b.code && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.meta === b.meta
  );
}

/**
 * 把绑定转成 Tauri 的 accelerator 字符串，例如 "Ctrl+Alt+Space"。
 * 与 Rust 侧 tauri-plugin-global-shortcut 的解析格式一致。
 */
export function toAccelerator(b: KeyBinding): string {
  if (!b.code) return "";
  const parts: string[] = [];
  if (b.ctrl) parts.push("Control");
  if (b.alt) parts.push("Alt");
  if (b.shift) parts.push("Shift");
  if (b.meta) parts.push("Super");

  const code = b.code;
  let key: string;
  if (code === "Space") key = "Space";
  else if (code.startsWith("Key")) key = code.slice(3);
  else if (code.startsWith("Digit")) key = code.slice(5);
  else if (code.startsWith("Arrow")) key = code.slice(5);
  else key = code;

  parts.push(key);
  return parts.join("+");
}
