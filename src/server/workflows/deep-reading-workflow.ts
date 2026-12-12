import { getWorkflowMetadata } from "workflow";
import {
  claimJobLeaseStep,
  generateDeepReadingStep,
  reviewDeepReadingStep,
  finalizeDeepReadingStep,
  handleWorkflowFailureStep,
  handleUnclaimedWorkflowFailureStep,
} from "./deep-reading-steps";
import { reviewDecisionPassed } from "@/server/generation/types";

export type DeepReadingWorkflowInput = {
  castingId: string;
  jobId: string;
  reservationId: string;
  idempotencyKey: string;
  generationEpoch: number;
};

export async function deepReadingWorkflow(input: DeepReadingWorkflowInput) {
  "use workflow";

  let activeLeaseToken = "";
  let workflowRunId: string | undefined;
  try {
    workflowRunId = getWorkflowMetadata()?.workflowRunId;
  } catch {
    workflowRunId = undefined;
  }

  try {
    // Step 1: Claim lease and fetch snapshot
    const { leaseToken, providerInput, inputSnapshotHash } = await claimJobLeaseStep({
      castingId: input.castingId,
      jobId: input.jobId,
      idempotencyKey: input.idempotencyKey,
      generationEpoch: input.generationEpoch,
      ...(workflowRunId ? { workflowRunId } : {}),
    });
    activeLeaseToken = leaseToken;

    // Step 2: Generate AI Reading
    const generationResult = await generateDeepReadingStep({
      providerInput,
      jobId: input.jobId,
      leaseToken,
    });

    // Step 3: Review Output
    const reviewDecision = await reviewDeepReadingStep({
      output: generationResult.output,
      providerInput,
      jobId: input.jobId,
      leaseToken,
    });

    if (!reviewDecisionPassed(reviewDecision)) {
      await handleWorkflowFailureStep({
        jobId: input.jobId,
        leaseToken: activeLeaseToken,
        generationEpoch: input.generationEpoch,
        reservationId: input.reservationId,
        idempotencyKey: input.idempotencyKey,
        errorCode: "OUTPUT_REVIEW_FAILED",
      });
      return { status: "failed", reason: "OUTPUT_REVIEW_FAILED" };
    }

    // Step 4: Finalize and consume credit
    await finalizeDeepReadingStep({
      castingId: input.castingId,
      jobId: input.jobId,
      reservationId: input.reservationId,
      idempotencyKey: input.idempotencyKey,
      generationEpoch: input.generationEpoch,
      inputSnapshotHash,
      leaseToken,
      generationResult,
      reviewDecision,
    });

    return { status: "completed" };
  } catch (error) {
    const errorCode = error instanceof Error ? error.message : "WORKFLOW_EXECUTION_FAILED";
    if (activeLeaseToken) {
      await handleWorkflowFailureStep({
        jobId: input.jobId,
        leaseToken: activeLeaseToken,
        generationEpoch: input.generationEpoch,
        reservationId: input.reservationId,
        idempotencyKey: input.idempotencyKey,
        errorCode,
      });
    } else {
      await handleUnclaimedWorkflowFailureStep({
        jobId: input.jobId,
        castingId: input.castingId,
        generationEpoch: input.generationEpoch,
        reservationId: input.reservationId,
        idempotencyKey: input.idempotencyKey,
        errorCode,
      });
    }
    throw error;
  }
}
