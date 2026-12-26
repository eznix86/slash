export const COMMAND_NAME = "/";

export function spelled(command: "providers" | "models" | "settings") {
  return `${COMMAND_NAME} ${command}`;
}
