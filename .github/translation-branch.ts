import type { components } from "npm:@octokit/openapi-types@30.0.0";

const COMMAND = "/create-branch";
const UPSTREAM = "grammyjs/website";

const NAVIGATION = "site/docs/.vitepress/configs/locales/en.ts";

const PAGE =
  /^site\/docs\/(?:(?:advanced|demo|guide|hosting|plugins|resources)\/)?[A-Za-z0-9_-]+\.md$/;

const reviewedWorkflows = new Set([
  ".github/workflows/build.yml",
  ".github/workflows/check.yml",
  ".github/workflows/translation-guard.yml",
  ".github/workflows/translation-branch.yml",
]);

type Schema = components["schemas"];
type CommentEvent = Schema["webhook-issue-comment-created"];
type Pull = Schema["pull-request"];
type Review = Schema["pull-request-review"];
type Ref = Schema["git-ref"];
type Commit = Schema["git-commit"];
type Entry = Schema["git-tree"]["tree"][number];

class Stop extends Error {}

class ApiError extends Error {
  constructor(readonly status: number) {
    super(`GitHub API returned HTTP ${status}.`);
  }
}

function check(
  condition: unknown,
  reason = "Invalid GitHub response. Retry with a new comment.",
): asserts condition {
  if (!condition) throw new Stop(reason);
}

function sha(value: string) {
  check(typeof value === "string" && /^[0-9a-f]{40}$/.test(value));

  return value;
}

function github(token: string, send: typeof fetch) {
  return async function request<T>(
    path: string,
    body?: object,
    repo = UPSTREAM,
  ): Promise<T> {
    const headers = new Headers({
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2026-03-10",
      "Content-Type": "application/json",
    });

    if (repo === UPSTREAM) {
      headers.set("Authorization", `Bearer ${token}`);
    }

    const response = await send(
      `https://api.github.com/repos/${repo}/${path}`,
      {
        method: body ? "POST" : "GET",
        headers,
        body: body && JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      },
    );

    if (response.status !== (body ? 201 : 200)) {
      await response.body?.cancel();

      throw new ApiError(response.status);
    }

    return await response.json();
  };
}

type Api = ReturnType<typeof github>;

async function authorized(api: Api, user: CommentEvent["comment"]["user"]) {
  if (!user) return false;

  const grant = await api<Schema["repository-collaborator-permission"]>(
    `collaborators/${user.login}/permission`,
  );

  return grant.user?.id === user.id &&
    ["admin", "maintain", "write"].includes(grant.permission);
}

async function requireApproval(api: Api, event: CommentEvent, head: string) {
  const reviews = await api<Review[]>(
    `pulls/${event.issue.number}/reviews?per_page=100`,
  );

  check(
    Array.isArray(reviews) && reviews.length < 100,
    "Too many reviews to verify the latest approval safely. Use manual review.",
  );

  const last = reviews.findLast(
    (review) =>
      review.user?.id === event.sender.id && review.state !== "COMMENTED",
  );

  check(
    last?.state === "APPROVED" &&
      last.commit_id === head &&
      typeof last.submitted_at === "string" &&
      Date.parse(last.submitted_at) <= Date.parse(event.comment.created_at),
    "Approve the current head yourself, then post a new command. The PR may have changed.",
  );
}

async function readRef(api: Api, name: string, repo = UPSTREAM) {
  const path = name.split("/").map(encodeURIComponent).join("/");

  try {
    const ref = await api<Ref>(`git/ref/${path}`, undefined, repo);

    check(ref.ref === `refs/${name}` && ref.object.type === "commit");

    return sha(ref.object.sha);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;

    throw error;
  }
}

async function readPull(api: Api, event: CommentEvent) {
  const pull = await api<Pull>(`pulls/${event.issue.number}`);

  check(
    pull.number === event.issue.number &&
      pull.state === "open" &&
      pull.merged === false &&
      pull.draft === false,
    "Only open, unmerged, non-draft pull requests are eligible.",
  );

  const { base, head } = pull;

  check(
    base.repo?.id === event.repository.id &&
      base.repo?.full_name === UPSTREAM &&
      ["main", "v1"].includes(base.ref),
    "The PR must target main or v1 in this repository.",
  );

  check(
    head.repo?.fork === true &&
      head.repo.id !== event.repository.id &&
      Number.isSafeInteger(head.repo.id) &&
      /^[\w-]+\/[\w.-]+$/.test(head.repo.full_name) &&
      !/\/\.{1,2}$/.test(head.repo.full_name) &&
      head.repo.full_name.toLowerCase() !== UPSTREAM,
    "The source must be an accessible external fork.",
  );

  check(
    typeof head.ref === "string" &&
      head.ref.length <= 255 &&
      head.ref
        .split("/")
        .every(
          (part) =>
            /^[\w-][\w.-]*$/.test(part) &&
            !part.includes("..") &&
            !part.endsWith(".") &&
            !part.endsWith(".lock"),
        ),
    "The fork branch name is unsupported. Use a simple branch name.",
  );

  sha(base.sha);
  sha(head.sha);

  check(
    pull.mergeable !== false,
    "Resolve the merge conflict on the source PR and review it again.",
  );

  check(
    pull.mergeable === true,
    "GitHub is computing the test merge. Retry in a moment.",
  );

  return pull;
}

async function commit(api: Api, id: string) {
  const result = await api<Commit>(`git/commits/${sha(id)}`);

  check(result.sha === id && Array.isArray(result.parents));

  sha(result.tree.sha);

  return result;
}

async function tree(api: Api, id: string) {
  const result = await api<Schema["git-tree"]>(
    `git/trees/${sha(id)}?recursive=1`,
  );

  check(
    result.sha === id && result.truncated === false &&
      Array.isArray(result.tree),
    "Cannot validate the complete Git tree. Use manual review.",
  );

  const entries = new Map<string, Entry>();

  for (const entry of result.tree) {
    check(typeof entry.path === "string" && !entries.has(entry.path));

    sha(entry.sha);

    entries.set(entry.path, entry);
  }

  return entries;
}

async function text(api: Api, file: Entry) {
  check(
    typeof file.size === "number" && file.size > 0 && file.size <= 256 * 1024,
    "Unsupported file size. Use manual review.",
  );

  const blob = await api<Schema["blob"]>(`git/blobs/${file.sha}`);

  check(blob.sha === file.sha && blob.encoding === "base64");

  const bytes = Uint8Array.fromBase64(blob.content);

  check(bytes.length === file.size && !bytes.includes(0));

  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
}

async function validateChanges(
  api: Api,
  base: Commit,
  merge: Commit,
  trusted: string,
) {
  const before = await tree(api, base.tree.sha);
  const after = await tree(api, merge.tree.sha);

  const defaults = base.sha === trusted
    ? before
    : await tree(api, (await commit(api, trusted)).tree.sha);

  for (const path of new Set([...before.keys(), ...defaults.keys()])) {
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/i.test(path)) {
      check(
        reviewedWorkflows.has(path),
        "A new upstream workflow needs security review before importing fork content.",
      );
    }
  }

  for (const workflow of ["build", "check"]) {
    const path = `.github/workflows/${workflow}.yml`;

    check(
      before.has(path) && before.get(path)?.sha === defaults.get(path)?.sha,
      "Build and Check must match the default branch before importing content.",
    );
  }

  const changed: Entry[] = [];

  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(path);
    const file = after.get(path);

    if (old && file && old.mode === file.mode && old.type === file.type) {
      if (old.sha === file.sha) continue;

      if (
        file.type === "tree" &&
        /^site(?:\/docs(?:\/(?:advanced|demo|guide|hosting|plugins|resources|\.vitepress(?:\/configs(?:\/locales)?)?))?)?$/
          .test(
            path,
          )
      ) {
        continue;
      }
    }

    check(
      file?.type === "blob" &&
        file.mode === "100644" &&
        (!old || old.mode === "100644") &&
        (PAGE.test(path) || path === NAVIGATION),
      "Only regular English documentation pages and a static plugin menu entry are supported. Review other changes manually.",
    );

    changed.push(file);
  }

  check(
    changed.some((file) => PAGE.test(file.path)) && changed.length <= 30,
    "Expected English documentation changes in at most 30 files. Use manual review.",
  );

  for (const file of changed) {
    const content = await text(api, file);

    if (file.path === NAVIGATION) {
      const original = before.get(NAVIGATION);

      check(original);

      const source = await text(api, original);

      const at = source.indexOf('    {\n      text: "[Submit your PR!]",');

      const added = content.slice(at, at + content.length - source.length);

      const item =
        /^ {4}\{\n {6}text: "[A-Za-z0-9 .()+_-]+",\n {6}link: "\/plugins\/([a-z0-9-]+)",\n {4}\},\n$/
          .exec(
            added,
          );

      check(
        at >= 0 &&
          item &&
          content === source.slice(0, at) + added + source.slice(at) &&
          changed.some((entry) =>
            entry.path === `site/docs/plugins/${item[1]}.md`
          ),
        "Only one literal plugin link before the submission link is supported. Review configuration changes manually.",
      );
    } else {
      check(
        !/<\s*(?:script|style|iframe|object|embed)\b|\{\{|<<<|<!--\s*@include|\bv-[\w-]+\s*=|\bon\w+\s*=|javascript:/i
          .test(
            content,
          ),
        "Potentially active Markdown needs manual review.",
      );
    }
  }
}

async function create(api: Api, event: CommentEvent, trusted: string) {
  const number = event.issue.number;
  const branch = `feat/translations-pr-${number}`;
  const url = `https://github.com/${UPSTREAM}`;
  const link = `[${branch}](${url}/tree/${branch})`;

  const pull = await readPull(api, event);

  const { base, head } = pull;

  await requireApproval(api, event, head.sha);

  const testMerge = await readRef(api, `pull/${number}/merge`);

  check(
    testMerge,
    "No test merge is available. Wait for GitHub and post a new command.",
  );

  const merge = await commit(api, testMerge);

  check(
    merge.parents.length === 2 &&
      merge.parents[0].sha === base.sha &&
      merge.parents[1].sha === head.sha,
    "The test merge is stale. Wait for GitHub to refresh it and post a new command.",
  );

  await validateChanges(api, await commit(api, base.sha), merge, trusted);

  const message = `Prepare translations for #${number}\n\nSource: ${head.sha}`;

  const form = new URLSearchParams({
    quick_pull: "1",
    title: `Translate #${number}`,
    body: `Translation of #${number} at ${head.sha}.`,
    labels: "ready for translation",
  });

  const compare = `${url}/compare/${base.ref}...${branch}?${form}`;

  const ready =
    `${link} from ${head.sha} on ${base.sha}. [Open the translation PR](${compare}) and confirm the target and \`ready for translation\` label.`;

  async function existing(id: string) {
    const tip = await commit(api, id);

    if (
      tip.parents.length === 1 &&
      tip.parents[0].sha === base.sha &&
      tip.tree.sha === merge.tree.sha &&
      tip.message === message
    ) {
      return `Already prepared ${ready}`;
    }

    return `${link} already exists and differs from this snapshot. Inspect it for translations or a name collision. Nothing was overwritten.`;
  }

  const current = await readRef(api, `heads/${branch}`);

  if (current) return await existing(current);

  async function verifySource() {
    check(
      (await readRef(api, `heads/${head.ref}`, head.repo!.full_name)) ===
        head.sha,
      "The fork branch was deleted, changed or is inaccessible. Check the source and review again.",
    );

    check(
      (await readRef(api, `heads/${base.ref}`)) === base.sha,
      "The base moved. Wait for the test merge to refresh and post a new command.",
    );

    const live = await readPull(api, event);

    check(
      live.head.sha === head.sha &&
        live.head.ref === head.ref &&
        live.head.repo?.id === head.repo?.id &&
        live.base.sha === base.sha &&
        live.base.ref === base.ref,
      "The pull request changed. Review it and post a new command.",
    );
  }

  async function verifyBeforeWrite() {
    await verifySource();

    await requireApproval(api, event, head.sha);

    check(
      await authorized(api, event.comment.user),
      "Write permission could not be confirmed.",
    );
  }

  await verifyBeforeWrite();

  const snapshot = await api<Commit>("git/commits", {
    message,
    tree: merge.tree.sha,
    parents: [base.sha],
  });

  check(
    snapshot.parents.length === 1 &&
      snapshot.parents[0].sha === base.sha &&
      snapshot.tree.sha === merge.tree.sha,
  );

  const id = sha(snapshot.sha);

  await verifyBeforeWrite();

  try {
    const ref = await api<Ref>("git/refs", {
      ref: `refs/heads/${branch}`,
      sha: id,
    });

    check(
      ref.ref === `refs/heads/${branch}` && ref.object.type === "commit" &&
        ref.object.sha === id,
    );
  } catch (error) {
    const winner = await readRef(api, `heads/${branch}`);

    if (winner) return await existing(winner);

    throw error;
  }

  try {
    await verifySource();

    return `Created ${ready}`;
  } catch {
    return `Created ${link} from ${head.sha} on ${base.sha}, but the PR changed or could not be rechecked. Inspect it before translating.`;
  }
}

function diagnostic(error: unknown) {
  if (error instanceof Stop || error instanceof ApiError) return error.message;

  return "Could not verify GitHub data or complete the request. Check the branch and retry with a new comment.";
}

export async function run(
  event: CommentEvent,
  trusted: string,
  token: string,
  send = fetch,
) {
  if (
    event.action !== "created" ||
    !event.issue.pull_request ||
    event.comment.body !== COMMAND ||
    event.repository.full_name !== UPSTREAM
  ) {
    return;
  }

  const user = event.comment.user;

  check(
    Number.isSafeInteger(event.issue.number) &&
      event.issue.number > 0 &&
      Number.isSafeInteger(event.repository.id) &&
      user != null &&
      Number.isSafeInteger(user.id) &&
      user.id === event.sender.id &&
      user.type === "User" &&
      /^[A-Za-z0-9-]+$/.test(user.login) &&
      token,
  );

  const api = github(token, send);

  check(
    await authorized(api, user),
    "The commenter needs repository write access.",
  );

  let feedback: string;

  try {
    feedback = await create(api, event, sha(trusted));
  } catch (error) {
    feedback = diagnostic(error);

    await api(`issues/${event.issue.number}/comments`, { body: feedback });

    throw new Stop(feedback);
  }

  console.log(feedback);

  await api(`issues/${event.issue.number}/comments`, { body: feedback });
}

if (import.meta.main) {
  try {
    check(Deno.env.get("GITHUB_REPOSITORY") === UPSTREAM);

    const event = JSON.parse(
      await Deno.readTextFile(Deno.env.get("GITHUB_EVENT_PATH")!),
    );

    await run(
      event,
      Deno.env.get("GITHUB_SHA")!,
      Deno.env.get("GITHUB_TOKEN")!,
    );
  } catch (error) {
    console.error(diagnostic(error));

    Deno.exitCode = 1;
  }
}
