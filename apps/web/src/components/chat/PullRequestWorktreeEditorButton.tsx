import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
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
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { useOpenInEditor } from "./useOpenInEditor";

/**
 * Opens the worktree holding a pull request's head branch in the preferred editor, checking the
 * pull request out into a new worktree when no worktree holds that branch yet.
 */
export function PullRequestWorktreeEditorButton({
  environmentId,
  projectCwd,
  number,
  url,
  headBranch,
}: {
  environmentId: EnvironmentId;
  projectCwd: string;
  number: number;
  url: string;
  headBranch: string;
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
    cwd: projectCwd,
  });
  const [pending, setPending] = useState(false);
  const option = editorIconOptions(navigator.platform).find(
    ({ value }) => value === preferredEditor,
  );
  if (preferredEditor === null || option === undefined || !canOpenEditor) return null;
  const label = gt`Open #${{ number }} in ${{
    editor: editorLabelForPlatform(preferredEditor, navigator.platform, messages),
  }}`;

  const worktreePath = async (): Promise<string | null> => {
    const listed = await readRefs({
      environmentId,
      input: { cwd: projectCwd, query: headBranch, refKind: "local" },
    });
    const existing =
      listed._tag === "Success"
        ? listed.value.refs.find((ref) => ref.name === headBranch)?.worktreePath
        : null;
    if (existing) return existing;
    const prepared = await preparePullRequest.run({ reference: url, mode: "worktree" });
    if (prepared._tag === "Success") return prepared.value.worktreePath;
    if (!isAtomCommandInterrupted(prepared)) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't check out #${{ number }} into a worktree`,
        description: thrownErrorMessage(squashAtomCommandFailure(prepared), messages) ?? undefined,
      });
    }
    return null;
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
