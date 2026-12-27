const flags = (...lists: string[]) => new Set(lists.join(" ").split(" "));

const CLUSTER =
  "-n --namespace --context --kube-context --kubeconfig --cluster --profile --region --project -chdir --user";

const EVERY = "-C -F -H -R -c -f -w --config --context --cwd --dir --filter --prefix --project-name --repo --workspace";

const INSIDE_CONTAINER =
  "-e -u -w -v -p -n -c -f -l -m --env --user --workdir --volume --publish --name --network --namespace --container " +
  "--context --kubeconfig --cluster --env-file --entrypoint --mount --file --project-name --profile " +
  "--label --platform --memory --cpus --restart --hostname --health-cmd --health-interval --gpus --shm-size " +
  "--ulimit --add-host --pull --cap-add --security-opt --log-driver --log-opt --tmpfs --device --expose --ip";

const SSH = "-B -b -c -D -E -e -F -I -i -J -L -l -m -O -o -P -p -Q -R -S -W -w";

const container = flags(EVERY, INSIDE_CONTAINER, "--host --log-level --connection --url");
const kubernetes = flags(CLUSTER, INSIDE_CONTAINER);
const cloud = flags(CLUSTER);

const VALUED = new Map([
  ["systemctl", flags("-H --host -M --machine -t --type -p --property -s --signal")],
  ["launchctl", flags()],
  ["pnpm", flags("-C -F --dir --filter --prefix --config --reporter")],
  ["npm", flags("-C -w --workspace --prefix --config --cwd --userconfig --registry")],
  ["yarn", flags("--cwd")],
  ["bun", flags("-c --config --cwd --filter")],
  ["git", flags("-C -c --config-env --git-dir --work-tree --namespace")],
  ["ssh", flags(SSH)],
  ["autossh", flags(SSH, "-M")],
  ["sftp", flags("-B -b -c -D -F -i -J -l -o -P -R -S -s -X")],
  ["scp", flags("-c -D -F -i -J -l -o -P -S -X")],
  ["ssh-copy-id", flags("-F -i -o -p -t")],
  ["rsync", flags("-e --rsh -f --filter --exclude --include -T --temp-dir -B")],
  ["docker", container],
  ["podman", container],
  ["docker-compose", container],
  ["podman-compose", container],
  ["kubectl", kubernetes],
  ["oc", kubernetes],
  ["helm", cloud],
  ["terraform", cloud],
  ["tofu", cloud],
  ["terragrunt", cloud],
  ["pulumi", cloud],
  ["aws", cloud],
  ["gcloud", cloud],
  ["az", cloud],
  ["ansible-playbook", cloud],
]);

const ANY_OTHER = flags(EVERY);

export const valuedBy = (program: string) => VALUED.get(program) ?? ANY_OTHER;
