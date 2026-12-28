import { appNotifier, logoNotifier } from "~/support/alert.ts";
import { fakeMac, meet } from "~test/support/fake-mac.ts";

const [folder, meeting, others] = process.argv.slice(2);
const mac = fakeMac({ beforeSigning: () => meet(meeting!, Number(others)) });
const alert = { title: "title", line: "line" };

appNotifier(folder!, mac.programs)(alert);
logoNotifier(folder!, mac.programs)(alert);
process.on("exit", () => console.log(JSON.stringify(mac.sent)));
