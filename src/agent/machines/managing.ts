import { defineExtension } from "@earendil-works/pi-durable";
import { addMachineTool } from "~/agent/machines/add-tool.ts";
import { changeMachineTool } from "~/agent/machines/change-tool.ts";
import { editMachineTool } from "~/agent/machines/edit-tool.ts";
import { removeMachineTool } from "~/agent/machines/remove-tool.ts";
import type { Managing } from "~/agent/machines/form.ts";

export function machineManagement(managing: Managing) {
  return defineExtension({
    name: "machine-management",
    tools: [
      addMachineTool(managing),
      editMachineTool(managing),
      removeMachineTool(managing),
      changeMachineTool(managing),
    ],
  });
}
