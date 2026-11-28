// OpenCode-inspired Theme, Palette, and Terminal Styling for Takyk Coder
// 100% Zero external dependencies — pure ANSI and TrueColor escape codes.

const hasTrueColor =
  process.env.COLORTERM === "truecolor" ||
  process.env.COLORTERM === "24bit" ||
  process.env.TERM_PROGRAM === "vscode" ||
  process.env.WT_SESSION != null ||
  process.platform === "win32";

export function rgb(r: number, g: number, b: number): (text: string) => string {
  if (hasTrueColor) {
    return (text: string) => `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m`;
  }
  return (text: string) => `\x1b[36m${text}\x1b[39m`;
}

export function bgRgb(r: number, g: number, b: number): (text: string) => string {
  if (hasTrueColor) {
    return (text: string) => `\x1b[48;2;${r};${g};${b}m${text}\x1b[49m`;
  }
  return (text: string) => `\x1b[44m${text}\x1b[49m`;
}

export const theme = {
  // Brand colors
  brand: rgb(139, 92, 246),       // Violet-500
  brandBright: rgb(167, 139, 250), // Violet-400
  brandBg: bgRgb(46, 16, 101),     // Violet-950
  
  // Accents
  cyan: rgb(34, 211, 238),         // Cyan-400
  cyanBright: rgb(103, 232, 249),  // Cyan-300
  teal: rgb(45, 212, 191),         // Teal-400
  amber: rgb(251, 191, 36),        // Amber-400
  amberBright: rgb(252, 211, 77),  // Amber-300
  green: rgb(52, 211, 153),        // Emerald-400
  greenBright: rgb(110, 231, 183), // Emerald-300
  red: rgb(248, 113, 113),         // Red-400
  redBright: rgb(252, 165, 165),   // Red-300
  blue: rgb(96, 165, 250),         // Blue-400

  // Neutrals / Slate
  text: rgb(241, 245, 249),        // Slate-100
  textMuted: rgb(148, 163, 184),   // Slate-400
  textDim: rgb(100, 116, 139),     // Slate-500
  border: rgb(71, 85, 105),        // Slate-600
  borderDim: rgb(51, 65, 85),      // Slate-700
  borderBright: rgb(148, 163, 184),// Slate-400

  // Badges
  badgeYolo: (s: string) => `\x1b[48;2;6;78;59m\x1b[38;2;110;231;183m\x1b[1m ${s} \x1b[0m`,
  badgePlan: (s: string) => `\x1b[48;2;120;53;15m\x1b[38;2;252;211;77m\x1b[1m ${s} \x1b[0m`,
  badgeDefault: (s: string) => `\x1b[48;2;30;58;138m\x1b[38;2;147;197;253m\x1b[1m ${s} \x1b[0m`,
  badgeBrand: (s: string) => `\x1b[48;2;76;29;149m\x1b[38;2;221;214;254m\x1b[1m ${s} \x1b[0m`,
  badgeMuted: (s: string) => `\x1b[48;2;30;41;59m\x1b[38;2;148;163;184m ${s} \x1b[0m`,
  badgeSuccess: (s: string) => `\x1b[48;2;6;78;59m\x1b[38;2;167;243;208m ${s} \x1b[0m`,
  badgeError: (s: string) => `\x1b[48;2;127;29;29m\x1b[38;2;254;202;202m ${s} \x1b[0m`,
};

export const ansi = {
  reset: "\x1b[0m",
  bold: (s: string) => `\x1b[1m${s}\x1b[22m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[22m`,
  italic: (s: string) => `\x1b[3m${s}\x1b[23m`,
  underline: (s: string) => `\x1b[4m${s}\x1b[24m`,
  cyan: theme.cyan,
  brightCyan: theme.cyanBright,
  green: theme.green,
  brightGreen: theme.greenBright,
  yellow: theme.amber,
  brightYellow: theme.amberBright,
  red: theme.red,
  brightRed: theme.redBright,
  magenta: theme.brand,
  brightMagenta: theme.brandBright,
  blue: theme.blue,
  gray: theme.textMuted,
  bgBlue: (s: string) => theme.badgeDefault(s),
  bgMagenta: (s: string) => theme.badgeBrand(s),
  bgGreen: (s: string) => theme.badgeYolo(s),
  bgYellow: (s: string) => theme.badgePlan(s),
};

// Box drawing glyphs
export const glyphs = {
  topLeft: "╭",
  topRight: "╮",
  bottomLeft: "╰",
  bottomRight: "╯",
  horizontal: "─",
  vertical: "│",
  cross: "┼",
  teeDown: "┬",
  teeUp: "┴",
  teeRight: "├",
  teeLeft: "┤",
  bullet: "•",
  arrowRight: "›",
  pointer: "❯",
  check: "✔",
  crossMark: "✖",
  sparkle: "✦",
  gear: "⚙",
  dot: "●",
  circle: "○",
  halfCircle: "◐",
  lightning: "⚡",
  info: "ℹ",
  warn: "⚠",
};

export function getTerminalWidth(): number {
  return Math.max(40, Math.min(100, (process.stdout.columns || 80) - 4));
}

// Strip ANSI escape codes to measure true printable string length
export function stripAnsi(str: string): string {
  return str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}

export function visibleLength(str: string): number {
  return stripAnsi(str).length;
}

export function truncate(str: string, maxLen: number, suffix = "…"): string {
  const plain = stripAnsi(str);
  if (plain.length <= maxLen) return str;
  return plain.slice(0, maxLen - suffix.length) + suffix;
}

export function formatBox(title: string, lines: string[], options: {
  borderColor?: (s: string) => string;
  titleColor?: (s: string) => string;
  width?: number;
} = {}): string {
  const borderColor = options.borderColor || theme.border;
  const titleColor = options.titleColor || theme.brandBright;
  const width = options.width || getTerminalWidth();

  const titleClean = stripAnsi(title);
  const titleFormatted = titleColor(` ${title} `);
  const topDashCount = Math.max(2, width - visibleLength(titleClean) - 4);
  const topBorder = borderColor(`${glyphs.topLeft}──`) + titleFormatted + borderColor(`${glyphs.horizontal.repeat(topDashCount)}${glyphs.topRight}`);
  const bottomBorder = borderColor(`${glyphs.bottomLeft}${glyphs.horizontal.repeat(width - 2)}${glyphs.bottomRight}`);

  const middle = lines.map((line) => {
    const vLen = visibleLength(line);
    const padding = Math.max(0, width - 4 - vLen);
    return `${borderColor(glyphs.vertical)}  ${line}${" ".repeat(padding)} ${borderColor(glyphs.vertical)}`;
  });

  return [topBorder, ...middle, bottomBorder].join("\n");
}
