import * as live from "@/lib/live-server";

/** Everything a phone may ask about a live, by name (POST /api/live). Adding a function here opens it to every browser: it must check who is asking by itself. */
export const LIVE_OPS = {
  prepareLive: live.prepareLive,
  goLive: live.goLive,
  republishLive: live.republishLive,
  liveBeat: live.liveBeat,
  endLive: live.endLive,
  staffEndLive: live.staffEndLive,
  syncLive: live.syncLive,
  answerLive: live.answerLive,
  watchBeat: live.watchBeat,
  stageBeat: live.stageBeat,
  catchUp: live.catchUp,
  sendLiveComment: live.sendLiveComment,
  removeLiveComment: live.removeLiveComment,
  requestStage: live.requestStage,
  stageRequests: live.stageRequests,
  liveQueue: live.liveQueue,
  inviteToStage: live.inviteToStage,
  joinStage: live.joinStage,
  leaveStage: live.leaveStage,
} as const;
export type LiveOps = typeof LIVE_OPS;

