const COMMANDS =
  `access adduser approve-scripts audit bugs cache ci completion config dedupe deny-scripts deprecate diff
dist-tag docs doctor edit exec explain explore find-dupes fund get help help-search init install install-ci-test
install-scripts install-test link ll login logout ls org outdated owner pack patch ping pkg prefix profile prune publish
query rebuild repo restart root run sbom search set stage start stop team test token trust undeprecate uninstall
unpublish update version view whoami`.split(/\s+/);

const ALIASES: Record<string, string> = Object.fromEntries(
  `author:owner home:docs issues:bugs info:view show:view find:search add:install unlink:uninstall remove:uninstall
rm:uninstall r:uninstall un:uninstall rb:rebuild list:ls ln:link create:init i:install it:install-test
cit:install-ci-test u:update up:update c:config s:search se:search tst:test t:test ddp:dedupe v:view run-script:run
clean-install:ci clean-install-test:install-ci-test x:exec why:explain la:ll verison:version ic:ci innit:init in:install
ins:install inst:install insta:install instal:install isnt:install isnta:install isntal:install isntall:install
install-clean:ci isntall-clean:ci hlep:help dist-tags:dist-tag upgrade:update udpate:update rum:run sit:install-ci-test
urn:run ogr:org`
    .split(/\s+/)
    .map((pair) => pair.split(":") as [string, string]),
);

export function npmCommand(typed: string) {
  const word = typed.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  if (COMMANDS.includes(word)) return word;
  if (Object.hasOwn(ALIASES, word)) return ALIASES[word];
  const [only, ...others] = [...COMMANDS, ...Object.keys(ALIASES)].filter((one) => one.startsWith(word));
  if (only === undefined || others.length > 0) return undefined;
  return ALIASES[only] ?? only;
}
