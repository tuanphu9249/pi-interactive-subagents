/**
 * Shell text helpers for the spawn path. Pure: no Pi imports, so node --test runs them directly.
 */

/**
 * Quote one argument for bash/zsh with single quotes. Inside single quotes only `'` is special, so
 * quotes, newlines, `$`, backticks, backslashes and non-ASCII all pass through unchanged. A NUL byte
 * cannot be passed in an argument (the shell would cut the text there), so it is refused.
 */
export function shellEscape(s: string): string {
  if (s.includes("\0")) throw new Error("Cannot pass a NUL byte in a shell argument");
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * Make `text` safe to put in a `#` comment block of a script: every line, as bash sees it, starts
 * with `#`. A newline in a name or path would otherwise end the comment and run the rest as commands.
 */
export function shellComment(text: string): string {
  return text
    .replace(/\0/g, "")
    .split(/\r\n|[\r\n\v\f\u0085\u2028\u2029]/)
    .map((line) => (line.startsWith("#") ? line : `# ${line}`))
    .join("\n");
}

/** Full text of a launch script: shebang, optional comment preamble, then the command. */
export function buildLaunchScript(command: string, preamble?: string): string {
  const parts = ["#!/bin/bash"];
  if (preamble) parts.push(shellComment(preamble.trimEnd()));
  parts.push(command);
  return parts.join("\n") + "\n";
}
