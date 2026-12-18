import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { ChangeRequestTerminology } from "@t3tools/client-runtime/source-control-clients";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { editorLabelForPlatform } from "../../editorLabels";
import { cn } from "~/lib/utils";
import { useServerConfigs } from "~/state/entities";
import { usePreparePullRequestThreadAction } from "~/state/sourceControlActions";
import { useAtomCommand } from "~/state/use-atom-command";
import { vcsEnvironment } from "~/state/vcs";
import { editorIconOptions } from "../editorIcons";
import { offHeadPullRequestCheckoutToast } from "../pullRequest/pullRequestCheckoutToast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { useOpenInEditor } from "./useOpenInEditor";

interface PullRequestWorktreeTarget {
  projectCwd: string;
  number: number;
  url: string;
  headBranch: string;
}

/**
 * Opens the worktree holding a pull request's head branch in the preferred editor, checking the
 * pull request out into a new worktree when no worktree holds that branch yet. Null when this
 * environment has no editor to open it in.
 */
export function usePullRequestWorktreeEditorButton({
  environmentId,
  terminology,
  target,
}: {
  environmentId: EnvironmentId;
  terminology: ChangeRequestTerminology;
  target: PullRequestWorktreeTarget | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const availableEditors = useServerConfigs().get(environmentId)?.availableEditors ?? [];
  const { canOpenEditor, preferredEditor, openInEditor } = useOpenInEditor(
    environmentId,
    availableEditors,
  );
  const readRefs = useAtomCommand(vcsEnvironment.readRefs, { reportFailure: false });
  const preparePullRequest = usePreparePullRequestThreadAction({
    environmentId,
    cwd: target?.projectCwd ?? null,
  });
  const [pending, setPending] = useState(false);
  const option = editorIconOptions(navigator.platform).find(
    ({ value }) => value === preferredEditor,
  );
  if (target === null || preferredEditor === null || option === undefined || !canOpenEditor) {
    return null;
  }
  const { projectCwd, number, url, headBranch } = target;
  const label = gt`Open #${{ number }} in ${{
    editor: editorLabelForPlatform(preferredEditor, navigator.platform, messages),
  }}`;

  const reportFailure = (
    title: string,
    result: Extract<AtomCommandResult<unknown, unknown>, { _tag: "Failure" }>,
  ) => {
    if (isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title,
      description: thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? undefined,
    });
  };

  // undefined: the branches could not be read. null: no worktree holds the branch.
  const existingWorktreePath = async (): Promise<string | null | undefined> => {
    let cursor: number | undefined;
    do {
      const listed = await readRefs({
        environmentId,
        input: {
          cwd: projectCwd,
          query: headBranch,
          refKind: "local",
          cursor,
          // The server caches which worktree holds each branch; a checkout may have switched since.
          refresh: cursor === undefined,
        },
      });
      if (listed._tag !== "Success") {
        reportFailure(gt`Couldn't read the branches for #${{ number }}`, listed);
        return undefined;
      }
      const branch = listed.value.refs.find((ref) => ref.name === headBranch);
      if (branch) return branch.worktreePath;
      cursor = listed.value.nextCursor ?? undefined;
    } while (cursor !== undefined);
    return null;
  };

  const worktreePath = async (): Promise<string | null> => {
    const existing = await existingWorktreePath();
    if (existing !== null) return existing ?? null;
    const prepared = await preparePullRequest.run({ reference: url, mode: "worktree" });
    if (prepared._tag !== "Success") {
      reportFailure(gt`Couldn't check out #${{ number }} into a worktree`, prepared);
      return null;
    }
    if (!prepared.value.isOnPullRequestHead) {
      toastManager.add(offHeadPullRequestCheckoutToast(terminology, messages));
    }
    return prepared.value.worktreePath;
  };

  const open = () => {
    setPending(true);
    void worktreePath()
      .then((path) => (path === null ? false : openInEditor({ editor: preferredEditor, path })))
      .finally(() => setPending(false));
  };

  return (
    <SharedTooltipTrigger
      render={
        <ThreadDetailsControl
          type="button"
          variant="ghost"
          size="sm"
          part="icon"
          aria-label={label}
          disabled={pending}
          onClick={open}
        />
      }
      label={label}
    >
      <option.Icon
        aria-hidden
        className={cn(
          "size-3.5",
          option.kind === "brand" ? "text-foreground" : "text-muted-foreground",
        )}
      />
    </SharedTooltipTrigger>
  );
}
