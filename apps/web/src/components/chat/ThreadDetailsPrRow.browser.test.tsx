import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  ProjectId,
  SourceControlProviderKind,
  ThreadId,
  type EditorId,
  type PullRequestCheck,
  type VcsRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { DraftId } from "~/composerDraftStore";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

const state = vi.hoisted(() => ({
  title: "Test PR",
  issuesSupported: false,
  isDraft: false,
  headSha: "shown-head",
  status: "success" as PullRequestCheck["status"],
  extraStatus: null as PullRequestCheck["status"] | null,
  mergeMethods: ["merge"] as Array<"merge" | "squash" | "rebase">,
  perform: vi.fn(),
  newThread: vi.fn(),
  prepareThread: vi.fn(),
  checkoutError: null as Error | null,
  addToast: vi.fn(),
  updateToast: vi.fn(),
  projects: [] as unknown[],
  pullRequests: [] as unknown[],
  projectMergeMethods: {} as Record<string, "merge" | "squash" | "rebase">,
  editors: [] as EditorId[],
  refs: [] as VcsRef[],
  refPages: null as VcsRef[][] | null,
  refsFail: false,
  headRepository: null as string | null,
}));

vi.mock(import("~/state/use-atom-command"), () => ({
  useAtomCommand: (() => state.perform) as never,
}));

vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  // Rows render a pull request only with a project, so this does not reach tests that pass none.
  useServerConfigs: (() =>
    new Map([
      [
        EnvironmentId.make("environment"),
        {
          environment: { capabilities: { pullRequests: true, issues: state.issuesSupported } },
          availableEditors: state.editors,
        },
      ],
    ])) as never,
  useProjects: (() => state.projects) as never,
  useQuietThreadShell: ((ref: unknown) =>
    ref === null ? null : { branch: null, pullRequests: state.pullRequests }) as never,
}));
vi.mock(import("~/state/issues"), () => ({ useLinkedIssueDetail: () => null }));
vi.mock(import("~/state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/remoteOpen"), async (importOriginal) => ({
  ...(await importOriginal()),
  useRemoteOpenState: () => ({ mode: "local-exec" }),
}));

const queryData = () => ({
  projectId: ProjectId.make("project"),
  workspaceRoot: "/workspace",
  url: "https://github.com/owner/repo/pull/1",
  number: 1,
  title: state.title,
  state: "open",
  isDraft: state.isDraft,
  headSha: state.headSha,
  mergeability: "mergeable",
  repository: "owner/repo",
  headRepositoryNameWithOwner: state.headRepository,
  headBranch: "feature",
  baseBranch: "main",
  changedFiles: 1,
  additions: 1,
  deletions: 0,
  checks: [state.status, ...(state.extraStatus ? [state.extraStatus] : [])].map((status) => ({
    name: `CI-${status}`,
    status,
    description: null,
    url: null,
  })),
  capabilities: { actions: ["merge", "ready"], mergeMethods: state.mergeMethods },
  viewerPermissions: { actions: ["merge", "ready"] },
  mergeCapabilities: {
    merge: state.mergeMethods.includes("merge"),
    squash: state.mergeMethods.includes("squash"),
    rebase: state.mergeMethods.includes("rebase"),
  },
});
vi.mock(import("~/state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuerySelector: ((_atom: unknown, select: (result: unknown) => unknown) =>
    select(AsyncResult.success(queryData()))) as never,
  useEnvironmentQueryIsNewer: () => true,
  useEnvironmentQueryRefresh: () => ({ refresh: vi.fn(), isPending: () => false }),
  useEnvironmentQuery: (() => ({
    data: {
      code: { additions: 1, deletions: 0 },
      tests: { additions: 0, deletions: 0 },
      mocks: { additions: 0, deletions: 0 },
      generated: { additions: 0, deletions: 0 },
      docs: { additions: 7, deletions: 3 },
    },
    isPending: false,
  })) as never,
}));
vi.mock(import("../pullRequest/usePullRequestActions"), async (importOriginal) => ({
  ...(await importOriginal()),
  usePullRequestDefaultMergeMethodResolver: ((_environmentId: unknown, projectId: unknown) => () =>
    state.projectMergeMethods[String(projectId)]) as never,
}));

vi.mock(import("~/hooks/useHandleNewThread"), async (original) => ({
  ...(await original()),
  useNewThreadHandler: (() => state.newThread) as never,
}));
vi.mock(import("~/state/sourceControlActions"), async (original) => ({
  ...(await original()),
  usePreparePullRequestThreadAction: (() => ({
    run: state.prepareThread,
    isAllowed: true,
    error: state.checkoutError,
  })) as never,
}));
vi.mock(import("../ui/toast"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    toastManager: {
      ...actual.toastManager,
      add: state.addToast,
      update: state.updateToast,
    } as never,
  };
});

import { act, render as renderUi } from "../../../test/render";
import { useComposerDraftStore } from "~/composerDraftStore";
import { removeThreadDetailsExpanded } from "~/threadDetailsExpandedStore";
import { useUiStateStore } from "~/uiStateStore";
import { ThreadDetailsPrRow } from "./ThreadDetailsPrRow";
import { ThreadDetailsThreadPrRows } from "./ThreadDetailsPrRows";

const threadRef: ScopedThreadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};
const scratchProject = {
  id: ProjectId.make("scratch"),
  environmentId: EnvironmentId.make("environment"),
  title: "No project",
  workspaceRoot: "/home/user/.t3/scratch",
  scripts: [],
};
const repositoryProject = {
  id: ProjectId.make("repository"),
  environmentId: EnvironmentId.make("environment"),
  title: "repo",
  workspaceRoot: "/work/repo",
  defaultModelSelection: null,
  createdAt: "2026-11-18T00:00:00.000Z",
  updatedAt: "2026-11-18T00:00:00.000Z",
  scripts: [],
  repositoryIdentity: {
    canonicalKey: "github.com/owner/repo",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/owner/repo.git",
    },
    provider: SourceControlProviderKind.make("github"),
    owner: "owner",
    name: "repo",
    displayName: "owner/repo",
  },
} satisfies EnvironmentProject;

const clickButton = async (scope: ParentNode, label: string) =>
  await act(async () => {
    [...scope.querySelectorAll("button")]
      .find((button) => button.textContent?.trim() === label)!
      .click();
  });

it("merges with the last selected merge method", async () => {
  await using screen = await setup();
  const { container } = screen;
  state.mergeMethods = ["merge", "squash"];
  useUiStateStore.getState().setPullRequestMergeMethod("squash");
  const rerender = () =>
    act(async () => {
      await screen.rerender(
        <ThreadDetailsPrRow
          environmentId={EnvironmentId.make("environment")}
          pr={null}
          number={1}
          status={null}
          project={repositoryProject}
          label="Test PR"
          onOpen={vi.fn()}
        />,
      );
    });
  await rerender();
  const clickMerge = async (scope: ParentNode) =>
    await act(async () => {
      [...scope.querySelectorAll("button")]
        .find((button) => button.textContent?.trim() === "Merge")!
        .click();
    });
  await clickMerge(container);
  const dialog = document.querySelector('[role="alertdialog"]')!;
  expect(dialog.textContent).toContain("using squash");
  // A push that a background refresh picks up while the confirmation is open.
  state.headSha = "pushed-head";
  await rerender();
  await clickMerge(dialog);
  expect(state.perform).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.objectContaining({
        action: "merge",
        mergeMethod: "squash",
        expectedHeadSha: "shown-head",
      }),
    }),
  );
});

async function setup() {
  state.perform
    .mockReset()
    .mockImplementation(async ({ input }: { input: { cursor?: number } }) => {
      if (!("refKind" in input)) return { _tag: "Success", value: undefined };
      if (state.refsFail) return AsyncResult.failure(Cause.fail(new Error("git failed")));
      const pages = state.refPages ?? [state.refs];
      const index = input.cursor ?? 0;
      return {
        _tag: "Success",
        value: {
          refs: pages[index],
          isRepo: true,
          hasPrimaryRemote: true,
          nextCursor: index + 1 < pages.length ? index + 1 : null,
          totalCount: pages.flat().length,
        },
      };
    });
  state.checkoutError = null;
  state.newThread.mockReset().mockResolvedValue({
    draftId: DraftId.make("new-draft"),
    threadId: ThreadId.make("new-thread"),
  });
  state.prepareThread.mockReset();
  state.addToast.mockReset().mockReturnValue("checkout-toast");
  state.updateToast.mockReset();

  state.issuesSupported = false;
  state.title = "Test PR";
  state.headSha = "shown-head";
  state.isDraft = false;
  state.status = "success";
  state.extraStatus = null;
  state.mergeMethods = ["merge"];
  state.projects = [];
  state.pullRequests = [];
  state.projectMergeMethods = {};
  state.editors = [];
  state.refs = [];
  state.refPages = null;
  state.refsFail = false;
  state.headRepository = null;
  window.localStorage.clear();
  useComposerDraftStore.getState().clearComposerContent(threadRef);
  removeThreadDetailsExpanded(threadRef);
  useUiStateStore.getState().setPullRequestMergeMethod("merge");
  return renderUi(null);
}

it("adds the failing checks to a given composer instead of opening a new thread", async () => {
  await using screen = await setup();
  state.status = "failure";
  await act(async () => {
    await screen.rerender(
      <ThreadDetailsPrRow
        environmentId={EnvironmentId.make("environment")}
        pr={null}
        number={1}
        status={null}
        project={repositoryProject}
        label="Test PR"
        onOpen={vi.fn()}
        composerTarget={threadRef}
      />,
    );
  });
  await clickButton(screen.container, "Fix");
  expect(state.newThread).not.toHaveBeenCalled();
  expect(state.prepareThread).not.toHaveBeenCalled();
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toContain(
    "https://github.com/owner/repo/pull/1",
  );
});

const repositoryClone = {
  ...repositoryProject,
  id: ProjectId.make("clone"),
  workspaceRoot: "/work/clone",
};

it.each([
  {
    name: "the thread's own project when it holds the repository too",
    thread: repositoryClone,
    repository: "owner/repo",
    expected: "merge",
  },
])("merges a linked pull request with $name", async ({ thread, repository, expected }) => {
  await using screen = await setup();
  state.mergeMethods = ["merge", "squash", "rebase"];
  state.projects = [scratchProject, repositoryProject, repositoryClone];
  state.projectMergeMethods = { scratch: "squash", repository: "rebase", clone: "merge" };
  useUiStateStore.getState().setPullRequestMergeMethod("squash");
  state.pullRequests = [
    {
      host: "github.com",
      repository,
      number: 1,
      url: `https://github.com/${repository}/pull/1`,
      source: "manual",
      linkedAt: "2026-10-30T00:00:00.000Z",
      snapshot: null,
      stack: null,
    },
  ];
  await act(async () => {
    await screen.rerender(
      <ThreadDetailsThreadPrRows threadRef={threadRef} project={thread as never} />,
    );
  });
  await clickButton(screen.container, "Merge");
  expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain(
    `using ${expected}`,
  );
});

it("lays a right-to-left title out right to left in the row's card, so a long one keeps its opening words", async () => {
  await using screen = await setup();
  const title =
    "إصلاح عرض الفواتير في لوحة التحكم عند تغيير العملة وإعادة حساب الضرائب لكل الفواتير المفتوحة في الحساب";
  state.title = title;
  await act(async () => {
    await screen.rerender(
      <ThreadDetailsPrRow
        environmentId={EnvironmentId.make("environment")}
        pr={null}
        number={1}
        status={null}
        project={repositoryProject}
        label="#1"
        onOpen={vi.fn()}
      />,
    );
  });
  await userEvent.hover(screen.getByText(title));
  const label = page.getByText(title, { exact: true }).nth(1);
  await expect.element(label).toBeVisible();
  const element = label.element() as HTMLElement;
  const range = document.createRange();
  range.setStart(element.firstChild!, 0);
  range.setEnd(element.firstChild!, "إصلاح".length);
  const word = range.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  expect(word.left).toBeGreaterThanOrEqual(box.left - 0.5);
  expect(word.right).toBeLessThanOrEqual(box.right + 0.5);
});

const localRef = (name: string, worktreePath: string | null): VcsRef => ({
  name,
  current: false,
  isDefault: false,
  worktreePath,
});

const renderRepositoryRow = (screen: Awaited<ReturnType<typeof setup>>) =>
  act(async () => {
    await screen.rerender(
      <ThreadDetailsPrRow
        environmentId={EnvironmentId.make("environment")}
        pr={null}
        number={1}
        status={null}
        project={repositoryProject}
        label="Test PR"
        onOpen={vi.fn()}
      />,
    );
  });

const editorOpens = () =>
  state.perform.mock.calls.map(([command]) => command.input).filter((input) => "editor" in input);

it("opens the worktree that already holds the pull request's branch in the preferred editor", async () => {
  await using screen = await setup();
  state.editors = ["vscode"];
  state.refs = [
    localRef("feature-two", "/worktrees/feature-two"),
    localRef("feature", "/worktrees/feature"),
  ];
  await renderRepositoryRow(screen);
  await userEvent.click(page.getByRole("button", { name: "Open #1 in VS Code" }));
  await expect
    .poll(editorOpens)
    .toEqual([expect.objectContaining({ cwd: "/worktrees/feature", editor: "vscode" })]);
  expect(state.prepareThread).not.toHaveBeenCalled();
});

const preparedWorktree = (isOnPullRequestHead: boolean) => ({
  _tag: "Success",
  value: {
    pullRequest: {
      number: 1,
      title: "Test PR",
      url: "https://github.com/owner/repo/pull/1",
      baseBranch: "main",
      headBranch: "feature",
      state: "open",
    },
    branch: "feature",
    worktreePath: "/worktrees/new-feature",
    isOnPullRequestHead,
  },
});

it("checks the pull request out into a new worktree when none holds its branch, then opens that", async () => {
  await using screen = await setup();
  state.editors = ["vscode"];
  state.refs = [localRef("feature", null)];
  state.prepareThread.mockResolvedValue(preparedWorktree(true));
  await renderRepositoryRow(screen);
  await userEvent.click(page.getByRole("button", { name: "Open #1 in VS Code" }));
  await expect
    .poll(editorOpens)
    .toEqual([expect.objectContaining({ cwd: "/worktrees/new-feature", editor: "vscode" })]);
  expect(state.prepareThread).toHaveBeenCalledWith({
    reference: "https://github.com/owner/repo/pull/1",
    mode: "worktree",
  });
});

it("offers no editor button when the environment has no editor to open", async () => {
  await using screen = await setup();
  await renderRepositoryRow(screen);
  expect(screen.container.querySelector('[aria-label^="Open #1 in"]')).toBeNull();
});

it("finds the worktree for the pull request's branch on a later page of branches", async () => {
  await using screen = await setup();
  state.editors = ["vscode"];
  state.refPages = [
    [localRef("feature-two", "/worktrees/feature-two")],
    [localRef("feature", "/worktrees/feature")],
  ];
  await renderRepositoryRow(screen);
  await userEvent.click(page.getByRole("button", { name: "Open #1 in VS Code" }));
  await expect
    .poll(editorOpens)
    .toEqual([expect.objectContaining({ cwd: "/worktrees/feature", editor: "vscode" })]);
  expect(state.prepareThread).not.toHaveBeenCalled();
});

it("reports an error and creates no worktree when the branches cannot be read", async () => {
  await using screen = await setup();
  state.editors = ["vscode"];
  state.refsFail = true;
  await renderRepositoryRow(screen);
  await userEvent.click(page.getByRole("button", { name: "Open #1 in VS Code" }));
  await expect.poll(() => state.addToast.mock.calls.length).toBe(1);
  expect(state.addToast).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
  expect(state.prepareThread).not.toHaveBeenCalled();
  expect(editorOpens()).toEqual([]);
});

it("reports an error and opens nothing when the pull request cannot be checked out", async () => {
  await using screen = await setup();
  state.editors = ["vscode"];
  state.prepareThread.mockResolvedValue(
    AsyncResult.failure(Cause.fail(new Error("checkout failed"))),
  );
  await renderRepositoryRow(screen);
  await userEvent.click(page.getByRole("button", { name: "Open #1 in VS Code" }));
  await expect.poll(() => state.addToast.mock.calls.length).toBe(1);
  expect(state.addToast).toHaveBeenCalledWith(
    expect.objectContaining({ type: "error", title: "Couldn't check out #1 into a worktree" }),
  );
  expect(editorOpens()).toEqual([]);
});

it("warns when the new worktree could not be moved to the pull request's latest commit", async () => {
  await using screen = await setup();
  state.editors = ["vscode"];
  state.prepareThread.mockResolvedValue(preparedWorktree(false));
  await renderRepositoryRow(screen);
  await userEvent.click(page.getByRole("button", { name: "Open #1 in VS Code" }));
  await expect.poll(editorOpens).toHaveLength(1);
  expect(state.addToast).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "warning",
      title: "Checked out, but not confirmed on the latest commit",
    }),
  );
});

it("reads the branches fresh, so a worktree since switched to another branch is not opened", async () => {
  await using screen = await setup();
  state.editors = ["vscode"];
  state.refs = [localRef("feature", "/worktrees/feature")];
  await renderRepositoryRow(screen);
  await userEvent.click(page.getByRole("button", { name: "Open #1 in VS Code" }));
  await expect.poll(editorOpens).toHaveLength(1);
  const reads = state.perform.mock.calls
    .map(([command]) => command.input)
    .filter((input) => "refKind" in input);
  expect(reads[0]).toEqual(expect.objectContaining({ refresh: true }));
});

it("offers no editor button for a pull request from a fork, whose branch is named differently here", async () => {
  await using screen = await setup();
  state.editors = ["vscode"];
  state.headRepository = "contributor/repo";
  await renderRepositoryRow(screen);
  expect(screen.container.querySelector('[aria-label^="Open #1 in"]')).toBeNull();
});

it("offers the editor button when the head repository is the same one, whatever its case", async () => {
  await using screen = await setup();
  state.editors = ["vscode"];
  state.headRepository = "Owner/Repo";
  await renderRepositoryRow(screen);
  await expect.element(page.getByRole("button", { name: "Open #1 in VS Code" })).toBeVisible();
});
