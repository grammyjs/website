import { deepEqual, equal, match, rejects } from "node:assert/strict";
import { run } from "./translation-branch.ts";

const USER = { login: "reviewer", id: 11, type: "User" };
const UPSTREAM = { id: 101, full_name: "grammyjs/website", fork: false };
const FORK = { id: 202, full_name: "writer/website", fork: true };
const PR = "pulls/1347";
const BRANCH = "heads/feat/translations-pr-1347";
const TARGET = `git/ref/${BRANCH}`;
const BASE = "1".repeat(40);
const HEAD = "2".repeat(40);
const MERGE = "3".repeat(40);
const BEFORE = "4".repeat(40);
const AFTER = "5".repeat(40);
const SNAPSHOT = "6".repeat(40);
const OTHER = "7".repeat(40);
const PAGE = "site/docs/plugins/uz.md";
const MENU = "site/docs/.vitepress/configs/locales/en.ts";
const FOOTER = '    {\n      text: "[Submit your PR!]",\n';
const ITEM =
  '    {\n      text: "Uzbek Helpers",\n      link: "/plugins/uz",\n    },\n';

const json = (value: unknown, status = 200) => {
  return Response.json(value, { status });
};

const ref = (name: string, sha: string) => ({
  ref: `refs/${name}`,
  object: { sha, type: "commit" },
});

function fixture() {
  const event = {
    action: "created",
    repository: UPSTREAM,
    sender: USER,
    issue: { number: 1347, pull_request: {} },
    comment: {
      user: USER,
      body: "/create-branch",
      created_at: "2026-12-29T12:00:00Z",
    },
  } as Parameters<typeof run>[0];

  const pull = {
    number: 1347,
    state: "open",
    merged: false,
    draft: false,
    mergeable: true as boolean | null,
    base: { ref: "main", sha: BASE, repo: UPSTREAM },
    head: { ref: "user/docs", sha: HEAD, repo: FORK as typeof FORK | null },
  };

  const approval = {
    user: USER,
    state: "APPROVED",
    commit_id: HEAD,
    submitted_at: "2026-12-29T11:00:00Z",
  };

  const reviews = [approval];

  const blobs = new Map<string, Uint8Array>();

  function file(path: string, content = "documentation") {
    const sha = (blobs.size + 10).toString(16).padStart(40, "0");

    const bytes = new TextEncoder().encode(content);

    blobs.set(sha, bytes);

    return { path, sha, type: "blob", mode: "100644", size: bytes.length };
  }

  const original = [
    file(".github/workflows/build.yml"),
    file(".github/workflows/check.yml"),
    file(MENU, FOOTER),
  ];

  const entries = [...original, file(PAGE)];
  const calls: string[] = [];
  const comments: string[] = [];

  const commits = new Map([
    [BASE, { sha: BASE, parents: [], tree: { sha: BEFORE }, message: "" }],
    [
      MERGE,
      {
        sha: MERGE,
        parents: [{ sha: BASE }, { sha: HEAD }],
        tree: { sha: AFTER },
        message: "",
      },
    ],
  ]);

  let tip: string | null = null;

  let creations = 0;

  const state = {
    event,
    pull,
    approval,
    reviews,
    commits,
    calls,
    comments,
    file,
    entries,
    original,
    grant: { user: USER, permission: "write" },
    get tip() {
      return tip;
    },
    set tip(value: string | null) {
      tip = value;
    },
    get creations() {
      return creations;
    },
    intercept: (_route: string, _attempt: number): Response | void => {},
    execute: (trusted = BASE) => run(event, trusted, "test-secret", send),
  };

  function route(input: string | URL | Request, init?: RequestInit) {
    const url = new URL(String(input));

    equal(url.origin, "https://api.github.com");
    equal(init?.redirect, "error");

    const headers = new Headers(init?.headers);
    const external = url.pathname.startsWith("/repos/writer/website/");

    equal(headers.get("Authorization"), external ? null : "Bearer test-secret");

    const endpoint = url.pathname.split("/").slice(4).join("/") + url.search;
    const key = `${init?.method} ${external ? "fork/" : ""}${endpoint}`;

    calls.push(key);

    const response = state.intercept(
      key,
      calls.filter((v) => v === key).length,
    );

    if (response) return response;

    const body = init?.body && JSON.parse(String(init.body));

    switch (key) {
      case "GET collaborators/reviewer/permission":
        return json(state.grant);
      case `GET ${PR}`:
        return json(pull);
      case `GET ${PR}/reviews?per_page=100`:
        return json(reviews);
      case "GET git/ref/pull/1347/merge":
        return json(ref("pull/1347/merge", MERGE));
      case `GET git/ref/heads/${pull.base.ref}`:
        return json(ref(`heads/${pull.base.ref}`, BASE));
      case "GET fork/git/ref/heads/user/docs":
        return json(ref("heads/user/docs", HEAD));
      case `GET ${TARGET}`:
        return tip ? json(ref(BRANCH, tip)) : json({}, 404);
      case `GET git/trees/${BEFORE}?recursive=1`:
        return json({ sha: BEFORE, truncated: false, tree: original });
      case `GET git/trees/${AFTER}?recursive=1`:
        return json({ sha: AFTER, truncated: false, tree: entries });
      case "POST git/commits": {
        deepEqual(body, {
          parents: [BASE],
          tree: AFTER,
          message: `Prepare translations for #1347\n\nSource: ${HEAD}`,
        });

        const result = {
          sha: SNAPSHOT,
          parents: [{ sha: BASE }],
          tree: { sha: AFTER },
          message: body.message,
        };

        commits.set(SNAPSHOT, result);

        return json(result, 201);
      }
      case "POST git/refs":
        deepEqual(body, { ref: `refs/${BRANCH}`, sha: SNAPSHOT });

        if (tip) return json({}, 422);

        creations++;

        tip = SNAPSHOT;

        return json(ref(BRANCH, tip), 201);
      case "POST issues/1347/comments":
        comments.push(body.body);

        return json({}, 201);
    }
    const sha = endpoint.split("/").at(-1)!;

    if (key.startsWith("GET git/commits/") && commits.has(sha)) {
      return json(commits.get(sha));
    }

    if (key.startsWith("GET git/blobs/") && blobs.has(sha)) {
      return json({
        sha,
        encoding: "base64",
        content: blobs.get(sha)!.toBase64(),
      });
    }

    throw new Error(`Unexpected request ${key}`);
  }

  const send: typeof fetch = (input, init) =>
    Promise.resolve(route(input, init));

  return state;
}

Deno.test("approved external plugin page and literal navigation entry produce one squash and a PR link", async () => {
  const f = fixture();

  f.entries[2] = f.file(MENU, ITEM + FOOTER);

  await f.execute();

  equal(f.tip, SNAPSHOT);
  equal(f.creations, 1);

  match(
    f.comments[0],
    /github\.com\/grammyjs\/website\/tree\/feat\/translations-pr-1347/,
  );
  match(f.comments[0], /compare\/main\.\.\.feat\/translations-pr-1347/);
  match(f.comments[0], /labels=ready\+for\+translation/);
  match(f.comments[0], /ready for translation/);

  await f.execute();

  match(f.comments[1], /Already prepared/);

  equal(f.calls.filter((call) => call === "POST git/commits").length, 1);
});

Deno.test("ignores issues, edits, other repositories and anything except the exact command", async () => {
  const f = fixture();

  for (const suffix of ["\n", " main", "; touch /tmp/x", "\n$(id)", "\u200b"]) {
    await run(
      {
        ...f.event,
        comment: { ...f.event.comment, body: f.event.comment.body + suffix },
      },
      BASE,
      "test",
      () => {
        throw new Error("unexpected network call");
      },
    );
  }

  Object.assign(f.event, { action: "edited" });

  await f.execute();

  f.event.action = "created";
  f.event.issue.pull_request = undefined;

  await f.execute();

  f.event.issue.pull_request = {};
  f.event.repository = { ...f.event.repository, ...FORK };

  await f.execute();

  deepEqual(f.calls, []);
});

Deno.test("a missing comment author cannot trigger any API requests", async () => {
  const f = fixture();

  f.event.comment.user = null;

  await rejects(f.execute(), /Invalid GitHub/);

  deepEqual(f.calls, []);
});

Deno.test("checks current permission and immutable user ID before responding", async () => {
  for (const permission of ["none", "read", "triage", "unknown", "admin"]) {
    const f = fixture();

    f.grant.permission = permission;

    if (permission === "admin") {
      f.grant.user = { ...USER, id: 12 };
    }

    await rejects(f.execute(), /write access/);

    deepEqual(f.calls, ["GET collaborators/reviewer/permission"]);
  }
});

type Fixture = ReturnType<typeof fixture>;

const rejected: [string, (fixture: Fixture) => void, RegExp][] = [
  ["closed", (f) => (f.pull.state = "closed"), /open/],
  ["merged", (f) => (f.pull.merged = true), /unmerged/],
  ["draft", (f) => (f.pull.draft = true), /draft/],
  ["internal", (f) => (f.pull.head.repo = UPSTREAM), /external fork/],
  ["deleted fork", (f) => (f.pull.head.repo = null), /external fork/],
  ["untrusted base", (f) => (f.pull.base.ref = "other"), /main or v1/],
  ["branch traversal", (f) => (f.pull.head.ref = "../main?#"), /branch name/],
  ["invalid SHA", (f) => (f.pull.head.sha = "main"), /Invalid GitHub/],
  ["conflict", (f) => (f.pull.mergeable = false), /conflict/],
  ["pending test merge", (f) => (f.pull.mergeable = null), /computing/],
  ["missing approval", (f) => f.reviews.pop(), /Approve/],
  [
    "missing approval time",
    (f) => Reflect.deleteProperty(f.approval, "submitted_at"),
    /Approve/,
  ],
  ["possibly paginated reviews", (f) => (f.reviews.length = 100), /Too many/],
  [
    "different approver",
    (f) => (f.approval.user = { ...USER, id: 12 }),
    /Approve/,
  ],
  ["dismissal", (f) => (f.approval.state = "DISMISSED"), /Approve/],
  [
    "changes requested",
    (f) => f.reviews.push({ ...f.approval, state: "CHANGES_REQUESTED" }),
    /Approve/,
  ],
  [
    "approval after command",
    (f) => (f.approval.submitted_at = "2026-12-30"),
    /Approve/,
  ],
  ["push while queued", (f) => (f.pull.head.sha = OTHER), /Approve/],
  [
    "stale test merge",
    (f) => (f.commits.get(MERGE)!.parents[1].sha = OTHER),
    /stale/,
  ],
  [
    "workflow",
    (f) => f.entries.push(f.file(".github/workflows/pwn.yml")),
    /regular/,
  ],
  ["removed check", (f) => f.entries.splice(1, 1), /regular/],
  [
    "unreviewed upstream automation",
    (f) => {
      const workflow = f.file(".github/workflows/new-preview.yaml");

      f.original.push(workflow);
      f.entries.push(workflow);
    },
    /upstream workflow/,
  ],
  [
    "dependency change",
    (f) => f.entries.push(f.file("site/deno.lock")),
    /regular/,
  ],
  [
    "build script",
    (f) => f.entries.push(f.file("site/api/api_gen.tsx")),
    /regular/,
  ],
  ["executable mode", (f) => (f.entries[3].mode = "100755"), /regular/],
  ["symlink", (f) => (f.entries[3].mode = "120000"), /regular/],
  ["submodule", (f) => (f.entries[3].type = "commit"), /regular/],
  ["oversized page", (f) => (f.entries[3].size = 300000), /size/],
  [
    "missing file size",
    (f) => Reflect.deleteProperty(f.entries[3], "size"),
    /size/,
  ],
  ["duplicate path", (f) => f.entries.push(f.file(PAGE)), /Invalid GitHub/],
  [
    "binary content",
    (f) => (f.entries[3] = f.file(PAGE, "data\0")),
    /Invalid GitHub/,
  ],
  [
    "config injection",
    (f) => (f.entries[2] = f.file(MENU, ITEM + FOOTER + "run()")),
    /literal plugin/,
  ],
  [
    "script",
    (f) => (f.entries[3] = f.file(PAGE, "<script setup>run()</script>")),
    /active Markdown/,
  ],
  [
    "template",
    (f) => (f.entries[3] = f.file(PAGE, "{{ run() }}")),
    /active Markdown/,
  ],
  [
    "include",
    (f) => (f.entries[3] = f.file(PAGE, "<!--@include: ../../secret-->")),
    /active Markdown/,
  ],
];
for (const [scenario, change, reason] of rejected) {
  Deno.test(`rejects ${scenario} before creating Git objects`, async () => {
    const f = fixture();

    change(f);

    await rejects(f.execute(), reason);

    match(f.comments[0], reason);

    equal(
      f.calls.some((call) => call.startsWith("POST git/")),
      false,
    );
  });
}

Deno.test("concurrent commands never overwrite a ref", async () => {
  const f = fixture();

  await Promise.all([f.execute(), f.execute()]);

  equal(f.creations, 1);
  equal(f.calls.filter((call) => call === "POST git/refs").length, 2);
  equal(
    f.comments.filter((body) => body.includes("Already prepared")).length,
    1,
  );
});

Deno.test("v1 must use the same build and check workflows as the trusted default", async () => {
  for (const drift of [false, true]) {
    const f = fixture();

    f.pull.base.ref = "v1";
    f.grant.permission = "admin";

    const defaults = [...f.original];

    if (drift) {
      defaults[0] = f.file(defaults[0].path, "other build");
    }

    f.commits.set(OTHER, {
      sha: OTHER,
      parents: [],
      tree: { sha: OTHER },
      message: "",
    });

    f.intercept = (key) => {
      if (key === `GET git/trees/${OTHER}?recursive=1`) {
        return json({ sha: OTHER, truncated: false, tree: defaults });
      }
    };

    if (drift) {
      await rejects(f.execute(OTHER), /must match/);

      equal(f.tip, null);
    } else {
      await f.execute(OTHER);

      match(f.comments[0], /compare\/v1\.\.\.feat\/translations-pr-1347/);

      equal(f.creations, 1);
    }
  }
});

Deno.test("leaves existing translations or unrelated branches alone", async () => {
  const f = fixture();

  f.tip = BASE;

  await f.execute();

  equal(f.tip, BASE);

  match(f.comments[0], /Nothing was overwritten/);

  equal(f.calls.includes("POST git/commits"), false);
});

Deno.test("detects a head change during validation or after creating the commit", async () => {
  for (const attempt of [2, 3]) {
    const f = fixture();

    f.intercept = (key, n) => {
      if (key === `GET ${PR}` && n === attempt) {
        f.pull.head.sha = OTHER;
      }
    };

    await rejects(f.execute(), /changed/);

    equal(f.creations, 0);
  }
});

Deno.test("post-create race warns with the pinned SHA and keeps the ref", async () => {
  const f = fixture();

  f.intercept = (key) => {
    if (key === "POST git/refs") {
      f.pull.head.sha = OTHER;
    }
  };

  await f.execute();

  equal(f.tip, SNAPSHOT);

  match(f.comments[0], /Inspect it before translating/);

  equal(f.comments[0].includes(HEAD), true);
  equal(f.comments[0].includes(OTHER), false);
});

Deno.test("deleted branch, incomplete tree, changed base or revoked permissions fail closed", async () => {
  for (
    const [route, attempt, data, status] of [
      ["GET fork/git/ref/heads/user/docs", 1, {}, 404],
      [
        `GET git/trees/${AFTER}?recursive=1`,
        1,
        {
          sha: AFTER,
          truncated: true,
          tree: [],
        },
        200,
      ],
      ["GET git/ref/heads/main", 1, ref("heads/main", OTHER), 200],
      ["GET collaborators/reviewer/permission", 2, {
        user: USER,
        permission: "read",
      }, 200],
      [`GET ${PR}/reviews?per_page=100`, 2, [], 200],
    ] as const
  ) {
    const f = fixture();

    f.intercept = (key, n) => {
      if (key === route && n === attempt) return json(data, status);
    };

    await rejects(f.execute());

    equal(f.comments.length, 1);
    equal(f.calls.includes("POST git/commits"), false);
  }
});

Deno.test("permission lookup errors cannot trigger any writes, even comments", async () => {
  const f = fixture();

  f.intercept = () => json({ message: "test-secret" }, 403);

  await rejects(f.execute(), /HTTP 403/);

  equal(f.calls.length, 1);
});

Deno.test("deleting the source ref while the PR API is stale prevents publication", async () => {
  const f = fixture();

  f.intercept = (key, n) => {
    if (key === "GET fork/git/ref/heads/user/docs" && n === 2) {
      return json({}, 404);
    }
  };

  await rejects(f.execute(), /deleted/);

  equal(f.creations, 0);
});

Deno.test("revoking approval or write access after the squash prevents ref creation", async () => {
  for (const revoke of ["approval", "permission"]) {
    const f = fixture();

    f.intercept = (key) => {
      if (key === "POST git/commits") {
        if (revoke === "approval") {
          f.reviews.pop();
        } else {
          f.grant.permission = "read";
        }
      }
    };

    await rejects(f.execute(), /Approve|Write permission/);

    equal(f.calls.includes("POST git/refs"), false);
  }
});

Deno.test("unexpected commit tree cannot be published", async () => {
  const f = fixture();

  f.intercept = (key) => {
    if (key === "POST git/commits") {
      return json(
        {
          sha: SNAPSHOT,
          parents: [{ sha: BASE }],
          tree: { sha: OTHER },
        },
        201,
      );
    }
  };

  await rejects(f.execute(), /Invalid GitHub/);

  equal(f.creations, 0);
});

Deno.test("reconciles an ambiguous creation response using the existing commit", async () => {
  const f = fixture();

  f.intercept = (key) => {
    if (key === "POST git/refs") {
      f.tip = SNAPSHOT;

      throw new Error("test-secret");
    }
  };

  await f.execute();

  match(f.comments[0], /Already prepared/);

  equal(f.comments[0].includes("test-secret"), false);
  equal(f.calls.filter((call) => call === "POST git/refs").length, 1);
});

Deno.test("feedback failure leaves the published branch recoverable with a new command", async () => {
  const f = fixture();

  f.intercept = (key, n) => {
    if (key === "POST issues/1347/comments" && n === 1) return json({}, 403);
  };

  await rejects(f.execute(), /HTTP 403/);

  equal(f.tip, SNAPSHOT);

  await f.execute();

  match(f.comments[0], /Already prepared/);

  equal(f.creations, 1);
});

Deno.test("API failures give sanitized feedback without retrying writes", async () => {
  for (const status of [403, 409, 422, 429, 500]) {
    const f = fixture();

    f.intercept = (key) => {
      if (key === "POST git/refs") {
        return json({ message: "test-secret" }, status);
      }
    };

    await rejects(f.execute(), new RegExp(`HTTP ${status}`));

    equal(f.comments[0].includes("test-secret"), false);
    equal(f.calls.filter((call) => call === "POST git/refs").length, 1);
    equal(f.tip, null);
  }
});
