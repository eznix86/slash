import { plugin } from "bun";

function wrapping(filter: RegExp, exported: string, around: string) {
  plugin({
    name: `fault around ${exported}`,
    setup(build) {
      build.onLoad({ filter }, async ({ path }) => {
        const source = await Bun.file(path).text();
        const declared = `function ${exported}(`;
        if (!source.includes(`export ${declared}`) && !source.includes(`export async ${declared}`)) {
          throw new Error(`${path} does not export ${exported}`);
        }
        const inner = source
          .replace(`export ${declared}`, `function inner(`)
          .replace(`export async ${declared}`, `async function inner(`);
        return {
          contents: `${inner}\nimport { ${around} } from "~test/support/faults.ts";\nexport const ${exported} = ${around}(inner);`,
          loader: "ts",
        };
      });
    },
  });
}

wrapping(/src\/agent\/open-agent\.ts$/, "openAgent", "slowOpen");
wrapping(/src\/agent\/local-conversation\.ts$/, "localConversation", "faulty");

await import("~test/support/faux-cli.ts");
