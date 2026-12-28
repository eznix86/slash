export const COMMAND_NAME = "/";

export function spelled(command: "providers" | "models" | "settings" | "setup") {
  return `${COMMAND_NAME} ${command}`;
}
